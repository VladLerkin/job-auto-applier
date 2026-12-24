const path = require('path');
const os = require('os');
const fs = require('fs');
const PDFDocument = require('pdfkit');
const { logToFile } = require('./logger');
const { generateCoverLetterText } = require('./gemini');
const { generateCoverLetterWithAgy } = require('./agy');

/**
 * Check whether a file input's enclosing container/form is visible on the page.
 * Allows visually hidden <input type="file"> (display:none / sr-only / opacity:0)
 * inside a visible custom upload button, while returning false when the file input
 * lives inside a closed modal or hidden form section.
 */
async function isFileInputContainerVisible(locator) {
    return await locator.evaluate((el) => {
        const isHiddenStyle = (node) => {
            if (!node || node.nodeType !== 1) return false;
            if (node.hidden) return true;
            const st = window.getComputedStyle(node);
            return st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0;
        };
        const container = el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
        if (!container) return false;
        let node = container;
        while (node && node !== document.documentElement) {
            if (isHiddenStyle(node)) return false;
            node = node.parentElement || (node.getRootNode && node.getRootNode().host) || null;
        }
        const candidates = [el, el.closest && el.closest('label'), container, el.closest && el.closest('form')].filter(Boolean);
        return candidates.some((c) => {
            const r = c.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
        });
    }).catch(() => false);
}

/**
 * Find a file input element by nearby sibling/ancestor label text.
 * Works for Ashby and similar patterns where <label> is a sibling to the
 * container that holds the hidden <input type="file">.
 */
async function findLabelledFileInput(page, keywords, { visibleOnly = false } = {}) {
    for (const frame of page.frames()) {
        // Strategy 1: CSS attribute-based matching (fast path)
        for (const kw of keywords) {
            for (const attr of ['name', 'id', 'aria-label', 'aria-describedby', 'aria-labelledby', 'data-label', 'data-testid']) {
                const sel = `input[type="file"][${attr}*="${kw}" i]`;
                const els = frame.locator(sel);
                const matchCount = await els.count().catch(() => 0);
                for (let idx = 0; idx < matchCount; idx++) {
                    const el = els.nth(idx);
                    if (!visibleOnly || await isFileInputContainerVisible(el)) {
                        return { frame, locator: el };
                    }
                }
            }
        }

        // Strategy 2: Enumerate all file inputs, walk up DOM to find sibling label text
        const fileInputs = frame.locator('input[type="file"]');
        const count = await fileInputs.count().catch(() => 0);
        for (let i = 0; i < count; i++) {
            const input = fileInputs.nth(i);
            if (visibleOnly && !(await isFileInputContainerVisible(input))) continue;
            const matched = await input.evaluate((el, kws) => {
                // 1. Check direct label by ID
                if (el.id) {
                    try {
                        const safeId = el.id.replace(/"/g, '\\"');
                        const label = document.querySelector(`label[for="${safeId}"]`);
                        if (label) {
                            const text = (label.innerText || label.textContent || '').toLowerCase();
                            if (kws.some(kw => text.includes(kw.toLowerCase()))) return true;
                        }
                    } catch(e) {}
                }
                
                // 2. Check if wrapped in a label
                const parentLabel = el.closest('label');
                if (parentLabel) {
                    const text = (parentLabel.innerText || parentLabel.textContent || '').toLowerCase();
                    if (kws.some(kw => text.includes(kw.toLowerCase()))) return true;
                }

                // 2b. Check aria-labelledby / aria-describedby referenced elements
                for (const refAttr of ['aria-labelledby', 'aria-describedby']) {
                    const refIds = el.getAttribute(refAttr);
                    if (refIds) {
                        const root = el.getRootNode ? el.getRootNode() : document;
                        const refEl = root.getElementById ? root.getElementById(refIds) : null;
                        if (refEl) {
                            const text = (refEl.innerText || refEl.textContent || '').toLowerCase();
                            if (kws.some(kw => text.includes(kw.toLowerCase()))) return true;
                        }
                    }
                }

                // 2c. Check immediate previousElementSibling (e.g. Dice wizard where <input type="file"> is a direct child of <form> right after its section <div>)
                if (el.previousElementSibling && !['STYLE', 'SCRIPT'].includes(el.previousElementSibling.tagName) && !(el.previousElementSibling.querySelector && el.previousElementSibling.querySelector('input[type="file"]'))) {
                    const prevText = (el.previousElementSibling.innerText || '').toLowerCase().trim();
                    if (prevText.length > 0 && prevText.length < 250 && kws.some(kw => prevText.includes(kw.toLowerCase()))) return true;
                }

                // 3. Walk up the DOM to find sibling text, but STOP if ancestor contains multiple file inputs
                let node = el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
                for (let depth = 0; depth < 8 && node; depth++) {
                    if (node.tagName === 'BODY') break;
                    if (node.tagName === 'FORM') {
                        // Allow walking past single-field upload wrapper forms (e.g. SAPUI5 sap.ui.unified.FileUploader)
                        const hasOtherInputs = node.querySelectorAll && node.querySelectorAll('input:not([type="file"]):not([type="hidden"]), textarea, select').length > 0;
                        if (hasOtherInputs) break;
                    }
                    if (node.querySelectorAll && node.querySelectorAll('input[type="file"]').length > 1) break;

                    const labelEls = node.querySelectorAll ? node.querySelectorAll('label, span, div, button, p, h1, h2, h3, h4, [role="heading"]') : [];
                    for (const label of labelEls) {
                        const text = (label.innerText || '').toLowerCase().trim();
                        if (text.length > 0 && text.length < 150 && kws.some(kw => text.includes(kw.toLowerCase()))) return true;
                    }
                    if (node.previousElementSibling) {
                        const prevText = (node.previousElementSibling.innerText || '').toLowerCase().trim();
                        if (prevText.length > 0 && prevText.length < 150 && kws.some(kw => prevText.includes(kw.toLowerCase()))) return true;
                    }
                    
                    let directText = "";
                    for (let child of node.childNodes) {
                        if (child.nodeType === 3) { // TEXT_NODE
                            directText += child.nodeValue.trim() + " ";
                        }
                    }
                    if (directText.trim()) {
                        const text = directText.toLowerCase();
                        if (text.length < 150 && kws.some(kw => text.includes(kw.toLowerCase()))) return true;
                    }
                    
                    const nodeText = (node.innerText || '').toLowerCase().trim();
                    if (nodeText.length > 0 && nodeText.length < 150 && kws.some(kw => nodeText.includes(kw.toLowerCase()))) return true;

                    node = node.parentElement || (node.getRootNode && node.getRootNode().host) || null;
                }
                return false;
            }, keywords).catch(() => false);
            if (matched) return { frame, locator: input };
        }
    }
    return null;
}

/**
 * Find a textarea (or text input) for cover letter entry.
 */
async function findCoverLetterTextArea(page) {
    const coverKeywords = ['cover letter', 'cover_letter', 'coverletter', 'motivation', 'fit for this role', 'why would you be a fit', 'why are you a fit', 'message to hiring manager', 'message to the hiring manager', 'additional information'];
    for (const frame of page.frames()) {
        // Strategy 1: attribute-based
        for (const kw of coverKeywords) {
            for (const attr of ['name', 'id', 'aria-label', 'placeholder', 'data-label']) {
                const sel = `textarea[${attr}*="${kw}" i], input[type="text"][${attr}*="${kw}" i]`;
                const el = frame.locator(sel).first();
                if (await el.count().catch(() => 0) > 0) {
                    if (await el.isVisible().catch(() => false)) {
                        const ml = await el.getAttribute('maxlength').catch(() => null);
                        return { frame, locator: el, maxLength: ml ? parseInt(ml) : null };
                    }
                }
            }
        }
        // Strategy 2: sibling label proximity (same pattern as file input above)
        const textareas = frame.locator('textarea');
        const count = await textareas.count().catch(() => 0);
        for (let i = 0; i < count; i++) {
            const ta = textareas.nth(i);
            const isVis = await ta.isVisible().catch(() => false);
            if (!isVis) continue; // Skip hidden textareas like recaptcha

            const matched = await ta.evaluate((el, kws) => {
                let node = el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
                for (let depth = 0; depth < 8 && node; depth++) {
                    if (node.tagName === 'FORM' || node.tagName === 'BODY' || (node.querySelectorAll && node.querySelectorAll('textarea, input[type="text"]').length > 2)) {
                        break; // Stop searching if we hit a large container or the form itself
                    }

                    const labelEls = node.querySelectorAll ? node.querySelectorAll('label, [class*="label"]') : [];
                    for (const label of labelEls) {
                        const text = (label.innerText || '').toLowerCase();
                        if (kws.some(kw => text.includes(kw.toLowerCase()))) return true;
                    }
                    
                    // Also check the direct text of the node (e.g., if label is just a div without a class)
                    // We only check the first few characters to avoid matching huge parent containers
                    let directText = "";
                    for (let child of node.childNodes) {
                        if (child.nodeType === 3) { // TEXT_NODE
                            directText += child.nodeValue.trim() + " ";
                        }
                    }
                    if (directText.trim()) {
                        const text = directText.toLowerCase();
                        if (kws.some(kw => text.includes(kw.toLowerCase()))) return true;
                    }
                    node = node.parentElement || (node.getRootNode && node.getRootNode().host) || null;
                }
                return false;
            }, coverKeywords).catch(() => false);
            if (matched) {
                const ml = await ta.getAttribute('maxlength').catch(() => null);
                return { frame, locator: ta, maxLength: ml ? parseInt(ml) : null };
            }
        }
    }
    return null;
}

/**
 * Render cover letter text to a PDF file, return the temp file path.
 */
function generateCoverLetterPdf(text, candidateName) {
    return new Promise((resolve, reject) => {
        const filePath = path.join(os.tmpdir(), `cover_letter_${Date.now()}.pdf`);
        const doc = new PDFDocument({ margin: 60, size: 'A4' });
        const stream = fs.createWriteStream(filePath);
        doc.pipe(stream);

        // Header
        doc.font('Helvetica-Bold').fontSize(14).text(candidateName || 'Cover Letter', { align: 'left' });
        doc.moveDown(0.3);
        doc.font('Helvetica').fontSize(10).text(new Date().toLocaleDateString('en-GB', { year: 'numeric', month: 'long', day: 'numeric' }));
        doc.moveDown(1);

        // Body
        doc.font('Helvetica').fontSize(11).text(text, { align: 'justify', lineGap: 4 });

        doc.end();
        stream.on('finish', () => resolve(filePath));
        stream.on('error', reject);
    });
}

/**
 * Try to use the "Autofill from resume" feature (Ashby and similar).
 */
async function handleAutofillFromResume(page, tempPdfPath) {
    try {
        let autofillInput = null;
        for (const frame of page.frames()) {
            const allFileInputs = frame.locator('input[type="file"]');
            const fileCount = await allFileInputs.count().catch(() => 0);
            for (let fi = 0; fi < fileCount; fi++) {
                const inp = allFileInputs.nth(fi);
                const isAutofill = await inp.evaluate(el => {
                    let node = el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
                    for (let d = 0; d < 8 && node; d++) {
                        const t = (node.innerText || node.textContent || '').toLowerCase();
                        if (t.includes('autofill') || t.includes('auto-fill') || t.includes('auto fill') || t.includes('upload resume') || t.includes('apply with resume') || t.includes('parse resume')) return true;
                        node = node.parentElement || (node.getRootNode && node.getRootNode().host) || null;
                    }
                    return false;
                }).catch(() => false);
                if (isAutofill) { autofillInput = inp; break; }
            }
            if (autofillInput) break;
        }

        if (autofillInput) {
            logToFile('✅ Found "Autofill from resume" input — uploading PDF...');
            await autofillInput.setInputFiles(tempPdfPath);
            await page.waitForTimeout(4000);
            logToFile('✅ Autofill from resume complete — waiting for fields to populate');
        } else {
            logToFile('No "Autofill from resume" feature found on this page');
        }
    } catch(e) {
        logToFile(`⚠️ Autofill from resume failed: ${e.message}`);
    }
}

/**
 * Check whether an element is a safe in-page UI trigger (not a page-navigation link
 * in a header/nav/footer that would navigate away from the application form).
 */
async function isSafeUploadTrigger(locator) {
    return await locator.evaluate((el) => {
        if (el.closest('header, nav, footer')) return false;
        if (el.tagName === 'A') {
            const href = (el.getAttribute('href') || '').trim();
            if (href && href !== '#' && !href.toLowerCase().startsWith('javascript:')) {
                return false;
            }
        }
        return true;
    }).catch(() => false);
}

/**
 * Fallback for JS dropzones and dynamic upload widgets (e.g. Form.io / SourceFlow,
 * Tilda Upwidget) that have no <input type="file"> in the DOM until a trigger button
 * is clicked, opening a native filechooser.
 */
async function tryFileChooserResumeUpload(page, tempPdfPath) {
    const resumeRe = /(resume|cv|резюме)/i;
    for (const frame of page.frames()) {
        const candidates = frame.locator(
            'a.browse, .fileSelector a, .fileSelector button, [class*="dropzone"] button, [class*="dropzone"] a, [class*="dropzone"] [role="button"], .t-upwidget-container__button, [class*="upwidget"] button, [class*="upwidget"] [class*="button"]'
        );
        const count = await candidates.count().catch(() => 0);
        for (let i = 0; i < count; i++) {
            const trigger = candidates.nth(i);
            if (!(await trigger.isVisible().catch(() => false))) continue;
            if (!(await isSafeUploadTrigger(trigger))) continue;

            const isResumeContext = await trigger.evaluate((el, patternSrc) => {
                const re = new RegExp(patternSrc, 'i');
                let node = el;
                for (let d = 0; d < 6 && node && node.tagName !== 'BODY'; d++) {
                    const cls = (node.className && typeof node.className === 'string') ? node.className : '';
                    const aria = node.getAttribute ? (node.getAttribute('aria-label') || '') : '';
                    const dataName = node.getAttribute
                        ? (node.getAttribute('data-tilda-name') || node.getAttribute('data-field-name') || node.getAttribute('data-label') || '')
                        : '';
                    const txt = (node.innerText || '').trim();
                    if (re.test(cls) || re.test(aria) || re.test(dataName) || (txt.length < 300 && re.test(txt))) {
                        return true;
                    }
                    if (node.tagName === 'FORM') break;
                    node = node.parentElement;
                }
                return false;
            }, resumeRe.source).catch(() => false);

            if (!isResumeContext) continue;

            try {
                const chooserPromise = page.waitForEvent('filechooser', { timeout: 3000 });
                await trigger.click({ timeout: 2000 });
                const fileChooser = await chooserPromise;
                await fileChooser.setFiles(tempPdfPath);
                await page.waitForTimeout(2000);
                logToFile('✅ PDF resume uploaded via filechooser (JS dropzone / upload widget)');
                return true;
            } catch (_) {
                // Click did not open a filechooser; try next candidate
            }
        }
    }
    return false;
}

/**
 * Auto-upload PDF resume to the resume/CV file input.
 */
async function handleResumeUpload(page, tempPdfPath) {
    try {
        logToFile('Attempting to auto-upload PDF resume...');

        // Try to click in-page "Attach" or "Upload" buttons to reveal a hidden file input,
        // skipping navigation links (e.g. <a href="/candidates/upload-your-resume">Upload Resume</a>)
        // that would navigate away from the job application page.
        for (const frame of page.frames()) {
            const attachBtns = frame.locator('a, button, [role="button"]').filter({ hasText: /(attach|upload|choose).*resume/i });
            const count = await attachBtns.count().catch(() => 0);
            for (let i = 0; i < count; i++) {
                const btn = attachBtns.nth(i);
                if (await btn.isVisible().catch(() => false) && await isSafeUploadTrigger(btn)) {
                    await btn.click({ force: true, timeout: 1000 }).catch(() => {});
                    await page.waitForTimeout(500);
                }
            }
        }

        const resumeInput = await findLabelledFileInput(page, ['resume', 'cv', 'резюме'], { visibleOnly: true });
        if (resumeInput) {
            await resumeInput.locator.setInputFiles(tempPdfPath);
            await page.waitForTimeout(2000);
            logToFile('✅ PDF resume uploaded to labelled resume input');
            return true;
        }

        // Fallback: JS-created detached file inputs (e.g. Form.io / SourceFlow dropzone "browse")
        if (await tryFileChooserResumeUpload(page, tempPdfPath)) {
            return true;
        }

        logToFile('⚠️ No labelled resume/CV input found on this page. Skipping auto-upload.');
        return false;
    } catch (e) {
        logToFile(`⚠️ PDF resume upload failed: ${e.message}`);
        return false;
    }
}

/**
 * Check whether a visible labelled resume file input currently has a file attached
 * (either directly in el.files or reflected by the filename in the enclosing form/container
 * for AJAX uploaders that clear input.value after XHR upload).
 */
async function isResumeInputAttached(page, tempPdfPath) {
    const resumeInput = await findLabelledFileInput(page, ['resume', 'cv', 'резюме'], { visibleOnly: true });
    if (!resumeInput) return true;
    const fileName = tempPdfPath ? path.basename(tempPdfPath).toLowerCase() : '';
    return await resumeInput.locator.evaluate((el, expectedName) => {
        if (el.files && el.files.length > 0) return true;
        const upwidget = el.closest && el.closest('.t-upwidget-container, .t-upwidget');
        if (upwidget) {
            const hiddenVal = Array.from(upwidget.querySelectorAll('input[type="hidden"]'))
                .some((h) => (h.value || '').trim().length > 0);
            if (hiddenVal) return true;
        }
        if (expectedName) {
            const scope = el.closest('form') || el.parentElement || document.body;
            const text = (scope && (scope.innerText || scope.textContent) || '').toLowerCase();
            if (text.includes(expectedName)) return true;
        }
        return false;
    }, fileName).catch(() => false);
}

/**
 * Handle cover letter — either paste into textarea or generate & upload PDF.
 * @returns {string|null} Path to temp cover letter PDF (for cleanup), or null.
 */
async function handleCoverLetter(page, cvText, profileText, apiKey, modelName, provider = 'gemini', agyModel = null) {
    let coverLetterTempPdf = null;
    try {
        if (provider !== 'agy' && !apiKey) {
            logToFile('⚠️ Skipping Cover Letter generation (no API key for non-agy provider)');
            return null;
        }
        const generateCoverLetter = async (jobDesc, maxLength) => {
            if (provider === 'agy') {
                return await generateCoverLetterWithAgy(cvText, jobDesc, profileText, agyModel, maxLength);
            }
            return await generateCoverLetterText(cvText, jobDesc, profileText, apiKey, modelName, maxLength);
        };

        let jobDescText = await page.evaluate(() => document.body.innerText.slice(0, 4000)).catch(() => '');
        
        const currentUrl = page.url();
        // Match both UUIDs (Lever/Ashby) and slugs (Hostaway) like "senior-backend-engineer-100-remote"
        const hashMatch = currentUrl.match(/([a-zA-Z0-9-]{10,})\/([^\/]+)\/?$/);
        if (hashMatch) {
            const jobUrl = currentUrl.replace(new RegExp(`/${hashMatch[2]}/?$`), '');
            try {
                logToFile(`Fetching job description from: ${jobUrl}`);
                const context = page.context();
                const newPage = await context.newPage();
                await newPage.goto(jobUrl, { waitUntil: 'domcontentloaded', timeout: 10000 });
                const fullText = await newPage.evaluate(() => document.body.innerText).catch(() => '');
                if (fullText.length > 500) {
                    jobDescText = fullText.slice(0, 4000);
                    logToFile('✅ Extracted job description from main job page');
                }
                await newPage.close();
            } catch (e) {
                logToFile(`⚠️ Failed to fetch main job page: ${e.message}`);
            }
        }

        let clTextArea = await findCoverLetterTextArea(page);
        let clFileInput = null;
        
        if (!clTextArea) {
            clFileInput = await findLabelledFileInput(page, ['cover letter', 'cover_letter', 'coverletter', 'motivation letter', 'motivation']);
        }
        
        if (!clTextArea && !clFileInput) {
            logToFile('No cover letter field detected initially. Waiting 4s for ATS resume parsing to finish...');
            await page.waitForTimeout(4000);
            clTextArea = await findCoverLetterTextArea(page);
            if (!clTextArea) {
                clFileInput = await findLabelledFileInput(page, ['cover letter', 'cover_letter', 'coverletter', 'motivation letter', 'motivation']);
            }
        }

        if (clTextArea) {
            logToFile(`Cover letter TEXT field detected (maxLength: ${clTextArea.maxLength || 'none'}) — generating text...`);
            const clText = await generateCoverLetter(jobDescText, clTextArea.maxLength);
            
            // Save a copy for the user to review
            const workspacePath = path.join(__dirname, '..', 'workspace');
            if (!fs.existsSync(workspacePath)) {
                fs.mkdirSync(workspacePath, { recursive: true });
            }
            fs.writeFileSync(path.join(workspacePath, 'last_cover_letter.txt'), clText, 'utf8');
            
            await clTextArea.locator.fill(clText);
            await page.waitForTimeout(1000);
            logToFile('✅ Cover letter text pasted into text area');
        } else if (clFileInput) {
            logToFile('Cover letter FILE input detected — generating cover letter PDF...');
            const clText = await generateCoverLetter(jobDescText);
            
            // Save a copy for the user to review
            const workspacePath = path.join(__dirname, '..', 'workspace');
            if (!fs.existsSync(workspacePath)) {
                fs.mkdirSync(workspacePath, { recursive: true });
            }
            fs.writeFileSync(path.join(workspacePath, 'last_cover_letter.txt'), clText, 'utf8');
            
            const nameMatch = cvText.match(/==\s*PERSONAL INFO\s*==[\s\S]*?Full Name:\s*(.+)/i);
            const candidateName = nameMatch ? nameMatch[1].trim() : '';
            coverLetterTempPdf = await generateCoverLetterPdf(clText, candidateName);
            await clFileInput.locator.setInputFiles(coverLetterTempPdf);
            await page.waitForTimeout(2000);
            logToFile('✅ Cover letter PDF uploaded');
        } else {
            logToFile('No cover letter field detected on this page');
        }
    } catch (e) {
        logToFile(`⚠️ Cover letter handling failed: ${e.message}`);
    }
    return coverLetterTempPdf;
}

module.exports = {
    isFileInputContainerVisible,
    isResumeInputAttached,
    findLabelledFileInput,
    findCoverLetterTextArea,
    generateCoverLetterPdf,
    handleAutofillFromResume,
    handleResumeUpload,
    handleCoverLetter
};

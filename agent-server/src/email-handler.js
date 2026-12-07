const fs = require('fs');
const path = require('path');
const { logToFile } = require('./logger');
const { askGemini } = require('./gemini');
const { askAgy } = require('./agy');
const { askLocalLLM } = require('./local-llm');

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const POSITIVE_LOCAL_RE = /(career|job|hir|recruit|talent|hr|apply|contract|team|founder|cto|eng|people|work|hello|join)/i;
const NEGATIVE_LOCAL_RE = /(privacy|legal|dmca|support|billing|press|media|security|abuse|noreply|no-reply|donotreply|webmaster|postmaster|accessibility)/i;
const POSITIVE_CONTEXT_RE = /(apply|application|resume|cv|send|email|interested|intro|introduction|brief|cover|role|position|opportunity|candidate|hiring|contract)/i;
const IGNORED_EXTENSIONS_RE = /\.(png|jpg|jpeg|gif|svg|webp|css|js)$/i;

/**
 * Parse a mailto: href into { email, subject, body }.
 */
function parseMailtoHref(href) {
    if (!href || typeof href !== 'string') return null;
    const trimmed = href.trim();
    if (!/^mailto:/i.test(trimmed)) return null;

    const withoutScheme = trimmed.slice('mailto:'.length);
    const [rawAddrPart, queryPart = ''] = withoutScheme.split('?');
    const firstAddr = decodeURIComponent(rawAddrPart.split(',')[0] || '').trim().toLowerCase();
    if (!firstAddr || !firstAddr.includes('@')) return null;

    const params = new URLSearchParams(queryPart);
    return {
        email: firstAddr,
        subject: params.get('subject') ? params.get('subject').trim() : null,
        body: params.get('body') ? params.get('body').trim() : null
    };
}

/**
 * Score and pick the most likely job-application recipient email from candidates.
 * @param {Array<{ email: string, fromMailto?: boolean, subject?: string|null, body?: string|null, context?: string }>} candidates
 */
function pickBestApplicationEmail(candidates) {
    if (!Array.isArray(candidates) || candidates.length === 0) return null;

    const merged = new Map();
    for (const c of candidates) {
        if (!c || !c.email) continue;
        const email = c.email.trim().toLowerCase();
        if (!email || IGNORED_EXTENSIONS_RE.test(email) || email.endsWith('@example.com')) continue;

        const existing = merged.get(email) || {
            email,
            fromMailto: false,
            subject: null,
            body: null,
            contexts: []
        };
        if (c.fromMailto) existing.fromMailto = true;
        if (c.subject && !existing.subject) existing.subject = c.subject;
        if (c.body && !existing.body) existing.body = c.body;
        if (c.context) existing.contexts.push(c.context);
        merged.set(email, existing);
    }

    let best = null;
    let bestScore = -Infinity;

    for (const item of merged.values()) {
        const localPart = item.email.split('@')[0] || '';
        const combinedContext = item.contexts.join(' ');
        let score = 0;

        if (item.fromMailto) score += 5;
        if (POSITIVE_LOCAL_RE.test(localPart)) score += 4;
        if (POSITIVE_CONTEXT_RE.test(combinedContext)) score += 4;
        if (NEGATIVE_LOCAL_RE.test(localPart)) score -= 8;

        if (score > bestScore) {
            bestScore = score;
            best = { ...item, score };
        }
    }

    if (!best || best.score < 0) return null;
    return best;
}

/**
 * Extract plain-text emails + surrounding context from a block of text.
 */
function extractEmailsFromText(text) {
    if (!text || typeof text !== 'string') return [];
    const results = [];
    let match;
    const re = new RegExp(EMAIL_REGEX.source, 'g');
    while ((match = re.exec(text)) !== null) {
        const email = match[0];
        const start = Math.max(0, match.index - 180);
        const end = Math.min(text.length, match.index + email.length + 180);
        results.push({
            email,
            fromMailto: false,
            context: text.slice(start, end)
        });
    }
    return results;
}

/**
 * Inspect the current page to detect whether it is an email-application job page
 * and gather the job description, page URL, and best recipient email.
 */
async function detectEmailApplication(page) {
    const pageUrl = page.url();
    const pageTitle = await page.title().catch(() => '');

    const rawCandidates = [];
    let totalFormInputs = 0;
    let hasApplyActionButton = false;
    let jobText = '';

    for (const frame of page.frames()) {
        const frameData = await frame.evaluate(() => {
            const isVisible = (el) => {
                if (!el) return false;
                const rect = el.getBoundingClientRect();
                if (rect.width <= 0 || rect.height <= 0) return false;
                try {
                    const style = window.getComputedStyle(el);
                    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
                        return false;
                    }
                } catch (_) {}
                return true;
            };

            const isNonApplicationInput = (el) => {
                const type = (el.type || '').toLowerCase();
                if (['hidden', 'search', 'submit', 'button', 'reset', 'image'].includes(type)) return true;
                const meta = [
                    el.name, el.id, el.placeholder, el.getAttribute('aria-label'),
                    el.closest('header, nav, footer') ? 'nav-footer' : ''
                ].filter(Boolean).join(' ').toLowerCase();
                if (meta.includes('search') || meta.includes('newsletter') || meta.includes('subscribe') || meta.includes('nav-footer')) {
                    return true;
                }
                return false;
            };

            // Count meaningful visible application form inputs
            const inputs = Array.from(document.querySelectorAll('input, textarea, select'));
            let formInputCount = 0;
            for (const el of inputs) {
                if (!isVisible(el)) continue;
                if (isNonApplicationInput(el)) continue;
                formInputCount++;
            }

            // Also count file inputs (they are often visually hidden on ATS forms)
            const fileInputs = document.querySelectorAll('input[type="file"]').length;
            formInputCount += fileInputs;

            // Check for visible non-mailto "Apply" buttons/links that open an ATS form
            let hasApplyButton = false;
            const clickables = Array.from(document.querySelectorAll('a, button, [role="button"]'));
            for (const el of clickables) {
                if (!isVisible(el)) continue;
                const href = (el.getAttribute('href') || '').trim().toLowerCase();
                if (href.startsWith('mailto:')) continue;
                const text = (el.innerText || el.textContent || '').trim();
                if (/^(apply|apply now|apply for this (job|role|position)|start application|submit application)$/i.test(text)) {
                    hasApplyButton = true;
                    break;
                }
            }

            // Collect mailto links with context
            const mailtos = [];
            document.querySelectorAll('a[href^="mailto:" i]').forEach(a => {
                const href = a.getAttribute('href') || '';
                const container = a.closest('p, li, div, section') || a.parentElement;
                const context = container ? (container.innerText || container.textContent || '').slice(0, 400) : '';
                mailtos.push({ href, context });
            });

            const bodyText = (document.body && document.body.innerText) ? document.body.innerText : '';
            return { formInputCount, hasApplyButton, mailtos, bodyText };
        }).catch(() => null);

        if (!frameData) continue;

        totalFormInputs += frameData.formInputCount;
        if (frameData.hasApplyButton) hasApplyActionButton = true;

        if (frame === page.mainFrame() && frameData.bodyText) {
            jobText = frameData.bodyText.trim();
        } else if (!jobText && frameData.bodyText && frameData.bodyText.length > 200) {
            jobText = frameData.bodyText.trim();
        }

        for (const m of frameData.mailtos) {
            const parsed = parseMailtoHref(m.href);
            if (parsed) {
                rawCandidates.push({
                    email: parsed.email,
                    fromMailto: true,
                    subject: parsed.subject,
                    body: parsed.body,
                    context: m.context
                });
            }
        }

        for (const textEmail of extractEmailsFromText(frameData.bodyText)) {
            rawCandidates.push(textEmail);
        }
    }

    const best = pickBestApplicationEmail(rawCandidates);
    const hasFormInputs = totalFormInputs > 0;
    const isEmailOnlyApplication = Boolean(best && !hasFormInputs && !hasApplyActionButton);

    return {
        isEmailOnlyApplication,
        hasFormInputs,
        formInputCount: totalFormInputs,
        hasApplyButton: hasApplyActionButton,
        primaryEmail: best ? best.email : null,
        mailtoSubject: best ? best.subject : null,
        mailtoBody: best ? best.body : null,
        jobText: jobText.slice(0, 6000),
        pageTitle,
        pageUrl
    };
}

/**
 * Build the AI prompt for generating an email application draft.
 */
function buildEmailPrompt({ cvText, profileText, jobText, pageTitle, pageUrl, recipientEmail, mailtoSubject }) {
    return `You are a career coach helping a candidate apply for a job by email.
Analyze the job description, the candidate's CV, and the candidate's preferences, then compose a concise, tailored application email.

Job Page Title: ${pageTitle || 'Unknown'}
Job Page URL: ${pageUrl || 'Unknown'}
Detected Recipient Email: ${recipientEmail || 'Unknown'}
Pre-filled Mailto Subject (if any): ${mailtoSubject || 'None'}

Job Description:
${jobText || 'Not provided'}

Candidate CV:
${cvText}

Candidate Preferences / Profile Notes:
${profileText || 'None'}

Instructions:
1. "to": Use the detected recipient email (or find the application email in the job description if not detected).
2. "subject":
   - If the job description or mailto link specifies an exact subject line format, follow it strictly.
   - Otherwise, write a clear, professional subject that names the specific role (and level, if the posting lists multiple levels like Senior/Staff/Principal — pick the one best matching the candidate's CV) plus the candidate's full name. Example: "Application: Senior Software Engineer (Contract) — Jane Doe".
3. "body":
   - Write a crisp, natural, high-signal brief introduction (2-3 short paragraphs, ~120-220 words). Avoid generic fluff.
   - Directly address what the job posting asks applicants to include in their email/brief (e.g., relevant stack/experience, what the candidate is looking for in this role, contract/remote readiness, availability).
   - Incorporate relevant preferences from Candidate Preferences / Profile Notes when appropriate.
   - Briefly note that the resume is attached.
   - Include the job posting link (${pageUrl}) cleanly (for example, as a reference line like "Job posting: ${pageUrl}" at the end) so the recipient knows which listing this application refers to.
   - Use the candidate's actual name from the CV — NEVER use placeholders like [Your Name] or [Company].
   - Use plain text with standard newline characters (\\n) between paragraphs. No markdown formatting (no **bold**, no bullet markdown symbols unless simple dashes).

Return STRICTLY a valid JSON object with this exact shape:
{
  "to": "recipient@company.com",
  "subject": "Subject line here",
  "body": "Plain text email body here"
}`;
}

/**
 * Ensure the generated email body includes the job posting URL if available.
 */
function ensureJobUrlInBody(body, pageUrl) {
    const cleanBody = (body || '').trim();
    if (!pageUrl || !/^https?:\/\//i.test(pageUrl)) return cleanBody;
    if (cleanBody.includes(pageUrl)) return cleanBody;
    return `${cleanBody}\n\nJob posting: ${pageUrl}`;
}

/**
 * Generate the email draft JSON ({ to, subject, body }) using the configured AI provider.
 */
async function generateEmailDraft({
    cvText,
    profileText,
    jobText,
    pageTitle,
    pageUrl,
    recipientEmail,
    mailtoSubject,
    provider = 'gemini',
    apiKey,
    modelName,
    agyModel,
    localModelPath
}) {
    const prompt = buildEmailPrompt({
        cvText,
        profileText,
        jobText,
        pageTitle,
        pageUrl,
        recipientEmail,
        mailtoSubject
    });

    let raw;
    if (provider === 'agy') {
        raw = await askAgy(prompt, agyModel);
    } else if (provider === 'local') {
        raw = await askLocalLLM(prompt, localModelPath);
    } else {
        raw = await askGemini(prompt, apiKey, modelName);
    }

    const to = (raw && typeof raw.to === 'string' && raw.to.trim()) ? raw.to.trim() : (recipientEmail || '');
    const subject = (raw && typeof raw.subject === 'string' && raw.subject.trim())
        ? raw.subject.trim()
        : (mailtoSubject || `Application: ${pageTitle || 'Software Engineer'}`);
    const body = ensureJobUrlInBody((raw && typeof raw.body === 'string') ? raw.body : '', pageUrl);

    if (!body) {
        throw new Error('AI returned an empty email body.');
    }

    // Save a copy to workspace/last_cover_letter.txt so the user can inspect it from the popup
    try {
        const workspacePath = path.join(__dirname, '..', 'workspace');
        if (!fs.existsSync(workspacePath)) {
            fs.mkdirSync(workspacePath, { recursive: true });
        }
        const previewText = `To: ${to}\nSubject: ${subject}\n\n${body}\n`;
        fs.writeFileSync(path.join(workspacePath, 'last_cover_letter.txt'), previewText, 'utf8');
    } catch (e) {
        logToFile(`⚠️ Could not save last email draft preview: ${e.message}`);
    }

    return { to, subject, body };
}

/**
 * Open Gmail in a new tab of the user's connected Chrome browser, fill a draft
 * (To, Subject, Body), and attach the PDF resume without sending.
 */
async function openGmailDraft(context, { to, subject, body, attachmentPath }) {
    logToFile(`📧 Opening Gmail Compose draft for ${to || '(no recipient)'}...`);
    const gmailPage = await context.newPage();

    await gmailPage.goto('https://mail.google.com/mail/u/0/#inbox?compose=new', {
        waitUntil: 'domcontentloaded',
        timeout: 30000
    });

    // Give Gmail SPA a moment to settle or redirect to login
    await gmailPage.waitForTimeout(2000);

    if (gmailPage.url().includes('accounts.google.com')) {
        await gmailPage.bringToFront().catch(() => {});
        throw new Error('Gmail is not signed in inside the dedicated Chrome profile. Please sign in to Gmail in the opened tab and try again.');
    }

    const subjectLocator = gmailPage.locator('input[name="subjectbox"]').last();

    // Wait for compose modal; if ?compose=new didn't trigger it, click the Compose button
    let composeReady = await subjectLocator.isVisible().catch(() => false);
    if (!composeReady) {
        try {
            await subjectLocator.waitFor({ state: 'visible', timeout: 8000 });
            composeReady = true;
        } catch (_) {
            const composeBtn = gmailPage.locator('div[gh="cm"], [role="button"][gh="cm"]').first();
            if (await composeBtn.count().catch(() => 0) > 0) {
                logToFile('Compose dialog did not auto-open — clicking Compose button...');
                await composeBtn.click({ timeout: 5000 }).catch(() => {});
                await subjectLocator.waitFor({ state: 'visible', timeout: 15000 });
                composeReady = true;
            }
        }
    }

    if (!composeReady) {
        throw new Error('Could not open Gmail Compose dialog. Make sure Gmail loaded properly.');
    }

    // Scope interactions to the active compose dialog containing subjectbox
    const composeDialog = gmailPage.locator('div[role="dialog"]').filter({ has: gmailPage.locator('input[name="subjectbox"]') }).last();
    const scope = (await composeDialog.count().catch(() => 0) > 0) ? composeDialog : gmailPage;

    // 1. Fill "To" field
    if (to) {
        const toSelectors = [
            'input[aria-label*="To recipients" i]',
            'input[aria-label*="Получатели" i]',
            'input[peoplekit-id]',
            'input[aria-label^="To" i]',
            'input[aria-label^="Кому" i]',
            'textarea[name="to"]',
            'input[role="combobox"]'
        ];
        let toFilled = false;
        for (const sel of toSelectors) {
            const loc = scope.locator(sel).first();
            if (await loc.isVisible().catch(() => false)) {
                await loc.click({ timeout: 2000 }).catch(() => {});
                await loc.fill(to, { timeout: 3000 });
                await gmailPage.keyboard.press('Enter');
                await gmailPage.waitForTimeout(300);
                toFilled = true;
                logToFile(`✅ Filled Gmail "To": ${to}`);
                break;
            }
        }
        if (!toFilled) {
            logToFile('⚠️ Could not locate Gmail "To" input automatically.');
        }
    }

    // 2. Fill "Subject" field
    if (subject) {
        const subjInput = scope.locator('input[name="subjectbox"]').last();
        await subjInput.click({ timeout: 2000 }).catch(() => {});
        await subjInput.fill(subject, { timeout: 3000 });
        logToFile(`✅ Filled Gmail "Subject": ${subject}`);
    }

    // 3. Fill "Body" field
    if (body) {
        const bodySelectors = [
            'div[role="textbox"][aria-label*="Message Body" i]',
            'div[role="textbox"][aria-label*="Текст письма" i]',
            'div[role="textbox"][g_editable="true"]',
            'div[contenteditable="true"][role="textbox"]'
        ];
        let bodyFilled = false;
        for (const sel of bodySelectors) {
            const loc = scope.locator(sel).last();
            if (await loc.isVisible().catch(() => false)) {
                await loc.click({ timeout: 2000 }).catch(() => {});
                await loc.evaluate((el, text) => {
                    el.focus();
                    el.innerText = text;
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                }, body);
                bodyFilled = true;
                logToFile('✅ Filled Gmail message body');
                break;
            }
        }
        if (!bodyFilled) {
            logToFile('⚠️ Could not locate Gmail message body textbox.');
        }
    }

    // 4. Attach PDF resume
    let attached = false;
    if (attachmentPath && fs.existsSync(attachmentPath)) {
        const attachBtnSelectors = [
            '[command="Files"]',
            '[aria-label*="Attach files" i]',
            '[aria-label*="Прикрепить файлы" i]',
            '[data-tooltip*="Attach files" i]',
            '[data-tooltip*="Прикрепить файлы" i]'
        ];

        for (const sel of attachBtnSelectors) {
            const btn = scope.locator(sel).first();
            if (await btn.isVisible().catch(() => false)) {
                try {
                    const [fileChooser] = await Promise.all([
                        gmailPage.waitForEvent('filechooser', { timeout: 5000 }),
                        btn.click({ timeout: 3000 })
                    ]);
                    await fileChooser.setFiles(attachmentPath);
                    attached = true;
                    logToFile(`✅ Attached resume via filechooser: ${path.basename(attachmentPath)}`);
                    break;
                } catch (e) {
                    logToFile(`⚠️ Filechooser via ${sel} failed: ${e.message}`);
                }
            }
        }

        // Fallback: direct hidden <input type="file">
        if (!attached) {
            const fileInput = gmailPage.locator('input[type="file"][name="Filedata"], input[type="file"]').last();
            if (await fileInput.count().catch(() => 0) > 0) {
                try {
                    await fileInput.setInputFiles(attachmentPath);
                    attached = true;
                    logToFile(`✅ Attached resume via hidden file input: ${path.basename(attachmentPath)}`);
                } catch (e) {
                    logToFile(`⚠️ Direct file input attachment failed: ${e.message}`);
                }
            }
        }

        if (attached) {
            // Wait briefly for Gmail to upload the PDF and auto-save the draft
            await gmailPage.waitForTimeout(2500);
        } else {
            logToFile('⚠️ Could not attach resume PDF automatically.');
        }
    } else {
        logToFile('ℹ️ No PDF resume provided to attach.');
    }

    await gmailPage.bringToFront().catch(() => {});

    return {
        to,
        subject,
        attached,
        attachmentName: attached && attachmentPath ? path.basename(attachmentPath) : null
    };
}

module.exports = {
    parseMailtoHref,
    pickBestApplicationEmail,
    extractEmailsFromText,
    detectEmailApplication,
    buildEmailPrompt,
    ensureJobUrlInBody,
    generateEmailDraft,
    openGmailDraft
};

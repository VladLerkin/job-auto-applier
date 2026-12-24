const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const path = require('path');
const os = require('os');
const fs = require('fs');

const { logToFile } = require('./logger');
const { connectToBrowser, startDedicatedBrowser } = require('./browser');
const { handleAutofillFromResume, handleResumeUpload, handleCoverLetter } = require('./file-handlers');
const { fillForm } = require('./form-filler');
const { detectEmailApplication, generateEmailDraft, openGmailDraft } = require('./email-handler');
const { runAutoApply, waitForPageReady } = require('./auto-apply');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

// ── Global Process Error Guards ─────────────────────────────────────────────
// Prevent stray async protocol errors (e.g. Playwright CDP dialog races) from
// silently crashing the server, and ensure all errors are recorded in agent.log.
process.on('unhandledRejection', (reason) => {
    const detail = reason instanceof Error ? (reason.stack || reason.message) : String(reason);
    logToFile(`⚠️ Unhandled Promise Rejection (server kept alive): ${detail}`);
});

process.on('uncaughtException', (err) => {
    const detail = err instanceof Error ? (err.stack || err.message) : String(err);
    logToFile(`❌ Uncaught Exception: ${detail}`);
});

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// ── Inactivity Timeout Logic ────────────────────────────────────────────────
let inactivityTimer;
const TIMEOUT_MINUTES = parseInt(process.env.INACTIVITY_TIMEOUT_MINUTES) || 120;
const TIMEOUT_MS = TIMEOUT_MINUTES * 60 * 1000;

function resetInactivityTimer() {
    clearTimeout(inactivityTimer);
    inactivityTimer = setTimeout(() => {
        logToFile(`[Auto-Shutdown] No activity for ${TIMEOUT_MINUTES} minutes. Shutting down agent server...`);
        process.exit(0);
    }, TIMEOUT_MS);
}

// Start timer on launch
resetInactivityTimer();

// ── Cancellation flag & State ───────────────────────────────────────────────
let isCancelled = false;
let isFilling = false;
const MAX_STEPS = parseInt(process.env.MAX_STEPS) || 10;
let currentStep = 0;
let totalSteps = MAX_STEPS;

app.get('/health', (req, res) => {
    res.json({ ok: true, isFilling, currentStep, totalSteps });
});

app.get('/fill-status', (req, res) => {
    res.json({ isFilling, currentStep, totalSteps });
});

app.post('/stop', (req, res) => {
    isCancelled = true;
    logToFile('🛑 Received stop request from UI');
    res.json({ success: true, message: 'Agent stopping...' });
});

// ── View Cover Letter endpoint ──────────────────────────────────────────────
app.get('/cover-letter', (req, res) => {
    const workspacePath = path.join(__dirname, '..', 'workspace', 'last_cover_letter.txt');
    if (fs.existsSync(workspacePath)) {
        res.sendFile(workspacePath);
    } else {
        res.status(404).send('No cover letter has been generated yet.');
    }
});

// ── Shared helpers for /fill and /draft-email ───────────────────────────────
function resolveTargetPage(browser, tabUrl) {
    const contexts = browser.contexts();
    const pages = contexts[0].pages();

    let page;
    if (tabUrl) {
        const baseTabUrl = tabUrl.split('?')[0].split('#')[0];
        page = pages.find(p => {
            const pUrl = p.url().split('?')[0].split('#')[0];
            return pUrl === baseTabUrl || p.url() === tabUrl;
        });
    }

    if (!page) {
        page = pages.find(p => p.url().includes('jobs.') || p.url().includes('smartrecruiters.com') || p.url().includes('linkedin.com/jobs') || p.url().includes('icims.com/jobs') || p.url().includes('greenhouse.io') || p.url().includes('lever.co') || p.url().includes('workday.com') || p.url().includes('hana.ondemand.com/easyapply'));
    }

    if (!page) page = pages[0];
    return page;
}

function saveTempPdf(cvPdfBase64, cvPdfName) {
    if (!cvPdfBase64) return null;
    const tempPdfPath = path.join(os.tmpdir(), cvPdfName || 'resume.pdf');
    fs.writeFileSync(tempPdfPath, Buffer.from(cvPdfBase64, 'base64'));
    logToFile(`PDF saved to temp: ${tempPdfPath}`);
    return tempPdfPath;
}

// ── Main /fill endpoint ─────────────────────────────────────────────────────
app.post('/fill', async (req, res) => {
    if (isFilling) {
        return res.status(400).json({ error: 'Agent is already filling a form.' });
    }

    isCancelled = false;
    isFilling = true;
    currentStep = 0;
    resetInactivityTimer();
    
    let { cvText, apiKey, modelName, profileText, tabUrl, cvPdfBase64, cvPdfName, provider, localModelPath, agyModel } = req.body;
    provider = provider || 'gemini';
    
    if (!cvText) {
        isFilling = false;
        return res.status(400).json({ error: 'Missing cvText' });
    }
    if (provider === 'gemini' && !apiKey) {
        isFilling = false;
        return res.status(400).json({ error: 'Missing apiKey' });
    }
    if (provider === 'local' && !localModelPath) {
        isFilling = false;
        return res.status(400).json({ error: 'Missing localModelPath' });
    }

    if (provider === 'local' && localModelPath && !path.isAbsolute(localModelPath)) {
        localModelPath = path.resolve(__dirname, '..', 'models', path.basename(localModelPath));
    }

    let browser;
    let coverLetterTempPdf = null;

    try {
        // Save PDF to a temp file if provided
        const tempPdfPath = saveTempPdf(cvPdfBase64, cvPdfName);

        console.log(`Connecting to Chrome on port 9222...`);
        try {
            browser = await connectToBrowser();
        } catch (e) {
            return res.status(500).json({ error: 'Could not connect to Chrome. Is it running with --remote-debugging-port=9222?' });
        }

        const page = resolveTargetPage(browser, tabUrl);
        console.log(`Working on tab: ${page.url()}`);

        // ── Check if this is an email-only job application page ─────────────
        const emailCheck = await detectEmailApplication(page);
        if (emailCheck.isEmailOnlyApplication) {
            logToFile(`📧 Email-only job application detected (recipient: ${emailCheck.primaryEmail}). Drafting Gmail message...`);
            const draft = await generateEmailDraft({
                cvText,
                profileText,
                jobText: emailCheck.jobText,
                pageTitle: emailCheck.pageTitle,
                pageUrl: emailCheck.pageUrl,
                recipientEmail: emailCheck.primaryEmail,
                mailtoSubject: emailCheck.mailtoSubject,
                provider,
                apiKey,
                modelName,
                agyModel,
                localModelPath
            });
            const gmailResult = await openGmailDraft(page.context(), {
                to: draft.to,
                subject: draft.subject,
                body: draft.body,
                attachmentPath: tempPdfPath
            });
            return res.json({
                success: true,
                mode: 'email',
                readyForReview: true,
                message: `Email draft created in Gmail for ${gmailResult.to || 'recipient'}${gmailResult.attached ? ` with ${gmailResult.attachmentName} attached` : ''}.`,
                emailDraft: gmailResult
            });
        }

        // ── STEP 0: Autofill from resume (Ashby and similar) ────────────────
        if (tempPdfPath) {
            await handleAutofillFromResume(page, tempPdfPath);
        }

        // ── Auto-upload PDF resume ──────────────────────────────────────────
        if (tempPdfPath) {
            await handleResumeUpload(page, tempPdfPath);
        }

        // ── Handle Cover Letter ─────────────────────────────────────────────
        coverLetterTempPdf = await handleCoverLetter(page, cvText, profileText, apiKey, modelName, provider, agyModel);

        // ── Main form-filling loop ──────────────────────────────────────────
        const result = await fillForm(page, {
            cvText,
            apiKey,
            modelName,
            profileText,
            provider,
            localModelPath,
            agyModel,
            maxSteps: MAX_STEPS,
            isCancelledFn: () => isCancelled,
            onProgress: (step, total) => {
                currentStep = step;
                totalSteps = total;
            }
        });

        if (!result.success) {
            if (!res.headersSent) {
                res.json({ success: false, error: result.error });
            }
            return;
        }

        res.json({ 
            success: true, 
            readyForReview: true,
            message: result.message,
            json: JSON.stringify({ actions: result.allActions }, null, 2) 
        });

    } catch (error) {
        logToFile(`❌ Agent Error: ${error.stack || error.message}`);
        if (!res.headersSent) {
            res.status(500).json({ error: error.message });
        }
    } finally {
        if (browser) {
            // For connectOverCDP(), browser.close() disconnects the CDP WebSocket
            // without closing the user's Chrome browser. (browser.disconnect() does not exist in Playwright.)
            try { await browser.close(); } catch(e) { logToFile(`⚠️ Failed to disconnect CDP browser: ${e.message}`); }
        }
        // We DO NOT delete tempPdfPath or coverLetterTempPdf here.
        // The user's browser needs to access these files from disk when they manually click "Submit".
        // Deleting them prematurely causes the browser upload to fail with ERR_FILE_NOT_FOUND.
        isFilling = false;
    }
});

// ── Automated /apply endpoint (opens URL in Chrome + multi-pass fill + optional submit) ──
app.post('/apply', async (req, res) => {
    if (isFilling) {
        return res.status(409).json({ error: 'Agent is already filling another form.' });
    }

    const {
        url,
        cvText,
        profileText,
        cvPdfBase64,
        cvPdfName,
        apiKey,
        modelName,
        agyModel,
        autoSubmit = false,
        maxPasses = 2,
        jobId = null,
        jobTitle = null,
        company = null
    } = req.body || {};

    let { provider, localModelPath } = req.body || {};
    provider = provider || (apiKey ? 'gemini' : 'agy');

    if (!url || !/^https?:\/\//i.test(url)) {
        return res.status(400).json({ error: 'Missing or invalid url' });
    }
    if (!cvText) {
        return res.status(400).json({ error: 'Missing cvText' });
    }
    if (provider === 'gemini' && !apiKey) {
        return res.status(400).json({ error: 'Missing apiKey for gemini provider' });
    }
    if (provider === 'local' && !localModelPath) {
        return res.status(400).json({ error: 'Missing localModelPath for local provider' });
    }
    if (provider === 'local' && localModelPath && !path.isAbsolute(localModelPath)) {
        localModelPath = path.resolve(__dirname, '..', 'models', path.basename(localModelPath));
    }

    isCancelled = false;
    isFilling = true;
    currentStep = 0;
    resetInactivityTimer();

    let browser;
    try {
        const tempPdfPath = saveTempPdf(cvPdfBase64, cvPdfName);

        try {
            browser = await connectToBrowser();
        } catch (e) {
            return res.status(500).json({
                error: 'Could not connect to Chrome on port 9222. Start job-auto-applier browser first.'
            });
        }

        const contexts = browser.contexts();
        const context = contexts[0];
        if (!context) {
            return res.status(500).json({ error: 'No active Chrome browser context found.' });
        }

        logToFile(`🌐 /apply opening ${url}${company ? ` (${company} - ${jobTitle || ''})` : ''}`);
        const page = await context.newPage();
        await page.bringToFront().catch(() => {});
        try {
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        } catch (navErr) {
            logToFile(`⚠️ Navigation warning for ${url}: ${navErr.message}`);
        }
        await waitForPageReady(page, 2500);

        const applyResult = await runAutoApply(page, {
            cvText,
            apiKey,
            modelName,
            profileText,
            provider,
            localModelPath,
            agyModel,
            tempPdfPath,
            maxSteps: MAX_STEPS,
            maxPasses,
            autoSubmit: Boolean(autoSubmit),
            isCancelledFn: () => isCancelled,
            onProgress: (step, total) => {
                currentStep = step;
                totalSteps = total;
            }
        });

        // Auto-close the opened tab when the vacancy is closed/archived or location-restricted
        if (applyResult && (applyResult.status === 'closed' || applyResult.status === 'location_restricted')) {
            try {
                if (!page.isClosed()) {
                    await page.close();
                    logToFile(`🗂️ Closed tab automatically (status: ${applyResult.status})`);
                }
            } catch (closeErr) {
                logToFile(`⚠️ Failed to auto-close tab: ${closeErr.message}`);
            }
        }

        res.json({
            ...applyResult,
            jobId
        });
    } catch (error) {
        logToFile(`❌ /apply Error: ${error.stack || error.message}`);
        if (!res.headersSent) {
            res.status(500).json({ success: false, status: 'error', error: error.message });
        }
    } finally {
        if (browser) {
            try { await browser.close(); } catch (e) { logToFile(`⚠️ Failed to disconnect CDP browser: ${e.message}`); }
        }
        isFilling = false;
    }
});

// ── Dedicated /draft-email endpoint ─────────────────────────────────────────
app.post('/draft-email', async (req, res) => {
    if (isFilling) {
        return res.status(400).json({ error: 'Agent is already busy with another task.' });
    }

    isCancelled = false;
    isFilling = true;
    currentStep = 0;
    resetInactivityTimer();

    let { cvText, apiKey, modelName, profileText, tabUrl, cvPdfBase64, cvPdfName, provider, localModelPath, agyModel } = req.body;
    provider = provider || 'gemini';

    if (!cvText) {
        isFilling = false;
        return res.status(400).json({ error: 'Missing cvText' });
    }
    if (provider === 'gemini' && !apiKey) {
        isFilling = false;
        return res.status(400).json({ error: 'Missing apiKey' });
    }
    if (provider === 'local' && !localModelPath) {
        isFilling = false;
        return res.status(400).json({ error: 'Missing localModelPath' });
    }

    if (provider === 'local' && localModelPath && !path.isAbsolute(localModelPath)) {
        localModelPath = path.resolve(__dirname, '..', 'models', path.basename(localModelPath));
    }

    let browser;

    try {
        const tempPdfPath = saveTempPdf(cvPdfBase64, cvPdfName);

        try {
            browser = await connectToBrowser();
        } catch (e) {
            return res.status(500).json({ error: 'Could not connect to Chrome. Is it running with --remote-debugging-port=9222?' });
        }

        const page = resolveTargetPage(browser, tabUrl);
        logToFile(`📧 Manual /draft-email requested for tab: ${page.url()}`);

        const emailCheck = await detectEmailApplication(page);
        const draft = await generateEmailDraft({
            cvText,
            profileText,
            jobText: emailCheck.jobText,
            pageTitle: emailCheck.pageTitle,
            pageUrl: emailCheck.pageUrl,
            recipientEmail: emailCheck.primaryEmail,
            mailtoSubject: emailCheck.mailtoSubject,
            provider,
            apiKey,
            modelName,
            agyModel,
            localModelPath
        });

        const gmailResult = await openGmailDraft(page.context(), {
            to: draft.to,
            subject: draft.subject,
            body: draft.body,
            attachmentPath: tempPdfPath
        });

        res.json({
            success: true,
            mode: 'email',
            readyForReview: true,
            message: `Email draft created in Gmail for ${gmailResult.to || 'recipient'}${gmailResult.attached ? ` with ${gmailResult.attachmentName} attached` : ''}.`,
            emailDraft: gmailResult
        });
    } catch (error) {
        logToFile(`❌ Draft Email Error: ${error.stack || error.message}`);
        if (!res.headersSent) {
            res.status(500).json({ error: error.message });
        }
    } finally {
        if (browser) {
            try { await browser.close(); } catch (e) { logToFile(`⚠️ Failed to disconnect CDP browser: ${e.message}`); }
        }
        isFilling = false;
    }
});

// ── Local LLM & Antigravity CLI Management Endpoints ────────────────────────
const { downloadModel, askLocalLLM } = require('./local-llm');
const { askAgy, askAgyText, listAgyModels } = require('./agy');
let currentDownload = null;

app.get('/agy-models', async (req, res) => {
    try {
        const models = await listAgyModels();
        res.json({ success: true, models });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/test-agy', async (req, res) => {
    const { agyModel } = req.body || {};
    try {
        const result = await askAgy('Respond strictly with this exact JSON: {"success": true}', agyModel);
        res.json({ success: true, result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/structure-cv', async (req, res) => {
    const { prompt, agyModel } = req.body || {};
    if (!prompt) return res.status(400).json({ error: 'Missing prompt' });
    try {
        const text = await askAgyText(prompt, agyModel);
        res.json({ success: true, text });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/download-model', async (req, res) => {
    const { url, filename } = req.body;
    if (!url || !filename) return res.status(400).json({ error: 'Missing url or filename' });
    
    const modelsDir = path.resolve(__dirname, '..', 'models');
    const destPath = path.resolve(modelsDir, path.basename(filename));

    if (path.dirname(destPath) !== modelsDir) {
        return res.status(400).json({ error: 'Invalid filename' });
    }
    
    if (!fs.existsSync(modelsDir)) {
        fs.mkdirSync(modelsDir, { recursive: true });
    }
    
    if (currentDownload && currentDownload.status === 'downloading') {
        return res.status(400).json({ error: 'A download is already in progress' });
    }

    currentDownload = { status: 'downloading', progress: 0, downloaded: 0, total: 0 };
    
    downloadModel(url, destPath, (progress, downloaded, total) => {
        currentDownload.progress = progress;
        currentDownload.downloaded = downloaded;
        currentDownload.total = total;
    }).then((filePath) => {
        currentDownload = { status: 'done', progress: 100, filePath };
    }).catch(err => {
        currentDownload = { status: 'error', error: err.message };
    });
    
    res.json({ success: true, message: 'Download started' });
});

app.get('/download-status', (req, res) => {
    res.json(currentDownload || { status: 'none' });
});

app.post('/test-model', async (req, res) => {
    let { localModelPath } = req.body;
    if (!localModelPath) return res.status(400).json({ error: 'Missing localModelPath' });
    
    if (!path.isAbsolute(localModelPath)) {
        localModelPath = path.resolve(__dirname, '..', 'models', path.basename(localModelPath));
    }

    try {
        const result = await askLocalLLM('Respond strictly with this exact JSON: {"success": true}', localModelPath);
        res.json({ success: true, result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── Start Server ────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, async () => {
    console.log(`✅ Agent Server running on http://localhost:${PORT}`);
    console.log(`⏹  Press Ctrl+C to stop the server.`);
    await startDedicatedBrowser();
});

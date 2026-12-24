const { logToFile } = require('./logger');
const { handleAutofillFromResume, handleResumeUpload, handleCoverLetter, isResumeInputAttached } = require('./file-handlers');
const { fillForm } = require('./form-filler');
const { detectEmailApplication, generateEmailDraft, openGmailDraft } = require('./email-handler');

const CAPTCHA_URL_PATTERNS = [
    /recaptcha/i,
    /hcaptcha/i,
    /challenges\.cloudflare\.com/i,
    /turnstile/i,
    /arkoselabs/i,
    /funcaptcha/i
];

const CONFIRMATION_TEXT_RE = /\b(thank you|application (has been )?(submitted|received)|successfully (submitted|applied)|we('ve| have) received your application|you('ve| have) applied)\b/i;

const CLOSED_VACANCY_PATTERNS = [
    /vacancy\s+(is\s+|was\s+|has\s+been\s+)?(already\s+)?(archived|closed|expired|no longer\s+(available|open|present|active))/i,
    /archived\s+vacancy/i,
    /(job|position|role|posting|opening|application)\s+(is\s+|was\s+|has\s+been\s+)?(already\s+)?(archived|closed|expired|filled|removed|no longer\s+(available|open|present|active|accepting))/i,
    /(?:not\s+(?:currently\s+|actively\s+)?|currently\s+not\s+|no\s+longer\s+)(?:accepting|taking)\s+applications/i,
    /applications\s+(?:are\s+)?(?:now\s+)?closed/i,
    /this\s+(job|position|role|vacancy)\s+(was\s+|is\s+|has\s+)?(already\s+)?(expired|closed|archived|been filled|been archived|been removed)/i,
    /already\s+archived/i,
    /sorry,?\s+we\s+couldn'?t\s+find\s+(that|this)\s+job/i,
    /the\s+job\s+you\s+are\s+looking\s+for\s+is\s+no\s+longer/i,
    /employer'?s\s+site\s+no\s+longer\s+shows\s+this\s+(job|vacancy|position|role)/i,
    /сайт\s+работодателя\s+перестал\s+показывать\s+эту\s+вакансию/i,
    /вакансия\s+(уже\s+)?(была\s+)?(в\s+архиве|архивирована|закрыта|удалена|недоступна|неактивна)/i
];

/**
 * Detect whether the opened job page indicates the vacancy is closed, archived, or expired.
 * Only skips if an actual resume file upload input is present (active application form).
 */
async function detectClosedJobPosting(page) {
    for (const frame of page.frames()) {
        try {
            const hasResumeUpload = await frame.evaluate(() => {
                const isHiddenStyle = (node) => {
                    if (!node || node.nodeType !== 1) return false;
                    if (node.hidden) return true;
                    const st = window.getComputedStyle(node);
                    return st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0;
                };
                return Array.from(document.querySelectorAll('input[type="file"]')).some(el => {
                    const container = el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
                    if (!container) return false;
                    let node = container;
                    while (node && node !== document.documentElement) {
                        if (isHiddenStyle(node)) return false;
                        node = node.parentElement || (node.getRootNode && node.getRootNode().host) || null;
                    }
                    const candidates = [el, el.closest && el.closest('label'), container, el.closest && el.closest('form')].filter(Boolean);
                    return candidates.some(c => {
                        const r = c.getBoundingClientRect();
                        return r.width > 0 && r.height > 0;
                    });
                });
            });
            if (hasResumeUpload) return { isClosed: false, reason: null };
        } catch (e) {}
    }

    for (const frame of page.frames()) {
        try {
            const text = await frame.evaluate(() => {
                const title = document.title || '';
                const body = (document.body?.innerText || '').slice(0, 6000);
                return `${title}\n${body}`;
            });
            for (const re of CLOSED_VACANCY_PATTERNS) {
                const m = text.match(re);
                if (m) {
                    return { isClosed: true, reason: m[0].replace(/\s+/g, ' ').trim() };
                }
            }
        } catch (e) {}
    }

    return { isClosed: false, reason: null };
}

/**
 * Check whether the current page already displays an application form
 * (file input or >= 3 visible text/select/textarea inputs).
 */
async function hasVisibleApplicationForm(page) {
    for (const frame of page.frames()) {
        try {
            const hasForm = await frame.evaluate(() => {
                const isHiddenStyle = (node) => {
                    if (!node || node.nodeType !== 1) return false;
                    if (node.hidden) return true;
                    const st = window.getComputedStyle(node);
                    return st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0;
                };
                const hasVisibleFileInput = Array.from(document.querySelectorAll('input[type="file"]')).some(el => {
                    const container = el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
                    if (!container) return false;
                    let node = container;
                    while (node && node !== document.documentElement) {
                        if (isHiddenStyle(node)) return false;
                        node = node.parentElement || (node.getRootNode && node.getRootNode().host) || null;
                    }
                    const candidates = [el, el.closest && el.closest('label'), container, el.closest && el.closest('form')].filter(Boolean);
                    return candidates.some(c => {
                        const r = c.getBoundingClientRect();
                        return r.width > 0 && r.height > 0;
                    });
                });
                if (hasVisibleFileInput) return true;
                const inputs = Array.from(document.querySelectorAll('input, textarea, select')).filter(el => {
                    const t = (el.type || '').toLowerCase();
                    if (t === 'hidden' || t === 'submit' || t === 'button' || t === 'search') return false;
                    let node = el;
                    while (node && node !== document.documentElement) {
                        if (isHiddenStyle(node)) return false;
                        node = node.parentElement;
                    }
                    const r = el.getBoundingClientRect();
                    return r.width > 0 && r.height > 0;
                });
                // A login/signup gate (has visible password field and no file upload) is NOT an application form
                const hasVisiblePassword = inputs.some(el => (el.type || '').toLowerCase() === 'password');
                if (hasVisiblePassword) return false;
                return inputs.length >= 3;
            });
            if (hasForm) return true;
        } catch (e) {}
    }
    return false;
}

const SHOW_CONTACTS_RE = /^\s*(show\s+contacts?|показать\s+контакты|контакты|reveal\s+contacts?|get\s+contacts?)\s*$/i;
const APPLY_CTA_RE = /^\s*(apply(\s+(now|here|externally|manually|with\s+email|as\s+guest|without\s+(an?\s+)?account|on\s+.+|at\s+.+|via\s+.+|for\s+this\s+(job|role|position)|to\s+this\s+(job|role|position)))?|continue\s+(without\s+(an?\s+)?account|as\s+guest)|i'?m\s+interested|i\s+am\s+interested|start\s+application|go\s+to\s+(job|vacancy|application)|откликнуться(\s+на\s+вакансию)?|отправить\s+резюме|подать\s+заявку|перейти\s+к\s+вакансии)\s*$/i;
const OPEN_MODAL_SELECTOR = '.mfp-content, [role="dialog"], [aria-modal="true"], .modal.show, .modal--open';

/**
 * Find the first visible button/link matching a text regex.
 * Prioritizes elements inside an open modal/dialog so covered background CTAs are not clicked.
 */
async function findVisibleMatchingLocator(page, regex) {
    // 1. If a visible modal/dialog is open, search inside it first
    const modals = page.locator(OPEN_MODAL_SELECTOR);
    const modalCount = await modals.count().catch(() => 0);
    for (let m = 0; m < Math.min(modalCount, 5); m++) {
        const modal = modals.nth(m);
        if (!(await modal.isVisible().catch(() => false))) continue;
        const modalCandidates = modal.locator('button, a, [role="button"]').filter({ hasText: regex });
        const mc = await modalCandidates.count().catch(() => 0);
        for (let i = 0; i < Math.min(mc, 10); i++) {
            const loc = modalCandidates.nth(i);
            if (await loc.isVisible().catch(() => false)) {
                return loc;
            }
        }
    }

    // 2. Otherwise search the full page
    const candidates = page.locator('button, a, [role="button"]').filter({ hasText: regex });
    const count = await candidates.count().catch(() => 0);
    for (let i = 0; i < Math.min(count, 10); i++) {
        const loc = candidates.nth(i);
        if (await loc.isVisible().catch(() => false)) {
            return loc;
        }
    }
    return null;
}

/**
 * Wait briefly for an SPA/SSR page to hydrate actionable content (form inputs, Show contacts / Apply CTA,
 * or closed-vacancy notice), returning early instead of sleeping the full timeout on fast pages like Hirify.
 */
async function waitForPageReady(page, maxWaitMs = 2500) {
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
        try {
            const ready = await page.evaluate(() => {
                const bodyText = (document.body?.innerText || '').trim();
                if (!bodyText) return false;
                if (document.querySelector('input[type="file"]')) return true;
                const btns = document.querySelectorAll('button, a, [role="button"]');
                for (const el of btns) {
                    const r = el.getBoundingClientRect();
                    if (r.width <= 0 || r.height <= 0) continue;
                    const txt = (el.innerText || el.textContent || '').trim();
                    if (/^(show\s+contacts?|показать\s+контакты|контакты|reveal\s+contacts?|get\s+contacts?|apply(\s+(now|here|for\s+this\s+job))?|откликнуться|отправить\s+резюме)$/i.test(txt)) {
                        return true;
                    }
                }
                return false;
            });
            if (ready) {
                // Short settle for Vue/React click handlers to finish binding
                await page.waitForTimeout(300);
                return;
            }
        } catch (e) {}
        await page.waitForTimeout(150);
    }
}

/**
 * Click a locator and follow a newly opened popup tab if the click opens one.
 */
async function clickAndFollowTab(page, locator) {
    const context = page.context();
    const popupPromise = context.waitForEvent('page', { timeout: 2500 }).catch(() => null);
    try {
        await locator.click({ timeout: 5000 });
    } catch (err) {
        logToFile(`⚠️ Intermediate CTA click skipped (${err.message.split('\n')[0]})`);
        return { page, clicked: false };
    }
    const newPage = await popupPromise;
    if (newPage) {
        await newPage.bringToFront().catch(() => {});
        await newPage.waitForLoadState('domcontentloaded', { timeout: 20000 }).catch(() => {});
        await waitForPageReady(newPage, 2000);
        return { page: newPage, clicked: true };
    }
    await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(600);
    return { page, clicked: true };
}

/**
 * Collect visible external/apply links on the page so we can diff newly revealed links
 * after clicking "Show contacts" (e.g. on Hirify).
 */
async function getVisibleLinks(page) {
    return page.evaluate(() => {
        return Array.from(document.querySelectorAll('a[href]'))
            .filter(a => {
                const r = a.getBoundingClientRect();
                return r.width > 0 && r.height > 0;
            })
            .map(a => ({
                href: a.href || '',
                text: (a.innerText || a.textContent || '').trim()
            }));
    }).catch(() => []);
}

/**
 * Pick the best external apply link from visible links, prioritizing links that newly appeared
 * after clicking "Show contacts".
 */
function pickRevealedApplyLink(links, origin, beforeHrefs) {
    const atsPattern = /(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|myworkdayjobs\.com|bamboohr\.com|recruitee\.com|breezy\.hr|jazzhr|icims\.com|jobs\.|careers\.|\/jobs?\/|\/careers?\/|\/search-jobs\/|\/vacanc|\/apply)/i;
    const skipPattern = /(mailto:|tel:|t\.me|telegram|twitter\.com|x\.com|facebook\.com|instagram\.com|youtube\.com|privacy|terms|cookie|claude\.ai|chatgpt\.com|perplexity\.ai|productradar\.ru|linkedin\.com\/company\/hirify)/i;

    const candidates = links.filter(l => {
        if (!l.href || !l.href.startsWith('http') || skipPattern.test(l.href)) return false;
        if (origin && l.href.startsWith(origin) && !/apply|отклик/i.test(l.text)) return false;
        return true;
    });

    // 1. Newly appeared external link after clicking "Show contacts" (highest priority)
    const newLinks = candidates.filter(l => !beforeHrefs.has(l.href));
    if (newLinks.length > 0) {
        const atsNew = newLinks.find(l => atsPattern.test(l.href) || /apply|отклик|ваканс/i.test(l.text));
        return (atsNew || newLinks[0]).href;
    }

    // 2. Fallback: any visible known ATS or explicit apply link
    const atsExisting = candidates.find(l => atsPattern.test(l.href) || /apply|отклик|ваканс/i.test(l.text));
    return atsExisting ? atsExisting.href : null;
}

/**
 * Navigate through intermediate landing pages before filling:
 * - Hirify / job-board "Show contacts" buttons -> revealed external apply link (or email)
 * - Job description pages with "Apply" / "Apply now" / "Apply for this job" buttons
 * Follows new tabs automatically (up to 3 hops).
 */
async function navigateToApplicationForm(page) {
    let activePage = page;

    for (let hop = 0; hop < 5; hop++) {
        if (await hasVisibleApplicationForm(activePage)) {
            return activePage;
        }

        // Step A: Reveal hidden contacts (e.g. Hirify "Show contacts" / "Контакты" / "Показать контакты")
        const showContactsBtn = await findVisibleMatchingLocator(activePage, SHOW_CONTACTS_RE);

        if (showContactsBtn) {
            logToFile('🔎 Found "Show contacts" button — clicking to reveal apply link/contacts...');
            const currentOrigin = (() => {
                try { return new URL(activePage.url()).origin; } catch { return ''; }
            })();
            const linksBefore = new Set((await getVisibleLinks(activePage)).map(l => l.href));

            await showContactsBtn.click({ timeout: 5000 }).catch(() => {});

            // Poll rapidly (up to 2.5s) until contacts/apply link/mailto/Apply CTA appears
            let revealedLinkHref = null;
            const revealDeadline = Date.now() + 2500;
            while (Date.now() < revealDeadline) {
                await activePage.waitForTimeout(150);
                const linksNow = await getVisibleLinks(activePage);
                revealedLinkHref = pickRevealedApplyLink(linksNow, currentOrigin, linksBefore);
                if (revealedLinkHref) break;

                // Stop polling early if a new mailto: link or Apply CTA button appeared
                const hasNewMailto = linksNow.some(l => l.href.startsWith('mailto:') && !linksBefore.has(l.href));
                if (hasNewMailto) break;
                const ctaNow = await findVisibleMatchingLocator(activePage, APPLY_CTA_RE);
                if (ctaNow) break;
            }

            if (revealedLinkHref) {
                logToFile(`🔗 Following revealed apply link: ${revealedLinkHref}`);
                const linkLocator = activePage.locator(`a[href="${revealedLinkHref.replace(/"/g, '\\"')}"]`).first();
                if (await linkLocator.count().catch(() => 0) > 0 && await linkLocator.isVisible().catch(() => false)) {
                    const res = await clickAndFollowTab(activePage, linkLocator);
                    activePage = res.page;
                } else {
                    await activePage.goto(revealedLinkHref, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
                    await waitForPageReady(activePage, 2000);
                }
                continue;
            }
            // Otherwise fall through to Step B in case contacts revealed an Apply button
        }

        // Step B: Generic job description / modal / guest-login CTAs
        const applyCta = await findVisibleMatchingLocator(activePage, APPLY_CTA_RE);

        if (applyCta) {
            const ctaText = (await applyCta.innerText().catch(() => '')).trim();
            logToFile(`👉 Clicking intermediate CTA "${ctaText}" to open application form...`);
            const res = await clickAndFollowTab(activePage, applyCta);
            activePage = res.page;
            if (!res.clicked) break;
            continue;
        }

        break;
    }

    return activePage;
}

/**
 * Inspect a Playwright page (main frame + iframes) for:
 * - CAPTCHA / anti-bot / login blockers (never bypassed)
 * - Unfilled required fields
 * - Visible validation error messages
 * - Primary submit button presence
 */
async function inspectFormReadiness(page) {
    const missingRequired = [];
    const validationErrors = [];
    let blocker = null;
    let submitButton = null;

    const frames = page.frames();

    // Check iframe URLs for interactive CAPTCHA challenges (ignore invisible reCAPTCHA v2/v3 badges)
    for (const frame of frames) {
        const fUrl = frame.url() || '';
        if (CAPTCHA_URL_PATTERNS.some(re => re.test(fUrl))) {
            if (/recaptcha/i.test(fUrl) && /size=invisible/i.test(fUrl)) {
                continue;
            }
            blocker = 'captcha_detected';
            break;
        }
    }

    for (const frame of frames) {
        try {
            const info = await frame.evaluate(() => {
                const res = {
                    hasCaptcha: false,
                    hasLoginGate: false,
                    missingRequired: [],
                    validationErrors: [],
                    submitButtonText: null
                };

                // Detect visible interactive CAPTCHA widgets (never solve or bypass; ignore invisible badges)
                const captchaSelectors = [
                    '.g-recaptcha:not([data-size="invisible"])',
                    '.h-captcha',
                    '.cf-turnstile',
                    'iframe[src*="recaptcha"]:not([src*="size=invisible"])',
                    'iframe[src*="hcaptcha"]',
                    'iframe[src*="turnstile"]'
                ];
                for (const sel of captchaSelectors) {
                    const el = document.querySelector(sel);
                    if (el) {
                        if (el.closest('.grecaptcha-badge')) continue;
                        const r = el.getBoundingClientRect();
                        if (r.width > 0 && r.height > 0) {
                            res.hasCaptcha = true;
                            break;
                        }
                    }
                }

                // Detect login wall (password field visible without typical job-app fields)
                const passwordInputs = Array.from(document.querySelectorAll('input[type="password"]')).filter(el => {
                    const r = el.getBoundingClientRect();
                    return r.width > 0 && r.height > 0;
                });
                const fileInputs = document.querySelectorAll('input[type="file"]');
                if (passwordInputs.length > 0 && fileInputs.length === 0) {
                    const bodyText = (document.body?.innerText || '').toLowerCase();
                    if (/sign in|log in|create account|forgot password/.test(bodyText)) {
                        res.hasLoginGate = true;
                    }
                }

                // Detect empty visible required inputs/selects/textareas
                const candidates = document.querySelectorAll('input, textarea, select, [role="combobox"], [role="textbox"]');
                const checkedRadioNames = new Set();
                const requiredRadioNames = new Set();

                for (const el of candidates) {
                    const tag = el.tagName.toLowerCase();
                    const type = (el.type || '').toLowerCase();
                    if (type === 'hidden' || type === 'submit' || type === 'button' || type === 'reset' || type === 'file') continue;
                    if (el.disabled) continue;

                    const r = el.getBoundingClientRect();
                    if (type !== 'radio' && type !== 'checkbox' && (r.width <= 0 || r.height <= 0)) continue;

                    const isReq = Boolean(el.required || el.getAttribute('aria-required') === 'true');
                    if (!isReq) continue;

                    if (type === 'radio') {
                        if (el.name) {
                            requiredRadioNames.add(el.name);
                            if (el.checked) checkedRadioNames.add(el.name);
                        }
                        continue;
                    }
                    if (type === 'checkbox') {
                        if (!el.checked) {
                            const lbl = el.getAttribute('aria-label') || el.name || el.id || 'required checkbox';
                            res.missingRequired.push(lbl.trim().slice(0, 80));
                        }
                        continue;
                    }

                    const val = (tag === 'select')
                        ? (el.value || '').trim()
                        : ((el.value !== undefined ? el.value : el.innerText) || '').trim();
                    if (!val) {
                        let lbl = el.getAttribute('aria-label') || el.placeholder || '';
                        if (!lbl && el.id) {
                            const labelEl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
                            if (labelEl) lbl = (labelEl.innerText || '').trim();
                        }
                        if (!lbl) lbl = el.name || el.id || tag;
                        res.missingRequired.push(lbl.replace(/\s+/g, ' ').trim().slice(0, 80));
                    }
                }

                for (const rName of requiredRadioNames) {
                    if (!checkedRadioNames.has(rName)) {
                        res.missingRequired.push(`radio:${rName}`);
                    }
                }

                // Detect visible validation errors
                const errSelectors = [
                    '[aria-invalid="true"]',
                    '[role="alert"]',
                    '.field-error',
                    '.error-message',
                    '.invalid-feedback',
                    '.validation-error',
                    '[class*="errorText"]',
                    '[class*="error-msg"]'
                ];
                const seenErrors = new Set();
                for (const sel of errSelectors) {
                    document.querySelectorAll(sel).forEach(el => {
                        const r = el.getBoundingClientRect();
                        if (r.width <= 0 || r.height <= 0) return;
                        const txt = (el.innerText || el.getAttribute('aria-errormessage') || '').replace(/\s+/g, ' ').trim();
                        if (txt && txt.length >= 3 && txt.length <= 160 && !seenErrors.has(txt)) {
                            seenErrors.add(txt);
                            res.validationErrors.push(txt);
                        }
                    });
                }

                // Find primary Submit button
                const btns = document.querySelectorAll('button, input[type="submit"], [role="button"]');
                for (const btn of btns) {
                    if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') continue;
                    const r = btn.getBoundingClientRect();
                    if (r.width <= 0 || r.height <= 0) continue;
                    const txt = (btn.innerText || btn.value || btn.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
                    if (!txt || txt.length > 50) continue;
                    if (/autofill|linkedin|indeed|google|sign in|log in|cancel|back|save draft/i.test(txt)) continue;
                    if (/^(submit(\s+application)?|apply(\s+now)?|send(\s+application)?|complete(\s+application)?)$/i.test(txt)) {
                        res.submitButtonText = txt;
                        break;
                    }
                }

                return res;
            });

            if (info.hasCaptcha && !blocker) blocker = 'captcha_detected';
            if (info.hasLoginGate && !blocker) blocker = 'login_required';
            missingRequired.push(...info.missingRequired);
            validationErrors.push(...info.validationErrors);
            if (!submitButton && info.submitButtonText) {
                submitButton = { frame, text: info.submitButtonText };
            }
        } catch (e) {
            // Cross-origin or detached frame — ignore
        }
    }

    return {
        blocker,
        missingRequired: [...new Set(missingRequired)],
        validationErrors: [...new Set(validationErrors)],
        hasSubmitButton: Boolean(submitButton),
        submitButton
    };
}

/**
 * Click the detected primary Submit button and verify whether submission succeeded.
 */
async function attemptAutoSubmit(page, submitButton) {
    if (!submitButton || !submitButton.frame) {
        return { submitted: false, reason: 'submit_button_not_found' };
    }

    const beforeUrl = page.url();
    const { frame, text } = submitButton;

    logToFile(`🚀 Auto-Submit: clicking "${text}"...`);
    try {
        const locator = frame.locator(`button, input[type="submit"], [role="button"]`).filter({ hasText: text }).first();
        if (await locator.count() > 0) {
            await locator.click({ timeout: 5000 });
        } else {
            const inputSubmit = frame.locator(`input[type="submit"][value="${text.replace(/"/g, '\\"')}"]`).first();
            await inputSubmit.click({ timeout: 5000 });
        }
    } catch (e) {
        logToFile(`⚠️ Auto-Submit click failed: ${e.message}`);
        return { submitted: false, reason: `submit_click_failed: ${e.message}` };
    }

    await page.waitForTimeout(3500);

    // Re-check for CAPTCHA or validation errors triggered by submit
    const postState = await inspectFormReadiness(page);
    if (postState.blocker) {
        return { submitted: false, reason: postState.blocker };
    }
    if (postState.missingRequired.length > 0 || postState.validationErrors.length > 0) {
        return {
            submitted: false,
            reason: 'validation_errors_after_submit',
            missingRequired: postState.missingRequired,
            validationErrors: postState.validationErrors
        };
    }

    // Check URL change or confirmation text
    const afterUrl = page.url();
    let confirmationText = '';
    for (const f of page.frames()) {
        try {
            const body = await f.evaluate(() => (document.body?.innerText || '').slice(0, 4000));
            const match = body.match(CONFIRMATION_TEXT_RE);
            if (match) {
                confirmationText = match[0];
                break;
            }
        } catch (e) {}
    }

    const urlChanged = afterUrl !== beforeUrl && /confirm|thank|success|submitted|complete/i.test(afterUrl);
    if (confirmationText || urlChanged || !postState.hasSubmitButton) {
        logToFile(`✅ Auto-Submit confirmed (${confirmationText || afterUrl})`);
        return {
            submitted: true,
            confirmationText: confirmationText || afterUrl
        };
    }

    return { submitted: false, reason: 'confirmation_not_detected' };
}

/**
 * Full automated application workflow on an open Playwright page:
 * 1. Email-only application check
 * 2. Resume autofill + PDF upload + Cover letter
 * 3. Multi-pass fillForm (auto-retries if required fields or validation errors remain)
 * 4. Optional auto-submit with CAPTCHA / validation safety guards
 */
async function runAutoApply(page, options) {
    const {
        cvText,
        apiKey,
        modelName,
        profileText,
        provider = 'agy',
        localModelPath = null,
        agyModel = null,
        tempPdfPath = null,
        maxSteps = 10,
        maxPasses = 2,
        autoSubmit = false,
        isCancelledFn = () => false,
        onProgress = () => {}
    } = options;

    // 0. Check if the job posting is already closed/archived before navigating or spending LLM tokens
    const initialClosed = await detectClosedJobPosting(page);
    if (initialClosed.isClosed) {
        logToFile(`🚫 Vacancy closed/archived detected: "${initialClosed.reason}" on ${page.url()}`);
        return {
            success: true,
            status: 'closed',
            readyForReview: false,
            closedReason: initialClosed.reason,
            passes: 0,
            pageUrl: page.url(),
            message: `🚫 Vacancy is closed/archived ("${initialClosed.reason}").`
        };
    }

    // 0b. Navigate past intermediate landing pages (e.g. Hirify "Show contacts" or "Apply now" CTA)
    page = await navigateToApplicationForm(page);

    // Re-check after navigation (e.g. Hirify link redirected to a closed Greenhouse/Lever page)
    const postNavClosed = await detectClosedJobPosting(page);
    if (postNavClosed.isClosed) {
        logToFile(`🚫 Vacancy closed/archived detected after navigation: "${postNavClosed.reason}" on ${page.url()}`);
        return {
            success: true,
            status: 'closed',
            readyForReview: false,
            closedReason: postNavClosed.reason,
            passes: 0,
            pageUrl: page.url(),
            message: `🚫 Vacancy is closed/archived ("${postNavClosed.reason}").`
        };
    }

    // 1. Check for email-only job application page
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
        return {
            success: true,
            status: 'email_draft',
            mode: 'email',
            readyForReview: true,
            passes: 1,
            pageUrl: page.url(),
            message: `Email draft created in Gmail for ${gmailResult.to || 'recipient'}${gmailResult.attached ? ` with ${gmailResult.attachmentName} attached` : ''}.`,
            emailDraft: gmailResult
        };
    }

    // Only abort BEFORE filling if there is a login gate or full-page CAPTCHA wall with NO visible application form.
    // If an application form IS present alongside a CAPTCHA checkbox (e.g. Greenhouse/Lever), still fill the form
    // and only block auto-submit so the user can complete the CAPTCHA manually.
    const initialReadiness = await inspectFormReadiness(page);
    const hasFormNow = await hasVisibleApplicationForm(page);
    if (initialReadiness.blocker && (initialReadiness.blocker === 'login_required' || !hasFormNow)) {
        logToFile(`🚧 Blocker detected before filling: ${initialReadiness.blocker}`);
        return {
            success: true,
            status: 'needs_review',
            readyForReview: true,
            blocker: initialReadiness.blocker,
            passes: 0,
            missingRequired: initialReadiness.missingRequired,
            validationErrors: initialReadiness.validationErrors,
            pageUrl: page.url(),
            message: initialReadiness.blocker === 'captcha_detected'
                ? 'CAPTCHA gate detected on page — please complete it manually in Chrome.'
                : 'Login required on page — please sign in manually in Chrome.'
        };
    }

    // 2. Resume autofill, PDF upload, cover letter
    let resumeUploaded = false;
    if (tempPdfPath) {
        await handleAutofillFromResume(page, tempPdfPath);
        resumeUploaded = Boolean(await handleResumeUpload(page, tempPdfPath));
    }
    await handleCoverLetter(page, cvText, profileText, apiKey, modelName, provider, agyModel);

    // 3. Multi-pass form filling with automatic retry when required fields remain empty
    const safeMaxPasses = Math.max(1, Math.min(3, Number(maxPasses) || 2));
    let allActions = [];
    let passesRun = 0;
    let readiness = null;

    for (let pass = 1; pass <= safeMaxPasses; pass++) {
        if (isCancelledFn()) {
            return { success: false, status: 'cancelled', error: 'Stopped by user' };
        }
        passesRun = pass;
        logToFile(`🔁 Auto-Apply pass ${pass}/${safeMaxPasses} on ${page.url()}`);

        const pagesBefore = new Set(page.context().pages());
        const result = await fillForm(page, {
            cvText,
            apiKey,
            modelName,
            profileText,
            provider,
            localModelPath,
            agyModel,
            maxSteps,
            isCancelledFn,
            onProgress
        });

        // If an action inside fillForm opened a new tab (e.g. aggregator -> company ATS), switch to it
        const newTabs = page.context().pages().filter(p => !pagesBefore.has(p) && !p.isClosed());
        if (newTabs.length > 0) {
            const targetTab = newTabs[newTabs.length - 1];
            logToFile(`🔀 New tab opened during fillForm — switching to ${targetTab.url()}`);
            page = targetTab;
            await page.bringToFront().catch(() => {});
            await page.waitForLoadState('domcontentloaded', { timeout: 20000 }).catch(() => {});
            await page.waitForTimeout(2000);
            page = await navigateToApplicationForm(page);
            if (tempPdfPath && !resumeUploaded) {
                await handleAutofillFromResume(page, tempPdfPath);
                resumeUploaded = Boolean(await handleResumeUpload(page, tempPdfPath));
            }
            continue;
        }

        // If resume wasn't uploaded before fillForm (e.g. fillForm navigated in the SAME tab from job description
        // to the application form, like Cornerstone/csod.com) OR if a modal opened during fillForm called form.reset()
        // and cleared the file input (e.g. Optimacros popup), upload/re-upload the PDF now that the form is visible!
        if (tempPdfPath && (!resumeUploaded || !(await isResumeInputAttached(page, tempPdfPath)))) {
            if (resumeUploaded) {
                logToFile('🔁 Resume file input is empty after form actions (e.g. modal form reset) — re-uploading PDF...');
            }
            resumeUploaded = Boolean(await handleResumeUpload(page, tempPdfPath));
        }

        if (!result.success) {
            return {
                success: false,
                status: 'error',
                passes: passesRun,
                pageUrl: page.url(),
                error: result.error
            };
        }

        if (result.locationBlocked) {
            logToFile(`🌍 Location/work-permit restriction detected: ${result.locationReason}`);
            return {
                success: true,
                status: 'location_restricted',
                readyForReview: false,
                locationReason: result.locationReason || 'Required country/location or work permit not available',
                passes: passesRun,
                pageUrl: page.url(),
                message: `🌍 Location/work-permit restriction: ${result.locationReason || 'candidate country/permit not supported'}.`
            };
        }

        allActions.push(...(result.allActions || []));

        // If the agent took no actions (e.g. SPA hydrated a closed-job banner late), re-check closed status
        if (allActions.length === 0) {
            const lateClosed = await detectClosedJobPosting(page);
            if (lateClosed.isClosed) {
                logToFile(`🚫 Vacancy closed/archived detected after fillForm: "${lateClosed.reason}" on ${page.url()}`);
                return {
                    success: true,
                    status: 'closed',
                    readyForReview: false,
                    closedReason: lateClosed.reason,
                    passes: passesRun,
                    pageUrl: page.url(),
                    message: `🚫 Vacancy is closed/archived ("${lateClosed.reason}").`
                };
            }
        }

        // Inspect readiness after this pass
        await page.waitForTimeout(1000);
        readiness = await inspectFormReadiness(page);

        if (readiness.blocker) {
            logToFile(`🚧 Blocker detected after pass ${pass}: ${readiness.blocker}`);
            break;
        }
        if (readiness.missingRequired.length === 0 && readiness.validationErrors.length === 0) {
            logToFile(`✅ Pass ${pass}: all detected required fields filled and no validation errors.`);
            break;
        }

        logToFile(
            `⚠️ Pass ${pass} incomplete: ${readiness.missingRequired.length} missing required, ${readiness.validationErrors.length} validation errors. ${pass < safeMaxPasses ? 'Retrying...' : 'Max passes reached.'}`
        );
    }

    // 4. Optional Auto-Submit
    if (
        autoSubmit &&
        readiness &&
        !readiness.blocker &&
        readiness.missingRequired.length === 0 &&
        readiness.validationErrors.length === 0 &&
        readiness.hasSubmitButton
    ) {
        const submitRes = await attemptAutoSubmit(page, readiness.submitButton);
        if (submitRes.submitted) {
            return {
                success: true,
                status: 'submitted',
                readyForReview: false,
                passes: passesRun,
                pageUrl: page.url(),
                confirmationText: submitRes.confirmationText,
                actionsCount: allActions.length,
                message: `✅ Application submitted automatically (${submitRes.confirmationText}).`
            };
        }

        return {
            success: true,
            status: 'needs_review',
            readyForReview: true,
            passes: passesRun,
            blocker: submitRes.reason,
            missingRequired: submitRes.missingRequired || readiness.missingRequired,
            validationErrors: submitRes.validationErrors || readiness.validationErrors,
            pageUrl: page.url(),
            actionsCount: allActions.length,
            message: `⚠️ Form filled, but auto-submit stopped (${submitRes.reason}). Please review in Chrome.`
        };
    }

    const reasonParts = [];
    if (readiness?.blocker) reasonParts.push(readiness.blocker);
    if (readiness?.missingRequired?.length) reasonParts.push(`${readiness.missingRequired.length} required field(s) left`);
    if (readiness?.validationErrors?.length) reasonParts.push(`${readiness.validationErrors.length} validation error(s)`);

    return {
        success: true,
        status: 'needs_review',
        readyForReview: true,
        passes: passesRun,
        blocker: readiness?.blocker || null,
        missingRequired: readiness?.missingRequired || [],
        validationErrors: readiness?.validationErrors || [],
        hasSubmitButton: Boolean(readiness?.hasSubmitButton),
        pageUrl: page.url(),
        actionsCount: allActions.length,
        message: reasonParts.length > 0
            ? `⚠️ Form filled (${passesRun} pass${passesRun > 1 ? 'es' : ''}), needs review: ${reasonParts.join(', ')}.`
            : `✅ Form filled (${passesRun} pass${passesRun > 1 ? 'es' : ''})! Ready for your review in Chrome.`
    };
}

module.exports = {
    hasVisibleApplicationForm,
    detectClosedJobPosting,
    waitForPageReady,
    pickRevealedApplyLink,
    navigateToApplicationForm,
    inspectFormReadiness,
    attemptAutoSubmit,
    runAutoApply
};

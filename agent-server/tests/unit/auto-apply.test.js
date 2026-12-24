const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { inspectFormReadiness, attemptAutoSubmit, navigateToApplicationForm, detectClosedJobPosting, pickRevealedApplyLink } = require('../../src/auto-apply');

test('auto-apply inspectFormReadiness & attemptAutoSubmit', async (t) => {
    const browser = await chromium.launch({ headless: true });
    t.after(async () => { await browser.close(); });

    await t.test('detects missing required fields and submit button, then clears once filled', async () => {
        const page = await browser.newPage();
        await page.setContent(`
            <form>
                <label for="full_name">Full Name *</label>
                <input id="full_name" name="full_name" required value="" />
                <label for="email">Email *</label>
                <input id="email" name="email" required value="vlad@example.com" />
                <button type="submit" id="submit-btn">Submit Application</button>
            </form>
        `);

        const before = await inspectFormReadiness(page);
        assert.equal(before.blocker, null);
        assert.deepEqual(before.missingRequired, ['Full Name *']);
        assert.equal(before.hasSubmitButton, true);

        await page.fill('#full_name', 'Vlad');
        const after = await inspectFormReadiness(page);
        assert.equal(after.missingRequired.length, 0);
        assert.equal(after.validationErrors.length, 0);
        assert.equal(after.hasSubmitButton, true);
        await page.close();
    });

    await t.test('detects CAPTCHA widget as blocker', async () => {
        const page = await browser.newPage();
        await page.setContent(`
            <form>
                <div class="g-recaptcha" style="width: 300px; height: 78px;"></div>
                <button type="submit">Submit</button>
            </form>
        `);

        const state = await inspectFormReadiness(page);
        assert.equal(state.blocker, 'captcha_detected');
        await page.close();
    });

    await t.test('attemptAutoSubmit confirms submission when confirmation text appears', async () => {
        const page = await browser.newPage();
        await page.setContent(`
            <div id="root">
                <form onsubmit="event.preventDefault(); document.getElementById('root').innerHTML = '<h1>Thank you! Your application has been submitted.</h1>';">
                    <input name="name" required value="Vlad" />
                    <button type="submit">Submit Application</button>
                </form>
            </div>
        `);

        const ready = await inspectFormReadiness(page);
        assert.equal(ready.hasSubmitButton, true);
        const submitRes = await attemptAutoSubmit(page, ready.submitButton);
        assert.equal(submitRes.submitted, true);
        assert.match(submitRes.confirmationText, /thank you/i);
        await page.close();
    });

    await t.test('navigateToApplicationForm clicks Show Contacts and follows revealed apply link or Apply Now CTA', async () => {
        const page = await browser.newPage();
        await page.setContent(`
            <div id="app">
                <h1>Senior Backend Engineer</h1>
                <button id="show-btn" onclick="
                    document.getElementById('contacts').style.display = 'block';
                    this.style.display = 'none';
                ">Show contacts</button>
                <div id="contacts" style="display:none;">
                    <button id="apply-btn" onclick="
                        document.getElementById('form-wrap').style.display = 'block';
                    ">Apply now</button>
                </div>
                <div id="form-wrap" style="display:none;">
                    <form>
                        <input name="name" required />
                        <input name="email" required />
                        <input name="phone" required />
                    </form>
                </div>
            </div>
        `);

        const targetPage = await navigateToApplicationForm(page);
        const formVisible = await targetPage.locator('#form-wrap').isVisible();
        assert.equal(formVisible, true);
        await page.close();
    });

    await t.test('detectClosedJobPosting detects Hirify archived and ATS closed vacancy banners', async () => {
        const page = await browser.newPage();
        await page.setContent(`
            <div>
                <h2>Python Software Engineer</h2>
                <p>This vacancy was archived on November 19, 2026</p>
            </div>
        `);
        const closed = await detectClosedJobPosting(page);
        assert.equal(closed.isClosed, true);
        assert.match(closed.reason, /vacancy was archived/i);

        await page.setContent(`
            <div>
                <p>Sorry, this job is no longer accepting applications.</p>
            </div>
        `);
        const closed2 = await detectClosedJobPosting(page);
        assert.equal(closed2.isClosed, true);

        await page.setContent(`
            <div>
                <h2>Senior Software Engineer</h2>
                <p>Not currently accepting applications</p>
            </div>
        `);
        const closed3 = await detectClosedJobPosting(page);
        assert.equal(closed3.isClosed, true);
        assert.match(closed3.reason, /not currently accepting applications/i);

        await page.setContent(`
            <div>
                <button>The employer's site no longer shows this job, we're checking again</button>
            </div>
        `);
        const closed4 = await detectClosedJobPosting(page);
        assert.equal(closed4.isClosed, true);
        assert.match(closed4.reason, /employer's site no longer shows this job/i);
        await page.close();
    });

    await t.test('navigateToApplicationForm ignores hidden modal file input and clicks Отправить резюме', async () => {
        const page = await browser.newPage();
        await page.setContent(`
            <style>
                .modal-popup { display: none; }
                .modal-popup.modal-popup--open { display: block; }
                .file-input { display: none; }
            </style>
            <a href="#career-vacancy-form-popup" id="open-modal" onclick="
                event.preventDefault();
                const m = document.getElementById('career-vacancy-form-popup');
                m.classList.add('modal-popup--open');
                m.querySelector('form').reset();
            ">Отправить резюме</a>
            <div id="career-vacancy-form-popup" class="modal-popup" role="dialog">
                <form>
                    <input name="name" required />
                    <label>
                        <span>Прикрепить файл</span>
                        <input type="file" name="resume-file" class="file-input" />
                    </label>
                </form>
            </div>
        `);

        await navigateToApplicationForm(page);
        const modalVisible = await page.locator('#career-vacancy-form-popup').isVisible();
        assert.equal(modalVisible, true, 'Should click Отправить резюме to open hidden modal even though a hidden file input exists in DOM');
        await page.close();
    });

    await t.test('navigateToApplicationForm matches Hirify Show contacts / Контакты buttons with trailing space + SVG icon', async () => {
        const page = await browser.newPage();
        await page.setContent(`
            <div>
                <button style="display:none">Show contacts </button>
                <button id="hirify-en" onclick="
                    document.getElementById('revealed').innerHTML = '<form><input name=a><input name=b><input name=c></form>';
                    this.style.display = 'none';
                ">Show contacts <svg width="20" height="20"></svg></button>
                <div id="revealed"></div>
            </div>
        `);

        await navigateToApplicationForm(page);
        assert.equal(await page.locator('#revealed form').isVisible(), true, 'Should match visible "Show contacts " with trailing space and SVG');

        await page.setContent(`
            <div>
                <button id="hirify-ru" onclick="
                    document.getElementById('revealed-ru').innerHTML = '<form><input name=a><input name=b><input name=c></form>';
                    this.style.display = 'none';
                ">Контакты <svg width="20" height="20"></svg></button>
                <div id="revealed-ru"></div>
            </div>
        `);

        await navigateToApplicationForm(page);
        assert.equal(await page.locator('#revealed-ru form').isVisible(), true, 'Should match Russian "Контакты " button with trailing space and SVG');
        await page.close();
    });

    await t.test('pickRevealedApplyLink picks newly revealed custom employer URL and ignores Hirify footer links', () => {
        const before = new Set([
            'https://claude.ai/new?q=hirify',
            'https://chatgpt.com/?q=hirify',
            'https://productradar.ru/product/hirify',
            'https://www.linkedin.com/company/hirify-me/',
            'https://hirify.me/jobs'
        ]);
        const linksNow = [
            { href: 'https://claude.ai/new?q=hirify', text: 'Claude' },
            { href: 'https://chatgpt.com/?q=hirify', text: 'ChatGPT' },
            { href: 'https://productradar.ru/product/hirify', text: '' },
            { href: 'https://www.linkedin.com/company/hirify-me/', text: '' },
            { href: 'https://hirify.me/jobs', text: 'Jobs' },
            { href: 'https://www.fueltalent.com/search-jobs/sr-full-stack-engineer-product-5787', text: 'fueltalent.com' }
        ];
        const picked = pickRevealedApplyLink(linksNow, 'https://hirify.me', before);
        assert.equal(picked, 'https://www.fueltalent.com/search-jobs/sr-full-stack-engineer-product-5787');
    });

    await t.test('navigateToApplicationForm clicks Apply inside open modal (Apply with Email) and Continue without an Account', async () => {
        const page = await browser.newPage();
        await page.setContent(`
            <div id="job-page">
                <a role="button" id="bg-apply" onclick="
                    document.getElementById('modal').style.display = 'block';
                ">Apply</a>
                <div id="modal" class="mfp-content" style="display:none; position:fixed; inset:0; background:#fff; z-index:99;">
                    <a role="button" id="email-apply" onclick="
                        document.getElementById('job-page').style.display = 'none';
                        document.getElementById('login-page').style.display = 'block';
                    ">Apply with Email</a>
                    <a role="button">Apply with LinkedIn</a>
                </div>
            </div>
            <div id="login-page" style="display:none;">
                <input type="text" name="name" />
                <input type="email" name="email" />
                <input type="password" name="password" />
                <a role="button" id="guest-btn" onclick="
                    document.getElementById('login-page').style.display = 'none';
                    document.getElementById('app-form').style.display = 'block';
                ">Continue without an Account</a>
            </div>
            <form id="app-form" style="display:none;">
                <input type="text" name="first_name" />
                <input type="text" name="last_name" />
                <input type="email" name="email" />
            </form>
        `);

        await navigateToApplicationForm(page);
        assert.equal(await page.locator('#app-form').isVisible(), true, 'Should reach application form via modal Apply with Email -> Continue without an Account');
        await page.close();
    });
});

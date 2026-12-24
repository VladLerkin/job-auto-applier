const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { inspectFormReadiness, attemptAutoSubmit, navigateToApplicationForm, detectClosedJobPosting } = require('../../src/auto-apply');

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
        await page.close();
    });
});

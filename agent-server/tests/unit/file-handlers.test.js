const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { findLabelledFileInput, findCoverLetterTextArea } = require('../../src/file-handlers');

const MOCK_HTML = `
<!DOCTYPE html>
<html>
<body>
    <div id="test-container">
        <label>
            Resume / CV
            <hh-file-upload></hh-file-upload>
        </label>
    </div>

    <div id="test-container-2">
        <label>
            Cover Letter Text
            <custom-textarea></custom-textarea>
        </label>
    </div>

    <script>
        const hh = document.querySelector('hh-file-upload');
        const shadow1 = hh.attachShadow({ mode: 'open' });
        shadow1.innerHTML = '<style>.letter { color: red; }</style><input type="file" id="resume-input" />';

        const ct = document.querySelector('custom-textarea');
        const shadow2 = ct.attachShadow({ mode: 'open' });
        shadow2.innerHTML = '<textarea id="cl-textarea"></textarea>';
    </script>
</body>
</html>
`;

describe('File handlers (Shadow DOM)', () => {
    let browser;
    let page;

    before(async () => {
        browser = await chromium.launch({ headless: true });
        page = await browser.newPage();
        await page.setContent(MOCK_HTML);
    });

    after(async () => {
        if (browser) await browser.close();
    });

    it('finds labelled file input inside Shadow DOM', async () => {
        const resumeInput = await findLabelledFileInput(page, ['resume', 'cv']);
        assert.notEqual(resumeInput, null, 'Should find the resume input inside Shadow DOM');
        const id = await resumeInput.locator.evaluate((el) => el.id);
        assert.equal(id, 'resume-input');
    });

    it('finds cover letter textarea inside Shadow DOM', async () => {
        const clTextArea = await findCoverLetterTextArea(page);
        assert.notEqual(clTextArea, null, 'Should find the cover letter textarea inside Shadow DOM');
        const id = await clTextArea.locator.evaluate((el) => el.id);
        assert.equal(id, 'cl-textarea');
    });

    it('avoids false positives on CSS text inside style tags', async () => {
        const falsePositiveInput = await findLabelledFileInput(page, ['letter']);
        assert.equal(falsePositiveInput, null, 'Should not match CSS class names or distant text');
    });

    it('finds Dice-style direct-child form file inputs via aria-describedby and previousElementSibling', async () => {
        const dicePage = await browser.newPage();
        try {
            await dicePage.setContent(`
                <!DOCTYPE html>
                <html>
                <body>
                    <form>
                        <div>
                            <h3>Resume *</h3>
                            <button type="button">Upload your resume</button>
                            <p id="resume-description">File types supported .pdf, .doc, .docx</p>
                        </div>
                        <input type="file" class="sr-only" aria-describedby="resume-description" data-which="resume">

                        <div>
                            <h3>Cover letter</h3>
                            <span>Optional</span>
                            <button type="button">Upload your cover letter</button>
                            <p id="cover letter-description">File types supported .pdf, .doc, .docx</p>
                        </div>
                        <input type="file" class="sr-only" aria-describedby="cover letter-description" data-which="cover">
                    </form>
                </body>
                </html>
            `);

            const resumeInput = await findLabelledFileInput(dicePage, ['resume', 'cv']);
            assert.notEqual(resumeInput, null, 'Should find Dice resume file input');
            assert.equal(await resumeInput.locator.getAttribute('data-which'), 'resume');

            const coverInput = await findLabelledFileInput(dicePage, ['cover letter', 'cover_letter', 'coverletter']);
            assert.notEqual(coverInput, null, 'Should find Dice cover letter file input');
            assert.equal(await coverInput.locator.getAttribute('data-which'), 'cover');

            // Also verify previousElementSibling matching when aria-describedby is absent
            await dicePage.evaluate(() => {
                document.querySelectorAll('input[type="file"]').forEach((el) => el.removeAttribute('aria-describedby'));
            });

            const resumeBySibling = await findLabelledFileInput(dicePage, ['resume', 'cv']);
            assert.notEqual(resumeBySibling, null, 'Should find resume file input via previousElementSibling');
            assert.equal(await resumeBySibling.locator.getAttribute('data-which'), 'resume');

            const coverBySibling = await findLabelledFileInput(dicePage, ['cover letter', 'cover_letter', 'coverletter']);
            assert.notEqual(coverBySibling, null, 'Should find cover letter file input via previousElementSibling');
            assert.equal(await coverBySibling.locator.getAttribute('data-which'), 'cover');
        } finally {
            await dicePage.close();
        }
    });
});

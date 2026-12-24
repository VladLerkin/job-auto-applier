const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { findLabelledFileInput, findCoverLetterTextArea, handleResumeUpload, isResumeInputAttached } = require('../../src/file-handlers');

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

    it('skips hidden modal file input until opened and detects reset via isResumeInputAttached', async () => {
        const modalPage = await browser.newPage();
        const tmpPdf = path.join(os.tmpdir(), `test_resume_${Date.now()}.pdf`);
        fs.writeFileSync(tmpPdf, '%PDF-1.4\n%%EOF\n');
        try {
            await modalPage.setContent(`
                <!DOCTYPE html>
                <html>
                <head>
                    <style>
                        .modal-popup { display: none; }
                        .modal-popup.open { display: block; }
                        .file-input { display: none; }
                    </style>
                </head>
                <body>
                    <div id="modal" class="modal-popup">
                        <form id="vacancy-form">
                            <label class="file-btn" style="display:inline-block; width:120px; height:40px;">
                                <span>Прикрепить файл</span>
                                <input type="file" name="resume-file" class="file-input" />
                            </label>
                        </form>
                    </div>
                </body>
                </html>
            `);

            // While modal is closed, visibleOnly should skip it
            const beforeOpen = await findLabelledFileInput(modalPage, ['resume', 'cv', 'резюме'], { visibleOnly: true });
            assert.equal(beforeOpen, null, 'Should not match file input inside hidden modal');

            // Open modal -> now visibleOnly finds it and upload attaches the file
            await modalPage.evaluate(() => document.getElementById('modal').classList.add('open'));
            const uploaded = await handleResumeUpload(modalPage, tmpPdf);
            assert.equal(uploaded, true, 'Should upload resume once modal is visible');
            assert.equal(await isResumeInputAttached(modalPage, tmpPdf), true, 'Should report resume attached');

            // Simulate form.reset() wiping the file input
            await modalPage.evaluate(() => document.getElementById('vacancy-form').reset());
            assert.equal(await isResumeInputAttached(modalPage, tmpPdf), false, 'Should detect cleared file input after form.reset()');

            // Simulate AJAX uploader clearing input but rendering filename pill in form
            await modalPage.evaluate((fname) => {
                const span = document.createElement('span');
                span.textContent = fname;
                document.getElementById('vacancy-form').appendChild(span);
            }, path.basename(tmpPdf));
            assert.equal(await isResumeInputAttached(modalPage, tmpPdf), true, 'Should treat AJAX filename indicator as attached');
        } finally {
            await modalPage.close();
            if (fs.existsSync(tmpPdf)) fs.unlinkSync(tmpPdf);
        }
    });

    it('skips navigation Upload Resume links and uploads via Form.io filechooser dropzone', async () => {
        const sfPage = await browser.newPage();
        const tmpPdf = path.join(os.tmpdir(), `test_formio_${Date.now()}.pdf`);
        fs.writeFileSync(tmpPdf, '%PDF-1.4\n%%EOF\n');
        try {
            await sfPage.setContent(`
                <!DOCTYPE html>
                <html>
                <body>
                    <a id="nav-upload" href="https://example.com/candidates/upload-your-resume" onclick="window.__navClicked = true; event.preventDefault();">Upload Resume</a>
                    <div id="apply">
                        <form>
                            <div class="formio-component formio-component-file formio-component-cv">
                                <label>Resume Upload</label>
                                <div class="fileSelector">
                                    <span>Drop files to attach, or <a href="#" class="browse" id="browse-link">browse</a></span>
                                </div>
                                <div id="uploaded-name"></div>
                            </div>
                        </form>
                    </div>
                    <script>
                        document.getElementById('browse-link').addEventListener('click', (e) => {
                            e.preventDefault();
                            const input = document.createElement('input');
                            input.type = 'file';
                            input.accept = '.pdf,.doc,.docx';
                            input.addEventListener('change', () => {
                                if (input.files && input.files[0]) {
                                    document.getElementById('uploaded-name').textContent = input.files[0].name;
                                }
                            });
                            input.click();
                        });
                    </script>
                </body>
                </html>
            `);

            const uploaded = await handleResumeUpload(sfPage, tmpPdf);
            assert.equal(uploaded, true, 'Should upload resume via Form.io filechooser');
            const navClicked = await sfPage.evaluate(() => Boolean(window.__navClicked));
            assert.equal(navClicked, false, 'Should NOT click navigation <a href="...">Upload Resume</a> link');
            const uploadedName = await sfPage.locator('#uploaded-name').textContent();
            assert.equal(uploadedName, path.basename(tmpPdf), 'Should pass PDF file to detached Form.io input');
        } finally {
            await sfPage.close();
            if (fs.existsSync(tmpPdf)) fs.unlinkSync(tmpPdf);
        }
    });

    it('uploads resume via Tilda Upwidget dynamic filechooser button (.t-upwidget-container__button)', async () => {
        const tildaPage = await browser.newPage();
        const tmpPdf = path.join(os.tmpdir(), `test_tilda_${Date.now()}.pdf`);
        fs.writeFileSync(tmpPdf, '%PDF-1.4\n%%EOF\n');
        try {
            await tildaPage.setContent(`
                <!DOCTYPE html>
                <html>
                <body>
                    <form id="form3263698203" class="t-form">
                        <div class="t-input-group t-input-group_uw" data-field-type="uw" data-field-name="Upload your resume">
                            <div class="t-input-title">Upload your resume</div>
                            <div class="t-input-block">
                                <div class="t-upwidget">
                                    <div class="t-upwidget-container"
                                         data-tilda-name="Upload your resume"
                                         id="upwidget-1"
                                         data-tilda-upwidget-multiple="true">
                                        <div class="t-upwidget-container__button t-text" style="display:inline-block; width:100px; height:36px;">Add files</div>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div id="tilda-uploaded-name"></div>
                    </form>
                    <script>
                        const container = document.getElementById('upwidget-1');
                        container.querySelector('.t-upwidget-container__button').addEventListener('click', () => {
                            let input = container.querySelector('input[type="file"]');
                            if (!input) {
                                input = document.createElement('input');
                                input.type = 'file';
                                input.multiple = true;
                                input.style.display = 'none';
                                input.addEventListener('change', () => {
                                    if (input.files && input.files[0]) {
                                        document.getElementById('tilda-uploaded-name').textContent = input.files[0].name;
                                    }
                                });
                                container.appendChild(input);
                            }
                            input.click();
                        });
                    </script>
                </body>
                </html>
            `);

            const uploaded = await handleResumeUpload(tildaPage, tmpPdf);
            assert.equal(uploaded, true, 'Should upload resume via Tilda Upwidget filechooser');
            const uploadedName = await tildaPage.locator('#tilda-uploaded-name').textContent();
            assert.equal(uploadedName, path.basename(tmpPdf), 'Should pass PDF file to dynamically created Tilda input');
            assert.equal(await isResumeInputAttached(tildaPage, tmpPdf), true, 'Should report Tilda resume input as attached');
        } finally {
            await tildaPage.close();
            if (fs.existsSync(tmpPdf)) fs.unlinkSync(tmpPdf);
        }
    });
});

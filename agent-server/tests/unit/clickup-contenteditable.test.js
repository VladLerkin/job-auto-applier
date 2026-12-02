const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { extractDOM } = require('../../src/dom-extractor');
const { executeAction } = require('../../src/form-filler');

const CLICKUP_MOCK_HTML = `
<!DOCTYPE html>
<html>
<body>
    <div class="cu-form__body">
        <div class="cu-form__body-item" data-test="form__body-item__Your Name">
            <cu3-form-field>
                <label for="cu-form-control-0">Your Name</label>
                <div class="box">
                    <input type="text" id="cu-form-control-0" placeholder="Enter your first and last name" value="Vladislav Iarygin" style="width: 300px; height: 32px;">
                </div>
            </cu3-form-field>
        </div>

        <div class="cu-form__body-item" data-test="form__body-item__What motivates you to apply to TechRivo?">
            <cu3-form-field>
                <label for="cu-form-control-7">What motivates you to apply to TechRivo?</label>
                <div class="box">
                    <cu-form-textarea>
                        <cu-form-textarea-editor>
                            <cu-task-editor class="cu-task-editor form-textarea-editor">
                                <div class="cu-editor-wrapper">
                                    <div hidden><span>Paste as</span></div>
                                    <button type="button" class="cu-columns-setting__add">
                                        <span class="cdk-visually-hidden"> Add Column </span>
                                    </button>
                                    <div class="cu-editor-content">
                                        <div class="ql-container">
                                            <div class="ql-editor ql-blank" contenteditable="true" data-placeholder="Let us know what motivates you to apply" style="width: 400px; height: 60px;"><br></div>
                                            <input type="text" class="cu-rich-editor-toolbar__link-input" style="display: none;">
                                        </div>
                                    </div>
                                    <div style="display: none;"><input type="file"></div>
                                </div>
                            </cu-task-editor>
                        </cu-form-textarea-editor>
                    </cu-form-textarea>
                </div>
            </cu3-form-field>
        </div>

        <div class="aria-labelled-section">
            <span id="custom-q-label">Tell us about a challenging project</span>
            <div contenteditable="true" aria-labelledby="custom-q-label" aria-placeholder="Write your answer" style="width: 400px; height: 60px;"></div>
        </div>
    </div>
</body>
</html>
`;

describe('ClickUp contenteditable rich-text fields', () => {
    let browser;
    let page;

    before(async () => {
        browser = await chromium.launch({ headless: true });
        page = await browser.newPage();
        await page.setContent(CLICKUP_MOCK_HTML);
    });

    after(async () => {
        if (browser) await browser.close();
    });

    it('extracts ClickUp Quill contenteditable field with label, placeholder, and empty value', async () => {
        const fields = await page.evaluate(extractDOM, 'f0');
        const motivationField = fields.find(
            (f) => f.role === 'textbox' && f.label === 'What motivates you to apply to TechRivo?'
        );

        assert.ok(motivationField, 'Expected ClickUp Quill editor to be extracted with its form label');
        assert.equal(motivationField.tag, 'div');
        assert.equal(motivationField.placeholder, 'Let us know what motivates you to apply');
        assert.equal(motivationField.value, '');
    });

    it('fills contenteditable div via executeAction and reports updated value on next extraction', async () => {
        const fieldsBefore = await page.evaluate(extractDOM, 'f0');
        const motivationField = fieldsBefore.find(
            (f) => f.role === 'textbox' && f.label === 'What motivates you to apply to TechRivo?'
        );
        assert.ok(motivationField);

        const answer = 'Excited about building scalable Java/Spring systems at TechRivo.';
        await executeAction(page, {
            action: 'fill',
            id: motivationField.id,
            value: answer,
        });

        const fieldsAfter = await page.evaluate(extractDOM, 'f0');
        const updatedField = fieldsAfter.find(
            (f) => f.role === 'textbox' && f.label === 'What motivates you to apply to TechRivo?'
        );
        assert.equal(updatedField.value, answer);
    });

    it('extracts aria-labelledby and aria-placeholder on generic contenteditable fields', async () => {
        const fields = await page.evaluate(extractDOM, 'f0');
        const ariaField = fields.find(
            (f) => f.role === 'textbox' && f.label === 'Tell us about a challenging project'
        );

        assert.ok(ariaField, 'Expected aria-labelledby contenteditable field to be extracted');
        assert.equal(ariaField.placeholder, 'Write your answer');
        assert.equal(ariaField.value, '');
    });
});

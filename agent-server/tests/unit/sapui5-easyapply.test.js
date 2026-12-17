const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { extractDOM } = require('../../src/dom-extractor');
const { executeAction } = require('../../src/form-filler');
const { findLabelledFileInput } = require('../../src/file-handlers');

const SAPUI5_EASYAPPLY_HTML = `
<!DOCTYPE html>
<html lang="en-DE">
<head>
  <style>
    .sapUiPseudoInvisibleText {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
    }
    .sapMSlt {
      display: inline-flex;
      align-items: center;
      width: 240px;
      height: 36px;
      border: 1px solid #89919a;
      position: relative;
    }
    .sapMSltLabel {
      flex: 1;
      height: 100%;
      display: flex;
      align-items: center;
      padding: 0 8px;
    }
    .sapMSltArrow {
      width: 32px;
      height: 100%;
      display: inline-block;
      cursor: pointer;
    }
    .sapMSwtCont {
      display: inline-block;
      width: 48px;
      height: 24px;
      cursor: pointer;
    }
    .sapMRb {
      display: inline-flex;
      align-items: center;
      cursor: pointer;
      min-width: 24px;
      min-height: 24px;
    }
    .sapMRb input[type="radio"] {
      display: none;
    }
    #sap-ui-static {
      position: fixed;
      top: 0;
      left: 0;
      z-index: 100;
    }
    .sapMSelectList {
      list-style: none;
      margin: 0;
      padding: 4px 0;
      background: #fff;
      border: 1px solid #ccc;
    }
    .sapMSelectListItem {
      padding: 6px 12px;
      cursor: pointer;
    }
  </style>
</head>
<body id="content" class="sapUiBody">
  <div id="EasyApply---RequisitionView" class="sapUiView sapUiXMLView">
    <div id="__form0" role="form" class="sapUiForm">
      <!-- Standard sap.m.Input -->
      <div class="sapUiFormElement">
        <label id="__label0" for="__input0-inner" class="sapMLabel sapMLabelRequired">First name</label>
        <div id="__input0" class="sapMInputBase sapMInput eaTextField">
          <input id="__input0-inner" type="text" class="sapMInputBaseInner" aria-labelledby="__label0" aria-required="true">
        </div>
      </div>

      <!-- sap.m.Select with for="__select0-hiddenInput" and aria-labelledby -->
      <div class="sapUiFormElement">
        <label id="__label6" for="__select0-hiddenInput" class="sapMLabel sapMLabelRequired">Country / Country code</label>
        <div id="__select0" class="sapMSlt sapMSltDefault sapMSltWithArrow eaSelectField" tabindex="0">
          <span id="__select0-label" class="sapMSltLabel"></span>
          <span id="__select0-arrow" class="sapMSltArrow"></span>
          <select id="__select0-hiddenSelect" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="__label6" aria-required="true" class="sapUiPseudoInvisibleText sapMSltHiddenSelect"></select>
          <input id="__select0-hiddenInput" class="sapUiPseudoInvisibleText sapMSltHiddenInput">
        </div>
      </div>

      <!-- sap.m.Select inside HBox where label points to HBox id -->
      <div class="sapUiFormElement">
        <label id="__label7" for="__hbox2" class="sapMLabel">Language Selection</label>
        <div id="__hbox2" class="sapMHBox">
          <div id="__select1" class="sapMSlt sapMSltDefault sapMSltWithArrow eaSelectField" tabindex="0">
            <span id="__select1-label" class="sapMSltLabel"></span>
            <span id="__select1-arrow" class="sapMSltArrow"></span>
            <select id="__select1-hiddenSelect" role="combobox" aria-haspopup="listbox" aria-expanded="false" class="sapUiPseudoInvisibleText sapMSltHiddenSelect"></select>
            <input id="__select1-hiddenInput" class="sapUiPseudoInvisibleText sapMSltHiddenInput">
          </div>
          <button id="__button0" type="button" aria-label="sys-help">?</button>
        </div>
      </div>

      <!-- sap.m.Select (Third-State Citizenship) inside HBox -->
      <div class="sapUiFormElement">
        <label id="__label8" for="__hbox4" class="sapMLabel sapMLabelRequired">Do you hold citizenship of a (another) third State?</label>
        <div id="__hbox4" class="sapMHBox">
          <div id="__select2" class="sapMSlt sapMSltDefault sapMSltWithArrow eaSelectField" tabindex="0">
            <span id="__select2-label" class="sapMSltLabel"></span>
            <span id="__select2-arrow" class="sapMSltArrow"></span>
            <select id="__select2-hiddenSelect" role="combobox" aria-haspopup="listbox" aria-expanded="false" class="sapUiPseudoInvisibleText sapMSltHiddenSelect"></select>
            <input id="__select2-hiddenInput" class="sapUiPseudoInvisibleText sapMSltHiddenInput">
          </div>
          <button id="__button1" type="button" aria-label="sys-help">?</button>
        </div>
      </div>

      <!-- sap.m.Select where .sapMSltHiddenSelect is a non-<select> element without .options -->
      <div class="sapUiFormElement">
        <label id="__label9" for="__select3-hiddenInput" class="sapMLabel">How did you find out about this job?</label>
        <div id="__select3" class="sapMSlt sapMSltDefault sapMSltWithArrow eaSelectField" tabindex="0">
          <span id="__select3-label" class="sapMSltLabel"></span>
          <span id="__select3-arrow" class="sapMSltArrow"></span>
          <span id="__select3-hiddenSelect" role="combobox" aria-labelledby="__label9" class="sapUiPseudoInvisibleText sapMSltHiddenSelect"></span>
          <input id="__select3-hiddenInput" class="sapUiPseudoInvisibleText sapMSltHiddenInput">
        </div>
      </div>

      <!-- sap.m.Switch rows -->
      <div class="eaPrivacyRow">
        <div id="__switch0" role="switch" aria-checked="false" aria-labelledby="__switch0-invisible" class="sapMSwtCont eaPrivacy" tabindex="0">
          <span id="__switch0-invisible" class="sapUiPseudoInvisibleText"></span>
          <span class="sapMSwtText">Off</span>
        </div>
        <span>I agree to receive text messages as part of the application process, if applicable.</span>
      </div>
      <div class="eaPrivacyRow">
        <div id="__switch1" role="switch" aria-checked="false" aria-labelledby="__switch1-invisible" class="sapMSwtCont eaPrivacy" tabindex="0">
          <span id="__switch1-invisible" class="sapUiPseudoInvisibleText"></span>
          <span class="sapMSwtText">Off</span>
        </div>
        <span>I have read the data privacy policy. *</span>
      </div>

      <!-- sap.m.Table SingleSelectLeft -->
      <label id="__label11" for="__vbox0" class="sapMLabel sapMLabelRequired">Consider my application data for other job requisitions</label>
      <div id="__vbox0" class="sapMVBox">
        <table id="__table0-listUl" role="grid" aria-multiselectable="false" class="sapMListTbl sapMListModeSingleSelectLeft">
          <tbody>
            <tr id="__item4">
              <td>
                <div id="__item4-selectSingle" role="radio" aria-checked="false" aria-labelledby="__text39 __item4-selectSingle-label" class="sapMRb sapMLIBSelectS">
                  <div class="sapMRbB sapMRbHoverable"><input type="radio" name="__table0_group"></div>
                  <span id="__item4-selectSingle-label" class="sapUiPseudoInvisibleText">Selected</span>
                </div>
              </td>
              <td><span id="__text28">Yes, worldwide across all Schwarz Group companies</span></td>
            </tr>
            <tr id="__item5">
              <td>
                <div id="__item5-selectSingle" role="radio" aria-checked="false" aria-labelledby="__text39 __item5-selectSingle-label" class="sapMRb sapMLIBSelectS">
                  <div class="sapMRbB sapMRbHoverable"><input type="radio" name="__table0_group"></div>
                  <span id="__item5-selectSingle-label" class="sapUiPseudoInvisibleText">Selected</span>
                </div>
              </td>
              <td><span id="__text29">No, only for this current position</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Application Documents (sap.ui.unified.FileUploader wrapped in per-uploader <form>) -->
    <div id="__list4">
      <div id="__list4-header" role="heading">Application Documents</div>
      <div id="__toolbar0" class="sapMTB">
        <h2 id="__title3" role="heading" aria-level="2" class="requiredAttachment">CV</h2>
        <div id="__uploader0" class="sapUiFup sapUiFupButtonOnly ea-file-uploader__button">
          <form id="__uploader0-fu_form" enctype="multipart/form-data" method="post">
            <div class="sapUiFupInputMask">
              <input type="file" name="__uploader0" id="__uploader0-fu" title="Browse or drop a file" aria-label="Browse or drop a file">
            </div>
          </form>
        </div>
      </div>
      <div id="__toolbar1" class="sapMTB">
        <h2 id="__title4" role="heading" aria-level="2">Cover letter</h2>
        <div id="__uploader1" class="sapUiFup sapUiFupButtonOnly ea-file-uploader__button">
          <form id="__uploader1-fu_form" enctype="multipart/form-data" method="post">
            <div class="sapUiFupInputMask">
              <input type="file" name="__uploader1" id="__uploader1-fu" title="Browse or drop a file" aria-label="Browse or drop a file">
            </div>
          </form>
        </div>
      </div>
      <div id="__toolbar2" class="sapMTB">
        <h2 id="__title5" role="heading" aria-level="2">Additional Documents</h2>
        <div id="__uploader2" class="sapUiFup sapUiFupButtonOnly ea-file-uploader__button">
          <form id="__uploader2-fu_form" enctype="multipart/form-data" method="post">
            <div class="sapUiFupInputMask">
              <input type="file" name="__uploader2" id="__uploader2-fu" title="Browse or drop a file" aria-label="Browse or drop a file">
            </div>
          </form>
        </div>
      </div>
    </div>

    <!-- Questions (sap.m.RadioButtonGroup) -->
    <div id="__form1" role="form" class="sapUiForm">
      <label id="__label12" for="__group0" class="sapMLabel sapMLabelRequired">Would you be willing to work from our Sofia office four days a week for the first three months?</label>
      <div id="__group0" role="radiogroup" aria-labelledby="__label12" class="sapMRbG sapMRbG1Row eaQuestionField">
        <div id="__button3-__group0-0" role="radio" aria-checked="false" aria-labelledby="__button3-__group0-0-label" class="sapMRb">
          <div class="sapMRbB sapMRbHoverable"><input type="radio" name="__group0"></div>
          <label id="__button3-__group0-0-label">Yes</label>
        </div>
        <div id="__button3-__group0-1" role="radio" aria-checked="false" aria-labelledby="__button3-__group0-1-label" class="sapMRb">
          <div class="sapMRbB sapMRbHoverable"><input type="radio" name="__group0"></div>
          <label id="__button3-__group0-1-label">No</label>
        </div>
      </div>
    </div>
  </div>

  <div id="sap-ui-static"></div>

  <script>
    const POPOVER_OPTIONS = {
      __select0: ['Germany (+49)', 'Bulgaria (+359)', 'Georgia (+995)'],
      __select1: ['English', 'German'],
      __select2: ['Yes', 'No']
    };

    function openSelectPopover(selectId) {
      const staticArea = document.getElementById('sap-ui-static');
      staticArea.innerHTML = '';
      const ul = document.createElement('ul');
      ul.setAttribute('role', 'listbox');
      ul.className = 'sapMSelectList';
      for (const optText of POPOVER_OPTIONS[selectId] || []) {
        const li = document.createElement('li');
        li.setAttribute('role', 'option');
        li.className = 'sapMSelectListItem';
        li.textContent = optText;
        li.addEventListener('click', () => {
          document.getElementById(selectId + '-label').textContent = optText;
          staticArea.innerHTML = '';
        });
        ul.appendChild(li);
      }
      staticArea.appendChild(ul);
    }

    ['__select0', '__select1', '__select2'].forEach(selectId => {
      document.getElementById(selectId + '-arrow').addEventListener('click', () => openSelectPopover(selectId));
      document.getElementById(selectId + '-label').addEventListener('click', () => openSelectPopover(selectId));
    });

    document.querySelectorAll('[role="switch"]').forEach(sw => {
      sw.addEventListener('click', () => {
        const next = sw.getAttribute('aria-checked') !== 'true';
        sw.setAttribute('aria-checked', String(next));
      });
    });

    document.querySelectorAll('.sapMRb[role="radio"]').forEach(rb => {
      rb.addEventListener('click', () => {
        rb.setAttribute('aria-checked', 'true');
      });
    });
  </script>
</body>
</html>
`;

describe('SAPUI5 Easy Apply support', () => {
    let browser;
    let page;

    before(async () => {
        browser = await chromium.launch({ headless: true });
    });

    after(async () => {
        if (browser) await browser.close();
    });

    it('extracts SAPUI5 selects, switches, table radios, and radio groups cleanly without hidden duplicates', async () => {
        page = await browser.newPage();
        try {
            await page.setContent(SAPUI5_EASYAPPLY_HTML);
            const fields = await page.evaluate(extractDOM, 'sap');

            // No hidden native <select> or hidden <input type="radio"> duplicates
            assert.equal(fields.filter(f => f.tag === 'select').length, 0, 'Hidden sapMSltHiddenSelect should be skipped');
            assert.equal(fields.filter(f => f.tag === 'input' && f.type === 'radio').length, 0, 'Hidden radio inputs inside .sapMRb should be skipped');

            // sap.m.Select widgets extracted as comboboxes with labels from both direct `for` and ancestor HBox `for`
            const comboboxes = fields.filter(f => f.role === 'combobox');
            assert.equal(comboboxes.length, 4);
            assert.deepEqual(
                comboboxes.map(c => c.label),
                [
                    'Country / Country code',
                    'Language Selection',
                    'Do you hold citizenship of a (another) third State?',
                    'How did you find out about this job?'
                ]
            );

            // sap.m.Switch toggles extracted with adjacent consent text
            const switches = fields.filter(f => f.role === 'switch');
            assert.equal(switches.length, 2);
            assert.equal(switches[0].checked, false);
            assert.match(switches[0].context, /receive text messages/i);
            assert.match(switches[1].context, /data privacy policy/i);
            assert.match(switches[1].label, /data privacy policy/i);

            // sap.m.Table SingleSelectLeft radios extracted with row text as label and table label as context
            const radios = fields.filter(f => f.role === 'radio');
            assert.equal(radios.length, 4);
            assert.equal(radios[0].label, 'Yes, worldwide across all Schwarz Group companies');
            assert.equal(radios[0].context, 'Consider my application data for other job requisitions');
            assert.equal(radios[1].label, 'No, only for this current position');
            assert.equal(radios[1].context, 'Consider my application data for other job requisitions');

            // sap.m.RadioButtonGroup radios extracted with question label as context
            assert.equal(radios[2].label, 'Yes');
            assert.match(radios[2].context, /Sofia office four days a week/i);
            assert.equal(radios[3].label, 'No');
            assert.match(radios[3].context, /Sofia office four days a week/i);
        } finally {
            await page.close();
        }
    });

    it('opens sap.m.Select via arrow/label, picks option from popover, and toggles switches/radios via executeAction', async () => {
        page = await browser.newPage();
        try {
            await page.setContent(SAPUI5_EASYAPPLY_HTML);
            const initialFields = await page.evaluate(extractDOM, 'sap');

            const countrySelect = initialFields.find(f => f.role === 'combobox' && f.label === 'Country / Country code');
            const privacySwitch = initialFields.find(f => f.role === 'switch' && /data privacy policy/i.test(f.context));
            const sofiaYesRadio = initialFields.find(f => f.role === 'radio' && f.label === 'Yes' && /Sofia office/i.test(f.context));

            assert.ok(countrySelect, 'Country combobox should be found');
            assert.ok(privacySwitch, 'Privacy switch should be found');
            assert.ok(sofiaYesRadio, 'Sofia Yes radio should be found');

            await executeAction(page, { action: 'selectOption', id: countrySelect.id, select: 'Germany' });
            await executeAction(page, { action: 'click', id: privacySwitch.id });
            await executeAction(page, { action: 'click', id: sofiaYesRadio.id });

            const updatedFields = await page.evaluate(extractDOM, 'sap');
            const updatedCountry = updatedFields.find(f => f.role === 'combobox' && f.label === 'Country / Country code');
            const updatedPrivacy = updatedFields.find(f => f.role === 'switch' && /data privacy policy/i.test(f.context));
            const updatedSofiaYes = updatedFields.find(f => f.role === 'radio' && f.label === 'Yes' && /Sofia office/i.test(f.context));

            assert.equal(updatedCountry.value, 'Germany (+49)');
            assert.equal(updatedPrivacy.checked, true);
            assert.equal(updatedSofiaYes.checked, true);
        } finally {
            await page.close();
        }
    });

    it('finds CV and Cover letter file inputs inside sap.ui.unified.FileUploader per-uploader <form> wrappers', async () => {
        page = await browser.newPage();
        try {
            await page.setContent(SAPUI5_EASYAPPLY_HTML);

            const cvInput = await findLabelledFileInput(page, ['resume', 'cv']);
            assert.notEqual(cvInput, null, 'Should find CV file input despite inner <form>');
            assert.equal(await cvInput.locator.getAttribute('id'), '__uploader0-fu');

            const coverInput = await findLabelledFileInput(page, ['cover letter', 'cover_letter', 'coverletter']);
            assert.notEqual(coverInput, null, 'Should find Cover letter file input despite inner <form>');
            assert.equal(await coverInput.locator.getAttribute('id'), '__uploader1-fu');
        } finally {
            await page.close();
        }
    });
});

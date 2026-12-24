const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { extractDOM } = require('../../src/dom-extractor');
const { executeAction, buildPrompt } = require('../../src/form-filler');

const SMARTRECRUITERS_INSTITUTION_HTML = `
<!DOCTYPE html>
<html lang="en">
<head>
  <style>
    body { font-family: sans-serif; padding: 20px; }
    spl-select-option { display: block; padding: 8px 12px; cursor: pointer; border-bottom: 1px solid #eee; }
    spl-select-option:hover { background: #f2f2f2; }
    [role="listbox"] { border: 1px solid #ccc; width: 320px; background: #fff; }
  </style>
</head>
<body>
  <oc-education-edit-form>
    <oc-institution-autocomplete>
      <spl-autocomplete id="spl-form-element_14" data-test="institution-autocomplete" allowcustomvalues="" value="" label="Institution"></spl-autocomplete>
    </oc-institution-autocomplete>
    <input id="other-field" type="text" aria-label="Major" />
  </oc-education-edit-form>

  <script>
    class SplDropdownItem extends HTMLElement {
      constructor() {
        super();
        const shadow = this.attachShadow({ mode: 'open' });
        // Mirrors SmartRecruiters: role="option" is inside shadow DOM with empty innerText,
        // and only clicking this inner role="option" commits the selection.
        shadow.innerHTML = '<div class="c-spl-dropdown-item" role="option" aria-disabled="false" aria-selected="false" style="display:block;min-height:24px;width:100%;"></div>';
      }
    }
    customElements.define('spl-dropdown-item', SplDropdownItem);

    class SplAutocomplete extends HTMLElement {
      constructor() {
        super();
        this._committed = '';
        this._selecting = false;
        const shadow = this.attachShadow({ mode: 'open' });
        shadow.innerHTML = \`
          <label for="spl-form-element_14">Institution*</label>
          <input
            id="spl-form-element_14"
            class="c-spl-input"
            type="text"
            role="combobox"
            aria-autocomplete="both"
            aria-controls="menu-spl-form-element_14"
            aria-expanded="false"
            aria-haspopup="listbox"
            aria-invalid="false"
          />
          <div id="menu-spl-form-element_14" role="listbox" style="display:none;"></div>
        \`;

        const input = shadow.querySelector('input');
        const menu = shadow.querySelector('[role="listbox"]');
        let timer = null;

        input.addEventListener('input', () => {
          clearTimeout(timer);
          menu.innerHTML = '';
          menu.style.display = 'none';
          const q = input.value.trim();
          if (q.length < 2) return;

          timer = setTimeout(() => {
            const items = [{ value: '#spl-custom-option', label: q, sub: '' }];
            if (q.toLowerCase().includes('harvard')) {
              items.push({ value: 'Harvard University', label: 'Harvard University', sub: 'Cambridge, US' });
              items.push({ value: 'Harvard Observatory', label: 'Harvard Observatory', sub: 'Arequipa, PE' });
            }
            menu.innerHTML = items.map(it => \`
              <spl-select-option value="\${it.value}">
                <spl-dropdown-item></spl-dropdown-item>
                <div class="c-spl-autocomplete-item-label">\${it.label}\${it.sub ? '<br><span>' + it.sub + '</span>' : ''}</div>
              </spl-select-option>
            \`).join('');
            menu.style.display = 'block';
            input.setAttribute('aria-expanded', 'true');

            menu.querySelectorAll('spl-select-option').forEach(opt => {
              const roleOpt = opt.querySelector('spl-dropdown-item').shadowRoot.querySelector('[role="option"]');
              roleOpt.addEventListener('mousedown', () => { this._selecting = true; });
              roleOpt.addEventListener('click', () => {
                const chosen = opt.getAttribute('value') === '#spl-custom-option' ? q : opt.getAttribute('value');
                this._committed = chosen;
                this.setAttribute('value', chosen);
                input.value = chosen;
                input.setAttribute('aria-invalid', 'false');
                input.setAttribute('aria-expanded', 'false');
                menu.style.display = 'none';
                this._selecting = false;
              });
            });
          }, 300);
        });

        input.addEventListener('blur', () => {
          setTimeout(() => {
            if (this._selecting) return;
            menu.style.display = 'none';
            input.setAttribute('aria-expanded', 'false');
            if (input.value !== this._committed) {
              input.value = '';
              this.setAttribute('value', '');
              input.setAttribute('aria-invalid', 'true');
            }
          }, 50);
        });
      }
    }
    customElements.define('spl-autocomplete', SplAutocomplete);
  </script>
</body>
</html>
`;

describe('SmartRecruiters spl-autocomplete (Institution*) Shadow DOM handling', () => {
    let browser;
    let page;

    before(async () => {
        browser = await chromium.launch({ headless: true });
        page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
        await page.setContent(SMARTRECRUITERS_INSTITUTION_HTML);
    });

    after(async () => {
        await browser.close();
    });

    it('selects custom value (#spl-custom-option) like "LinkedIn Learning" and persists after blur', async () => {
        const fields = await page.evaluate(extractDOM, 'f0');
        const inst = fields.find(f => f.label === 'Institution*');
        const major = fields.find(f => f.label === 'Major');
        assert.ok(inst, 'Institution* combobox inside Shadow DOM should be extracted');

        await executeAction(page, {
            action: 'selectOption',
            id: inst.id,
            search: 'LinkedIn Learning',
            select: 'LinkedIn Learning'
        });

        // Blur by clicking another field to verify SmartRecruiters does not clear the value
        await executeAction(page, { action: 'click', id: major.id });
        await page.waitForTimeout(150);

        const state = await page.evaluate(() => {
            const host = document.querySelector('spl-autocomplete');
            const inp = host.shadowRoot.querySelector('input');
            return { hostVal: host.getAttribute('value'), inputVal: inp.value, invalid: inp.getAttribute('aria-invalid') };
        });
        assert.equal(state.hostVal, 'LinkedIn Learning');
        assert.equal(state.inputVal, 'LinkedIn Learning');
        assert.equal(state.invalid, 'false');
    });

    it('selects database match with multi-line subtitle ("Harvard University\\nCambridge, US") and persists after blur', async () => {
        const fields = await page.evaluate(extractDOM, 'f0');
        const inst = fields.find(f => f.label === 'Institution*');
        const major = fields.find(f => f.label === 'Major');

        await executeAction(page, {
            action: 'selectOption',
            id: inst.id,
            search: 'Harvard',
            select: 'Harvard University'
        });

        await executeAction(page, { action: 'click', id: major.id });
        await page.waitForTimeout(150);

        const state = await page.evaluate(() => {
            const host = document.querySelector('spl-autocomplete');
            const inp = host.shadowRoot.querySelector('input');
            return { hostVal: host.getAttribute('value'), inputVal: inp.value, invalid: inp.getAttribute('aria-invalid') };
        });
        assert.equal(state.hostVal, 'Harvard University');
        assert.equal(state.inputVal, 'Harvard University');
        assert.equal(state.invalid, 'false');
    });

    it('instructs the LLM to expand and fix collapsed resume-parsed education cards missing Institution', () => {
        const prompt = buildPrompt(0, 10, 'CV text', '', [], '', 'No entries completed yet.');
        assert.match(prompt, /Edit education/i);
        assert.match(prompt, /trailing comma/i);
        assert.match(prompt, /Institution\*/);
    });
});

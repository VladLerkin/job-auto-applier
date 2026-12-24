const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { extractDOM } = require('../../src/dom-extractor');
const { executeAction } = require('../../src/form-filler');

const EPAM_REACT_SELECT_HTML = `
<!DOCTYPE html>
<html lang="en">
<head>
  <style>
    body { font-family: sans-serif; padding: 20px; }
    .field { margin-bottom: 18px; width: 320px; position: relative; }
    .dropdown__control {
      display: flex;
      align-items: center;
      min-height: 38px;
      border: 1px solid #ccc;
      padding: 2px 8px;
      background: #fff;
      cursor: pointer;
    }
    .dropdown__value-container {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      flex: 1;
      gap: 4px;
      position: relative;
    }
    .css-1hac4vs-dummyInput {
      background: 0;
      border: 0;
      caret-color: transparent;
      font-size: inherit;
      outline: 0;
      padding: 0;
      width: 1px;
      color: transparent;
      left: -100px;
      opacity: 0;
      position: relative;
      transform: scale(0.01);
    }
    .dropdown__menu {
      position: absolute;
      left: 0;
      right: 0;
      top: 100%;
      background: #fff;
      border: 1px solid #ccc;
      z-index: 50;
    }
    .dropdown__option {
      padding: 8px 12px;
      cursor: pointer;
    }
    .dropdown__option:hover {
      background: #eee;
    }
  </style>
</head>
<body>
  <form>
    <!-- 1. Pre-filled Current Country (Emotion react-select singleValue) -->
    <div class="field" id="country-field">
      <label id="country-label">Current Country*</label>
      <div class="dropdown__control css-13cymwt-control" data-field="country">
        <div class="dropdown__value-container dropdown__value-container--has-value css-hlgwow">
          <div class="dropdown__single-value css-1dimb5e-singleValue">Georgia</div>
          <div class="dropdown__input-container css-19bb58m">
            <input id="react-select-4-input" class="dropdown__input" type="text" role="combobox" aria-expanded="false" aria-labelledby="country-label" />
          </div>
        </div>
      </div>
    </div>

    <!-- 2. Async Current City (takes 750ms, only matches city name without ", Country") -->
    <div class="field" id="city-field">
      <label id="city-label">Current City*</label>
      <div class="dropdown__control css-13cymwt-control" data-field="city">
        <div class="dropdown__value-container css-hlgwow">
          <div class="dropdown__placeholder css-1jqq78o-placeholder" id="react-select-12-placeholder">Start typing...</div>
          <div class="dropdown__input-container css-19bb58m">
            <input id="react-select-12-input" class="dropdown__input" type="text" role="combobox" aria-expanded="false" aria-labelledby="city-label" />
          </div>
        </div>
      </div>
      <div class="dropdown__menu" id="city-menu" style="display:none;"></div>
    </div>

    <!-- 3. Pre-filled Multi-select Preferred work countries -->
    <div class="field" id="pref-countries-field">
      <label id="pref-label">Preferred work countries*</label>
      <div class="dropdown__control css-13cymwt-control" data-field="pref">
        <div class="dropdown__value-container css-hlgwow">
          <div class="css-1p3m7a8-multiValue">
            <div class="css-wsp0yc-multiValue__label">Georgia</div>
            <div role="button" aria-label="Remove Georgia">x</div>
          </div>
          <div class="css-1p3m7a8-multiValue">
            <div class="css-wsp0yc-multiValue__label">Poland</div>
            <div role="button" aria-label="Remove Poland">x</div>
          </div>
          <div class="dropdown__input-container css-19bb58m">
            <input id="react-select-6-input" class="dropdown__input" type="text" role="combobox" aria-expanded="false" aria-labelledby="pref-label" />
          </div>
        </div>
      </div>
    </div>

    <!-- 4. Async Primary skill (takes 900ms, returns multiple Java* options) -->
    <div class="field" id="skill-field">
      <label id="skill-label">Primary skill*</label>
      <div class="dropdown__control css-13cymwt-control" data-field="skill">
        <div class="dropdown__value-container css-hlgwow">
          <div class="dropdown__placeholder css-1jqq78o-placeholder" id="react-select-7-placeholder">Please, start typing</div>
          <div class="dropdown__input-container css-19bb58m">
            <input id="react-select-7-input" class="dropdown__input" type="text" role="combobox" aria-expanded="false" aria-labelledby="skill-label" />
          </div>
        </div>
      </div>
      <div class="dropdown__menu" id="skill-menu" style="display:none;"></div>
    </div>

    <!-- 5. Non-searchable English level with off-screen css-*-dummyInput -->
    <div class="field" id="english-field">
      <label id="english-label">English level</label>
      <div class="dropdown__control css-13cymwt-control" data-field="english">
        <div class="dropdown__value-container css-hlgwow">
          <div class="dropdown__placeholder css-1jqq78o-placeholder" id="react-select-8-placeholder">Select your English level</div>
          <input id="react-select-8-input" class="css-1hac4vs-dummyInput" tabindex="0" inputmode="none" aria-autocomplete="list" aria-expanded="false" aria-haspopup="true" aria-labelledby="english-label" role="combobox" aria-readonly="true" />
        </div>
      </div>
      <div class="dropdown__menu" id="english-menu" style="display:none;"></div>
    </div>
  </form>

  <script>
    function setSingleValue(fieldId, text) {
      const vc = document.querySelector('#' + fieldId + ' .dropdown__value-container');
      const ph = vc.querySelector('.dropdown__placeholder');
      if (ph) ph.remove();
      let sv = vc.querySelector('.dropdown__single-value');
      if (!sv) {
        sv = document.createElement('div');
        sv.className = 'dropdown__single-value css-1dimb5e-singleValue';
        vc.insertBefore(sv, vc.firstChild);
      }
      sv.textContent = text;
    }

    // Async City: 750ms latency, only matches "tbilisi" (not "tbilisi, georgia")
    let cityTimer = null;
    const cityInput = document.getElementById('react-select-12-input');
    const cityMenu = document.getElementById('city-menu');
    cityInput.addEventListener('input', () => {
      clearTimeout(cityTimer);
      cityMenu.innerHTML = '';
      cityMenu.style.display = 'none';
      const q = cityInput.value.trim().toLowerCase();
      if (!q) return;
      cityTimer = setTimeout(() => {
        if (q === 'tbilisi' || q === 'tbil') {
          cityMenu.innerHTML = '<div role="option" id="react-select-12-option-0" class="dropdown__option css-d7l1ni-option">Tbilisi</div>';
          cityMenu.style.display = 'block';
          cityMenu.querySelector('[role="option"]').addEventListener('click', () => {
            setSingleValue('city-field', 'Tbilisi');
            cityInput.value = '';
            cityMenu.style.display = 'none';
          });
        }
      }, 750);
    });

    // Async Primary Skill: 900ms latency, returns multiple Java* options with non-exact match first
    let skillTimer = null;
    const skillInput = document.getElementById('react-select-7-input');
    const skillMenu = document.getElementById('skill-menu');
    skillInput.addEventListener('input', () => {
      clearTimeout(skillTimer);
      skillMenu.innerHTML = '';
      skillMenu.style.display = 'none';
      const q = skillInput.value.trim().toLowerCase();
      if (!q) return;
      skillTimer = setTimeout(() => {
        if (q.includes('java')) {
          const opts = ['Automated Testing in Java', 'JavaScript (Frontend)', 'Java'];
          skillMenu.innerHTML = opts.map((o, i) =>
            '<div role="option" id="react-select-7-option-' + i + '" class="dropdown__option css-d7l1ni-option">' + o + '</div>'
          ).join('');
          skillMenu.style.display = 'block';
          skillMenu.querySelectorAll('[role="option"]').forEach(el => {
            el.addEventListener('click', () => {
              setSingleValue('skill-field', el.textContent);
              skillInput.value = '';
              skillMenu.style.display = 'none';
            });
          });
        }
      }, 900);
    });

    // Non-searchable English level: opens ONLY when clicking the -control wrapper
    const engControl = document.querySelector('[data-field="english"]');
    const engMenu = document.getElementById('english-menu');
    engControl.addEventListener('click', () => {
      const levels = ['Elementary (A1)', 'Intermediate (B1)', 'Upper-intermediate (B2)', 'Advanced (C1)'];
      engMenu.innerHTML = levels.map((o, i) =>
        '<div role="option" id="react-select-8-option-' + i + '" class="dropdown__option css-d7l1ni-option">' + o + '</div>'
      ).join('');
      engMenu.style.display = 'block';
      engMenu.querySelectorAll('[role="option"]').forEach(el => {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          setSingleValue('english-field', el.textContent);
          engMenu.style.display = 'none';
        });
      });
    });
  </script>
</body>
</html>
`;

describe('React-Select async & dummyInput handling (EPAM-style)', () => {
    let browser;
    let page;

    before(async () => {
        browser = await chromium.launch({ headless: true });
        page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
        await page.setContent(EPAM_REACT_SELECT_HTML);
    });

    after(async () => {
        await browser.close();
    });

    it('extracts singleValue, multiValue, and placeholders for Emotion react-select fields', async () => {
        const fields = await page.evaluate(extractDOM, 'f0');
        const country = fields.find(f => f.label === 'Current Country*');
        const city = fields.find(f => f.label === 'Current City*');
        const pref = fields.find(f => f.label === 'Preferred work countries*');
        const english = fields.find(f => f.label === 'English level');

        assert.ok(country, 'Current Country* should be extracted');
        assert.equal(country.value, 'Georgia', 'Pre-filled singleValue should populate value');

        assert.ok(pref, 'Preferred work countries* should be extracted');
        assert.equal(pref.value, 'Georgia, Poland', 'Multi-value chips should populate value');

        assert.ok(city, 'Current City* should be extracted');
        assert.equal(city.value, '');
        assert.equal(city.placeholder, 'Start typing...');

        assert.ok(english, 'English level dummyInput should be extracted');
        assert.equal(english.value, '');
        assert.equal(english.placeholder, 'Select your English level');
    });

    it('fills async City dropdown even when search includes ", Country" and API responds after 750ms', async () => {
        const fields = await page.evaluate(extractDOM, 'f0');
        const city = fields.find(f => f.label === 'Current City*');

        await executeAction(page, {
            action: 'selectOption',
            id: city.id,
            search: 'Tbilisi, Georgia',
            select: 'Tbilisi, Georgia'
        });

        const updatedFields = await page.evaluate(extractDOM, 'f0');
        const updatedCity = updatedFields.find(f => f.label === 'Current City*');
        assert.equal(updatedCity.value, 'Tbilisi');
    });

    it('waits for slow async Primary skill options (900ms) and picks exact match over partial matches', async () => {
        const fields = await page.evaluate(extractDOM, 'f0');
        const skill = fields.find(f => f.label === 'Primary skill*');

        await executeAction(page, {
            action: 'selectOption',
            id: skill.id,
            search: 'Java',
            select: 'Java'
        });

        const updatedFields = await page.evaluate(extractDOM, 'f0');
        const updatedSkill = updatedFields.find(f => f.label === 'Primary skill*');
        assert.equal(updatedSkill.value, 'Java');
    });

    it('opens non-searchable css-*-dummyInput via its -control wrapper and selects option', async () => {
        const fields = await page.evaluate(extractDOM, 'f0');
        const english = fields.find(f => f.label === 'English level');

        await executeAction(page, {
            action: 'selectOption',
            id: english.id,
            select: 'Upper-intermediate (B2)'
        });

        const updatedFields = await page.evaluate(extractDOM, 'f0');
        const updatedEnglish = updatedFields.find(f => f.label === 'English level');
        assert.equal(updatedEnglish.value, 'Upper-intermediate (B2)');
    });
});

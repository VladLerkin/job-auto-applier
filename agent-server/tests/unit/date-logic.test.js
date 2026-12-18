const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { executeAction, buildPrompt, parseDateValue } = require('../../src/form-filler');

describe('Date field logic', () => {
    let browser;

    before(async () => {
        browser = await chromium.launch({ headless: true });
    });

    after(async () => {
        if (browser) await browser.close();
    });

    it('includes date format instructions in buildPrompt', () => {
        const prompt = buildPrompt(0, 10, 'cv', 'profile', [], '', '');
        assert.match(prompt, /placeholder, label, or type to determine the format/);
    });

    it('parses common date formats and rejects non-date strings', () => {
        assert.deepEqual(parseDateValue('12/2017'), { year: 2017, month: 12, day: null });
        assert.deepEqual(parseDateValue('6/2023'), { year: 2023, month: 6, day: null });
        assert.deepEqual(parseDateValue('2017-12'), { year: 2017, month: 12, day: null });
        assert.deepEqual(parseDateValue('2017-12-01'), { year: 2017, month: 12, day: 1 });
        assert.deepEqual(parseDateValue('12/01/2017'), { year: 2017, month: 12, day: 1 });
        assert.deepEqual(parseDateValue('Dec 2017'), { year: 2017, month: 12, day: null });
        assert.deepEqual(parseDateValue('October 2018'), { year: 2018, month: 10, day: null });
        assert.deepEqual(parseDateValue('12/17'), { year: 2017, month: 12, day: null });
        assert.equal(parseDateValue('Software Engineer'), null);
        assert.equal(parseDateValue('100000'), null);
        assert.equal(parseDateValue(''), null);
    });

    it('uses .fill() for native date inputs and .pressSequentially() for text inputs', async () => {
        const page = await browser.newPage();
        try {
            await page.setContent(`
                <input type="date" id="dateInput" data-arf-id="agent-date">
                <input type="text" id="textInput" data-arf-id="agent-text">
                <script>
                    window.keydownCounts = { dateInput: 0, textInput: 0 };
                    document.getElementById('dateInput').addEventListener('keydown', () => window.keydownCounts.dateInput++);
                    document.getElementById('textInput').addEventListener('keydown', () => window.keydownCounts.textInput++);
                </script>
            `);

            await executeAction(page, { action: 'fill', id: 'agent-date', value: '2023-06-01' });
            const dateKeydowns = await page.evaluate(() => window.keydownCounts.dateInput);
            const dateValue = await page.locator('#dateInput').inputValue();

            assert.equal(dateValue, '2023-06-01');
            assert.equal(dateKeydowns, 0, 'Date input should use .fill() with 0 keydown events');

            await executeAction(page, { action: 'fill', id: 'agent-text', value: '2023' });
            const textKeydowns = await page.evaluate(() => window.keydownCounts.textInput);
            const textValue = await page.locator('#textInput').inputValue();

            assert.equal(textValue, '2023');
            assert.ok(textKeydowns > 0, 'Text input should use .pressSequentially() with >0 keydown events');
        } finally {
            await page.close();
        }
    });

    it('fills Phenom-style react-datepicker From and To month-year pickers without opening two calendars at once', async () => {
        const page = await browser.newPage();
        try {
            await page.setContent(`
                <form>
                    <div class="field-group" id="from-group">
                        <label>From*</label>
                        <div class="react-datepicker-wrapper">
                            <div class="react-datepicker__input-container">
                                <input type="text" id="fromInput" data-arf-id="agent-from" value="">
                            </div>
                        </div>
                        <div class="react-datepicker-popper" id="from-popper" style="display:none"></div>
                    </div>

                    <div class="field-group" id="to-group">
                        <label>To*</label>
                        <div class="react-datepicker-wrapper">
                            <div class="react-datepicker__input-container">
                                <input type="text" id="toInput" data-arf-id="agent-to" value="03/2026">
                                <button type="button" class="react-datepicker__close-icon" aria-label="Close"></button>
                            </div>
                        </div>
                        <div class="react-datepicker-popper" id="to-popper" style="display:none"></div>
                    </div>
                </form>
                <script>
                    const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
                    const FULL = ['January','February','March','April','May','June','July','August','September','October','November','December'];
                    window.state = {
                        from: '',
                        to: '03/2026',
                        fromYear: 2026,
                        toYear: 2026,
                        fromOpen: false,
                        toOpen: false,
                        maxSimultaneousOpen: 0
                    };

                    function trackOpenCount() {
                        const openCount = (window.state.fromOpen ? 1 : 0) + (window.state.toOpen ? 1 : 0);
                        if (openCount > window.state.maxSimultaneousOpen) {
                            window.state.maxSimultaneousOpen = openCount;
                        }
                    }

                    function renderPicker(which) {
                        const isFrom = which === 'from';
                        const popper = document.getElementById(isFrom ? 'from-popper' : 'to-popper');
                        const isOpen = isFrom ? window.state.fromOpen : window.state.toOpen;
                        popper.style.display = isOpen ? 'block' : 'none';
                        if (!isOpen) {
                            popper.innerHTML = '';
                            return;
                        }
                        const currentYear = isFrom ? window.state.fromYear : window.state.toYear;
                        // Mirror EverCommerce behavior: To* only allows years >= From* year (or 2026 while From* is empty)
                        let minYear = 1900;
                        if (!isFrom) {
                            const m = window.state.from.match(/^(\\d{2})\\/(\\d{4})$/);
                            minYear = m ? parseInt(m[2], 10) : 2026;
                        }
                        const optionsHtml = [];
                        for (let y = minYear; y <= 2026; y++) {
                            optionsHtml.push('<option value="' + y + '"' + (y === currentYear ? ' selected' : '') + '>' + y + '</option>');
                        }
                        const monthsHtml = MONTHS.map((mName, idx) => {
                            const disabled = currentYear === 2026 && idx > 2;
                            const aria = (disabled ? 'Not available ' : 'Choose ') + FULL[idx] + ' ' + currentYear;
                            const cls = 'react-datepicker__month-text react-datepicker__month-' + idx + (disabled ? ' react-datepicker__month-text--disabled' : '');
                            return '<div class="' + cls + '" role="option" aria-label="' + aria + '" aria-disabled="' + disabled + '" data-month="' + (idx + 1) + '">' + mName + '</div>';
                        }).join('');

                        popper.innerHTML =
                            '<div class="react-datepicker">' +
                              '<div class="react-datepicker__header">' +
                                '<button type="button" aria-label="Previous Month">&lt;</button>' +
                                '<select class="year-select">' + optionsHtml.join('') + '</select>' +
                                '<button type="button" aria-label="Next Month">&gt;</button>' +
                              '</div>' +
                              '<div class="react-datepicker__month" role="listbox" aria-label="month  ' + currentYear + '-03">' +
                                monthsHtml +
                              '</div>' +
                            '</div>';

                        popper.querySelector('.year-select').addEventListener('change', (e) => {
                            const yr = parseInt(e.target.value, 10);
                            if (isFrom) window.state.fromYear = yr;
                            else window.state.toYear = yr;
                            renderPicker(which);
                        });

                        popper.querySelectorAll('[role="option"]').forEach(opt => {
                            opt.addEventListener('click', () => {
                                if (opt.getAttribute('aria-disabled') === 'true') return;
                                const m = String(opt.getAttribute('data-month')).padStart(2, '0');
                                const y = isFrom ? window.state.fromYear : window.state.toYear;
                                const formatted = m + '/' + y;
                                if (isFrom) {
                                    window.state.from = formatted;
                                    document.getElementById('fromInput').value = formatted;
                                    window.state.fromOpen = false;
                                } else {
                                    window.state.to = formatted;
                                    document.getElementById('toInput').value = formatted;
                                    window.state.toOpen = false;
                                }
                                renderPicker(which);
                            });
                        });
                    }

                    // Block direct typing (controlled React input with onChangeRaw preventDefault)
                    ['fromInput', 'toInput'].forEach(id => {
                        const isFrom = id === 'fromInput';
                        const inp = document.getElementById(id);
                        inp.addEventListener('keydown', e => {
                            if (e.key === 'Escape') {
                                window.state.fromOpen = false;
                                window.state.toOpen = false;
                                renderPicker('from');
                                renderPicker('to');
                                return;
                            }
                            e.preventDefault();
                        });
                        inp.addEventListener('input', () => {
                            inp.value = isFrom ? window.state.from : window.state.to;
                        });
                        inp.addEventListener('focus', () => {
                            if (isFrom) window.state.fromOpen = true;
                            else window.state.toOpen = true;
                            trackOpenCount();
                            renderPicker(isFrom ? 'from' : 'to');
                        });
                        inp.addEventListener('click', () => {
                            if (isFrom) window.state.fromOpen = true;
                            else window.state.toOpen = true;
                            trackOpenCount();
                            renderPicker(isFrom ? 'from' : 'to');
                        });
                    });

                    // react-onclickoutside closes open pickers on mousedown outside their field-group
                    document.addEventListener('mousedown', (e) => {
                        if (window.state.fromOpen && !document.getElementById('from-group').contains(e.target)) {
                            window.state.fromOpen = false;
                            renderPicker('from');
                        }
                        if (window.state.toOpen && !document.getElementById('to-group').contains(e.target)) {
                            window.state.toOpen = false;
                            renderPicker('to');
                        }
                    });
                </script>
            `);

            await executeAction(page, { action: 'fill', id: 'agent-from', value: '12/2017' });
            await executeAction(page, { action: 'fill', id: 'agent-to', value: '10/2018' });

            const result = await page.evaluate(() => ({
                from: document.getElementById('fromInput').value,
                to: document.getElementById('toInput').value,
                fromOpen: window.state.fromOpen,
                toOpen: window.state.toOpen,
                maxSimultaneousOpen: window.state.maxSimultaneousOpen
            }));

            assert.equal(result.from, '12/2017');
            assert.equal(result.to, '10/2018');
            assert.equal(result.fromOpen, false, 'From calendar should be closed after selection');
            assert.equal(result.toOpen, false, 'To calendar should be closed after selection');
            assert.equal(result.maxSimultaneousOpen, 1, 'Should never open two calendars at the same time');
        } finally {
            await page.close();
        }
    });

    it('falls back to custom month-year popup when typing into an unmarked date input does not stick', async () => {
        const page = await browser.newPage();
        try {
            await page.setContent(`
                <div class="custom-date-field">
                    <input type="text" id="startDate" data-arf-id="agent-start" value="">
                    <div id="popup" role="dialog" style="display:none">
                        <div class="header">
                            <button type="button" aria-label="Previous Year">&lt;</button>
                            <span class="react-datepicker__current-month">2026</span>
                            <button type="button" aria-label="Next Year">&gt;</button>
                        </div>
                        <div role="listbox" aria-label="month  2026-03">
                            <div role="option" aria-label="Choose May 2026">May</div>
                            <div role="option" aria-label="Choose June 2026">Jun</div>
                        </div>
                    </div>
                </div>
                <script>
                    let year = 2026;
                    const inp = document.getElementById('startDate');
                    const popup = document.getElementById('popup');
                    const header = popup.querySelector('.react-datepicker__current-month');
                    const lb = popup.querySelector('[role="listbox"]');
                    function syncYear() {
                        header.textContent = String(year);
                        lb.setAttribute('aria-label', 'month  ' + year + '-03');
                        popup.querySelectorAll('[role="option"]').forEach(o => {
                            const name = o.textContent === 'May' ? 'May' : 'June';
                            o.setAttribute('aria-label', 'Choose ' + name + ' ' + year);
                        });
                    }
                    inp.addEventListener('focus', () => { popup.style.display = 'block'; });
                    inp.addEventListener('input', () => { inp.value = ''; }); // typing ignored
                    popup.querySelector('[aria-label="Previous Year"]').addEventListener('click', () => { year--; syncYear(); });
                    popup.querySelector('[aria-label="Next Year"]').addEventListener('click', () => { year++; syncYear(); });
                    popup.querySelectorAll('[role="option"]').forEach(o => {
                        o.addEventListener('click', () => {
                            const m = o.textContent === 'May' ? '05' : '06';
                            inp.value = m + '/' + year;
                            popup.style.display = 'none';
                        });
                    });
                </script>
            `);

            await executeAction(page, { action: 'fill', id: 'agent-start', value: '2024-06' });
            const val = await page.locator('#startDate').inputValue();
            const visible = await page.locator('#popup').isVisible();
            assert.equal(val, '06/2024');
            assert.equal(visible, false);
        } finally {
            await page.close();
        }
    });
});

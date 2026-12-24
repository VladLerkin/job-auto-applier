const fs = require('fs');
const path = require('path');
const { logToFile } = require('./logger');
const { askGemini } = require('./gemini');
const { askLocalLLM } = require('./local-llm');
const { askAgy } = require('./agy');
const { extractDOM } = require('./dom-extractor');

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_FULL = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
];

/**
 * Parse common date strings (MM/YYYY, MM/YY, YYYY-MM, YYYY-MM-DD, MM/DD/YYYY, "Dec 2017", "December 2017")
 * into { year, month, day } or null if the value is not a recognized date.
 */
function parseDateValue(raw) {
    if (typeof raw !== 'string') return null;
    const str = raw.trim();
    if (!str) return null;

    // YYYY-MM-DD or YYYY/MM/DD
    let m = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (m) {
        const year = parseInt(m[1], 10);
        const month = parseInt(m[2], 10);
        const day = parseInt(m[3], 10);
        if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            return { year, month, day };
        }
        return null;
    }

    // YYYY-MM or YYYY/MM
    m = str.match(/^(\d{4})[-/](\d{1,2})$/);
    if (m) {
        const year = parseInt(m[1], 10);
        const month = parseInt(m[2], 10);
        if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12) {
            return { year, month, day: null };
        }
        return null;
    }

    // MM/YYYY or M/YYYY or MM-YYYY
    m = str.match(/^(\d{1,2})[-/](\d{4})$/);
    if (m) {
        const month = parseInt(m[1], 10);
        const year = parseInt(m[2], 10);
        if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12) {
            return { year, month, day: null };
        }
        return null;
    }

    // MM/YY or M/YY
    m = str.match(/^(\d{1,2})\/(\d{2})$/);
    if (m) {
        const month = parseInt(m[1], 10);
        const yy = parseInt(m[2], 10);
        if (month >= 1 && month <= 12) {
            const currentYY = new Date().getFullYear() % 100;
            const year = yy <= currentYY + 10 ? 2000 + yy : 1900 + yy;
            return { year, month, day: null };
        }
        return null;
    }

    // MM/DD/YYYY or DD/MM/YYYY
    m = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (m) {
        let first = parseInt(m[1], 10);
        let second = parseInt(m[2], 10);
        const year = parseInt(m[3], 10);
        if (year < 1900 || year > 2100) return null;
        let month = first;
        let day = second;
        if (first > 12 && second <= 12) {
            day = first;
            month = second;
        }
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            return { year, month, day };
        }
        return null;
    }

    // "Dec 2017", "December 2017", "Dec, 2017"
    m = str.match(/^([A-Za-z]+)\.?,?\s+(\d{4})$/);
    if (m) {
        const token = m[1].toLowerCase();
        const year = parseInt(m[2], 10);
        const idx = MONTH_SHORT.findIndex((s, i) => s.toLowerCase() === token || MONTH_FULL[i].toLowerCase() === token);
        if (idx !== -1 && year >= 1900 && year <= 2100) {
            return { year, month: idx + 1, day: null };
        }
        return null;
    }

    return null;
}

/**
 * Close any currently open custom datepicker popups (e.g. react-datepicker)
 * so multiple calendars are never open simultaneously or obstructing inputs.
 */
async function closeOpenDatePickers(page, frame) {
    const hasOpen = await frame.evaluate(() => {
        const poppers = document.querySelectorAll('.react-datepicker-popper, .react-datepicker, [role="listbox"][aria-label^="month " i]');
        for (const el of poppers) {
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) return true;
        }
        return false;
    }).catch(() => false);
    if (!hasOpen) return;

    await page.keyboard.press('Escape').catch(() => {});
    await frame.evaluate(() => {
        const active = document.activeElement;
        if (active && active !== document.body && typeof active.blur === 'function') {
            active.blur();
        }
        document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
        document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    }).catch(() => {});
    await page.waitForTimeout(120);
}

/**
 * Check if a custom datepicker popup (such as react-datepicker) is open for targetLocator,
 * and if so, select the parsed { year, month, day } via the calendar UI and ensure it closes.
 *
 * @returns {Promise<boolean>} true if date was selected via datepicker popup, false otherwise.
 */
async function fillDatePicker(page, targetLocator, targetFrame, parsedDate, { alreadyOpen = false } = {}) {
    if (!parsedDate || !parsedDate.year || !parsedDate.month) return false;

    try {
        if (!alreadyOpen) {
            await closeOpenDatePickers(page, targetFrame);
            try {
                await targetLocator.click({ timeout: 2000 });
            } catch (e) {
                await targetLocator.click({ force: true, timeout: 2000 });
            }
            await page.waitForTimeout(200);
        }

        // Locate and tag the active popup belonging to targetLocator
        const foundPopup = await targetLocator.evaluate(el => {
            const root = el.getRootNode();
            root.querySelectorAll('[data-arf-active-dp]').forEach(n => n.removeAttribute('data-arf-active-dp'));

            const isVisible = (node) => {
                if (!node) return false;
                const r = node.getBoundingClientRect();
                if (r.width <= 0 || r.height <= 0) return false;
                const st = window.getComputedStyle(node);
                return st.display !== 'none' && st.visibility !== 'hidden';
            };

            // 1. Search ancestors (up to 4 levels) scoped to this single datepicker field
            let anc = el.parentElement;
            for (let i = 0; i < 4 && anc && anc.tagName !== 'FORM' && anc.tagName !== 'BODY'; i++) {
                if (anc.querySelectorAll('.react-datepicker-wrapper').length > 1) break;
                const candidates = anc.querySelectorAll('.react-datepicker, .react-datepicker-popper');
                for (const c of candidates) {
                    if (isVisible(c)) {
                        c.setAttribute('data-arf-active-dp', '1');
                        return true;
                    }
                }
                const listboxes = anc.querySelectorAll('[role="listbox"][aria-label*="month" i]');
                for (const lb of listboxes) {
                    if (isVisible(lb)) {
                        const container = lb.closest('.react-datepicker, .react-datepicker-popper, [role="dialog"]') || lb.parentElement || lb;
                        container.setAttribute('data-arf-active-dp', '1');
                        return true;
                    }
                }
                anc = anc.parentElement;
            }

            // 2. Fallback for portal-rendered popups attached to body/root
            const allPopups = Array.from(root.querySelectorAll('.react-datepicker, .react-datepicker-popper')).filter(isVisible);
            if (allPopups.length > 0) {
                allPopups[allPopups.length - 1].setAttribute('data-arf-active-dp', '1');
                return true;
            }
            const allListboxes = Array.from(root.querySelectorAll('[role="listbox"][aria-label*="month" i]')).filter(isVisible);
            if (allListboxes.length > 0) {
                const lb = allListboxes[allListboxes.length - 1];
                const container = lb.closest('.react-datepicker, .react-datepicker-popper, [role="dialog"]') || lb.parentElement || lb;
                container.setAttribute('data-arf-active-dp', '1');
                return true;
            }
            return false;
        }).catch(() => false);

        if (!foundPopup) return false;

        const popup = targetFrame.locator('[data-arf-active-dp="1"]').first();
        const targetYearStr = String(parsedDate.year);
        const monthIndex = parsedDate.month - 1;
        const shortMonth = MONTH_SHORT[monthIndex];
        const fullMonth = MONTH_FULL[monthIndex];

        // 1. Select the target year
        const yearSelectResult = await popup.evaluate((p, yr) => {
            const selects = Array.from(p.querySelectorAll('select'));
            for (const sel of selects) {
                const opts = Array.from(sel.options || []);
                const looksLikeYearSelect = opts.some(o => /^\d{4}$/.test((o.text || o.value || '').trim()));
                if (!looksLikeYearSelect) continue;
                const match = opts.find(o => (o.value || '').trim() === yr || (o.text || '').trim() === yr);
                if (!match) return { found: true, available: false };
                sel.setAttribute('data-arf-dp-year-select', '1');
                return { found: true, available: true, value: match.value };
            }
            return { found: false, available: false };
        }, targetYearStr).catch(() => ({ found: false, available: false }));

        if (yearSelectResult.found) {
            if (!yearSelectResult.available) {
                console.log(`[DatePicker] Target year ${targetYearStr} is not available in year dropdown.`);
                return false;
            }
            const yearSelect = popup.locator('[data-arf-dp-year-select="1"]').first();
            await yearSelect.selectOption(yearSelectResult.value, { timeout: 2000 });
            await page.waitForTimeout(150);
        } else {
            // Navigate year via Previous/Next buttons if no year <select> exists
            for (let step = 0; step < 30; step++) {
                const currentYear = await popup.evaluate(p => {
                    const header = p.querySelector('.react-datepicker__current-month, .react-datepicker-year-header, [class*="header"]');
                    const txt = (header ? header.textContent : p.textContent) || '';
                    const m = txt.match(/\b(19|20)\d{2}\b/);
                    if (m) return parseInt(m[0], 10);
                    const lb = p.querySelector('[role="listbox"][aria-label]');
                    if (lb) {
                        const lm = lb.getAttribute('aria-label').match(/\b(19|20)\d{2}\b/);
                        if (lm) return parseInt(lm[0], 10);
                    }
                    return null;
                }).catch(() => null);
                if (currentYear === null || currentYear === parsedDate.year) break;
                const dir = parsedDate.year < currentYear ? 'prev' : 'next';
                const navBtn = dir === 'prev'
                    ? popup.locator('button[aria-label*="Previous" i], .react-datepicker__navigation--previous').first()
                    : popup.locator('button[aria-label*="Next" i], .react-datepicker__navigation--next').first();
                if (await navBtn.count().catch(() => 0) === 0) break;
                await navBtn.click({ timeout: 1000 }).catch(() => {});
                await page.waitForTimeout(80);
            }
        }

        // 2. Check if this is a Month-Year picker (grid of Jan..Dec options)
        const monthTargetFound = await popup.evaluate((p, { idx, shortName, fullName }) => {
            p.querySelectorAll('[data-arf-dp-target]').forEach(n => n.removeAttribute('data-arf-dp-target'));
            const candidates = Array.from(p.querySelectorAll('[role="option"], .react-datepicker__month-text, button'));
            const shortLower = shortName.toLowerCase();
            const fullLower = fullName.toLowerCase();

            for (const el of candidates) {
                const cls = typeof el.className === 'string' ? el.className : '';
                const ariaLabel = (el.getAttribute('aria-label') || '').trim();
                const ariaLower = ariaLabel.toLowerCase();
                const text = (el.innerText || el.textContent || '').trim().replace(/\.$/, '').toLowerCase();

                const isDisabled = el.disabled ||
                    el.getAttribute('aria-disabled') === 'true' ||
                    cls.includes('disabled') ||
                    ariaLower.startsWith('not available');

                const matchesClass = new RegExp(`(?:^|\\s)react-datepicker__month-${idx}(?:\\s|$)`).test(cls);
                const matchesText = text === shortLower || text === fullLower;
                const matchesAria = ariaLower.includes(`choose ${fullLower}`) || ariaLower.includes(`choose ${shortLower}`);

                if (matchesClass || matchesText || matchesAria) {
                    if (isDisabled) return { found: true, disabled: true };
                    el.setAttribute('data-arf-dp-target', '1');
                    return { found: true, disabled: false };
                }
            }
            return { found: false, disabled: false };
        }, { idx: monthIndex, shortName: shortMonth, fullName: fullMonth }).catch(() => ({ found: false, disabled: false }));

        if (monthTargetFound.found) {
            if (monthTargetFound.disabled) {
                console.log(`[DatePicker] Target month ${fullMonth} ${targetYearStr} is disabled/not available.`);
                return false;
            }
            const monthEl = popup.locator('[data-arf-dp-target="1"]').first();
            await monthEl.click({ timeout: 2000 });
            await page.waitForTimeout(200);
            return true;
        }

        // 3. Full Day-Month-Year picker fallback
        const monthSelectResult = await popup.evaluate((p, { idx, shortName, fullName }) => {
            const selects = Array.from(p.querySelectorAll('select'));
            for (const sel of selects) {
                const opts = Array.from(sel.options || []);
                const looksLikeMonth = opts.some(o => /january|february|march/i.test(o.text || ''));
                if (!looksLikeMonth) continue;
                const match = opts.find(o => {
                    const t = (o.text || '').trim().toLowerCase();
                    return t === fullName.toLowerCase() || t === shortName.toLowerCase() || o.value === String(idx);
                });
                if (!match) return { found: true, available: false };
                sel.setAttribute('data-arf-dp-month-select', '1');
                return { found: true, available: true, value: match.value };
            }
            return { found: false, available: false };
        }, { idx: monthIndex, shortName: shortMonth, fullName: fullMonth }).catch(() => ({ found: false, available: false }));

        if (monthSelectResult.found && monthSelectResult.available) {
            await popup.locator('[data-arf-dp-month-select="1"]').first().selectOption(monthSelectResult.value, { timeout: 2000 });
            await page.waitForTimeout(150);
        }

        const targetDay = parsedDate.day || 1;
        const dayFound = await popup.evaluate((p, dayNum) => {
            p.querySelectorAll('[data-arf-dp-target]').forEach(n => n.removeAttribute('data-arf-dp-target'));
            const days = Array.from(p.querySelectorAll('.react-datepicker__day, [role="gridcell"], [role="option"]'));
            for (const el of days) {
                const cls = typeof el.className === 'string' ? el.className : '';
                const ariaLower = (el.getAttribute('aria-label') || '').toLowerCase();
                if (cls.includes('outside-month') || cls.includes('disabled') || el.getAttribute('aria-disabled') === 'true' || ariaLower.startsWith('not available')) {
                    continue;
                }
                const text = (el.innerText || el.textContent || '').trim();
                if (text === String(dayNum)) {
                    el.setAttribute('data-arf-dp-target', '1');
                    return true;
                }
            }
            return false;
        }, targetDay).catch(() => false);

        if (dayFound) {
            await popup.locator('[data-arf-dp-target="1"]').first().click({ timeout: 2000 });
            await page.waitForTimeout(200);
            return true;
        }

        return false;
    } finally {
        await targetFrame.evaluate(() => {
            document.querySelectorAll('[data-arf-active-dp]').forEach(n => n.removeAttribute('data-arf-active-dp'));
            document.querySelectorAll('[data-arf-dp-target]').forEach(n => n.removeAttribute('data-arf-dp-target'));
            document.querySelectorAll('[data-arf-dp-year-select]').forEach(n => n.removeAttribute('data-arf-dp-year-select'));
            document.querySelectorAll('[data-arf-dp-month-select]').forEach(n => n.removeAttribute('data-arf-dp-month-select'));
        }).catch(() => {});
        await closeOpenDatePickers(page, targetFrame);
    }
}

/**
 * Execute a single action on the page (fill, click, clickText, selectOption, selectNative).
 */
async function executeAction(page, action) {
    let targetLocator = null;
    let targetFrame = null;

    if (action.action !== 'clickText') {
        const selector = `[data-arf-id="${action.id}"]`;
        for (const frame of page.frames()) {
            const loc = frame.locator(selector).first();
            const count = await loc.count().catch(() => 0);
            if (count > 0) {
                targetLocator = loc;
                targetFrame = frame;
                break;
            }
        }
        if (!targetLocator) throw new Error(`Could not find element ${action.id} in any frame`);
    }

    if (action.action === 'fill') {
        const { tagName, inputType, isContentEditable, isDatePickerInput, isReadOnly } = await targetLocator.evaluate(el => {
            const cls = typeof el.className === 'string' ? el.className.toLowerCase() : '';
            const inDatePicker = Boolean(
                el.closest('.react-datepicker-wrapper, .react-datepicker__input-container') ||
                cls.includes('datepicker') ||
                cls.includes('date-picker')
            );
            return {
                tagName: el.tagName,
                inputType: el.type || '',
                isContentEditable: Boolean(el.isContentEditable),
                isDatePickerInput: inDatePicker,
                isReadOnly: Boolean(el.readOnly)
            };
        }).catch(() => ({ tagName: '', inputType: '', isContentEditable: false, isDatePickerInput: false, isReadOnly: false }));
        
        // If Gemini tried to fill a button, link, or non-editable div (custom comboboxes), convert it to selectOption
        if (tagName !== 'INPUT' && tagName !== 'TEXTAREA' && !isContentEditable) {
            console.log(`[Warning] Gemini tried to 'fill' a ${tagName} (${action.id}). Converting to selectOption...`);
            action.action = 'selectOption';
            action.select = action.value;
            // Recursively call executeAction to handle it as selectOption
            return executeAction(page, action);
        }

        const parsedDate = !['date', 'month', 'time'].includes(inputType) ? parseDateValue(action.value) : null;

        // Custom datepicker widgets (e.g. react-datepicker on Phenom): select via calendar popup directly
        if (parsedDate && (isDatePickerInput || isReadOnly)) {
            const picked = await fillDatePicker(page, targetLocator, targetFrame, parsedDate);
            if (picked) {
                await page.waitForTimeout(200);
                return;
            }
        }
        
        try {
            if (isContentEditable) {
                await targetLocator.click({ timeout: 1000 });
                await targetLocator.fill(action.value, { timeout: 2000 });
            } else if (action.value.length > 50 || ['date', 'month', 'time'].includes(inputType)) {
                await targetLocator.fill(action.value, { timeout: 1000 });
            } else {
                await targetLocator.fill('', { timeout: 1000 }); // Clear first
                await targetLocator.pressSequentially(action.value, { delay: 1, timeout: 5000 });
            }
        } catch (e) {
            throw new Error(`Could not fill element ${action.id}: ${e.message}`);
        }

        // Fallback: if typing a date opened a custom calendar popup and the typed value didn't stick, pick from the popup
        if (parsedDate) {
            const currentVal = await targetLocator.inputValue().catch(() => '');
            const currentParsed = parseDateValue(currentVal);
            const valueMatches = currentParsed &&
                currentParsed.year === parsedDate.year &&
                currentParsed.month === parsedDate.month &&
                (!parsedDate.day || !currentParsed.day || currentParsed.day === parsedDate.day);
            if (!valueMatches) {
                const picked = await fillDatePicker(page, targetLocator, targetFrame, parsedDate, { alreadyOpen: true });
                if (!picked) {
                    await closeOpenDatePickers(page, targetFrame);
                }
            } else {
                await closeOpenDatePickers(page, targetFrame);
            }
        }
        await page.waitForTimeout(200);

    } else if (action.action === 'click') {
        try {
            await targetLocator.click({ force: true, timeout: 500 });
        } catch (e) {
            console.log(`Playwright click failed for ${action.id}, trying native DOM click fallback...`);
            try {
                await targetLocator.evaluate(el => {
                    el.click();
                    if (el.labels && el.labels.length > 0) {
                        el.labels[0].click();
                    } else if (el.id) {
                        const safeId = el.id.replace(/"/g, '\\"');
                        const label = document.querySelector(`label[for="${safeId}"]`);
                        if (label) label.click();
                    }
                });
            } catch (e2) {
                throw new Error(`Could not click element ${action.id}: ${e.message} and fallback failed: ${e2.message}`);
            }
        }
        await page.waitForTimeout(200);

    } else if (action.action === 'clickText') {
        const isExact = action.exact === true;
        let clicked = false;
        
        for (const frame of page.frames()) {
            const elements = await frame.getByText(action.value, { exact: isExact }).elementHandles().catch(() => []);
            for (let el of elements) {
                try {
                    await el.click({ force: true, timeout: 500 });
                    clicked = true;
                    break;
                } catch(e) { }
            }
            if (clicked) break;
        }
        
        // Fallback: search inside Shadow DOM via evaluate
        if (!clicked) {
            for (const frame of page.frames()) {
                clicked = await frame.evaluate(({ searchText, exact }) => {
                    function findInShadow(root, text, exactMatch) {
                        const allNodes = root.querySelectorAll('*');
                        for (const node of allNodes) {
                            const nodeText = (node.innerText || node.textContent || '').trim();
                            const matches = exactMatch ? nodeText === text : nodeText.includes(text);
                            if (matches && node.offsetParent !== null) {
                                node.click();
                                return true;
                            }
                            if (node.shadowRoot) {
                                const found = findInShadow(node.shadowRoot, text, exactMatch);
                                if (found) return true;
                            }
                        }
                        return false;
                    }
                    return findInShadow(document, searchText, exact);
                }, { searchText: action.value, exact: isExact }).catch(() => false);
                
                if (clicked) break;
            }
        }
        if (!clicked) {
            throw new Error(`No clickable element found with text: ${action.value}`);
        }
        await page.waitForTimeout(200);

    } else if (action.action === 'selectNative') {
        let selected = false;
        const optionValue = await targetLocator.evaluate((selectNode, matchText) => {
            if (!selectNode.options) return null;
            const lowerMatch = matchText.toLowerCase().trim();
            for (let opt of selectNode.options) {
                if (opt.text.trim().toLowerCase() === lowerMatch) return opt.value;
            }
            for (let opt of selectNode.options) {
                if (opt.text.trim().toLowerCase().includes(lowerMatch)) return opt.value;
            }
            return null;
        }, action.value).catch(() => null);

        if (optionValue !== null) {
            try { await targetLocator.selectOption(optionValue, { force: true, timeout: 2000 }); selected = true; } catch(e) {}
        }
        if (!selected) await targetLocator.selectOption({ label: action.value }, { force: true, timeout: 2000 });
        await page.waitForTimeout(200);

    } else if (action.action === 'selectOption') {
        // Handle combobox/autocomplete fields (Country/Region, City with search)
        const tagName = await targetLocator.evaluate(el => el.tagName).catch(() => '');
        if (tagName === 'SELECT') {
            let selected = false;
            const optionValue = await targetLocator.evaluate((selectNode, matchText) => {
                if (!selectNode.options) return null;
                const lowerMatch = matchText.toLowerCase().trim();
                for (let opt of selectNode.options) {
                    if (opt.text.trim().toLowerCase() === lowerMatch) return opt.value;
                }
                for (let opt of selectNode.options) {
                    if (opt.text.trim().toLowerCase().includes(lowerMatch)) return opt.value;
                }
                return null;
            }, action.select || action.value).catch(() => null);

            if (optionValue !== null) {
                try { await targetLocator.selectOption(optionValue, { force: true, timeout: 2000 }); selected = true; } catch(e) {}
            }
            if (!selected) await targetLocator.selectOption({ label: action.select || action.value }, { force: true, timeout: 2000 });
            await page.waitForTimeout(200);
        } else {
            // 1. Click on the element to focus/open it
            const elemMeta = await targetLocator.evaluate(el => {
                const cls = typeof el.className === 'string' ? el.className : '';
                const isSapSelect = Boolean(el.classList && el.classList.contains('sapMSlt'));
                const isReadOnlyInput = Boolean(
                    el.readOnly ||
                    el.getAttribute('aria-readonly') === 'true' ||
                    el.getAttribute('inputmode') === 'none' ||
                    cls.includes('dummyInput')
                );
                const hasReactSelectControl = Boolean(
                    el.closest('[class*="-control"], .select__control, .dropdown__control')
                );
                return { isSapSelect, isReadOnlyInput, hasReactSelectControl };
            }).catch(() => ({ isSapSelect: false, isReadOnlyInput: false, hasReactSelectControl: false }));

            const reactControlLocator = targetLocator.locator(
                'xpath=ancestor::*[contains(@class, "-control") or contains(@class, "select__control") or contains(@class, "dropdown__control")][1]'
            );

            // For SAPUI5 sap.m.Select wrappers (.sapMSlt), click the inner arrow/label span directly
            // because child spans cover the wrapper and can cause Playwright hit-target issues.
            if (elemMeta.isSapSelect) {
                const trigger = targetLocator.locator('.sapMSltArrow, .sapMSltLabel, [id$="-arrow"], [id$="-label"]').first();
                if (await trigger.count().catch(() => 0) > 0) {
                    await trigger.click({ timeout: 2000 }).catch(() => targetLocator.click({ force: true, timeout: 2000 }));
                } else {
                    await targetLocator.click({ force: true, timeout: 2000 });
                }
            } else if (elemMeta.isReadOnlyInput && elemMeta.hasReactSelectControl) {
                // Non-searchable react-select uses an off-screen 1px dummyInput (css-*-dummyInput)
                // that fails Playwright viewport checks; click its visible -control wrapper instead.
                await reactControlLocator.click({ timeout: 2000 }).catch(() => targetLocator.click({ force: true, timeout: 2000 }));
            } else {
                try {
                    await targetLocator.click({ timeout: 2000 });
                } catch (e) {
                    if (elemMeta.hasReactSelectControl) {
                        await reactControlLocator.click({ timeout: 2000 }).catch(() => targetLocator.click({ force: true, timeout: 2000 }));
                    } else {
                        await targetLocator.click({ force: true, timeout: 2000 });
                    }
                }
            }
            await page.waitForTimeout(100);

            // 2. Clear existing value and type search text (only if it's a writable input)
            const isInput = tagName === 'INPUT' || tagName === 'TEXTAREA';
            const inputType = isInput ? await targetLocator.evaluate(el => el.type || '').catch(() => '') : '';
            const canTypeSearch = isInput && inputType !== 'button' && inputType !== 'submit' && !elemMeta.isReadOnlyInput;

            const typeSearchText = async (query) => {
                if (!canTypeSearch || !query) return;
                try {
                    await targetLocator.fill('', { timeout: 1000 });
                    await targetLocator.pressSequentially(query, { delay: 15, timeout: 5000 });
                } catch (e) {
                    // Ignore typing errors on custom comboboxes
                }
            };

            if (canTypeSearch && action.search) {
                await typeSearchText(action.search);
            }

            // 3. Find and click the best matching option, polling for async dropdowns (e.g. City / Skill APIs)
            let optionClicked = false;
            let selectText = action.select || action.value;
            if (!selectText) throw new Error("No select or value provided for selectOption");
            let matchText = selectText.toLowerCase().trim();
            let altMatchText = selectText.includes(',') ? selectText.split(',')[0].trim().toLowerCase() : null;

            const OPTION_SELECTOR = 'spl-select-option, spl-autocomplete-option, [role="option"], [role="listbox"] li, .sapMSelectListItem, [class*="-option"], [class*="__option"], [class*="dropdown"] li, [class*="dropdown"] a, [class*="menu"] li';

            const tryClickSemanticOption = async () => {
                const foundTarget = await targetFrame.evaluate(({ arfId, optSelector, mText, aText }) => {
                    const clearAttr = (root) => {
                        root.querySelectorAll('[data-arf-opt-target]').forEach(n => n.removeAttribute('data-arf-opt-target'));
                        for (const el of root.querySelectorAll('*')) {
                            if (el.shadowRoot) clearAttr(el.shadowRoot);
                        }
                    };
                    clearAttr(document);

                    const findInShadows = (root, predicate) => {
                        const found = predicate(root);
                        if (found) return found;
                        for (const el of root.querySelectorAll('*')) {
                            if (el.shadowRoot) {
                                const res = findInShadows(el.shadowRoot, predicate);
                                if (res) return res;
                            }
                        }
                        return null;
                    };

                    const collectInShadows = (root, selector, out) => {
                        try {
                            root.querySelectorAll(selector).forEach(n => out.push(n));
                        } catch (e) {}
                        for (const el of root.querySelectorAll('*')) {
                            if (el.shadowRoot) collectInShadows(el.shadowRoot, selector, out);
                        }
                    };

                    const isVisible = (node) => {
                        if (!node || !node.getBoundingClientRect) return false;
                        const r = node.getBoundingClientRect();
                        if (r.width <= 0 || r.height <= 0) return false;
                        try {
                            const st = window.getComputedStyle(node);
                            if (st.display === 'none' || st.visibility === 'hidden') return false;
                        } catch (e) {}
                        return true;
                    };

                    const targetEl = findInShadows(document, r => r.querySelector(`[data-arf-id="${arfId}"]`));
                    const ownControl = targetEl ? targetEl.closest('[class*="-control"], .select__control, .dropdown__control') : null;

                    // Scope to the combobox's own aria-controls listbox if present and visible
                    let searchRoot = document;
                    const ariaControls = targetEl ? (targetEl.getAttribute('aria-controls') || '').trim() : '';
                    if (ariaControls) {
                        const firstId = ariaControls.split(/\s+/)[0];
                        if (firstId) {
                            const safeId = firstId.replace(/"/g, '\\"');
                            const controlled = findInShadows(document, r => r.querySelector(`[id="${safeId}"]`));
                            if (controlled && isVisible(controlled)) {
                                searchRoot = controlled;
                            }
                        }
                    }

                    const candidates = [];
                    collectInShadows(searchRoot, optSelector, candidates);
                    // Fallback to whole document if controlled listbox had no matching options (e.g. portal)
                    if (candidates.length === 0 && searchRoot !== document) {
                        collectInShadows(document, optSelector, candidates);
                    }

                    let bestEl = null;
                    let bestScore = Infinity;

                    for (const el of candidates) {
                        if (ownControl && ownControl.contains(el)) continue;
                        if (!isVisible(el)) continue;

                        let rawText = (el.innerText || '').trim();
                        if (!rawText) rawText = (el.textContent || '').trim();
                        const optionText = rawText.replace(/\s+/g, ' ').toLowerCase().trim();
                        if (!optionText) continue;

                        let score = Infinity;
                        if (optionText === mText) score = 0;
                        else if (aText && optionText === aText) score = 1;
                        else if (optionText.startsWith(mText)) score = 2;
                        else if (aText && optionText.startsWith(aText)) score = 3;
                        else if (optionText.includes(mText)) score = 4;
                        else if (aText && optionText.includes(aText)) score = 5;

                        if (score < bestScore) {
                            bestScore = score;
                            bestEl = el;
                            if (score === 0) break;
                        }
                    }

                    if (!bestEl) return false;

                    // For Web Components like SmartRecruiters <spl-select-option>, the host element has no own hit point
                    // while its inner Shadow DOM <div role="option"> accepts clicks and commits the selection.
                    let clickEl = bestEl;
                    if (bestEl.getAttribute('role') !== 'option') {
                        const innerOpt = findInShadows(bestEl, r => {
                            const opt = r.querySelector('[role="option"]');
                            return opt && isVisible(opt) ? opt : null;
                        });
                        if (innerOpt) clickEl = innerOpt;
                    }

                    clickEl.setAttribute('data-arf-opt-target', '1');
                    return true;
                }, { arfId: action.id, optSelector: OPTION_SELECTOR, mText: matchText, aText: altMatchText }).catch(() => false);

                if (!foundTarget) return false;

                const clickTarget = targetFrame.locator('[data-arf-opt-target="1"]').first();
                try {
                    await clickTarget.click({ timeout: 2000 });
                } catch (e) {
                    await clickTarget.click({ force: true, timeout: 1000 });
                } finally {
                    await targetFrame.evaluate(() => {
                        const clear = (root) => {
                            root.querySelectorAll('[data-arf-opt-target]').forEach(n => n.removeAttribute('data-arf-opt-target'));
                            for (const el of root.querySelectorAll('*')) {
                                if (el.shadowRoot) clear(el.shadowRoot);
                            }
                        };
                        clear(document);
                    }).catch(() => {});
                }
                return true;
            };

            const pollSemanticOptions = async (maxWaitMs) => {
                const deadline = Date.now() + maxWaitMs;
                while (Date.now() <= deadline) {
                    if (await tryClickSemanticOption()) return true;
                    if (Date.now() >= deadline) break;
                    await page.waitForTimeout(200);
                }
                return false;
            };

            // Initial short pause so menus/debounced requests can start, then poll until options appear
            await page.waitForTimeout(150);
            const hasCommaInSearch = Boolean(action.search && action.search.includes(','));
            const initialPollMs = canTypeSearch && action.search ? (hasCommaInSearch ? 1800 : 3000) : 1200;
            optionClicked = await pollSemanticOptions(initialPollMs);

            // If search was "City, Country" and returned no options (e.g. EPAM City API only accepts "City"),
            // retry searching with just the part before the comma.
            if (!optionClicked && canTypeSearch && hasCommaInSearch) {
                const shortSearch = action.search.split(',')[0].trim();
                if (shortSearch && shortSearch !== action.search.trim()) {
                    await typeSearchText(shortSearch);
                    await page.waitForTimeout(150);
                    optionClicked = await pollSemanticOptions(2500);
                }
            }

            // If searchable input had no action.search provided and no options appeared on click (e.g. AsyncSelect),
            // type the short select text and poll for options.
            if (!optionClicked && canTypeSearch && !action.search) {
                const fallbackQuery = selectText.includes(',') ? selectText.split(',')[0].trim() : selectText.trim();
                if (fallbackQuery) {
                    await typeSearchText(fallbackQuery);
                    await page.waitForTimeout(150);
                    optionClicked = await pollSemanticOptions(2500);
                }
            }

            // Fallback Strategy A: getByText for custom dropdowns without semantic option roles/classes
            // (excludes elements inside the combobox's own -control container to avoid clicking selected values/placeholders)
            if (!optionClicked) {
                try {
                    const textMatch = targetFrame.getByText(altMatchText || matchText);
                    const count = await textMatch.count();
                    for (let i = 0; i < count; i++) {
                        const el = textMatch.nth(i);
                        if (await el.isVisible()) {
                            const meta = await el.evaluate((node, arfId) => {
                                const tag = node.tagName;
                                const ownControl = document.querySelector(`[data-arf-id="${arfId}"]`)?.closest('[class*="-control"], .select__control, .dropdown__control');
                                const insideOwnControl = Boolean(ownControl && ownControl.contains(node));
                                return { tag, insideOwnControl };
                            }, action.id).catch(() => ({ tag: '', insideOwnControl: false }));
                            if (!meta.insideOwnControl && !['INPUT', 'TEXTAREA', 'FORM', 'BODY', 'HTML'].includes(meta.tag)) {
                                const text = (await el.innerText({ timeout: 1000 }).catch(() => '')).toLowerCase().trim();
                                if (text === matchText || text === altMatchText || text.startsWith(matchText) || (altMatchText && text.startsWith(altMatchText))) {
                                    await el.click({ force: true, timeout: 1000 });
                                    optionClicked = true;
                                    break;
                                }
                            }
                        }
                    }
                } catch (e) { /* try next strategy */ }
            }

            // Fallback Strategy B: Shadow DOM evaluate for the specific frame
            if (!optionClicked) {
                optionClicked = await targetFrame.evaluate(({ selectText, altText, arfId }) => {
                    const ownControl = document.querySelector(`[data-arf-id="${arfId}"]`)?.closest('[class*="-control"], .select__control, .dropdown__control');
                    function findOption(root, text, alt) {
                        const allNodes = root.querySelectorAll('*');
                        for (const node of allNodes) {
                            if (ownControl && ownControl.contains(node)) continue;
                            const tagName = node.tagName;
                            if (!['INPUT', 'TEXTAREA', 'FORM', 'BODY', 'HTML'].includes(tagName)) {
                                const nodeText = (node.innerText || node.textContent || '').toLowerCase().trim();
                                if (nodeText === text || nodeText === alt || nodeText.startsWith(text) || (alt && nodeText.startsWith(alt))) {
                                    if (node.children.length <= 2) {
                                        node.click();
                                        return true;
                                    }
                                }
                            }
                            if (node.shadowRoot) {
                                const found = findOption(node.shadowRoot, text, alt);
                                if (found) return true;
                            }
                        }
                        return false;
                    }
                    return findOption(document, selectText, altText);
                }, { selectText: matchText, altText: altMatchText, arfId: action.id }).catch(() => false);
            }

            if (!optionClicked) {
                throw new Error(`selectOption: Could not find and click option "${selectText}" after typing "${action.search || ''}"`);
            }
            await page.waitForTimeout(200);
        }
    }
}

/**
 * Build the LLM prompt for a given step.
 */
function buildPrompt(step, maxSteps, cvText, profileText, domState, errorPrompt, actionSummary) {
    return `
You are an autonomous web agent filling out a job application.
Step ${step + 1} of ${maxSteps}.
${errorPrompt}

Here is the user's CV:
---
${cvText}
---

Here are the user's Preferences / Notes:
---
${profileText || 'None'}
---

Here is the current DOM state (interactive elements, including their current values):
---
${JSON.stringify(domState, null, 2)}
---

Progress so far: ${actionSummary}

⚠️ CRITICAL RULE — SKIP ALREADY FILLED FIELDS:
- Look at the "value" field for each element. If a text field is ALREADY PRE-FILLED with correct data (e.g. your email, phone, location, or name), DO NOT touch it! 
- Only interact with fields that are empty ("value": "") or contain wrong data.
- If a radio or checkbox is already "checked": true, DO NOT click it again!
- The "context" field helps identify Yes/No buttons. Read the context to know what the button answers.

Decide what actions to take. Available actions: fill, click, clickText, selectOption, selectNative.

Rules:
0. PREFERENCES: ALWAYS prioritize the user's Preferences over generic assumptions! If they state they work remotely, select Remote=Yes. If they don't require sponsorship, select Sponsorship=No option.
1. SKIP already-filled fields and already-checked radios/checkboxes.

2. SEARCH DROPDOWN FIELDS (Country/Region, City, Title, Company, Office location):
   - Any field with a search icon (🔍) or role="combobox" is a search dropdown.
   - You MUST use "selectOption": { "action": "selectOption", "id": "<field id>", "search": "<search text>", "select": "<option to click>" }
   - Country/Region: { "action": "selectOption", "id": "<id>", "search": "Georgia", "select": "Georgia" }
   - City/Location: Search using "City, Country" or just "City". For 'select', provide "City, Country" as well (e.g. "Tbilisi, Georgia"). The script will handle matching it to country codes like "GEO" automatically.
   - Title: Use a GENERIC title! Search "Software" and select "Software Developer" or "Software Engineer".
   - Company: If it has a search icon, use selectOption. Otherwise use fill.
   - Do NOT use "fill" for search dropdown fields!

3. NATIVE <select> DROPDOWNS: tag="select" with "options" array → use "selectNative":
   { "action": "selectNative", "id": "<id>", "value": "Yes" }

4. RADIO BUTTONS: type="radio" or role="radio" → use "click".
5. CHECKBOXES & SWITCHES: type="checkbox", role="checkbox", or role="switch" → use "click" to toggle on (if "checked": false).
6. Phone Country Code: click "Country code" button, then clickText the correct country.

7. DATES - CRITICAL:
   - LOOK AT THE FIELD'S placeholder, label, or type to determine the format!
   - If the field expects MM/YYYY or MM/YY, use that exact format (e.g. "06/2023").
   - If the field is just for a "Year", output the 4-digit year (e.g. "2023").
   - If it's a standard date field (YYYY-MM-DD) or has no specific format indication, use YYYY-MM-DD.
   - Extract the EXACT month from the CV. NEVER default to January (01) unless CV only says a year!
   - For current jobs: check "I currently work here" checkbox.

8. EXPERIENCE - Fill the LAST 4 jobs from the CV, starting with the OLDEST first:
   - Fill oldest job first → click Save → click +Add → fill next oldest, etc.
   - For each entry: fill Title (selectOption), Company, Description, From date, To date → click Save.
   - Skip entries already completed (check Progress above).

9. EDUCATION - Fill and fix education entries:
   - If resume-parsed education cards already exist with an "Edit education ..." button whose label is missing the institution/school (e.g., ends with a trailing comma like "Edit education AWS Training for Developers ,"), DO NOT skip them and DO NOT return done!
   - Click those "Edit education ..." buttons (you may click multiple in one step) to expand them, then fill their required Institution* field using "selectOption" (using the provider/school from the CV, e.g. "LinkedIn Learning", "Coursera", "Microsoft", "Nintex", "EF SET", etc.) BEFORE clicking their "Save" buttons so the list does not re-render mid-step.
   - Otherwise, if education entries are missing altogether, click "+ Add" for education, fill School/Institution (selectOption if combobox), Degree, Field/Major, From date, To date → click Save.

10. Cover Letter: DO NOT fill — it is handled separately.

11. STRICT TRUTHFULNESS: 
    - NEVER invent or hallucinate facts, experiences, or projects that are not explicitly stated in the CV.
    - If a custom question asks about an experience you don't have according to the CV, answer with "No commercial experience with this" or similar.

12. LENGTH LIMITS: 
    - If a field has a "maxLength" attribute, your response MUST NOT exceed this length in characters. Be concise.

13. LOCATION / COUNTRY / WORK PERMIT RESTRICTION:
    - If a REQUIRED Country, Location, Citizenship, or Work Permit dropdown/field only offers options that do NOT include the candidate's actual country/citizenship/work permit (e.g. candidate is in Georgia and Georgia is missing from a required Country dropdown, or a required "Swiss Work Permit" / "US Work Authorization" field has no valid option matching the candidate), DO NOT fabricate an answer!
    - Instead, immediately return: { "done": true, "locationBlocked": true, "locationReason": "<short reason, e.g. Georgia not in required Country options / requires Swiss Work Permit>", "actions": [] }.

14. WHEN DONE: When all fillable fields are complete and you have nothing more to do,
    return { "done": true, "actions": [] } — this will STOP the agent and notify the user to review.
    DO NOT try to submit the form!

Return JSON (one of these two formats):
{ "actions": [ { "action": "fill", "id": "agent-12", "value": "text" }, ... ] }
OR when finished:
{ "done": true, "actions": [] }
`;
}

/**
 * Run the main 15-step form-filling loop.
 * @param {Object} page - Playwright page object
 * @param {Object} options - { cvText, apiKey, modelName, profileText, isCancelledFn, provider, localModelPath, agyModel }
 * @returns {Object} { success, allActions, message }
 */
async function fillForm(page, { cvText, apiKey, modelName, profileText, isCancelledFn, provider = 'gemini', localModelPath = null, agyModel = null, maxSteps = 10, onProgress }) {
    let allActions = [];
    let completedEntries = [];
    let previousErrors = [];
    let consecutiveEmptySteps = 0;
    let repeatedActionsCount = 0;
    let lastActionsStr = "";
    
    for (let step = 0; step < maxSteps; step++) {
        if (onProgress) onProgress(step + 1, maxSteps);
        if (isCancelledFn()) {
            logToFile('🛑 Agent loop cancelled by user.');
            return { success: false, error: 'Stopped by user' };
        }
        try {
            console.log(`\n--- Step ${step + 1} ---`);
            await page.waitForTimeout(1500); 
            
            let domState = [];
            const frames = page.frames();
            for (let i = 0; i < frames.length; i++) {
                const frame = frames[i];
                try {
                    const frameState = await frame.evaluate(extractDOM, `f${i}`);
                    domState = domState.concat(frameState);
                } catch (e) {
                    fs.appendFileSync(path.join(__dirname, '..', 'debug_error.log'), `Frame ${i} extract error: ` + e.message + '\n');
                }
            }
            
            const hasFormFields = domState.some(el => 
                (['input', 'textarea', 'select'].includes(el.tag) && el.type !== 'hidden') ||
                el.tag === 'button' ||
                ['textbox', 'combobox', 'listbox', 'radio', 'checkbox', 'switch'].includes(el.role) ||
                el.tag.includes('-button')
            );
            if (!hasFormFields) {
                logToFile(`No interactive form fields found on step ${step+1}, waiting...`);
                consecutiveEmptySteps++;
                if (consecutiveEmptySteps >= 5) {
                    logToFile(`🛑 Gave up waiting for form fields after 5 tries.`);
                    return { success: false, error: 'Could not detect any form fields on the page.' };
                }
                continue;
            }
            consecutiveEmptySteps = 0;
            
            fs.writeFileSync(path.join(__dirname, '..', 'debug_dom.json'), JSON.stringify(domState, null, 2));
            
            let errorPrompt = '';
            if (previousErrors.length > 0) {
                errorPrompt = `\nWARNING: Your actions from the PREVIOUS step failed with the following errors:\n${previousErrors.join('\n')}\nDO NOT repeat the exact same actions. Try a different approach (e.g. if selectOption failed, try clicking the field first, or use a different search term).\n`;
            }
            previousErrors = [];
            
            const actionSummary = completedEntries.length > 0 
                ? `Completed entries so far: ${completedEntries.join(', ')}` 
                : 'No entries completed yet.';
            
            const prompt = buildPrompt(step, maxSteps, cvText, profileText, domState, errorPrompt, actionSummary);
            console.log(`🧠 Calling LLM (${provider}) for page analysis...`);
            let llmResult;
            if (provider === 'local') {
                llmResult = await askLocalLLM(prompt, localModelPath);
            } else if (provider === 'agy') {
                llmResult = await askAgy(prompt, agyModel);
            } else {
                llmResult = await askGemini(prompt, apiKey, modelName);
            }

            if (isCancelledFn()) {
                logToFile('🛑 Agent loop cancelled by user (during LLM wait).');
                return { success: false, error: 'Stopped by user' };
            }

            fs.writeFileSync(path.join(__dirname, '..', 'debug_gemini.json'), JSON.stringify(llmResult, null, 2));

            let result = {
                actions: (llmResult && llmResult.actions) ? llmResult.actions : [],
                done: Boolean(llmResult && llmResult.done),
                locationBlocked: Boolean(llmResult && llmResult.locationBlocked),
                locationReason: (llmResult && llmResult.locationReason) ? String(llmResult.locationReason) : ''
            };

            if (result.locationBlocked) {
                logToFile(`🌍 Agent detected location/work-permit restriction: ${result.locationReason}`);
                return {
                    success: true,
                    locationBlocked: true,
                    locationReason: result.locationReason,
                    allActions,
                    message: `🌍 Location/work-permit restriction: ${result.locationReason}`
                };
            }
            
            console.log("Actions:", result.actions);
            
            const currentActionsStr = JSON.stringify(result.actions);
            if (currentActionsStr === lastActionsStr && result.actions && result.actions.length > 0) {
                repeatedActionsCount++;
                console.log(`Repeated actions detected (${repeatedActionsCount} times).`);
                if (repeatedActionsCount >= 2) {
                    console.log("Agent is stuck repeating the exact same actions. Stopping to save tokens.");
                    break;
                }
            } else {
                repeatedActionsCount = 0;
            }
            lastActionsStr = currentActionsStr;
            
            if (!result.actions || result.actions.length === 0 || result.done === true) {
                if (result.done === true) {
                    logToFile('✅ Agent signalled form is complete — stopping for user review.');
                    break;
                }
                consecutiveEmptySteps++;
                console.log(`No actions returned (${consecutiveEmptySteps} consecutive empty steps).`);
                if (consecutiveEmptySteps >= 2) {
                    console.log("Two consecutive empty steps. Stopping.");
                    break;
                }
                continue;
            }
            consecutiveEmptySteps = 0;
            
            allActions.push(...result.actions);
            
            for (const action of result.actions) {
                if (isCancelledFn()) {
                    logToFile('🛑 Agent loop cancelled by user (during action execution).');
                    return { success: false, error: 'Stopped by user' };
                }


                try {
                    await executeAction(page, action);
                } catch (e) {
                    const errorMsg = `Failed to execute ${action.action} on ${action.id || action.value}: ${e.message}\n`;
                    console.log(errorMsg);
                    fs.appendFileSync(path.join(__dirname, '..', 'debug_error.log'), errorMsg);
                    previousErrors.push(errorMsg);
                }
            }
            
            // Track completed entries: if we clicked Save, record what company was filled
            const saveAction = result.actions.find(a => 
                (a.action === 'clickText' && a.value === 'Save') || 
                (a.action === 'click' && allActions.some(prev => prev.action === 'fill'))
            );
            const companyAction = result.actions.find(a => a.action === 'fill' && a.value && a.value.length > 2 && a.value.length < 100);
            if (saveAction && companyAction) {
                completedEntries.push(companyAction.value);
                console.log(`Tracked completed entry: ${companyAction.value}`);
            }
            
        } catch (stepError) {
            console.error(`Step ${step + 1} crashed:`, stepError.message);
            
            // Abort immediately on fatal API errors (e.g. out of credits, 429, invalid key)
            const errMsg = (stepError.message || '').toLowerCase();
            if (errMsg.includes('429') || errMsg.includes('resource_exhausted') || errMsg.includes('quota') || errMsg.includes('api key') || errMsg.includes('billing')) {
                logToFile(`🛑 Fatal API Error: ${stepError.message}`);
                return { success: false, error: `Fatal API Error: ${stepError.message}` };
            }
            
            previousErrors.push(`Step crashed: ${stepError.message}`);
        }
    }

    return { 
        success: true, 
        allActions,
        message: '✅ Form filled! Please review all fields and submit manually.'
    };
}

module.exports = { fillForm, executeAction, buildPrompt, parseDateValue };

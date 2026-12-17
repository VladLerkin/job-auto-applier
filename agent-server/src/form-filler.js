const fs = require('fs');
const path = require('path');
const { logToFile } = require('./logger');
const { askGemini } = require('./gemini');
const { askLocalLLM } = require('./local-llm');
const { askAgy } = require('./agy');
const { extractDOM } = require('./dom-extractor');
const { initJev, askJev } = require('./jev');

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
        const { tagName, inputType, isContentEditable } = await targetLocator.evaluate(el => ({
            tagName: el.tagName,
            inputType: el.type || '',
            isContentEditable: Boolean(el.isContentEditable)
        })).catch(() => ({ tagName: '', inputType: '', isContentEditable: false }));
        
        // If Gemini tried to fill a button, link, or non-editable div (custom comboboxes), convert it to selectOption
        if (tagName !== 'INPUT' && tagName !== 'TEXTAREA' && !isContentEditable) {
            console.log(`[Warning] Gemini tried to 'fill' a ${tagName} (${action.id}). Converting to selectOption...`);
            action.action = 'selectOption';
            action.select = action.value;
            // Recursively call executeAction to handle it as selectOption
            return executeAction(page, action);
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
            // For SAPUI5 sap.m.Select wrappers (.sapMSlt), click the inner arrow/label span directly
            // because child spans cover the wrapper and can cause Playwright hit-target issues.
            const isSapSelect = await targetLocator.evaluate(el => el.classList && el.classList.contains('sapMSlt')).catch(() => false);
            if (isSapSelect) {
                const trigger = targetLocator.locator('.sapMSltArrow, .sapMSltLabel, [id$="-arrow"], [id$="-label"]').first();
                if (await trigger.count().catch(() => 0) > 0) {
                    await trigger.click({ timeout: 2000 }).catch(() => targetLocator.click({ force: true, timeout: 2000 }));
                } else {
                    await targetLocator.click({ force: true, timeout: 2000 });
                }
            } else {
                await targetLocator.click({ timeout: 2000 });
            }
            await page.waitForTimeout(100);
            
            // 2. Clear existing value and type search text (only if it's an input)
            const isInput = tagName === 'INPUT' || tagName === 'TEXTAREA';
            const inputType = isInput ? await targetLocator.evaluate(el => el.type || '').catch(() => '') : '';
            if (isInput && inputType !== 'button' && inputType !== 'submit' && action.search) {
                try {
                    await targetLocator.fill('', { timeout: 1000 });
                    await targetLocator.pressSequentially(action.search, { delay: 1, timeout: 5000 });
                } catch(e) {
                    // Ignore typing errors on custom comboboxes
                }
            }
            
            // 3. Wait for dropdown options to appear
            await page.waitForTimeout(500);
            
            // 4. Try to click the matching option using multiple strategies
            let optionClicked = false;
            let selectText = action.select || action.value;
            if (!selectText) throw new Error("No select or value provided for selectOption");
            let matchText = selectText.toLowerCase();
            let altMatchText = selectText.includes(',') ? selectText.split(',')[0].trim().toLowerCase() : null;
            
            // Strategy 1: Click by role="option"
            try {
                const options = targetFrame.getByRole('option', { name: selectText });
                const count = await options.count();
                if (count > 0) {
                    await options.first().click({ timeout: 2000 });
                    optionClicked = true;
                }
            } catch(e) { /* try next strategy */ }
            
            // Strategy 2: Use getByText to find visible elements matching the text
            if (!optionClicked) {
                try {
                    const textMatch = targetFrame.getByText(altMatchText || matchText);
                    const count = await textMatch.count();
                    for (let i = 0; i < count; i++) {
                        const el = textMatch.nth(i);
                        if (await el.isVisible()) {
                            const tagName = await el.evaluate(e => e.tagName).catch(()=>'');
                            if (!['INPUT', 'TEXTAREA', 'FORM', 'BODY', 'HTML'].includes(tagName)) {
                                const text = (await el.innerText()).toLowerCase().trim();
                                if (text === matchText || text === altMatchText || text.startsWith(matchText) || (altMatchText && text.startsWith(altMatchText))) {
                                    await el.click({ force: true, timeout: 1000 });
                                    optionClicked = true;
                                    break;
                                }
                            }
                        }
                    }
                } catch(e) { /* try next strategy */ }
            }
            
            // Strategy 3: Click by common list item selectors (including SAPUI5 .sapMSelectListItem)
            if (!optionClicked) {
                try {
                    const listItems = targetFrame.locator('[role="listbox"] li, [role="listbox"] [role="option"], .sapMSelectListItem, [class*="dropdown"] li, [class*="dropdown"] a, [class*="menu"] li');
                    const count = await listItems.count();
                    let partialMatchIndex = -1;
                    for (let i = 0; i < count; i++) {
                        const text = await listItems.nth(i).innerText();
                        const optionText = text.toLowerCase().trim();
                        if (optionText === matchText || optionText === altMatchText || optionText.startsWith(matchText) || (altMatchText && optionText.startsWith(altMatchText))) {
                            await listItems.nth(i).click({ force: true, timeout: 1000 });
                            optionClicked = true;
                            break;
                        }
                        if (partialMatchIndex === -1 && (optionText.includes(matchText) || (altMatchText && optionText.includes(altMatchText)))) {
                            partialMatchIndex = i;
                        }
                    }
                    if (!optionClicked && partialMatchIndex !== -1) {
                        await listItems.nth(partialMatchIndex).click({ force: true, timeout: 1000 });
                        optionClicked = true;
                    }
                } catch(e) { /* try next strategy */ }
            }
            
            // Strategy 4: Fallback to Shadow DOM evaluate for the specific frame
            if (!optionClicked) {
                optionClicked = await targetFrame.evaluate(({selectText, altText}) => {
                    function findOption(root, text, alt) {
                        const allNodes = root.querySelectorAll('*');
                        for (const node of allNodes) {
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
                }, { selectText: matchText, altText: altMatchText }).catch(() => false);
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

9. EDUCATION - Fill education entries:
   - Click "+ Add" for education, fill School, Degree, Field, From date, To date → click Save.

10. Cover Letter: DO NOT fill — it is handled separately.

11. STRICT TRUTHFULNESS: 
    - NEVER invent or hallucinate facts, experiences, or projects that are not explicitly stated in the CV.
    - If a custom question asks about an experience you don't have according to the CV, answer with "No commercial experience with this" or similar.

12. LENGTH LIMITS: 
    - If a field has a "maxLength" attribute, your response MUST NOT exceed this length in characters. Be concise.

13. WHEN DONE: When all fillable fields are complete and you have nothing more to do,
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
async function fillForm(page, { cvText, apiKey, typesafeApiKey, modelName, profileText, isCancelledFn, provider = 'gemini', localModelPath = null, agyModel = null, maxSteps = 10, onProgress }) {
    let allActions = [];
    let completedEntries = [];
    let previousErrors = [];
    let consecutiveEmptySteps = 0;
    let repeatedActionsCount = 0;
    let lastActionsStr = "";
    
    let tsClient = null;
    if (typesafeApiKey) {
        tsClient = initJev(typesafeApiKey);
    }
    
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
            
            const binaryFields = domState.filter(el => 
                (el.tag === 'input' && (el.type === 'radio' || el.type === 'checkbox')) ||
                el.role === 'checkbox' || el.role === 'radio' || el.role === 'switch' ||
                (el.tag === 'select' && el.options && el.options.length > 0)
            );
            const textFields = domState.filter(el => 
                (el.tag === 'input' && ['text', 'email', 'tel', 'password', 'number', 'url'].includes(el.type)) || 
                el.tag === 'textarea' || el.role === 'combobox' || el.role === 'textbox' ||
                el.tag === 'button' // buttons like 'save', 'next'
            );
            
            let result = { actions: [], done: false };
            let jevActions = [];
            
            // ── ROUTING: RUN JEV AND GEMINI CONCURRENTLY ──
            let jevPromise = null;
            let geminiPromise = null;

            if (tsClient && binaryFields.length > 0) {
                jevPromise = askJev(tsClient, cvText, profileText, binaryFields);
            }

            const actionableTextFields = textFields.filter(el => !el.value && !el.checked);
            
            // Launch Gemini concurrently (we don't optimize out Jev fields from the prompt, 
            // but we filter them out from the results later).
            const prompt = buildPrompt(step, maxSteps, cvText, profileText, domState, errorPrompt, actionSummary);
            if (!(tsClient && actionableTextFields.length === 0 && binaryFields.length > 0)) {
                console.log(`🧠 Calling LLM (${provider}) for complex fields and page analysis...`);
                if (provider === 'local') {
                    geminiPromise = askLocalLLM(prompt, localModelPath);
                } else if (provider === 'agy') {
                    geminiPromise = askAgy(prompt, agyModel);
                } else {
                    geminiPromise = askGemini(prompt, apiKey, modelName);
                }
            } else {
                console.log("⚡ Skipping Gemini! Jev System One handles the entire page.");
            }

            // Wait for Jev to finish and execute its actions instantly
            if (jevPromise) {
                try {
                    jevActions = await jevPromise;
                    if (jevActions && jevActions.length > 0) {
                        console.log("⚡ Executing Jev actions instantly for immediate visual feedback...");
                        for (const action of jevActions) {
                            try {
                                await executeAction(page, action);
                                allActions.push(action);
                            } catch (e) {
                                console.error(`⚠️ Jev immediate execution failed: ${e.message}`);
                            }
                        }
                    }
                } catch (e) {
                    console.error("⚠️ jevPromise error:", e.message);
                }
            }

            if (isCancelledFn()) {
                if (geminiPromise) geminiPromise.catch(() => {});
                logToFile('🛑 Agent loop cancelled by user (during LLM wait).');
                return { success: false, error: 'Stopped by user' };
            }

            // Wait for Gemini to finish
            if (geminiPromise) {
                try {
                    let geminiResult = await geminiPromise;
                    fs.writeFileSync(path.join(__dirname, '..', 'debug_gemini.json'), JSON.stringify(geminiResult, null, 2));
                    
                    if (geminiResult && geminiResult.actions) {
                        // Filter out Gemini's actions if Jev handled them
                        let finalGeminiActions = geminiResult.actions;
                        if (tsClient) {
                            const jevHandledIds = new Set(jevActions.map(a => a.id));
                            const jevHandledRadioNames = new Set();
                            for (const a of jevActions) {
                                const el = domState.find(e => e.id === a.id);
                                if (el && (el.type === 'radio' || el.role === 'radio') && el.name) {
                                    jevHandledRadioNames.add(el.name);
                                }
                            }

                            finalGeminiActions = geminiResult.actions.filter(a => {
                                if (jevHandledIds.has(a.id)) return false;
                                const targetEl = domState.find(e => e.id === a.id);
                                if (targetEl && (targetEl.type === 'radio' || targetEl.role === 'radio') && targetEl.name) {
                                    if (jevHandledRadioNames.has(targetEl.name)) return false;
                                }
                                // For select elements, if Jev didn't handle it, we allow Gemini to try
                                return true;
                            });
                        }
                        result.actions = finalGeminiActions;
                    }
                    if (geminiResult && geminiResult.done) {
                        result.done = true;
                    }
                } catch (e) {
                    throw e; // Let the outer catch handle Gemini failure
                }
            }
            
            console.log("Final Merged Actions:", result.actions);
            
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

module.exports = { fillForm, executeAction, buildPrompt };

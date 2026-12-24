/**
 * DOM extraction function to be injected into the browser via page.evaluate().
 * Extracts interactive elements and returns a structured array of field descriptors.
 *
 * @param {string} frameId - A prefix to namespace element IDs per frame.
 * @returns {Array} Array of field descriptor objects.
 */
const extractDOM = (frameId) => {
    const allElements = [];
    
    function traverse(root) {
        // Clear old IDs inside this root (main document or shadow root)
        root.querySelectorAll('[data-arf-id]').forEach(el => el.removeAttribute('data-arf-id'));
        
        const els = root.querySelectorAll('input, select, textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"], button, a, [role="button"], [role="combobox"], [role="listbox"], [role="option"], [role="radio"], [role="checkbox"], [role="switch"], li, [tabindex="0"], spl-button, oc-button, [aria-label], .select-selected, .sapMSlt');
        els.forEach(el => allElements.push(el));
        
        const allNodes = root.querySelectorAll('*');
        for (let i = 0; i < allNodes.length; i++) {
            if (allNodes[i].shadowRoot) {
                traverse(allNodes[i].shadowRoot);
            }
        }
    }
    
    traverse(document);

    // Only capture interactive or potentially clickable elements
    const elements = allElements.filter(el => {
        // Skip SAPUI5 internal hidden proxy inputs/selects when their visible widget wrapper is captured
        if (el.classList.contains('sapMSltHiddenSelect') || el.classList.contains('sapMSltHiddenInput')) return false;
        if (el.classList.contains('sapUiPseudoInvisibleText') && el.closest('.sapMSlt')) return false;
        if (el.tagName === 'INPUT' && el.type === 'radio' && el.closest('.sapMRb[role="radio"]')) return false;
        if (el.tagName === 'INPUT' && el.type === 'checkbox' && el.closest('.sapMCb[role="checkbox"]')) return false;
        if (el.tagName === 'INPUT' && el.closest('[role="switch"]')) return false;

        const elRole = el.getAttribute('role') || '';
        const isRadioOrCheckbox = el.type === 'radio' || el.type === 'checkbox' || elRole === 'radio' || elRole === 'checkbox' || elRole === 'switch';
        const rect = el.getBoundingClientRect();
        // Basic visibility check
        if (!isRadioOrCheckbox && (rect.width <= 0 || rect.height <= 0)) return false;
        try {
            const style = window.getComputedStyle(el);
            if (!isRadioOrCheckbox && (style.visibility === 'hidden' || style.display === 'none')) return false;
        } catch(e) {}
        // Filter out LinkedIn navigation noise (skip links, nav items outside modal)
        const text = (el.innerText || el.textContent || '').trim();
        if (el.tagName === 'BUTTON' && text.startsWith('Skip to ')) return false;
        return true;
    });
        
    let idCounter = 1;
    const fields = [];
    
    elements.forEach(el => {
        const idPrefix = frameId ? `${frameId}-` : '';
        const uniqueId = `agent-${idPrefix}${idCounter++}`;
        el.setAttribute('data-arf-id', uniqueId);
        
        const isContentEditable = Boolean(el.isContentEditable) && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA';
        const isTextEntry = el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || isContentEditable || el.getAttribute('role') === 'textbox';

        let labelText = '';
        if (el.id) {
            try {
                const safeId = el.id.replace(/"/g, '\\"');
                const label = el.getRootNode().querySelector(`label[for="${safeId}"]`);
                if (label) labelText = label.innerText;
            } catch(e) {}
        }
        if (!labelText) {
            const labelledBy = el.getAttribute('aria-labelledby');
            if (labelledBy) {
                try {
                    const texts = labelledBy.split(/\s+/).map(id => {
                        const ref = el.getRootNode().getElementById ? el.getRootNode().getElementById(id) : el.getRootNode().querySelector(`[id="${id.replace(/"/g, '\\"')}"]`);
                        return ref ? (ref.innerText || ref.textContent || '').trim() : '';
                    }).filter(Boolean);
                    if (texts.length > 0) labelText = texts.join(' ');
                } catch(e) {}
            }
        }
        if (!labelText) {
            const parentLabel = el.closest('label');
            if (parentLabel) labelText = parentLabel.innerText;
        }
        if (!labelText && (el.type === 'radio' || el.type === 'checkbox' || el.getAttribute('role') === 'radio' || el.getAttribute('role') === 'checkbox')) {
            let node = el.parentElement;
            for(let i=0; i<4 && node; i++) {
                let txt = (node.innerText || node.textContent || '').replace(/SVGs not supported by this browser\./g, '').trim();
                if (txt) {
                    labelText = txt.split('\n')[0];
                    break;
                }
                node = node.parentElement;
            }
        }
        if (!labelText) labelText = el.getAttribute('aria-label') || '';

        // Look for an ancestor form-field container with a <label> (e.g. ClickUp Quill rich-text editors)
        if (!labelText && isTextEntry) {
            let node = el.parentElement;
            for (let i = 0; i < 10 && node; i++) {
                if (node.tagName === 'FORM' || node.tagName === 'BODY') break;
                const visibleEditables = Array.from(node.querySelectorAll('input:not([type="hidden"]):not([type="file"]), textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"]')).filter(e => {
                    const r = e.getBoundingClientRect();
                    return r.width > 0 && r.height > 0;
                });
                if (visibleEditables.length > 1) break;
                const label = node.querySelector('label');
                if (label) {
                    const txt = (label.innerText || label.textContent || '').trim();
                    if (txt) {
                        labelText = txt;
                        break;
                    }
                }
                node = node.parentElement;
            }
        }
        
        // Fallback for unlabeled textareas, inputs, or contenteditable editors: look at preceding nodes
        if (!labelText && isTextEntry) {
            let currentNode = el;
            let found = false;
            for (let i = 0; i < 10 && currentNode && !found; i++) {
                let prev = currentNode.previousSibling;
                while (prev && !found) {
                    if (prev.nodeType === 1 && (prev.hidden || prev.getAttribute('aria-hidden') === 'true')) {
                        prev = prev.previousSibling;
                        continue;
                    }
                    let txt = (prev.innerText || prev.textContent || '').replace(/SVGs not supported by this browser\./g, '').trim();
                    if (txt && txt.length > 2 && txt.length < 250) {
                        const lines = txt.split('\n').map(l => l.trim()).filter(l => l);
                        if (lines.length > 0) {
                            labelText = lines[lines.length - 1];
                            found = true;
                        }
                    }
                    prev = prev.previousSibling;
                }
                if (!found) {
                    currentNode = currentNode.parentElement;
                }
            }
        }
        
        if (!labelText) labelText = el.name || '';
        
        let optionsList = [];
        if (el.tagName === 'SELECT' && el.options) {
            optionsList = Array.from(el.options).map(o => o.text.trim()).filter(t => t);
        }

        let textContent = el.innerText || el.textContent || '';
        if (textContent) textContent = textContent.trim().substring(0, 100); // limit length
        
        // Capture role and aria-expanded to help identify combobox/dropdown/textbox fields
        let role = el.getAttribute('role') || '';
        if (!role && isContentEditable) role = 'textbox';
        const ariaExpanded = el.getAttribute('aria-expanded') || '';

        // React-select support (Greenhouse, EPAM, and generic Emotion react-select v3-v5)
        let reactSelectValue = '';
        let reactSelectPlaceholder = '';
        const elClassName = typeof el.className === 'string' ? el.className : '';
        const parentClassName = el.parentElement && typeof el.parentElement.className === 'string' ? el.parentElement.className : '';
        const isReactSelectInput = el.tagName === 'INPUT' && (
            (el.id && /^react-select-.*-input$/.test(el.id)) ||
            el.classList.contains('select__input') ||
            el.classList.contains('dropdown__input') ||
            elClassName.includes('dummyInput') ||
            parentClassName.includes('select__input-container') ||
            parentClassName.includes('dropdown__input-container') ||
            Boolean(el.closest('.select__value-container, .dropdown__value-container, [class*="-control"]'))
        );
        if (isReactSelectInput) {
            const container = el.closest('.select__value-container, .dropdown__value-container, [class*="-ValueContainer"], [class*="-control"]') ||
                (el.parentElement && el.parentElement.parentElement);
            if (container) {
                const singleValueDiv = container.querySelector('[class*="-singleValue"], [class*="__single-value"]');
                if (singleValueDiv) {
                    reactSelectValue = (singleValueDiv.innerText || singleValueDiv.textContent || '').trim();
                } else {
                    const multiValueLabels = Array.from(container.querySelectorAll('[class*="-multiValue"] [class*="-multiValue__label"], [class*="__multi-value__label"], [class*="-multiValue"] > div:first-child, [class*="__multi-value"] > div:first-child'));
                    const seenMulti = new Set();
                    const multiTexts = [];
                    for (const mv of multiValueLabels) {
                        const t = (mv.innerText || mv.textContent || '').trim();
                        if (t && !seenMulti.has(t)) {
                            seenMulti.add(t);
                            multiTexts.push(t);
                        }
                    }
                    if (multiTexts.length > 0) {
                        reactSelectValue = multiTexts.join(', ');
                    }
                }
                const placeholderDiv = container.querySelector('[class*="-placeholder"], [class*="__placeholder"]');
                if (placeholderDiv) {
                    reactSelectPlaceholder = (placeholderDiv.innerText || placeholderDiv.textContent || '').trim();
                }
            }
        }
        
        // Standard select support
        if (el.tagName === 'SELECT' && el.selectedIndex >= 0) {
            const selectedOption = el.options[el.selectedIndex];
            if (selectedOption && selectedOption.text && !selectedOption.text.toLowerCase().includes('select')) {
                reactSelectValue = selectedOption.text.trim();
            }
        }

        if (reactSelectValue) {
            textContent = reactSelectValue;
        }

        if (el.classList.contains('select-selected')) {
            role = 'combobox';
            let p = el.parentElement;
            if (p) {
                let hiddenSelect = p.querySelector('select');
                if (hiddenSelect) {
                    if (!labelText) labelText = hiddenSelect.name || hiddenSelect.id || '';
                    if (hiddenSelect.options) {
                        optionsList = Array.from(hiddenSelect.options).map(o => o.text.trim()).filter(t => t);
                    }
                    try {
                        const safeId = hiddenSelect.id ? hiddenSelect.id.replace(/"/g, '\\"') : '';
                        if (safeId) {
                            const label = el.getRootNode().querySelector(`label[for="${safeId}"]`);
                            if (label) labelText = label.innerText;
                        }
                    } catch(e) {}
                }
            }
        }

        // SAPUI5 sap.m.Select support
        let sapSelectValue = '';
        if (el.classList.contains('sapMSlt')) {
            role = 'combobox';
            const rootNode = el.getRootNode();
            const hiddenSelect = el.querySelector('.sapMSltHiddenSelect, select');
            if (hiddenSelect && hiddenSelect.options) {
                optionsList = Array.from(hiddenSelect.options).map(o => o.text.trim()).filter(t => t);
            }
            const labelSpan = el.querySelector('.sapMSltLabel, [id$="-label"]');
            if (labelSpan) {
                const spanText = (labelSpan.innerText || labelSpan.textContent || '').trim();
                if (spanText) {
                    sapSelectValue = spanText;
                    textContent = spanText;
                }
            }
            if (!labelText && el.id) {
                const candidateFors = [el.id, `${el.id}-hiddenInput`, `${el.id}-hiddenSelect`];
                for (const cid of candidateFors) {
                    try {
                        const safeId = cid.replace(/"/g, '\\"');
                        const lbl = rootNode.querySelector(`label[for="${safeId}"]`);
                        if (lbl && (lbl.innerText || lbl.textContent || '').trim()) {
                            labelText = (lbl.innerText || lbl.textContent || '').trim();
                            break;
                        }
                    } catch(e) {}
                }
            }
            if (!labelText && hiddenSelect) {
                const labelledBy = hiddenSelect.getAttribute('aria-labelledby');
                if (labelledBy) {
                    try {
                        const texts = labelledBy.split(/\s+/).map(id => {
                            const ref = rootNode.getElementById ? rootNode.getElementById(id) : rootNode.querySelector(`[id="${id.replace(/"/g, '\\"')}"]`);
                            return ref ? (ref.innerText || ref.textContent || '').trim() : '';
                        }).filter(Boolean);
                        if (texts.length > 0) labelText = texts.join(' ');
                    } catch(e) {}
                }
            }
            // Handle SAPUI5 labels pointing to an ancestor wrapper (e.g. label[for="__hbox2"])
            if (!labelText) {
                let anc = el.parentElement;
                for (let i = 0; i < 4 && anc && !labelText; i++) {
                    if (anc.id) {
                        try {
                            const safeId = anc.id.replace(/"/g, '\\"');
                            const lbl = rootNode.querySelector(`label[for="${safeId}"]`);
                            if (lbl && (lbl.innerText || lbl.textContent || '').trim()) {
                                labelText = (lbl.innerText || lbl.textContent || '').trim();
                                break;
                            }
                        } catch(e) {}
                    }
                    anc = anc.parentElement;
                }
            }
        }
        
        let isChecked = false;
        if (el.type === 'radio' || el.type === 'checkbox') {
            isChecked = el.checked || false;
        }
        
        if (!isChecked) {
            const ariaPressed = el.getAttribute('aria-pressed');
            const ariaChecked = el.getAttribute('aria-checked');
            const ariaSelected = el.getAttribute('aria-selected');
            const dataState = el.getAttribute('data-state');
            const dataSelected = el.getAttribute('data-selected');
            
            isChecked = ariaPressed === 'true' || 
                        ariaChecked === 'true' || 
                        ariaSelected === 'true' || 
                        dataState === 'checked' || 
                        dataState === 'active' || 
                        dataState === 'on' || 
                        dataSelected === 'true';
        }

        // Provide parent context text for bare Yes/No buttons and radios/checkboxes/switches
        let contextText = null;
        const isToggleControl = el.type === 'radio' || el.type === 'checkbox' || role === 'radio' || role === 'checkbox' || role === 'switch';
        if (el.tagName === 'BUTTON' && (textContent === 'Yes' || textContent === 'No')) {
            let p = el.parentElement;
            if (p) p = p.parentElement; // Go up 2 levels
            if (p) {
                contextText = (p.innerText || '').substring(0, 100).replace(/\n/g, ' ').trim();
            }
        } else if (isToggleControl) {
            const rootNode = el.getRootNode();

            // 1. Check ARIA radiogroup label (e.g. SAPUI5 sap.m.RadioButtonGroup)
            if (role === 'radio' || el.type === 'radio') {
                const radioGroup = el.closest('[role="radiogroup"]');
                if (radioGroup) {
                    const rgLabelledBy = radioGroup.getAttribute('aria-labelledby');
                    if (rgLabelledBy) {
                        try {
                            const texts = rgLabelledBy.split(/\s+/).map(id => {
                                const ref = rootNode.getElementById ? rootNode.getElementById(id) : rootNode.querySelector(`[id="${id.replace(/"/g, '\\"')}"]`);
                                return ref ? (ref.innerText || ref.textContent || '').trim() : '';
                            }).filter(Boolean);
                            if (texts.length > 0) contextText = texts.join(' ').substring(0, 250);
                        } catch(e) {}
                    }
                    if (!contextText && radioGroup.id) {
                        try {
                            const safeId = radioGroup.id.replace(/"/g, '\\"');
                            const lbl = rootNode.querySelector(`label[for="${safeId}"]`);
                            if (lbl) contextText = (lbl.innerText || lbl.textContent || '').replace(/\n/g, ' ').trim().substring(0, 250);
                        } catch(e) {}
                    }
                }

                // 2. Check table-row single-select radio (e.g. SAPUI5 sap.m.Table SingleSelectLeft)
                const tr = el.closest('tr');
                if (tr) {
                    const cells = Array.from(tr.querySelectorAll('td, th')).filter(td => !td.contains(el));
                    const rowText = cells.map(td => (td.innerText || td.textContent || '').trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
                    if (rowText && (!labelText || /^(selected|not selected|select)$/i.test(labelText.trim()))) {
                        labelText = rowText.substring(0, 250);
                    }
                    if (!contextText) {
                        const table = tr.closest('table');
                        let anc = table ? table.parentElement : null;
                        for (let i = 0; i < 4 && anc && !contextText; i++) {
                            if (anc.id) {
                                try {
                                    const safeId = anc.id.replace(/"/g, '\\"');
                                    const lbl = rootNode.querySelector(`label[for="${safeId}"]`);
                                    if (lbl) {
                                        contextText = (lbl.innerText || lbl.textContent || '').replace(/\n/g, ' ').trim().substring(0, 250);
                                        break;
                                    }
                                } catch(e) {}
                            }
                            anc = anc.parentElement;
                        }
                    }
                }
            }

            // 3. Check adjacent description text for role="switch" (e.g. SAPUI5 sap.m.Switch consent rows)
            if (role === 'switch') {
                let p = el.parentElement;
                for (let i = 0; i < 4 && p; i++) {
                    if (p.tagName === 'FORM' || p.tagName === 'BODY') break;
                    if (p.querySelectorAll('[role="switch"]').length > 1) break;
                    const ownText = (el.innerText || el.textContent || '').trim();
                    let fullText = (p.innerText || p.textContent || '').replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
                    if (ownText && fullText.startsWith(ownText)) {
                        fullText = fullText.slice(ownText.length).trim();
                    }
                    if (fullText.length > 5) {
                        contextText = fullText.substring(0, 250);
                        if (!labelText) labelText = contextText;
                        break;
                    }
                    p = p.parentElement;
                }
            }

            const fieldset = el.closest('fieldset');
            if (!contextText && fieldset) {
                const legend = fieldset.querySelector('legend');
                if (legend) contextText = (legend.innerText || legend.textContent || '').substring(0, 150).replace(/\n/g, ' ').trim();
            }
            if (!contextText) {
                let node = el.parentElement;
                for(let i = 0; i < 6 && node; i++) {
                    const heading = node.querySelector('h1, h2, h3, h4, h5, h6, strong, [role="heading"]');
                    if (heading) {
                        contextText = (heading.innerText || heading.textContent || '').substring(0, 150).replace(/\n/g, ' ').trim();
                        break;
                    }
                    if (node.previousElementSibling && ['H3','LABEL','SPAN','STRONG'].includes(node.previousElementSibling.tagName)) {
                        contextText = (node.previousElementSibling.innerText || node.previousElementSibling.textContent || '').substring(0, 150).replace(/\n/g, ' ').trim();
                        break;
                    }
                    node = node.parentElement;
                }
            }
            if (!contextText) {
                let questionContainer = el.closest('li, .application-question, .job-question, .form-field, .custom-question, .question, [class*="question"], [class*="form-element"], [class*="form-component"], [class*="form-group"], [class*="form-section"], .fb-dash-form-element');
                if (questionContainer) {
                    contextText = (questionContainer.innerText || questionContainer.textContent || '').replace(/\n/g, ' ').trim().substring(0, 250);
                }
            }
            if (!contextText || contextText === 'Yes' || contextText === 'No') {
                let p = el.parentElement;
                // Go up until we find a parent that has more text than just Yes/No
                for (let i = 0; i < 8 && p; i++) {
                    const txt = (p.innerText || '').replace(/SVGs not supported by this browser\./g, '').replace(/\n/g, ' ').trim();
                    if (txt.length > 5 && txt !== 'Yes' && txt !== 'No' && txt !== 'Yes No' && txt !== 'No Yes') {
                        contextText = txt.substring(0, 250);
                        break;
                    }
                    p = p.parentElement;
                }
            }
        }

        let maxLength = el.getAttribute('maxlength');
        if (maxLength) maxLength = parseInt(maxLength, 10);

        const placeholder = el.placeholder || el.getAttribute('data-placeholder') || el.getAttribute('aria-placeholder') || reactSelectPlaceholder || '';
        let fieldValue = '';
        if (el.type === 'radio' || el.type === 'checkbox') {
            fieldValue = '';
        } else if (sapSelectValue) {
            fieldValue = sapSelectValue;
        } else if (reactSelectValue) {
            fieldValue = reactSelectValue;
        } else if (isContentEditable) {
            fieldValue = (el.innerText || el.textContent || '').trim();
        } else {
            fieldValue = el.value || '';
        }

        const isRequired = Boolean(
            el.required ||
            el.getAttribute('aria-required') === 'true' ||
            (isTextEntry && /\*/.test(labelText))
        );

        fields.push({
            id: uniqueId,
            tag: el.tagName.toLowerCase(),
            type: el.type || '',
            name: el.name || '',
            placeholder: placeholder,
            label: labelText.trim().replace(/\n/g, ' '),
            value: fieldValue,
            checked: isChecked,
            text: textContent,
            context: contextText,
            role: role || '',
            ariaExpanded: ariaExpanded || '',
            required: isRequired || undefined,
            maxLength: maxLength || undefined,
            options: optionsList.length > 0 ? optionsList : undefined
        });
    });
    
    return fields;
};

module.exports = { extractDOM };

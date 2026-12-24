# Release Notes

## v1.3.38
**Release Date:** December 25, 2026

### Features & Improvements
- **Tilda Upwidget & Custom Dynamic Upload Widget Support (`agent-server/src/file-handlers.js`, `agent-server/tests/unit/file-handlers.test.js`):** Expanded `tryFileChooserResumeUpload()` to recognize Tilda Upwidget buttons (`.t-upwidget-container__button`, `[class*="upwidget"]`) and `[class*="dropzone"] [role="button"]` triggers that dynamically create `<input type="file">` on click, added `data-tilda-name` / `data-field-name` / `data-label` resume context detection, and updated `isResumeInputAttached()` to detect Tilda hidden upload values so files aren't uploaded twice.
- **Reuse Running Dedicated Chrome Window (`agent-server/src/browser.js`):** Updated `startDedicatedBrowser()` to check `http://127.0.0.1:9222/json/version` before launching Chrome, reusing an existing port-9222 browser window (e.g. launched by `job-filter`'s `start_app.command`) instead of opening a second browser window.

## v1.3.37
**Release Date:** December 25, 2026

### Features & Improvements
- **Faster & Reliable Hirify Navigation (`agent-server/src/auto-apply.js`, `agent-server/src/server.js`):** Fixed `Show contacts` / `Контакты` button matching when trailing whitespace precedes an inline `<svg>` icon, added before/after link diffing (`pickRevealedApplyLink`) to follow newly revealed external employer links while ignoring Hirify footer links, and replaced fixed page sleeps with fast polling (`waitForPageReady`), cutting Hirify initial wait from ~2.5s to ~0.3s.
- **Modal CTA & Guest-Apply Navigation (`agent-server/src/auto-apply.js`):** Prioritized buttons inside open modals/dialogs (`.mfp-content`, `[role="dialog"]`, `[aria-modal="true"]`, `.modal.show`) so covered background CTAs aren't clicked, added `Apply with Email` / `Apply manually` and `Continue without an Account` / `Continue as Guest` CTA support (up to 5 hops), treated password-gated login walls as non-forms so guest-apply links are clicked automatically, and guarded `clickAndFollowTab()` against pointer-interception errors.
- **JS Dropzone & Hidden Modal File-Input Handling (`agent-server/src/file-handlers.js`, `agent-server/src/auto-apply.js`):** Added `isFileInputContainerVisible()` so hidden modal `<input type="file">` elements do not block closed-vacancy detection or intermediate CTA clicks (e.g., `Отправить резюме`), added automatic PDF re-upload when a modal resets its form on open (`isResumeInputAttached`), added a `filechooser` fallback (`tryFileChooserResumeUpload`) with safe trigger checks for Form.io / SourceFlow dropzones, and added Hirify's "employer's site no longer shows this job" closed-vacancy pattern.
- **Unit Test Coverage (`agent-server/tests/unit/auto-apply.test.js`, `agent-server/tests/unit/file-handlers.test.js`):** Added tests for Hirify `Show contacts` / `Контакты` buttons with `<svg>` icons, revealed link diffing, Eliassen-style modal `Apply with Email` → `Continue without an Account` flows, hidden modal file inputs, and JS dropzone `filechooser` uploads.

## v1.3.36
**Release Date:** December 24, 2026

### Features & Improvements
- **Automated `/apply` API & Health Check (`agent-server/src/server.js`, `agent-server/src/auto-apply.js`):** Added `GET /health` and `POST /apply` endpoints so external tools like `job-filter` can open job URLs directly in the dedicated Chrome browser, run multi-pass form filling with `agy` by default, and receive structured application statuses (`submitted`, `needs_review`, `email_draft`, `closed`, `location_restricted`).
- **Pre-Form Navigation & Multi-Tab Handoff (`agent-server/src/auto-apply.js`, `agent-server/src/file-handlers.js`):** Added `navigateToApplicationForm()` to automatically click through intermediate landing buttons (e.g., Hirify `Show contacts`, Zoho Recruit `I'm interested`, FreeHire `Apply on ...`, LinkedIn `Apply`), switch to newly opened ATS tabs, and retry PDF resume upload after same-tab or new-tab navigation to the application form.
- **Closed/Archived Vacancy & Location Restriction Detection (`agent-server/src/auto-apply.js`, `agent-server/src/form-filler.js`, `agent-server/src/dom-extractor.js`):** Added `detectClosedJobPosting()` (handling Hirify `This vacancy was archived...` and standard ATS closed banners), `locationBlocked` detection when required Country/Location/Work Permit dropdowns lack the candidate's country or permit, automatic tab closure on `closed` / `location_restricted` outcomes, and optional `autoSubmit` with validation and CAPTCHA safety guards (ignoring invisible reCAPTCHA badges).
- **Unit Test Coverage:** Added `agent-server/tests/unit/auto-apply.test.js` covering required-field inspection, CAPTCHA detection, auto-submit confirmation, `Show contacts` → `Apply now` navigation, and closed/archived vacancy detection.

## v1.3.35
**Release Date:** December 21, 2026

### Cleanup & Refactoring
- **Removed TypeSafe AI (Jev System One) Integration:** Removed `@typesafe-ai/sdk`, `agent-server/src/jev.js`, and `agent-server/tests/test-jev.js`, and simplified `agent-server/src/form-filler.js` and `agent-server/src/server.js` to route all form-filling actions directly through the configured AI provider (Gemini API, Antigravity CLI, or local GGUF model).
- **Extension UI & Documentation:** Removed the TypeSafe API Key field from the Chrome extension Settings tab (`chrome-extension/popup/popup.html`, `chrome-extension/popup/popup.js`) and updated `README.md`, `docs/DESIGN.md`, and `.agents/skills/check-updates/SKILL.md`.

## v1.3.34
**Release Date:** December 19, 2026

### Maintenance & Tooling
- **Updated Stable Dependencies:** Updated `@google/genai` (`3.11.1` → `3.12.0`), `playwright` / `playwright-core` (`1.66.0` → `1.66.1`, Chromium v1260), and transitive packages (`ws` `8.23.3` → `8.23.4`, `@asamuzakjp/dom-selector` `10.0.9` → `10.0.10`, `lru-cache` `11.6.0` → `11.6.3`) across root and `agent-server`.

## v1.3.33
**Release Date:** December 18, 2026

### Bug Fixes & Improvements
- **Custom Datepicker Support (Phenom / `react-datepicker`):** Updated `executeAction` in `agent-server/src/form-filler.js` with `parseDateValue()`, `fillDatePicker()`, and `closeOpenDatePickers()` to automatically select target years and months (or days) inside custom month-year and calendar popups (such as `From*` and `To*` on Phenom career portals) instead of failing on controlled/read-only text inputs.
- **Prevent Overlapping Calendar Popups:** Added cleanup before opening a datepicker and after selection (`Escape`, blur, and outside `mousedown`) so two calendars are never left open simultaneously.
- **Unit Test Coverage:** Expanded `agent-server/tests/unit/date-logic.test.js` with tests for date parsing, Phenom-style `From*`/`To*` `react-datepicker` selection (verifying at most one calendar is open at a time), and unmarked custom month-year picker fallback navigation.

## v1.3.32
**Release Date:** December 17, 2026

### Maintenance & Tooling
- **Updated Stable Dependencies:** Updated `@google/genai` (`3.9.0` → `3.11.1`) and transitive packages (`@bramus/specificity`, `tldts`, `tldts-core`, `whatwg-url`, `@reflink/reflink`, `ignore`, `ws`) across root and `agent-server`.
- **Pinned Explicit Semver Ranges (`agent-server/package.json`):** Replaced `"latest"` tags with explicit stable semver ranges for `@google/genai` (`^3.11.1`) and `playwright` (`^1.66.0`).

## v1.3.31
**Release Date:** December 17, 2026

### New Features & Bug Fixes
- **SAPUI5 Easy Apply Support (`dom-extractor.js`, `form-filler.js`, `server.js`):** Added full support for SAPUI5 Easy Apply job forms (`hana.ondemand.com/easyapply`), including `sap.m.Select` custom comboboxes (resolving labels from `for="<id>-hiddenInput"`, `aria-labelledby`, and ancestor `HBox` wrappers while skipping hidden proxy elements), `sap.m.Switch` consent toggles with adjacent description text, and `sap.m.RadioButtonGroup` / `sap.m.Table` (`SingleSelectLeft`) radios with question context and row labels.
- **SAPUI5 Dropdown Popover Selection (`form-filler.js`):** Updated `selectOption` to open `.sapMSlt` controls via their inner `.sapMSltArrow` / `.sapMSltLabel` hit targets and match `.sapMSelectListItem` popover options (including partial substring matches).
- **SAPUI5 File Upload Detection (`file-handlers.js`):** Updated `findLabelledFileInput` to walk past single-field upload wrapper `<form>` elements (used by `sap.ui.unified.FileUploader`) so CV and Cover letter inputs are matched reliably.
- **Unit Test Coverage:** Added `agent-server/tests/unit/sapui5-easyapply.test.js` covering SAPUI5 DOM extraction, popover option selection, switch/radio toggling, and file uploader detection.

## v1.3.30
**Release Date:** December 14, 2026

### UI & Documentation
- **Support the Project:** Added a "Support the Project" DonationAlerts button to the Chrome extension Settings tab (`chrome-extension/popup/popup.html`, `chrome-extension/popup/popup.css`) and a DonationAlerts badge and section to `README.md`.
- **Maintenance:** Added `README.md` review step to the `check-updates` skill.

## v1.3.29
**Release Date:** December 12, 2026

### Maintenance & Tooling
- **Updated Stable Dependencies & Security Fixes:** Updated `jsdom` (`30.1.1` → `30.1.3`), `@google/genai` (`2.22.0` → `3.9.0`), `node-llama-cpp` (`3.21.1` → `3.22.4`), and `playwright` (`1.63.0` → `1.66.0`), resolving security advisories in `undici`, `ws`, and other transitive packages (`0` vulnerabilities in root; `9` → `1` in `agent-server`).
- **Added `check-updates` Agent Skill (`.agents/skills/check-updates/SKILL.md`):** Added a standardized skill for checking outdated npm dependencies, updating to stable releases only, running `npm audit fix`, updating Playwright Chromium when needed, and verifying syntax and unit tests.

## v1.3.28
**Release Date:** December 12, 2026

### Bug Fixes & Improvements
- **Fixed Periodic Server Crashes from Leaked Playwright CDP Connections (`server.js`):** Replaced non-existent `browser.disconnect()` calls with `browser.close()` in `/fill` and `/draft-email` `finally` blocks so each CDP WebSocket connection is cleanly detached without closing Chrome, preventing multiple leaked Playwright `DialogManager` instances from racing on JavaScript dialogs (`ProtocolError: Page.handleJavaScriptDialog: No dialog is showing`).
- **Global Crash Guards & File Logging (`server.js`, `form-filler.js`):** Added `unhandledRejection` and `uncaughtException` handlers that log full stack traces to `agent.log` without crashing on stray async protocol errors, moved `saveTempPdf()` inside `try/catch`, logged auto-shutdowns and route errors to `agent.log`, and attached `.catch(() => {})` to abandoned `geminiPromise` calls on user cancellation.

## v1.3.27
**Release Date:** December 8, 2026

### Bug Fixes & Improvements
- **Updated Protected Search Aggregator List (`background.js`, `content-detector.js`, `popup.js`):** Replaced `indeed.com` and `glassdoor.com` with `upwork.com` in `SEARCH_AGGREGATOR_DOMAINS` and `isProtectedDomain()`, allowing Indeed and Glassdoor domains to be blacklisted while protecting `upwork.com` (alongside `linkedin.com` and `hirify.me`), and updated the popup validation message accordingly.

## v1.3.26
**Release Date:** December 7, 2026

### New Features
- **Email Application Automation (Gmail Draft + PDF Resume):** Added `agent-server/src/email-handler.js` to detect "Apply by email" job pages (with `mailto:` links or application emails and no web form), generate a tailored subject line and concise brief introduction with the job posting URL included, and open a ready-to-review draft directly in the user's logged-in Gmail with their PDF resume attached.
- **Auto-Detection & Manual Trigger:** `POST /fill` now automatically switches to Gmail draft mode on email-only job pages, and a new `POST /draft-email` endpoint + **✉️ Draft Email in Gmail** button in the extension popup allow drafting an application email from any job page on demand.
- **Unit Test Coverage:** Added `agent-server/tests/unit/email-handler.test.js` covering `mailto:` parsing, recipient email ranking, job URL preservation, prompt generation, and Playwright page detection.

## v1.3.25
**Release Date:** December 6, 2026

### Bug Fixes & Improvements
- **Dice Wizard File Upload Detection (`resume` & `cover letter`):** Updated `findLabelledFileInput` in `file-handlers.js` to match `aria-describedby` and `aria-labelledby` attributes/referenced elements, inspect `el.previousElementSibling` before walking up to `<form>` (fixing direct-child `<input type="file">` elements used by Dice), and include `button, p, h1, h2` in ancestor label lookups.
- **Unit Test Coverage:** Added unit tests in `agent-server/tests/unit/file-handlers.test.js` for Dice-style direct-child form file inputs via both `aria-describedby` and `previousElementSibling`.

## v1.3.24
**Release Date:** December 2, 2026

### Bug Fixes & Improvements
- **Rich-Text (`contenteditable`) Field Support (ClickUp & Quill):** Updated `dom-extractor.js` to extract `[contenteditable="true"]`, `[contenteditable=""]`, and `[role="textbox"]` elements with `role: "textbox"`, `data-placeholder` / `aria-placeholder`, current text value (`innerText.trim()`), `aria-labelledby`, and ancestor `<label>` resolution (ignoring hidden toolbar inputs).
- **Direct Filling for `contenteditable` Editors:** Updated `form-filler.js` so `fill` actions on `contenteditable` `<div>` elements click and fill directly instead of being converted to `selectOption`, and included `role="textbox"` and `type="url"` in `textFields`.
- **Unit Test Coverage:** Added `agent-server/tests/unit/clickup-contenteditable.test.js` covering ClickUp Quill rich-text extraction, filling, and `aria-labelledby` editors.

## v1.3.23
**Release Date:** December 1, 2026

### AI Models & Migration
- **Migrated to Gemini 4 Hydrogen:** Replaced retired `gemini-3.8-flash` and `gemini-2.5-flash` defaults with `gemini-4-hydrogen-low` for Antigravity CLI (`agy`) and `gemini-4-hydrogen` for Google Gemini Cloud API across the agent server, Chrome extension, tests, and documentation.
- **Updated Antigravity CLI Model List:** Replaced removed model options (`gemini-3.8-flash-*`, `gemini-4-argon-*`, `gpt-oss-120b-medium`) in the extension Settings dropdown with active Gemini 4 (`Hydrogen`, `Neon`, `Carbon`) and Claude 5.5 models.
- **Automatic Settings Migration:** Added automatic fallback and migration for retired model IDs saved in `chrome.storage.local`, imported from JSON backups, or received by `agent-server`, ensuring smooth upgrades without breaking existing setups.

## v1.3.22
**Release Date:** November 20, 2026

### Testing & Developer Experience
- **Native `npm test` Runner:** Migrated isolated headless tests (`date-logic`, `dom-extractor`, `file-handlers`, `linkedin-radios`) to Node's built-in `node:test` and `node:assert/strict` framework under `agent-server/tests/unit/`.
- **Root & Server Test Scripts:** Added `"test"` scripts to both root `package.json` and `agent-server/package.json` so all automated tests can be run with a single `npm test` command without extra dependencies or hitting live external sites.

## v1.3.21
**Release Date:** November 6, 2026

### Bug Fixes & Improvements
- **Search Aggregator & Captcha Protection:** Added a protected domain filter covering search aggregators (LinkedIn, Hirify, Indeed, Glassdoor) and captcha/utility providers (hCaptcha, reCAPTCHA, Cloudflare challenges, Arkose Labs, etc.).
- **False-Positive Blacklist Prevention:** Background worker and content detector now ignore protected domains when extracting iframe URLs and matching blacklist rules, preventing job search aggregators or captcha frames from triggering ATS domain blocks.
- **Popup Blacklist Validation:** Updated the popup blacklist input with validation preventing users from accidentally blacklisting aggregator domains, showing an informative guidance message.

## v1.3.20
**Release Date:** October 30, 2026

### Features & Improvements
- **Antigravity CLI (`agy`) Provider Support:** Added a new AI provider option to route LLM requests through the local Antigravity CLI (`agy`) in non-interactive print mode (`-p`), allowing users to fill job forms, generate cover letters, and structure CVs without needing a separate Gemini API key.
- **Provider & Model Selection in Settings:** Updated the Chrome Extension settings UI to let users choose `Antigravity CLI (agy)`, select or dynamically refresh available models via `agy models`, and test CLI connectivity directly from the popup.
- **Settings Export & Import:** Included `aiProvider` and `agyModel` in settings export/import backups.

## v1.3.19
**Release Date:** October 2, 2026

### Bug Fixes & Improvements
- **Robust Label Extraction:** Completely rewrote the `dom-extractor.js` fallback logic for extracting context for unlabeled textareas and inputs. It now correctly traverses backwards through the DOM tree (including text nodes and adjacent parent elements) to reliably find question texts on poorly structured sites (e.g., Elite Technical).
- **Attribute Priorities:** Fixed an issue where generic `name` attributes (e.g., `question2106`) were taking precedence over contextual text extraction, causing the agent to hallucinate answers.
- **Testing Coverage:** Added `test-dom-extractor.js` unit tests using Playwright to ensure the new context extraction logic handles various non-standard HTML form structures.

## v1.3.18
**Release Date:** September 29, 2026

### Bug Fixes & Improvements
- **Workday Dropdown Support:** Fixed a critical bug where Gemini would hallucinate `fill` actions for custom Workday comboboxes (rendered as `<button>` or `<div>` elements), causing the agent to crash with an unhandled Playwright error (`Element is not an <input>`). These actions are now safely intercepted and converted to `selectOption` actions.
- **Robust Dropdown Selection:** Hardened the `selectOption` logic to prevent crashes when attempting to type search queries into button-based lists. Additionally, fixed a TypeError that occurred when Gemini provided a `value` parameter but omitted the `select` parameter.

## v1.3.17
**Release Date:** September 29, 2026

### Bug Fixes & Improvements
- **Hidden Radio & Checkbox Support:** Greatly improved the `dom-extractor.js` to correctly locate and extract context for visually hidden native radio buttons and checkboxes (e.g. `opacity: 0`, `left: -9999px`) used extensively in modern ATS wizards like iCIMS and LinkedIn Easy Apply.
- **Smart Gemini Fallback:** Modified the action filtering logic so that Gemini is now permitted to answer binary questions (Yes/No) as a smart fallback if the Jev System One model was too uncertain to click them based on the CV.
- **Native Click Fallback:** Implemented a robust JavaScript native `el.click()` fallback in Playwright to guarantee that elements which are out-of-viewport or technically "hidden" by CSS can still be interacted with without throwing exceptions.
- **Testing Coverage:** Added isolated test suites (`test-linkedin-radios.js`) to prevent future regressions in handling hidden elements and extracting complex question contexts.

## v1.3.16
**Release Date:** September 29, 2026

### Features & Architecture
- **Concurrent Form Filling:** The agent now processes form fields significantly faster by executing Jev (TypeSafe AI) and Gemini requests in parallel instead of sequentially.
- **Lightning-Fast Execution:** Eliminated artificial typing and click delays from the form filler, resulting in near-instantaneous interaction with the page.

### Bug Fixes & Improvements
- **Radio Button Accuracy (Jev):** Fixed an issue where Jev System One couldn't differentiate between Yes/No options for radio buttons. The prompt now explicitly includes the option label alongside the field context.
- **Hidden Select Elements (Select2):** Fixed an issue where the agent would timeout trying to interact with custom dropdown components (e.g., BambooHR's Select2) by implementing `force: true` for native select options, successfully syncing the hidden state with the custom UI.
- **Gemini Fallback Filter:** Refined the Jev action filtering logic to strictly prevent Gemini from hallucinating and attempting to execute text actions (`selectOption`) on radio buttons and checkboxes that Jev should handle.

## v1.3.15
**Release Date:** September 29, 2026

### Security Fixes
- **Path Traversal Vulnerability (RCE):** Fixed a critical path traversal vulnerability in the `/download-model` endpoint that allowed an attacker to overwrite arbitrary local files (e.g., `~/.zshrc`) by manipulating the `filename` parameter. Implemented secure path resolution using strict directory verification.

## v1.3.14
**Release Date:** September 29, 2026

### Features & Architecture
- **Instant Visual Feedback (Jev):** Modified the form filler execution loop to execute Jev System One actions (checkboxes, dropdowns, radios) immediately upon receiving them (in ~200ms), rather than waiting 5-10 seconds for Gemini to finish generating its response for complex fields. This makes the UI feel incredibly responsive.
- **Code Refactoring:** Extracted all TypeSafe SDK initialization and routing logic out of `form-filler.js` into a dedicated `jev.js` module. Added corresponding unit tests in `test-jev.js` to ensure the integration remains stable.
## v1.3.13
**Release Date:** September 29, 2026

### Features & Architecture
- **Hybrid Routing Architecture (TypeSafe AI + Gemini):** Introduced a dual-engine system. Simple choices (checkboxes, radio buttons, standard dropdowns) are now routed to **Jev System One** via the `@typesafe-ai/sdk` for instant (200ms) execution. Complex text fields and search comboboxes are still handled by Gemini.
- **Token Optimization:** The form filler now automatically deletes any fields successfully processed by Jev from the DOM state before sending the prompt to Gemini. This drastically reduces the prompt size and saves input tokens on mixed-field pages.

### Bug Fixes & Improvements
- **Improved Field Context Extraction:** Fixed an issue on platforms like Lever where radio button context was incomplete. The extractor now grabs up to 250 characters of surrounding text (from parent `li` or `.application-question` containers) to ensure the AI understands exactly what question it is answering.
- **Dropdown Extraction Fix:** Corrected a bug where native `<select>` options weren't being correctly parsed into arrays of strings for the Jev SDK.
- **Architecture Docs:** Updated `docs/DESIGN.md` to document the new Data Flow, components, and Hybrid Routing logic.
## v1.3.12
**Release Date:** September 28, 2026

### Bug Fixes & Improvements
- **Cover Letter Upload Fix:** Fixed an issue where the auto-applier would incorrectly upload the cover letter into the resume field on certain ATS (e.g., Ashby HQ) due to false-positive matching of generic text blocks containing the words 'cover letter'.


## v1.3.11
**Release Date:** September 27, 2026

### Bug Fixes & Improvements
- **Resume Upload UI State:** Fixed an issue where uploading the resume to a hidden input didn't trigger the website's UI updates correctly. The agent now explicitly clicks "Attach/Upload resume" buttons before uploading the file to ensure the UI is in the correct state.

## v1.3.10
**Release Date:** September 25, 2026

### Bug Fixes & Improvements
- **Shadow DOM File Upload Fix:** Fixed an issue on ATS platforms (like HireHive) where the cover letter falsely matched the resume field due to CSS properties containing the keyword 'letter'.
- **Enhanced DOM Traversal:** Improved DOM traversal for file inputs hidden inside Shadow DOM components (like custom `<hh-file-upload>` elements) to correctly map them to labels located in the regular Light DOM.
- **Test Coverage:** Added robust test coverage (`test-file-handlers.js`) to ensure Shadow DOM traversal logic remains stable and false positives from hidden `<style>` text are prevented.

## v1.3.9
**Release Date:** September 24, 2026

### Bug Fixes & Improvements
- **Date Field Formatting:** Updated the LLM prompt to correctly interpret expected date formats (e.g. MM/YYYY) based on the field's placeholder or label, fixing an issue where dates like `2023-06-01` would misalign with custom masks on sites like IBM Careers (resulting in years like `0023`).
- **Native Date Inputs:** Replaced the `.pressSequentially()` method with `.fill()` for native HTML fields (type="date", "month", "time") to ensure better compatibility across job boards. Added a dedicated `test-date-logic.js` test suite.
- **Strict File Upload Scoping:** Fixed a bug in `file-handlers.js` where the DOM search algorithm traversed too high, causing the generated Cover Letter PDF to mistakenly upload into the "Resume" file input field if both fields shared a large container.

## v1.3.8
**Release Date:** September 24, 2026

### Cleanup & Maintenance
- **Workspace Cleanup:** Reorganized the project workspace by moving test scripts (`test-*.js`) to the `agent-server/tests` folder.
- **Removed Unused Files:** Deleted unused HTML dumps and utility scripts (`smartrecruiters_dump.html`, `formatted.html`, `lever_form.html`, `fix_git.sh`) to reduce clutter.

## v1.3.7
**Release Date:** September 22, 2026

### Bug Fixes & Improvements
- **Form Filling Reliability:** Improved the agent's ability to detect interactive form fields and handle complex dropdown options more reliably.

## v1.3.6
**Release Date:** September 18, 2026

### Features
- **Real-time Progress Tracking:** Added a live progress indicator ("Step X of Y") to the extension popup, making it easier to track the agent's progress during form filling.

### Bug Fixes & Improvements
- **Popup Stability Fix:** Fixed an issue where the extension popup would disappear during the "Autofill from resume" step on certain job boards (like Ashby) due to forced page reloads.
- **Configurable Steps Limit:** The agent's maximum steps limit is now configurable via the `MAX_STEPS` environment variable (default reduced to 10 steps) to prevent unnecessary looping on completed forms.
- **Cleanup:** Removed the deprecated `BROWSER_MODE` setting from the environment file and documentation.

## v1.3.5
**Release Date:** September 17, 2026

### Features
- **Local LLM Integration:** Added full support for running GGUF quantized models completely locally (using `node-llama-cpp`), reducing API costs to zero.
- **Model Downloader:** Added a built-in Hugging Face model downloader directly in the Chrome Extension UI, complete with a progress bar and HTTP range-request resume support.
- **Model Tester:** Added a "Test Model" button to quickly load a `.gguf` file into memory and run a test query.
- **Eval Test Suite:** Introduced a new testing framework (`tests/evals/`) to evaluate the agent against mock DOM snapshots (e.g., tricky Greenhouse React-Select forms) before running it live.

### Bug Fixes & Improvements
- **Hugging Face CloudFront Fix:** Fixed a 401 Unauthorized download issue caused by Hugging Face injecting ANSI terminal escape sequences into `Location` headers during redirect.
- **node-llama-cpp v3 Compatibility:** Updated the internal agent-server API calls to be fully compatible with `node-llama-cpp` v3's ESM structure and class constructors.
- **UI Settings Toggle:** Added an AI Provider dropdown to switch seamlessly between Google Gemini and the Local Model, hiding/showing relevant fields dynamically.

## v1.3.4
**Release Date:** September 17, 2026

### Features
- **View Last Cover Letter:** Added a new button in the extension popup to easily view the last generated cover letter in a new tab.

### Bug Fixes & Improvements
- **React-Select Dropdowns:** Improved `dom-extractor.js` to correctly capture selected values from `react-select` components (common on Greenhouse) so the agent stops repeating already filled fields.
- **Form Validation & Anti-Hallucination:** Added `maxLength` extraction for text inputs, and enforced strict LLM rules to respect limits and avoid hallucinating CV facts.
- **Hostaway JD Extraction:** Fixed the URL parsing regex to support job slugs (not just UUIDs), enabling correct extraction of the full job description on Hostaway pages.
- **Fatal API Errors:** The agent server now immediately halts and reports fatal API errors (like 429 Resource Exhausted) directly to the extension UI instead of silently looping.

## v1.3.3
**Release Date:** September 16, 2026

### Bug Fixes & Improvements
- **Custom Dropdown Support:** Improved `dom-extractor.js` to detect custom `div`-based dropdowns (e.g., `.select-selected` elements used for currency and years of experience fields). These are now correctly exposed to the LLM as `combobox` fields.
- **Form Filler Action Fix:** Fixed an issue in `form-filler.js` where the agent would fail when trying to apply a `selectOption` action to a non-input custom dropdown. The agent now properly clicks to expand the dropdown and selects the appropriate option without trying to type text.

## v1.3.2
**Release Date:** September 16, 2026

### Documentation
- **README Formatting:** Updated `README.md` title and formatting for better readability.

## v1.3.1
**Release Date:** September 15, 2026

### Developer Tools & Documentation
- **Agentic Release Skill:** Added a dedicated agent skill (`release-app`) to automate future version bumping, changelog generation, tagging, and pushing for this project. 
- **Documentation Restructure:** Fully translated `README.md` to English with a new "Key Features" section. Updated `DESIGN.md` to include recent architecture changes, and removed obsolete draft files.

## v1.3.0
**Release Date:** September 15, 2026

### Security & UX Improvements
- **Security & Export Fixes:** Removed API Key from the settings export to prevent accidental leaks. Switched export logic to a robust `<a>` Blob download method that bypasses Chrome's popup UUID filename bug, ensuring `job-auto-applier-settings.json` is saved correctly. Added PDF Base64 string and file name to the export so users don't lose their auto-upload capability on a new device.
- **Smart Import UI:** Replaced the silent settings overwrite with a dynamic modal dialog when importing a JSON file. Users can now selectively check which fields to import (Preferences, CV text, CV PDF File, Model Name).
- **Safe PDF Upload Flow:** Added a custom AI confirmation modal when a user uploads a PDF. The extension now intelligently asks if you want to use AI to structure the CV, or if you just want to load the raw text (if no API key is provided). Clicking "Cancel" safely retains the existing text area while still storing the PDF in the background for auto-uploads.
- **UI Polish:** Added an intuitive 'Close' (`✖`) button to the popup header. Added a real-time label indicating the name of the currently loaded PDF next to the upload button, persisting across popup restarts. Fixed macOS file picker restrictions by defining rigorous MIME types (`accept=".json,application/json"`).

## v1.2.0
**Release Date:** September 15, 2026

### New Features & Improvements
- **Windows Support:** Added a `Start Agent.bat` script for native Windows launching and updated the backend server to launch the Chrome browser properly on Windows machines.
- **Precise Cover Letter Lengths:** The agent now dynamically reads `maxLength` constraints on text fields (common on Greenhouse forms) and instructs the AI to generate concise paragraphs that strictly adhere to those limits.
- **Robust Radio Button Extraction:** Completely rewrote label and context extraction for radio buttons to effectively parse sites like Workable that hide labels behind complex custom `div` wrappers and SVG elements. The agent now properly understands the question being asked.
- **Resilient Form Loading:** Added a dynamic waiting mechanism to the main agent loop. The agent will now pause and retry if it encounters a page with no interactive form fields, ensuring dynamically embedded iframes (like Greenhouse forms) have time to fully load before the agent starts or prematurely finishes.
- **DOM Selector Hardening:** Escaped dynamic attribute IDs to prevent custom form IDs (like `job_application[first_name]`) from crashing the extraction process.


## v1.1.0
**Release Date:** September 15, 2026

### New Features
- **Stop Agent:** Added a "Stop Agent" button in the Chrome extension UI. You can now gracefully interrupt and pause the agent's form-filling session at any time without killing the background server.
- **Improved UI Layout:** Moved the "Save Settings" button to the very top of the Settings tab so you don't forget to click it when updating API keys or CV content.

### Bug Fixes & Improvements
- **Strict Resume Uploading:** Removed a dangerous fallback mechanism that would blindly upload your resume PDF to the first available file input on the page (which caused resumes to be uploaded to "Photo" fields on some sites). The agent now strictly looks for inputs explicitly labeled as Resume or CV.
- **Smart Field Skipping:** Drastically improved the LLM prompt so the agent respects fields that are already pre-filled with correct data (e.g., your email, phone, or location pre-populated by LinkedIn Easy Apply) and only attempts to fill empty or incorrect fields.
- **Fixed Variable Scoping:** Fixed a `ReferenceError` crash that occurred when the server tried to clean up temporary PDF files upon cancellation.

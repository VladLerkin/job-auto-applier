---
name: check-updates
description: Check for Node.js (npm) dependency updates in root and agent-server, update to stable releases only, fix security advisories, and verify tests
---

# Check Updates Skill for Job Auto Applier

## 1. Check Outdated Packages & Security Advisories
1. Check outdated packages in both the project root and `agent-server/`:
   ```bash
   npm outdated
   cd agent-server && npm outdated
   ```
2. Check for known security vulnerabilities:
   ```bash
   npm audit
   cd agent-server && npm audit
   ```

## 2. Update to Stable Releases Only
1. **Stable releases only:** NEVER install pre-releases (`alpha`, `beta`, `rc`, `next`, `canary`, `dev`, or `0.x` unstable tags unless already on `0.x`). Always verify that any target version is a published stable release.
2. **Apply safe semver-compatible (minor/patch) updates first:**
   ```bash
   npm update
   cd agent-server && npm update
   ```
3. **Fix security advisories without breaking changes:**
   ```bash
   npm audit fix
   cd agent-server && npm audit fix
   ```
   Do **not** run `npm audit fix --force` blindly; inspect any breaking change first.
4. **Major version upgrades (manual review required):**
   - Before bumping major versions (e.g., `express`, `dotenv`, `jsdom`, `pdfkit`, `@google/genai`, `@typesafe-ai/sdk`), review breaking changes against `agent-server/src/` and `agent-server/tests/`.
   - Prefer explicit semver ranges (e.g., `^1.66.0`) over `"latest"` when pinning stable versions in `package.json`.
   - If `playwright` is upgraded, verify that Playwright tests still run cleanly (and run `npx playwright install chromium` inside `agent-server/` if the bundled Chromium revision changed).

## 3. Final Verification
1. Syntax-check core server files:
   ```bash
   cd agent-server && node --check src/server.js && node --check src/form-filler.js && node --check src/file-handlers.js && node --check src/email-handler.js
   ```
2. Run the full unit test suite:
   ```bash
   npm test
   ```
3. Verify `npm audit` reports 0 remaining vulnerabilities (or document any unfixable transitive advisories).
4. Review `README.md` and update any mentioned stack, runtime, or default model versions if they changed.

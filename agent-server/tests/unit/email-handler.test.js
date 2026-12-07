const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const {
    parseMailtoHref,
    pickBestApplicationEmail,
    extractEmailsFromText,
    ensureJobUrlInBody,
    detectEmailApplication,
    buildEmailPrompt
} = require('../../src/email-handler');

describe('email-handler unit tests', () => {
    it('parses plain and parameterized mailto: links', () => {
        assert.deepEqual(parseMailtoHref('mailto:contracting@neptune.digital'), {
            email: 'contracting@neptune.digital',
            subject: null,
            body: null
        });

        assert.deepEqual(
            parseMailtoHref('mailto:Jobs@Acme.io?subject=Senior%20Engineer&body=Hello'),
            {
                email: 'jobs@acme.io',
                subject: 'Senior Engineer',
                body: 'Hello'
            }
        );

        assert.equal(parseMailtoHref('https://example.com'), null);
        assert.equal(parseMailtoHref(''), null);
    });

    it('picks the best job-application email over privacy/noreply emails', () => {
        const best = pickBestApplicationEmail([
            { email: 'privacy@neptune.digital', fromMailto: true, context: 'Privacy policy inquiries' },
            { email: 'noreply@neptune.digital', fromMailto: false, context: 'Automated messages' },
            {
                email: 'contracting@neptune.digital',
                fromMailto: true,
                context: 'Interested applicants should send a resume with a brief introduction to contracting@neptune.digital.'
            }
        ]);

        assert.ok(best);
        assert.equal(best.email, 'contracting@neptune.digital');
    });

    it('extracts emails with surrounding context from plain text', () => {
        const text = 'Please send your CV to hiring@startup.dev with a short note about your background.';
        const found = extractEmailsFromText(text);
        assert.equal(found.length, 1);
        assert.equal(found[0].email, 'hiring@startup.dev');
        assert.ok(found[0].context.includes('send your CV'));
    });

    it('ensures job posting URL is included in email body without duplicating', () => {
        const url = 'https://neptune.digital/contract-opportunities-software-engineers/';
        const withoutUrl = 'Hi team,\n\nI am interested in the contract role.\n\nBest,\nVlad';
        const withUrl = ensureJobUrlInBody(withoutUrl, url);
        assert.ok(withUrl.includes(`Job posting: ${url}`));

        // Calling again should not duplicate
        const again = ensureJobUrlInBody(withUrl, url);
        assert.equal(again, withUrl);
    });

    it('builds an AI prompt containing role, URL, CV, and subject guidance', () => {
        const prompt = buildEmailPrompt({
            cvText: 'Vlad — Senior Software Engineer (Java, Kotlin, TypeScript)',
            profileText: 'Remote only, available immediately',
            jobText: 'Neptune Digital is seeking senior/staff engineers...',
            pageTitle: 'Contract Opportunities: Software Engineers - Neptune Digital',
            pageUrl: 'https://neptune.digital/contract-opportunities-software-engineers/',
            recipientEmail: 'contracting@neptune.digital',
            mailtoSubject: null
        });

        assert.ok(prompt.includes('contracting@neptune.digital'));
        assert.ok(prompt.includes('https://neptune.digital/contract-opportunities-software-engineers/'));
        assert.ok(prompt.includes('Java, Kotlin, TypeScript'));
        assert.ok(prompt.includes('Remote only'));
    });

    it('detects email-only job page vs standard form page in Playwright', async () => {
        const browser = await chromium.launch({ headless: true });
        try {
            const page = await browser.newPage();

            // 1. Email-only job page (Neptune Digital format)
            await page.setContent(`
                <html>
                  <head><title>Contract Opportunities: Software Engineers - Neptune Digital</title></head>
                  <body>
                    <h1>Contract Opportunities: Software Engineers</h1>
                    <p>Neptune Digital is seeking experienced senior, staff, and/or principal software engineers.</p>
                    <h2>Application Process</h2>
                    <p>Interested applicants should send a resume with a brief introduction to
                      <a href="mailto:contracting@neptune.digital">contracting@neptune.digital</a>.
                    </p>
                  </body>
                </html>
            `);

            const emailOnlyResult = await detectEmailApplication(page);
            assert.equal(emailOnlyResult.isEmailOnlyApplication, true);
            assert.equal(emailOnlyResult.hasFormInputs, false);
            assert.equal(emailOnlyResult.primaryEmail, 'contracting@neptune.digital');
            assert.ok(emailOnlyResult.jobText.includes('Neptune Digital'));

            // 2. Standard ATS page with form inputs + contact email in footer
            await page.setContent(`
                <html>
                  <head><title>Apply - Senior Engineer</title></head>
                  <body>
                    <form>
                      <label for="name">Full Name</label>
                      <input id="name" type="text" />
                      <label for="email">Email</label>
                      <input id="email" type="email" />
                    </form>
                    <footer>Questions? Email <a href="mailto:jobs@company.com">jobs@company.com</a></footer>
                  </body>
                </html>
            `);

            const formResult = await detectEmailApplication(page);
            assert.equal(formResult.isEmailOnlyApplication, false);
            assert.equal(formResult.hasFormInputs, true);
            assert.equal(formResult.primaryEmail, 'jobs@company.com');
        } finally {
            await browser.close();
        }
    });
});

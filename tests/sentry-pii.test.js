/**
 * Sentry PII scrub — the policy gate behind docs/legal/privacy-policy.md.
 *
 * These are pure functions; the Sentry client never runs here, so a broken
 * scrubbing rule fails loudly in CI instead of silently shipping PII.
 */
const fs = require('fs');
const path = require('path');

const {
    scrubEvent,
    scrubBreadcrumb,
    redactString,
    stripQuery,
} = require('../utils/sentryPii');

describe('Sentry PII scrub: request', () => {
    it('strips the query string from absolute and relative URLs', () => {
        expect(stripQuery('https://api.buildrshq.dev/reset?token=abc123&email=a%40b.com'))
            .toBe('https://api.buildrshq.dev/reset');
        expect(stripQuery('/verify/invite?code=supersecret')).toBe('/verify/invite');
        expect(stripQuery('https://x.test/a?b=1#frag')).toBe('https://x.test/a');
        // Unparseable input is redacted rather than passed through.
        expect(stripQuery('not a url ?token=abc')).not.toContain('abc');
    });

    it('drops the body, cookies, query string and env from the request', () => {
        const event = {
            request: {
                url: 'https://api.buildrshq.dev/api/v1/auth/login?redirect=/dash',
                data: { email: 'person@example.com', password: 'hunter2' },
                cookies: 'session=abc',
                query_string: 'code=123456',
                env: { DATABASE_URL: 'mongodb://secret' },
                headers: {
                    Authorization: 'Bearer abcdefghijklmnop',
                    Cookie: 'session=abc',
                    'X-Api-Key': 'key_live_zzzz',
                    'X-Forwarded-For': '203.0.113.9',
                    'Content-Type': 'application/json',
                    'User-Agent': 'jest',
                },
            },
        };

        const out = scrubEvent(event);

        expect(out.request.url).toBe('https://api.buildrshq.dev/api/v1/auth/login');
        expect(out.request.data).toBeUndefined();
        expect(out.request.cookies).toBeUndefined();
        expect(out.request.query_string).toBeUndefined();
        expect(out.request.env).toBeUndefined();
        expect(out.request.headers.Authorization).toBe('[redacted]');
        expect(out.request.headers.Cookie).toBe('[redacted]');
        expect(out.request.headers['X-Api-Key']).toBe('[redacted]');
        expect(out.request.headers['X-Forwarded-For']).toBe('[redacted]');
        // Non-sensitive headers survive so the event is still diagnosable.
        expect(out.request.headers['Content-Type']).toBe('application/json');
        expect(out.request.headers['User-Agent']).toBe('jest');
    });

    it('does not mutate the event Sentry handed us', () => {
        const event = { request: { url: 'https://x.test/a?token=1', data: { password: 'p' } } };
        scrubEvent(event);
        expect(event.request.url).toBe('https://x.test/a?token=1');
        expect(event.request.data).toEqual({ password: 'p' });
    });
});

describe('Sentry PII scrub: user context', () => {
    it('keeps only the internal id', () => {
        const out = scrubEvent({
            user: {
                id: '64f0c0ffee',
                email: 'person@example.com',
                username: 'person',
                ip_address: '203.0.113.9',
                name: 'Real Name',
            },
        });
        expect(out.user).toEqual({ id: '64f0c0ffee' });
        expect(JSON.stringify(out.user)).not.toMatch(/example\.com|203\.0\.113\.9|Real Name/);
    });

    it('drops user context that carries no id', () => {
        const out = scrubEvent({ user: { email: 'person@example.com' } });
        expect(out.user).toBeUndefined();
    });
});

// Credential-shaped fixtures are assembled at runtime. Written literally they
// trip this repo's own secret scanners (the CI grep step and gitleaks), which
// would fail the build over a test fixture.
const FAKE_JWT = [
    'eyJhbGciOiJIUzI1NiJ9',
    'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
    'dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
].join('.');
const FAKE_BEARER = ['Authorization:', 'Bearer', 'sk_' + 'abcdefghijklmnop'].join(' ');
const FAKE_STRIPE_KEY = ['sk_', 'live_', 'abcdefgh12345678'].join('');
const FAKE_GITHUB_TOKEN = ['ghp_', 'abcdefghijklmnopqrstuvwx'].join('');

describe('Sentry PII scrub: free text', () => {
    it('redacts emails, bearer tokens, JWTs and provider keys', () => {
        const text = [
            'login failed for person@example.com',
            FAKE_BEARER,
            `token ${FAKE_JWT}`,
            `key ${FAKE_STRIPE_KEY}`,
            FAKE_GITHUB_TOKEN,
            'GET /reset?password=hunter2&x=1',
        ].join(' | ');

        const out = redactString(text);

        expect(out).not.toContain('person@example.com');
        expect(out).not.toContain('sk_abcdefghijklmnop');
        expect(out).not.toContain(FAKE_JWT);
        expect(out).not.toContain(FAKE_STRIPE_KEY);
        expect(out).not.toContain(FAKE_GITHUB_TOKEN);
        expect(out).not.toContain('hunter2');
        expect(out).toContain('[redacted-email]');
        expect(out).toContain('[redacted-jwt]');
    });

    it('scrubs exception messages, message, extra, contexts and tags', () => {
        const out = scrubEvent({
            message: 'Webhook from person@example.com failed',
            exception: { values: [{ type: 'Error', value: 'Invalid code code=123456 for person@example.com' }] },
            extra: { password: 'hunter2', nested: { email: 'person@example.com' }, note: 'ok' },
            contexts: { auth: { token: 'abc' } },
            tags: { user_email: 'person@example.com' },
        });

        expect(out.message).not.toContain('person@example.com');
        expect(out.exception.values[0].value).not.toContain('person@example.com');
        expect(out.exception.values[0].value).not.toContain('123456');
        expect(out.extra.password).toBe('[redacted]');
        expect(out.extra.nested.email).toBe('[redacted-email]');
        expect(out.extra.note).toBe('ok');
        // A sensitive context name is dropped whole rather than walked, so no
        // nested value can slip through under an unexpected shape.
        expect(out.contexts.auth).toBe('[redacted]');
        expect(out.tags.user_email).toBe('[redacted-email]');
    });
});

describe('Sentry PII scrub: breadcrumbs', () => {
    it('strips query strings and bodies, keeping the navigation path', () => {
        const crumb = {
            category: 'fetch',
            data: {
                url: 'https://api.buildrshq.dev/api/v1/projects?token=abc',
                method: 'POST',
                body: '{"password":"hunter2"}',
                status_code: 401,
            },
        };

        const out = scrubBreadcrumb(crumb);

        expect(out.data.url).toBe('https://api.buildrshq.dev/api/v1/projects');
        expect(out.data.body).toBeUndefined();
        expect(out.data.method).toBe('POST');
        expect(out.data.status_code).toBe(401);
    });

    it('applies to the breadcrumb array on an event', () => {
        const out = scrubEvent({
            breadcrumbs: [
                { category: 'navigation', data: { from: '/dashboard?tab=billing', to: '/settings?token=abc' } },
                { category: 'console', message: 'contact person@example.com' },
            ],
        });

        expect(out.breadcrumbs[0].data.from).toBe('/dashboard');
        expect(out.breadcrumbs[0].data.to).toBe('/settings');
        expect(out.breadcrumbs[1].message).toBe('contact [redacted-email]');
    });
});

describe('Sentry initialization is wired to the scrub', () => {
    const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

    it('backend init never enables sendDefaultPii and hooks beforeSend/beforeBreadcrumb', () => {
        const server = read('server.js');
        // A later Sentry.init() without these hooks would silently undo the scrub.
        const inits = server.match(/Sentry\.init\(\{/g) || [];
        expect(inits.length).toBe(1);
        expect(server).not.toMatch(/sendDefaultPii:\s*true/);
        expect(server).toMatch(/beforeSend[\s\S]{0,120}scrubSentryEvent/);
        expect(server).toMatch(/beforeBreadcrumb[\s\S]{0,120}scrubSentryBreadcrumb/);
    });

    it('the secondary backend client in utils/sentry.js scrubs too', () => {
        const util = read('utils/sentry.js');
        expect(util).not.toMatch(/sendDefaultPii:\s*true/);
        expect(util).toMatch(/beforeSend:\s*scrubEvent/);
        expect(util).toMatch(/beforeBreadcrumb:\s*scrubBreadcrumb/);
    });

    it('the live Next entry point initializes Sentry with the scrub', () => {
        // pages/_app.js is the entry Next actually loads; a root-level _app.js
        // is never bundled, so scrubbing only that file would leave the browser
        // SDK unscrubbed.
        const app = read('buildrs-frontend/pages/_app.js');
        expect(app).toMatch(/sentryPii/);
        expect(app).toMatch(/beforeSend/);
        expect(app).toMatch(/beforeBreadcrumb/);
        expect(app).not.toMatch(/sendDefaultPii:\s*true/);
    });
});

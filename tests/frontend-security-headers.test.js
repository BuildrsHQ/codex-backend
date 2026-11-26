const nextConfig = require('../buildrs-frontend/next.config');

describe('frontend security headers', () => {
  test('hides the Next.js framework header', () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  test('applies baseline security headers to every route', async () => {
    const headers = await nextConfig.headers();
    const globalRule = headers.find((rule) => rule.source === '/:path*');
    const byName = Object.fromEntries(globalRule.headers.map(({ key, value }) => [key, value]));

    expect(byName['Content-Security-Policy']).toContain("frame-ancestors 'none'");
    expect(byName['X-Frame-Options']).toBe('DENY');
    expect(byName['Strict-Transport-Security']).toBe('max-age=63072000');
    expect(byName['X-Content-Type-Options']).toBe('nosniff');
    expect(byName['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(byName['Permissions-Policy']).toContain('geolocation=()');
  });
});

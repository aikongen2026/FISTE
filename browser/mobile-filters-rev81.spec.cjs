const { test, expect } = require('@playwright/test');
const { dirname, join } = require('node:path');
const leaflet = dirname(require.resolve('leaflet'));

// REV81: filterpanelet skal ligge innenfor skjermbredden på mobil.
for (const width of [360, 412]) {
  test(`mobil ${width}px: åpent filterpanel går ikke utenfor høyre kant`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Kun mobil visning');
    await page.setViewportSize({ width, height: 800 });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname === '127.0.0.1') return route.continue();
      if (url.hostname === 'unpkg.com' && url.pathname.startsWith('/leaflet@1.9.4/dist/')) {
        return route.fulfill({ path: join(leaflet, url.pathname.split('/dist/')[1]) });
      }
      return route.abort();
    });
    await page.goto('/');
    const filters = page.locator('#filterPanel');
    if (await filters.getAttribute('open') === null) await filters.locator('summary').click();
    const actions = filters.locator('.actions');
    await expect(actions).toBeVisible();
    const box = await actions.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
    for (const sel of ['#fishType', '#mapStyle']) {
      const b = await page.locator(sel).boundingBox();
      expect(b.x + b.width).toBeLessThanOrEqual(width + 0.5);
    }
    const links = await actions.locator('button, a').evaluateAll(els => els.map(e => e.getBoundingClientRect().right));
    for (const r of links) expect(r).toBeLessThanOrEqual(width + 0.5);
  });
}

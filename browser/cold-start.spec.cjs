const { test, expect } = require('@playwright/test');
const { dirname, join } = require('node:path');
const { PNG } = require('pngjs');

const leaflet = dirname(require.resolve('leaflet'));
const tile = new PNG({ width: 32, height: 32 });
for (let i = 0; i < tile.data.length; i += 4) tile.data.set([58, 98, 116, 255], i);
const tileBody = PNG.sync.write(tile);
const lat = 59.21, lon = 10.93;

async function routeApp(page, baseURL, { zones = 'ok', health = [], healthDown = false } = {}) {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === baseURL) {
      if (url.pathname === '/api/health') { health.push(Date.now()); if (healthDown) return route.abort(); return route.fulfill({ json: { ok: true } }); }
      if (url.pathname === '/api/zones') {
        if (zones === 'hang') return; // server still waking: never answers during the test
        return route.fulfill({ json: { stats: { fishingMode: url.searchParams.get('fishingMode') }, zones: [{ id: 'z1', name: 'Lagret vik', score: 70, marker: { lat, lon }, breakdown: {} }] } });
      }
      if (url.pathname.startsWith('/api/')) return route.fulfill({ json: {} });
      return route.continue();
    }
    if (url.hostname === 'unpkg.com' && url.pathname.startsWith('/leaflet@1.9.4/dist/')) return route.fulfill({ path: join(leaflet, url.pathname.split('/dist/')[1]) });
    if (route.request().resourceType() === 'image') return route.fulfill({ contentType: 'image/png', body: tileBody });
    return route.abort();
  });
}

test('shows the last saved points at once while a sleeping server wakes', async ({ page, baseURL }) => {
  await routeApp(page, baseURL);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Lagret vik' })).toBeVisible();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await routeApp(page, baseURL, { zones: 'hang', healthDown: true });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Lagret vik' })).toBeVisible({ timeout: 4000 });
  // REV72: banneret krever tre mislykkede health-sjekker på rad (ca. 6 s, 11 s, 16 s), ikke ett enkelt avbrutt kall.
  await page.waitForTimeout(8000);
  await expect(page.locator('body')).not.toContainText('Serveren starter etter pause');
  await expect(page.locator('body')).toContainText('Serveren starter etter pause', { timeout: 14000 });
});

test('does not claim the server is starting when it answers but the analysis is slow', async ({ page, baseURL }) => {
  await routeApp(page, baseURL);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Lagret vik' })).toBeVisible();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await routeApp(page, baseURL, { zones: 'hang' });
  await page.reload();
  await expect(page.locator('body')).toContainText('Henter nye punkter', { timeout: 14000 });
  await expect(page.locator('body')).not.toContainText('Serveren starter etter pause');
});

test('keeps the server awake only while the app is open and visible', async ({ page, baseURL }) => {
  const health = [];
  await page.clock.install();
  await routeApp(page, baseURL, { health });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Lagret vik' })).toBeVisible();
  const before = health.length;
  await page.clock.runFor(11 * 60 * 1000);
  await expect.poll(() => health.length).toBeGreaterThan(before);
});

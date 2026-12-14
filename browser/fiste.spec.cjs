const { test, expect } = require('@playwright/test');
const { dirname, join } = require('node:path');
const { PNG } = require('pngjs');
const { recommendLure } = require('../server');
const { appRevision } = require('../package.json');

const leaflet = dirname(require.resolve('leaflet'));
const tile = new PNG({ width: 32, height: 32 });
for (let i = 0; i < tile.data.length; i += 4) {
  tile.data.set([58, 98, 116, 255], i);
}
const tileBody = PNG.sync.write(tile);

test('starts, displays the fishing map and opens a recommended lure photo', async ({ page, baseURL, request }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  const lat = 59.21;
  const lon = 10.93;
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === baseURL) {
      if (url.pathname === '/api/zones') {
        const fishType = url.searchParams.get('fish');
        const fishingMode = url.searchParams.get('fishingMode');
        const lure = recommendLure({ fishType, hour: 7, wind: 4, cloud: 70, temp: 10, depthMeters: 4, lat, lon });
        return route.fulfill({ json: {
          stats: { fishingMode },
          zones: [{
            id: 'test-zone', name: 'Testvik', fishType, fishingMode, score: 72,
            marker: { lat, lon }, lure, breakdown: {},
          }],
        } });
      }
      if (url.pathname === '/api/bathymetry-grid') {
        const [west, south, east, north] = url.searchParams.get('bbox').split(',').map(Number);
        return route.fulfill({ json: {
          west, south, east, north, width: 3, height: 3, sourceResolution: 50,
          elevations: [[2, -1, -3], [1, -4, -6], [0, -5, -10]],
          depths: [[null, 1, 3], [null, 4, 6], [null, 5, 10]],
        } });
      }
      if (url.pathname === '/api/bathymetry-overlay') {
        return route.fulfill({ json: {
          available: true, source: 'Testkilde', image: 'data:image/png;base64,' + tileBody.toString('base64'),
        } });
      }
      if (url.pathname === '/api/coastal-context') {
        return route.fulfill({ json: { point: {lat,lon}, checkedAt:new Date().toISOString(), detailed:true, freshwater:false, alerts:{available:true,alerts:[]}, activity:{available:false}, waves:{available:false} } });
      }
      if (url.pathname === '/api/national-seatrout') {
        return route.fulfill({ json: { features: [] } });
      }
      return route.continue();
    }
    if (url.hostname === 'unpkg.com' && url.pathname.startsWith('/leaflet@1.9.4/dist/')) {
      return route.fulfill({ path: join(leaflet, url.pathname.split('/dist/')[1]) });
    }
    if (route.request().resourceType() === 'image') {
      return route.fulfill({ contentType: 'image/png', body: tileBody });
    }
    return route.abort();
  });

  const health = await request.get('/api/health');
  expect(health.ok()).toBe(true);
  expect(await health.json()).toMatchObject({ ok: true, revision: 'REV ' + appRevision });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Testvik' })).toBeVisible();
  await expect(page.locator('#map .leaflet-tile-loaded').first()).toBeVisible();
  await expect(page.locator('#map .zone-number').first()).toHaveText('1');

  const filters = page.locator('#filterPanel');
  if (await filters.getAttribute('open') === null) {
    await filters.locator('summary').click();
  }
  const mapStyle = page.locator('#mapStyle');
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).hostname === 'server.arcgisonline.com' && response.ok()),
    mapStyle.selectOption('satellite'),
  ]);
  await expect(page.locator('#map .leaflet-control-attribution')).toContainText('Esri');

  await mapStyle.selectOption('3d');
  await expect(page.locator('#terrain3DCanvas')).toBeVisible();
  await expect(page.locator('#terrain3DEmpty')).toBeHidden();
  const overlay = page.locator('#threeDOverlayMode');
  await overlay.selectOption('relief');
  await expect(page.locator('#threeDOverlayStatus')).toContainText('Testkilde');
  await overlay.selectOption('current');
  await expect(page.locator('#threeDOverlayStatus')).toContainText('Norfjords160');
  await expect(page.locator('#threeDCurrentLegend')).toBeVisible();

  // REV68: filterarket ligger over panelet; lukk det slik en bruker ville gjort.
  if (await filters.getAttribute('open') !== null) await filters.locator('summary').click();
  // REV68: Sluk-fanen er standard og åpner slukboksen automatisk.
  await page.locator('#sheetTabs [data-tab="sluk"]').click();
  await expect(page.locator('#selectedZone .lure-detail')).toHaveAttribute('open', '');
  const ranked = page.locator('#selectedZone .lure-detail [data-owned-rank]');
  await expect(ranked).toHaveCount(10);
  expect(await ranked.evaluateAll(rows=>rows.map(row=>Number(row.dataset.ownedRank)))).toEqual([1,2,3,4,5,6,7,8,9,10]);
  const ids=await ranked.evaluateAll(rows=>rows.map(row=>row.dataset.ownedId));
  expect(new Set(ids).size).toBe(10);
  const scores=await ranked.evaluateAll(rows=>rows.map(row=>Number(row.dataset.ownedScore)));
  expect(scores).toEqual([...scores].sort((a,b)=>b-a));
  for(let i=0;i<10;i++){
    const image=ranked.nth(i).locator('img');
    await image.scrollIntoViewIfNeeded();
    await expect(image).toBeVisible();
    await expect.poll(()=>image.evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
  }
  const photo = page.locator('#selectedZone .lean-lure img');
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await photo.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect.poll(() => page.locator('#lureViewerImage').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Lukk', exact: true }).click();
  await expect(page.locator('#lureViewer')).not.toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth + 1)
  );
  expect(errors).toEqual([]);
});

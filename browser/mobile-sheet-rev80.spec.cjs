const { test, expect } = require('@playwright/test');
const { dirname, join } = require('node:path');
const leaflet = dirname(require.resolve('leaflet'));

// REV80: 3D-panelet kan skjules og bunnarket kan dras helt ned slik at kartet vises.
test('mobil: bunnarket kan dras helt ned og 3D-panelet kan skjules (valget huskes)', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Kun mobil visning');
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1') return route.continue();
    if (url.hostname === 'unpkg.com' && url.pathname.startsWith('/leaflet@1.9.4/dist/')) {
      return route.fulfill({ path: join(leaflet, url.pathname.split('/dist/')[1]) });
    }
    return route.abort();
  });
  await page.goto('/');
  await page.waitForSelector('#sheetHandle');

  // Bunnark: dra håndtaket helt ned.
  const handle = page.locator('#sheetHandle');
  const box = await handle.boundingBox();
  const vh = page.viewportSize().height;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, vh - 5, { steps: 12 });
  await page.mouse.up();
  await expect(page.locator('#results')).toHaveAttribute('data-sheet', 'min');
  const h = await page.locator('#results').evaluate(el => el.getBoundingClientRect().height);
  expect(h).toBeLessThan(110);
  await expect(page.locator('#sheetTabs')).toBeVisible();
  const mapH = await page.locator('.map-wrap').evaluate(el => el.getBoundingClientRect().height);
  expect(mapH).toBeGreaterThan(vh * 0.6);
  // Trykk på en fane åpner arket igjen.
  await page.locator('#sheetTabs [data-tab="punkter"]').click();
  await expect(page.locator('#results')).toHaveAttribute('data-sheet', 'half');

  // 3D-panel: skjul/vis og husk valget.
  await page.evaluate(() => { document.getElementById('threeDHud').hidden = false; });
  const hud = page.locator('#threeDHud');
  await expect(page.locator('#threeDOverlayMode')).toBeVisible();
  await page.locator('#threeDHudToggle').click();
  await expect(hud).toHaveClass(/collapsed/);
  await expect(page.locator('#threeDOverlayMode')).toBeHidden();
  await expect(page.locator('#threeDHudToggle')).toBeVisible();
  await page.reload();
  await page.evaluate(() => { document.getElementById('threeDHud').hidden = false; });
  await expect(page.locator('#threeDHud')).toHaveClass(/collapsed/);
  await page.locator('#threeDHudToggle').click();
  await expect(page.locator('#threeDOverlayMode')).toBeVisible();
});

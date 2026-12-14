const { test, expect } = require('@playwright/test');
const { dirname, join } = require('node:path');
const { PNG } = require('pngjs');
const { recommendLure } = require('../server');

// Exercise the real Leaflet application; only source responses and map tiles
// are fixtures. These tests make no assertion about live provider coverage.
const leaflet = dirname(require.resolve('leaflet'));
const tile = new PNG({ width: 32, height: 32 });
for (let i = 0; i < tile.data.length; i += 4) tile.data.set([58, 98, 116, 255], i);
const tileBody = PNG.sync.write(tile);
const HOUR = 3600000;
const now = Date.now();
const checkedAt = new Date(now).toISOString();
const forecastAt = new Date(Math.floor(now / HOUR) * HOUR + HOUR).toISOString();
const modelIssuedAt = new Date(Math.floor(now / HOUR) * HOUR - 3 * HOUR).toISOString();
const isoAgo = hours => new Date(now - hours * HOUR).toISOString();
const localTime = value => new Date(value).toLocaleString('nb-NO', {
  timeZone: 'Europe/Oslo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});

function alert(headline, freshwater = false) {
  return {
    id: 'fixture-warning', headline,
    description: 'Kontroller bølgene ved valgt sted.',
    instruction: 'Vurder forholdene før turen.',
    severity: 'Moderate', color: 'yellow', event: 'Wind', area: 'Testområdet ved Hvaler',
    onset: isoAgo(1), expires: new Date(now + 4 * HOUR).toISOString(), active: true,
    geographicDomain: freshwater ? 'land' : 'marine',
    source: 'MET Norway / MetAlerts',
    sourceUrl: 'https://api.met.no/weatherapi/metalerts/2.0/current?cap=fixture-warning',
    viewUrl: 'https://www.barentswatch.no/bolgevarsel/weather/fixture-warning',
  };
}

function fixture(url, { headline = 'Kuling i testområdet', empty = false, unavailable = false } = {}) {
  const [west, south, east, north] = url.searchParams.get('bbox').split(',').map(Number);
  const point = { lat: Number(url.searchParams.get('lat')), lon: Number(url.searchParams.get('lon')) };
  const freshwater = url.searchParams.get('waterType') === 'freshwater';
  const sourceUrl = 'https://www.barentswatch.no/data/fisheryactivity';
  const feature = (kind, lon, lat) => ({
    type: 'Feature', id: 'fixture-' + kind,
    geometry: { type: 'Point', coordinates: [lon, lat] },
    properties: {
      toolId: 'fixture-' + kind, toolType: 'NETS', toolTypeName: 'Garn', toolCount: 1,
      setupAt: isoAgo(kind === 'current' ? 15 * 24 : 7 * 24),
      removedAt: kind === 'current' ? null : isoAgo(6 * 24),
      updatedAt: isoAgo(kind === 'current' ? 8 * 24 : 6 * 24),
      recordAgeHours: kind === 'current' ? 8 * 24 : 6 * 24,
      recordStale: kind === 'current', source: 'BarentsWatch / Kystvakten',
      kind: kind === 'current' ? 'current' : 'historical',
    },
  });
  const section = (kind, lon, lat) => ({
    available: !unavailable, status: unavailable ? 'unavailable' : empty ? 'empty' : 'ok',
    features: unavailable || empty ? [] : [feature(kind, lon, lat)],
    count: unavailable ? null : empty ? 0 : 1, truncated: false,
    checkedAt, fetchedAt: checkedAt, responseAt: checkedAt,
    sourceUpdatedAt: unavailable || empty ? null : isoAgo(kind === 'current' ? 8 * 24 : 6 * 24),
    discarded: { invalid: 0, geometry: 0, time: 0, removed: 0, period: 0, duplicate: 0 },
    ...(kind === 'history' ? { period: { from: isoAgo(30 * 24), to: checkedAt, days: 30 } } : {}),
  });
  const waveProperties = {
    waveHeight: 1.2, waveMaxHeight: 2, wavePeriod: 4.5, waveDirection: 0,
    forecastAt, modelIssuedAt, modelName: 'Fixture wave model',
    source: 'BarentsWatch / NORCE', sourceUrl: 'https://www.barentswatch.no/bolgevarsel/',
    kind: 'forecast', units: { waveHeight: 'm', wavePeriod: 's', waveDirection: '°' },
    attribution: 'NORCE / Kystverket / BarentsWatch',
  };
  const waves = {
    available: !unavailable, status: unavailable ? 'unavailable' : empty ? 'empty' : 'ok',
    type: 'FeatureCollection', checkedAt, truncated: false,
    features: unavailable || empty ? [] : [{
      type: 'Feature', id: 'fixture-wave',
      geometry: { type: 'Point', coordinates: [point.lon - 0.004, point.lat - 0.002] },
      properties: waveProperties,
    }],
  };
  const alerts = {
    available: !unavailable, status: unavailable ? 'unavailable' : empty ? 'empty' : 'ok',
    checkedAt, source: 'MET Norway / MetAlerts',
    sourceUrl: 'https://api.met.no/weatherapi/metalerts/2.0/documentation',
    alerts: unavailable || empty ? [] : [alert(headline, freshwater)],
  };
  const notApplicable = { available: false, status: 'not-applicable', checkedAt, features: [] };
  const marine = unavailable || empty || freshwater ? null : {
    available: true, status: 'ok', kind: 'forecast', estimated: true,
    seaTemp: 0, currentVelocity: null, waveHeight: 1.2,
    checkedAt, observedAt: forecastAt, forecastAt, modelIssuedAt,
    source: 'MET Norway / BarentsWatch',
    fieldSources: { seaTemp: 'MET Norway Oceanforecast', waveHeight: 'BarentsWatch / NORCE' },
    fieldTimes: { seaTemp: forecastAt, waveHeight: forecastAt },
    fieldMetadata: { seaTemp: { distanceKm: 0.4 }, waveHeight: { distanceKm: 0.3 } },
  };
  return {
    point, bounds: { west, south, east, north }, freshwater, detailed: true, checkedAt,
    alerts,
    activity: freshwater ? notApplicable : {
      available: !unavailable, status: unavailable ? 'unavailable' : empty ? 'empty' : 'ok',
      checkedAt, source: 'BarentsWatch / Kystvakten', sourceUrl, license: 'NLOD',
      attribution: 'Data levert av BarentsWatch. Redskapsdata: Kystvakten.',
      current: section('current', point.lon, point.lat + 0.002),
      history: section('history', point.lon + 0.006, point.lat - 0.002),
      coverageNote: 'Historisk aktivitet sier ikke hvor mye fisk som finnes eller om fisken biter.',
    },
    waves: freshwater ? notApplicable : waves,
    marine,
  };
}

async function mockApplication(page, baseURL, coastalHandler) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === baseURL) {
      if (url.pathname === '/api/coastal-context') return coastalHandler(route, url);
      if (url.pathname === '/api/zones') {
        const fishType = url.searchParams.get('fish');
        const fishingMode = url.searchParams.get('fishingMode');
        const lat = 59.21, lon = 10.93;
        const lure = recommendLure({ fishType, hour: 7, wind: 4, cloud: 70, temp: 10, depthMeters: 4, lat, lon });
        return route.fulfill({ json: {
          stats: { fishingMode },
          zones: [{ id: 'coastal-test-zone', name: 'Testvik', fishType, fishingMode,
            score: 72, marker: { lat, lon }, lure, breakdown: {} }],
        } });
      }
      if (url.pathname === '/api/national-seatrout') return route.fulfill({ json: { features: [] } });
      if (url.pathname === '/api/freshwater-depth-overlay') {
        return route.fulfill({ json: { available: false, features: [], source: 'Testkilde' } });
      }
      if (url.pathname === '/api/bathymetry-grid') {
        const [west, south, east, north] = url.searchParams.get('bbox').split(',').map(Number);
        return route.fulfill({ json: {
          west, south, east, north, width: 3, height: 3, sourceResolution: 50,
          elevations: [[2, -1, -3], [1, -4, -6], [0, -5, -10]],
          depths: [[null, 1, 3], [null, 4, 6], [null, 5, 10]],
        } });
      }
      return route.continue();
    }
    if (url.hostname === 'unpkg.com' && url.pathname.startsWith('/leaflet@1.9.4/dist/')) {
      return route.fulfill({ path: join(leaflet, url.pathname.split('/dist/')[1]) });
    }
    if (route.request().resourceType() === 'image') return route.fulfill({ contentType: 'image/png', body: tileBody });
    return route.abort();
  });
  return errors;
}

async function start(page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Testvik' })).toBeVisible();
  await expect(page.locator('#coastalPanel')).toHaveAttribute('open', '');
  await expect(page.locator('#coastalStatus')).toContainText('Kontrollert');
  // REV69: kystpanelet ligger under Forhold-fanen.
  await page.locator('#sheetTabs [data-tab="forhold"]').click();
}

async function expectNoHorizontalOverflow(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth + 1)
  );
}

test('coastal context escapes alert text and displays forecast provenance and real optional map layers', async ({ page, baseURL }, testInfo) => {
  const headline = 'Kuling <img src=x onerror="document.body.dataset.coastalInjected=1"> & sjø';
  const errors = await mockApplication(page, baseURL, (route, url) => route.fulfill({ json: fixture(url, { headline }) }));
  await start(page);

  const alerts = page.locator('#coastalAlerts');
  const content = page.locator('#coastalContent');
  await expect(alerts).toBeVisible();
  await expect(alerts.getByRole('heading')).toHaveText(headline);
  await expect(alerts.locator('img, script, svg')).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveAttribute('data-coastal-injected', '1');
  // REV69: bunnarket kan animere høyden; mål begge boksene i samme bilde.
  const [alertBox, selectedBox] = await page.evaluate(() => ['coastalAlerts', 'selectedZoneCard']
    .map(id => { const r = document.getElementById(id).getBoundingClientRect(); return { y: r.y, height: r.height }; }));
  // CSS order can differ from DOM order, especially in the mobile flex layout.
  expect(alertBox.y + alertBox.height).toBeLessThanOrEqual(selectedBox.y);
  await expect(content).toContainText('1 registreringer i kartutsnittet');
  await expect(content).toContainText('1 satt ut i perioden');
  await expect(content).toContainText('sier ikke hvor mye fisk som finnes eller om fisken biter');
  await expect(content).toContainText('Prognose for ' + localTime(forecastAt));
  await expect(content).toContainText('Modellkjøring ' + localTime(modelIssuedAt));
  await expect(content).toContainText('Ikke målt bølgehøyde');
  const readings = content.locator('.coastal-readings > div');
  await expect(readings.filter({ hasText: 'Sjøtemperatur' })).toContainText('0 °C');
  await expect(readings.filter({ hasText: 'Havstrøm' })).toContainText('Ikke tilgjengelig');
  await expect(readings.filter({ hasText: 'Havstrøm' })).not.toContainText('0 km/t');
  for (const [name, target] of [
    ['coastal-alert', alerts.getByRole('heading')],
    ['coastal-panel', content.locator('#coastalPosition')],
    ['coastal-history', content.getByRole('heading', { name: 'Registrert redskap', exact: true })],
  ]) {
    const path = testInfo.outputPath(name + '.png');
    // A normal viewport capture preserves sticky headers and actual scrolling;
    // an oversized element capture can obscure the content beneath a header.
    await target.evaluate(element => element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
    await target.click();
    await page.screenshot({ path });
    await testInfo.attach(name, { path, contentType: 'image/png' });
  }

  const current = page.locator('#map .coastal-gear-current');
  const history = page.locator('#map .coastal-gear-history');
  const waves = page.locator('#map .coastal-wave');
  await expect(page.locator('#coastalGearToggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(current).toHaveCount(1);
  await expect(history).toHaveCount(0);
  await expect(waves).toHaveCount(0);
  await current.click();
  await expect(page.locator('#map .leaflet-popup')).toContainText('Eldre registrering · ikke nylig bekreftet');
  await expect(page.locator('#map .leaflet-popup')).toContainText('posisjonen kan være forsinket');
  await page.locator('#map .leaflet-popup-close-button').click();
  // Leaflet fjerner en lukket popup først etter 200 ms fade; vent til den er borte.
  await expect(page.locator('#map .leaflet-popup')).toHaveCount(0);
  await page.locator('#coastalGearToggle').click();
  await expect(page.locator('#coastalGearToggle')).toHaveAttribute('aria-pressed', 'false');
  await expect(current).toHaveCount(0);
  await page.locator('#coastalHistoryToggle').click();
  await expect(page.locator('#coastalHistoryToggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(history).toHaveCount(1);
  await page.locator('#coastalWavesToggle').click();
  await expect(page.locator('#coastalWavesToggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(waves).toHaveCount(1);
  await waves.click();
  await expect(page.locator('#map .leaflet-popup')).toContainText('Bølgeprognose');
  await expect(page.locator('#map .leaflet-popup')).toContainText('Gjelder ' + localTime(forecastAt));
  await expect(page.locator('#map .leaflet-popup')).toContainText('Modellkjøring ' + localTime(modelIssuedAt));
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test('source failures remain distinct from verified empty data and a failed refresh clears old layers', async ({ page, baseURL }) => {
  let state = 'unavailable';
  const errors = await mockApplication(page, baseURL, (route, url) => state === 'http-error'
    ? route.fulfill({ status: 503, json: { error: 'Fixture unavailable' } })
    : route.fulfill({ json: fixture(url, { unavailable: state === 'unavailable', empty: state === 'empty' }) }));
  await start(page);
  const content = page.locator('#coastalContent');
  await expect(content).toContainText('Farevarsler kunne ikke kontrolleres');
  await expect(content).toContainText('Kan ikke hente registreringer akkurat nå');
  await expect(content).not.toContainText('Ingen registreringer returnert');
  await expect(page.locator('#coastalAlerts')).toBeHidden();
  await expect(page.locator('#coastalGearToggle')).toBeDisabled();

  state = 'empty';
  await page.locator('#coastalRefresh').click();
  await expect(content).toContainText('Ingen registreringer returnert. Dette bekrefter ikke at området er uten redskap');
  await expect(content).toContainText('Ingen registreringer returnert for utsetting i perioden');
  await expect(content).toContainText('Ingen publiserte marine farevarsler funnet for punktet nå');
  await expect(content).toContainText('Ingen ferske, forhåndsdefinerte bølgepunkter i dette utsnittet');
  await expect(content).not.toContainText('Kan ikke hente registreringer');
  await expect(page.locator('#coastalGearToggle')).toBeEnabled();
  await expect(page.locator('#map .coastal-gear-current, #map .coastal-gear-history, #map .coastal-wave')).toHaveCount(0);

  state = 'ok';
  await page.locator('#coastalRefresh').click();
  await expect(page.locator('#map .coastal-gear-current')).toHaveCount(1);
  await expect(page.locator('#coastalAlerts')).toBeVisible();
  state = 'http-error';
  await page.locator('#coastalRefresh').click();
  await expect(page.locator('#coastalStatus')).toHaveText('Kunne ikke oppdatere');
  await expect(content).toContainText('Ingen oppdatert varselstatus er bekreftet');
  await expect(content).not.toContainText('Ingen publiserte farevarsler');
  await expect(page.locator('#coastalAlerts')).toBeHidden();
  await expect(page.locator('#map .coastal-gear-current, #map .coastal-gear-history, #map .coastal-wave')).toHaveCount(0);
  await expect(page.locator('#coastalGearToggle')).toBeDisabled();
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test('the newest viewport wins over an older response and freshwater switches alert domain and removes sea layers', async ({ page, baseURL }) => {
  let phase = 'initial', heldUrl, releaseOld, oldFinished = false;
  const cancelled = new Set();
  const requests = [];
  page.on('requestfailed', request => cancelled.add(request.url()));
  const oldGate = new Promise(resolve => { releaseOld = resolve; });
  const errors = await mockApplication(page, baseURL, async (route, url) => {
    requests.push(url);
    if (phase === 'hold' && !heldUrl) {
      heldUrl = url;
      await oldGate;
      try { await route.fulfill({ json: fixture(url, { headline: 'Eldre kartutsnitt skal ikke vises' }) }); }
      catch { /* The application deliberately aborts this obsolete request. */ }
      finally { oldFinished = true; }
      return;
    }
    return route.fulfill({ json: fixture(url, { headline: phase === 'initial' ? 'Første kartutsnitt' : 'Nyeste kartutsnitt' }) });
  });
  await start(page);
  await expect(page.locator('#coastalAlerts')).toContainText('Første kartutsnitt');
  phase = 'hold';
  await page.locator('#coastalRefresh').click();
  await expect.poll(() => Boolean(heldUrl)).toBe(true);
  await expect(page.locator('#map .coastal-gear-current')).toHaveCount(0);
  phase = 'latest';
  await page.locator('#map .leaflet-control-zoom-in').click();
  await expect(page.locator('#coastalAlerts')).toContainText('Nyeste kartutsnitt');
  const newest = requests[requests.length - 1];
  expect(newest.searchParams.get('bbox')).not.toBe(heldUrl.searchParams.get('bbox'));
  expect(Number(newest.searchParams.get('zoom'))).toBeGreaterThan(Number(heldUrl.searchParams.get('zoom')));
  releaseOld();
  await expect.poll(() => oldFinished).toBe(true);
  await expect.poll(() => cancelled.has(heldUrl.href)).toBe(true);
  await expect(page.locator('#coastalAlerts')).toContainText('Nyeste kartutsnitt');
  await expect(page.locator('#coastalAlerts')).not.toContainText('Eldre kartutsnitt');

  await page.locator('#coastalHistoryToggle').click();
  await page.locator('#coastalWavesToggle').click();
  await expect(page.locator('#map .coastal-gear-current, #map .coastal-gear-history, #map .coastal-wave')).toHaveCount(3);
  const filter = page.locator('#filterPanel');
  if (await filter.getAttribute('open') === null) await filter.locator('summary').click();
  await page.locator('#fishType').selectOption('abbor');
  await expect.poll(() => requests[requests.length - 1].searchParams.get('waterType')).toBe('freshwater');
  await expect(page.locator('#coastalPosition')).toContainText('Ferskvann');
  await expect(page.locator('#coastalContent')).toContainText('Farevarsler for land kontrolleres ved valgt vann');
  await expect(page.locator('#coastalGearToggle')).toBeHidden();
  await expect(page.locator('#coastalHistoryToggle')).toBeHidden();
  await expect(page.locator('#coastalWavesToggle')).toBeHidden();
  await expect(page.locator('#map .coastal-gear-current, #map .coastal-gear-history, #map .coastal-wave')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test('live GPS updates the coastal point after a pan that keeps the same zoom', async ({ page, baseURL, context }) => {
  const requests = [];
  const firstFix = { latitude: 59.212, longitude: 10.931, accuracy: 8 };
  const secondFix = { latitude: 59.214, longitude: 10.934, accuracy: 8 };
  await context.grantPermissions(['geolocation'], { origin: baseURL });
  await context.setGeolocation(firstFix);
  const errors = await mockApplication(page, baseURL, (route, url) => {
    requests.push(url);
    return route.fulfill({ json: fixture(url) });
  });
  await start(page);
  const filter = page.locator('#filterPanel');
  if (await filter.getAttribute('open') === null) await filter.locator('summary').click();
  await page.locator('#live').click();
  await expect(page.locator('#live')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#liveHud')).toBeVisible();
  await expect(page.locator('#coastalPosition')).toContainText('59.2120, 10.9310');
  const first = requests[requests.length - 1];
  expect(Number(first.searchParams.get('lat'))).toBeCloseTo(firstFix.latitude, 5);
  expect(Number(first.searchParams.get('lon'))).toBeCloseTo(firstFix.longitude, 5);

  // Browser geolocation drives the application's normal watchPosition callback.
  // The second fix triggers Leaflet panTo, rather than a user zoom interaction.
  await context.setGeolocation(secondFix);
  await expect(page.locator('#coastalPosition')).toContainText('59.2140, 10.9340');
  const second = requests[requests.length - 1];
  expect(Number(second.searchParams.get('lat'))).toBeCloseTo(secondFix.latitude, 5);
  expect(Number(second.searchParams.get('lon'))).toBeCloseTo(secondFix.longitude, 5);
  expect(second.searchParams.get('zoom')).toBe(first.searchParams.get('zoom'));
  expect(second.searchParams.get('bbox')).not.toBe(first.searchParams.get('bbox'));
  await expect(page.locator('#map .coastal-gear-current')).toHaveCount(1);
  await page.locator('#live').click();
  await expect(page.locator('#live')).toHaveAttribute('aria-pressed', 'false');
  await expectNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test('a zero BarentsWatch point value without period is explained and the fixed wave-layer text points to it', async ({ page, baseURL }) => {
  const errors = await mockApplication(page, baseURL, (route, url) => {
    const json = fixture(url);
    json.waves = { ...json.waves, features: [] };
    json.marine = {
      ...json.marine, waveHeight: 0, wavePeriod: null,
      sourceStatus: { barentsWatchPoint: 'ok' },
      fieldSources: { ...json.marine.fieldSources, waveHeight: 'BarentsWatch punktbølgevarsel' },
      fieldMetadata: { ...json.marine.fieldMetadata, waveHeight: { distanceKm: 0, kind: 'forecast', validAt: forecastAt, qualifier: 'zero-without-period' } },
    };
    return route.fulfill({ json });
  });
  await start(page);
  const content = page.locator('#coastalContent');
  const wave = content.locator('.coastal-readings > div').filter({ hasText: 'Bølger ved sjøpunkt' });
  await expect(wave).toContainText('0 m');
  await expect(wave).toContainText('Modellen gir 0 m uten bølgeperiode her');
  await expect(content).toContainText('Faste bølgepunkter i kartet (BarentsWatch)');
  await expect(content).toContainText('Punktvarselet for valgt punkt står over, under «Bølger ved sjøpunkt».');
  await expect(content).not.toContainText('Punktprognosen vises over når den er tilgjengelig');
  expect(errors).toEqual([]);
});

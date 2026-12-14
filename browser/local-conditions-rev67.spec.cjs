const { test, expect } = require('@playwright/test');
const { dirname, join } = require('node:path');
const { PNG } = require('pngjs');
const { recommendLure, buildZoneBiteGuide } = require('../server');

// Source fixtures exercise the real frontend and recommendation functions.
// Their deliberate differences are regression probes, not live observations
// or a claim that these exact neighbouring locations have these conditions.
const leaflet = dirname(require.resolve('leaflet'));
const tile = new PNG({ width: 32, height: 32 });
for (let i = 0; i < tile.data.length; i += 4) tile.data.set([58, 98, 116, 255], i);
const tileBody = PNG.sync.write(tile);
const analysisAt = '2026-12-01T20:04:00.000Z';
const source = 'Havvarsel / HI og MET modell';
const waterSource = 'Kartverket vannstand';
const firstPoint = { lat: 59.15117, lon: 10.83194 };
const secondPoint = { lat: 59.15210, lon: 10.83410 };
const points = [firstPoint, secondPoint];
const names = ['Strømtangen – testpunkt A', 'Strømtangen – testpunkt B'];
const localTime = value => new Date(value).toLocaleString('nb-NO', {
  timeZone: 'Europe/Oslo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});

function marineFixture(index, state = 'normal') {
  const point = points[index];
  const time = index === 0 ? '2026-12-01T20:00:00.000Z' : '2026-12-01T20:10:00.000Z';
  const empty = state === 'missing';
  const zero = state === 'zero';
  const marine = {
    available: !empty, status: empty ? 'unavailable' : 'ok', kind: 'forecast', estimated: true,
    source, checkedAt: analysisAt, observedAt: time, forecastAt: time, modelIssuedAt: null,
    seaTemp: empty ? null : zero ? 0 : index === 0 ? 7.8 : 3.2,
    currentVelocity: empty ? null : zero || index === 1 ? 0 : 1.08, // Internal km/h: 1.08 = 0.3 m/s.
    currentDirection: empty || zero || index === 1 ? null : 315,
    waveHeight: empty ? null : zero || index === 1 ? 0 : 0.4,
    wavePeriod: empty || zero || index === 1 ? null : 6,
    waveDirection: empty || zero || index === 1 ? null : 226,
    salinity: empty ? null : 23.8,
    seaLevel: empty ? null : zero ? 0 : 0.739,
    tidePrediction: empty ? null : zero ? 0 : 0.659,
    seaLevelReference: 'CD', tideTrend3h: empty ? null : zero ? 0 : 0.193,
    tideState: empty ? null : zero ? 'stabilt' : 'stigende',
    nextHigh: empty || zero ? null : { time: '2026-12-01T22:12:00.000Z', level: 0.769, ref: 'CD', kind: 'tidal-prediction' },
    nextLow: empty || zero ? null : { time: '2026-12-02T03:32:00.000Z', level: 0.502, ref: 'CD', kind: 'tidal-prediction' },
    fieldSources: {}, fieldTimes: {}, fieldUnits: {}, fieldMetadata: {},
  };
  const units = { seaTemp: '°C', currentVelocity: 'km/t', currentDirection: '°', waveHeight: 'm', wavePeriod: 's', waveDirection: '°', salinity: '‰', seaLevel: 'm', tidePrediction: 'm', tideTrend3h: 'm/3t' };
  for (const [key, unit] of Object.entries(units)) {
    if (!Number.isFinite(marine[key])) continue;
    const water = ['seaLevel', 'tidePrediction', 'tideTrend3h'].includes(key);
    const fieldSource = water ? waterSource : source;
    marine.fieldSources[key] = fieldSource;
    marine.fieldTimes[key] = time;
    marine.fieldUnits[key] = unit;
    marine.fieldMetadata[key] = {
      source: fieldSource, sourceUrl: water ? 'https://vannstand.kartverket.no/tideapi_no.html' : 'https://havvarsel.no/',
      kind: key === 'tidePrediction' ? 'tidal-prediction' : 'forecast', validAt: time, unit,
      modelPosition: { ...point }, distanceKm: water ? 0 : index === 0 ? 0.12 : 0.08,
      ...(water ? { reference: 'CD', ref: 'CD' } : {}),
    };
  }
  return marine;
}

function zoneFixture(index, url, state) {
  const fishType = url.searchParams.get('fish') || 'sjoorret';
  const fishingMode = url.searchParams.get('fishingMode') || 'boat';
  const freshwater = ['orret', 'abbor', 'gjedde'].includes(fishType);
  const point = points[index];
  const missing = state === 'missing';
  const weather = {
    wind: missing ? null : index === 0 ? 11 : 0,
    windDirection: missing ? null : index === 0 ? 194 : 0,
    cloud: missing ? null : 100, precipitation: missing ? null : 0,
    temp: missing ? null : index === 0 ? 8 : 6,
    pressure: missing ? null : 1015, tempTrend: null, pressureTrend: null,
    source: 'MET Norway', windSource: 'MET Norway Locationforecast – testpunkt ' + (index ? 'B' : 'A'),
    observedAt: marineFixture(index).forecastAt, windTime: marineFixture(index).forecastAt,
    windSampleDistanceKm: index ? 0.18 : 0.23,
  };
  const marine = freshwater ? null : marineFixture(index, state);
  const zone = {
    id: 'local-condition-' + index, name: names[index], marker: { ...point },
    fishType, fishingMode, score: 78 - index * 4, breakdown: {},
    distanceM: index ? 160 : 0,
    depth: { meters: index ? 8 : 3, source: 'Kartverket – testgrunnlag' },
    conditions: { point: { ...point }, analysisAt, weather, marine },
    analysis: { habitat: 75, summary: 'Kontrollert kildefikstur for valgt punkt.' },
    structure: { coastNormal: null, profileAvailable: false },
    ...(fishingMode === 'shore' ? { shore: { distanceM: 22, method: 'coastline' } } : {}),
  };
  zone.lure = recommendLure({
    ...weather, ...(marine || {}), ...point, now: new Date(analysisAt), hour: 21,
    fishType, fishingMode, depthMeters: zone.depth.meters, depthSource: zone.depth.source,
    waterTempSource: marine?.fieldSources?.seaTemp || null,
    marineTime: marine?.observedAt || null, localConditions: { shallowBearing: null },
  });
  zone.biteGuide = buildZoneBiteGuide({ zone, currentWeather: weather, fishType });
  return zone;
}

async function mockLocalConditions(page, baseURL) {
  const control = { state: 'normal', requests: [], coastalRequests: [], response: null, errors: [] };
  page.on('pageerror', error => control.errors.push(error.message));
  await page.clock.setFixedTime(new Date(analysisAt));
  await page.addInitScript(point => {
    localStorage.setItem('fiste-guiden-ui-state-v3', JSON.stringify({
      fishType: 'sjoorret', fishGoal: 'numbers', fishingMode: 'boat', baseRadius: '250',
      mapStyle: 'fishing', center: [point.lat, point.lon], zoom: 15,
      basePoint: point, nationalSeaTrout: false,
    }));
  }, firstPoint);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === baseURL) {
      if (url.pathname === '/api/zones') {
        control.requests.push(url);
        const zones = [0, 1].map(index => zoneFixture(index, url, control.state));
        const freshwater = ['orret', 'abbor', 'gjedde'].includes(url.searchParams.get('fish'));
        const response = {
          // The search-area values deliberately differ from every selected zone.
          // Displaying these values after selecting a zone is the original bug.
          weather: { wind: 99, temp: 99, source: 'Search-area sentinel' },
          marine: { seaTemp: 29, currentVelocity: 9, source: 'Search-area sentinel' },
          observations: { point: firstPoint, status: {} }, zones,
          stats: { generatedAt: analysisAt, fishingMode: url.searchParams.get('fishingMode'),
            waterType: freshwater ? 'freshwater' : 'saltwater', marineWholeArea: !freshwater,
            marineSamples: 169, marineSamplingM: 58, tested: 2, rejected: 0 },
        };
        control.response = response;
        return route.fulfill({ json: response });
      }
      if (url.pathname === '/api/coastal-context') {
        control.coastalRequests.push(url);
        const point = { lat: Number(url.searchParams.get('lat')), lon: Number(url.searchParams.get('lon')) };
        const index = Math.abs(point.lat - secondPoint.lat) < 0.0001 ? 1 : 0;
        const freshwater = url.searchParams.get('waterType') === 'freshwater';
        return route.fulfill({ json: {
          point, detailed: true, freshwater, checkedAt: analysisAt,
          alerts: { available: true, alerts: [] },
          activity: { available: true, current: { available: true, status: 'empty', count: 0, features: [] }, history: { available: true, status: 'empty', count: 0, features: [] } },
          waves: { available: true, features: [] },
          marine: freshwater ? null : marineFixture(index, control.state),
        } });
      }
      if (url.pathname === '/api/national-seatrout' || url.pathname === '/api/freshwater-depth-overlay') {
        return route.fulfill({ json: { available: false, features: [] } });
      }
      if (url.pathname === '/api/bathymetry-grid') {
        const [west, south, east, north] = url.searchParams.get('bbox').split(',').map(Number);
        return route.fulfill({ json: { west, south, east, north, width: 3, height: 3, sourceResolution: 50,
          elevations: [[2, -1, -3], [1, -4, -6], [0, -5, -10]], depths: [[null, 1, 3], [null, 4, 6], [null, 5, 10]] } });
      }
      return route.continue();
    }
    if (url.hostname === 'unpkg.com' && url.pathname.startsWith('/leaflet@1.9.4/dist/')) {
      return route.fulfill({ path: join(leaflet, url.pathname.split('/dist/')[1]) });
    }
    if (route.request().resourceType() === 'image') return route.fulfill({ contentType: 'image/png', body: tileBody });
    return route.abort();
  });
  return control;
}

async function openDetails(locator) {
  // REV69: panelene ligger i faner; vis riktig fane før panelet åpnes.
  const pane = await locator.evaluate(el => el.closest('[data-pane]')?.dataset.pane?.split(' ')[0] || null);
  if (pane) await locator.page().locator(`#sheetTabs [data-tab="${pane}"]`).click();
  if (await locator.getAttribute('open') === null) await locator.locator(':scope > summary').click();
}

function valueRow(page, container, label) {
  return page.locator(container + ' .weather-item').filter({ has: page.getByText(label, { exact: true }) });
}

function factor(page, container, label) {
  return page.locator(container + ' .lure-score-grid > span').filter({ has: page.getByText(label, { exact: true }) }).locator('b');
}

async function showConditions(page) {
  await openDetails(page.locator('#conditionsPanel'));
}

async function expectNoOverflow(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth + 1)
  );
  const overflowing = await page.locator('#selectedZone, #coastalContent, #weatherGrid, #marineGrid, .lure-score-grid').evaluateAll(nodes =>
    nodes.filter(node => node.clientWidth && node.scrollWidth > node.clientWidth + 1)
      .map(node => ({ element: node.id || node.className, width: node.clientWidth, content: node.scrollWidth }))
  );
  expect(overflowing).toEqual([]);
}

async function capture(page, testInfo, name, locator) {
  await locator.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const path = testInfo.outputPath(name + '.png');
  await page.screenshot({ path });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

test('selected nearby zones carry their own weather, marine provenance and scored lure inputs to every panel', async ({ page, baseURL }, testInfo) => {
  const control = await mockLocalConditions(page, baseURL);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: names[0] })).toBeVisible();
  await showConditions(page);
  await expect(valueRow(page, '#weatherGrid', 'Vind').locator('strong')).toHaveText('11 m/s');
  await expect(valueRow(page, '#marineGrid', 'Sjøtemperatur')).toContainText('7.8 °C');
  await expect(valueRow(page, '#marineGrid', 'Havstrøm')).toContainText('0.30 m/s (1.08 km/t)');
  await expect(valueRow(page, '#marineGrid', 'Vannstand inkl. vær').locator('strong')).toHaveText('74 cm over sjøkartnull (CD)');
  await expect(valueRow(page, '#marineGrid', 'Astronomisk tidevann').locator('strong')).toHaveText('66 cm over sjøkartnull (CD)');
  await expect(valueRow(page, '#marineGrid', 'Neste flo (astronomisk)')).toContainText(/23:12.*77 cm CD/);
  await expect(valueRow(page, '#marineGrid', 'Neste fjære (astronomisk)')).toContainText(/04:32.*50 cm CD/);
  await expect(valueRow(page, '#marineGrid', 'Sjøtemperatur')).toContainText(localTime('2026-12-01T20:00:00Z'));
  await expect(valueRow(page, '#marineGrid', 'Sjøtemperatur')).toContainText(source);
  await expect(page.locator('#analysisSources')).toContainText('59.15117, 10.83194');
  await expect(page.locator('#analysisSources')).toContainText('testpunkt A');
  await expect(page.locator('#analysisSources')).not.toContainText('Search-area sentinel');
  await expect(page.locator('#coastalPosition')).toContainText('59.1512, 10.8319');
  await expect(page.locator('[data-marine-field="seaLevel"] b')).toHaveText('74 cm CD');
  await expect(page.locator('[data-marine-field="tidePrediction"] b')).toHaveText('66 cm CD');
  await expect(page.locator('[data-marine-field="seaLevel"] a')).toHaveAttribute('href', 'https://vannstand.kartverket.no/tideapi_no.html');

  await openDetails(page.locator('#selectedZone .bite-guide-detail'));
  await expect(factor(page, '.bite-guide-detail', 'Vanntemperatur')).toHaveText('7,8 °C');
  await expect(factor(page, '.bite-guide-detail', 'Strøm')).toHaveText('0,3 m/s · 315°');
  await expect(factor(page, '.bite-guide-detail', 'Vannstand (kontekst)')).toHaveText('74 cm CD');
  await expect(factor(page, '.bite-guide-detail', 'Mot land / grunnere vann')).toHaveText('Ukjent');
  await expect(page.locator('.bite-guide-detail')).toContainText('Vanntemperatur: ' + source);
  await openDetails(page.locator('#selectedZone .lure-detail'));
  for (const [label, key] of [['Vekt', 'weight'], ['Temperatur', 'tempSeason']]) {
    expect(control.response.zones[0].lure.componentScores[key]).toBeGreaterThan(0);
    await expect(factor(page, '.lure-detail', label)).toHaveText(String(Math.round(control.response.zones[0].lure.componentScores[key])));
  }
  await expectNoOverflow(page);
  await capture(page, testInfo, 'local-source-and-datum', valueRow(page, '#marineGrid', 'Vannstand inkl. vær'));

  await openDetails(page.locator('#topZonesPanel'));
  await page.locator('[data-zone="local-condition-1"]').click();
  await expect(page.getByRole('heading', { name: names[1] })).toBeVisible();
  await expect(valueRow(page, '#weatherGrid', 'Vind').locator('strong')).toHaveText('0 m/s');
  await expect(valueRow(page, '#weatherGrid', 'Retning').locator('strong')).toHaveText('N · 0°');
  await expect(valueRow(page, '#marineGrid', 'Sjøtemperatur')).toContainText('3.2 °C');
  await expect(valueRow(page, '#marineGrid', 'Sjøtemperatur')).toContainText(localTime('2026-12-01T20:10:00Z'));
  await expect(valueRow(page, '#marineGrid', 'Havstrøm').locator('strong')).toHaveText('0.00 m/s (0.00 km/t)');
  await expect(valueRow(page, '#marineGrid', 'Strøm mot').locator('strong')).toHaveText('–');
  await expect(valueRow(page, '#marineGrid', 'Bølger (signifikant)').locator('strong')).toHaveText('0.00 m · –');
  await expect(page.locator('#analysisSources')).toContainText('59.15210, 10.83410');
  await expect(page.locator('#analysisSources')).toContainText('testpunkt B');
  await expect(page.locator('#analysisSources')).not.toContainText('testpunkt A');
  await expect(page.locator('#coastalPosition')).toContainText('59.1521, 10.8341');
  await expect(page.locator('[data-marine-field="seaTemp"] b')).toHaveText('3,2 °C');
  await expect(page.locator('[data-marine-field="currentVelocity"] b')).toHaveText('0 m/s');
  await openDetails(page.locator('#selectedZone .bite-guide-detail'));
  await expect(factor(page, '.bite-guide-detail', 'Vanntemperatur')).toHaveText('3,2 °C');
  await expect(factor(page, '.bite-guide-detail', 'Strøm')).toHaveText('0 m/s · Ukjent');
  await expect(factor(page, '.bite-guide-detail', 'Bunndybde')).toHaveText('8 m');
  await openDetails(page.locator('#selectedZone .lure-detail'));
  for (const [label, key] of [['Vekt', 'weight'], ['Temperatur', 'tempSeason']]) {
    await expect(factor(page, '.lure-detail', label)).toHaveText(String(Math.round(control.response.zones[1].lure.componentScores[key])));
  }
  await expectNoOverflow(page);
  await capture(page, testInfo, 'selected-zone-inputs', factor(page, '.bite-guide-detail', 'Vanntemperatur'));
  expect(control.errors).toEqual([]);
});

test('boat, shore, radius and species filters refresh local conditions while null and real zero remain distinct', async ({ page, baseURL }, testInfo) => {
  const control = await mockLocalConditions(page, baseURL);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: names[0] })).toBeVisible();
  await openDetails(page.locator('#filterPanel'));

  async function changeFilter(id, value, queryKey) {
    const response = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === '/api/zones' && url.searchParams.get(queryKey) === value;
    });
    await page.locator('#' + id).selectOption(value);
    await response;
    await expect(page.locator('#zones')).toHaveAttribute('aria-busy', 'false');
  }

  await changeFilter('fishingMode', 'shore', 'fishingMode');
  await expect(page.locator('#selectedZone .selected-chips')).toContainText('Landfiske');
  expect(control.response.zones[0].lure.idealProfile.inputSummary.fishingMode).toBe('shore');
  await changeFilter('baseRadius', '500', 'radiusM');
  const radiusRequest = control.requests[control.requests.length - 1];
  expect(Number(radiusRequest.searchParams.get('baseLat'))).toBe(firstPoint.lat);
  expect(Number(radiusRequest.searchParams.get('baseLon'))).toBe(firstPoint.lon);
  await changeFilter('fishType', 'makrell', 'fish');
  await expect(page.locator('#selectedZone .card-label')).toContainText('Makrell');
  await changeFilter('fishingMode', 'boat', 'fishingMode');
  await expect(page.locator('#selectedZone .selected-chips')).toContainText('Båtfiske');
  await changeFilter('fishType', 'abbor', 'fish');
  await showConditions(page);
  await expect(page.locator('#marineCard')).toBeHidden();
  await expect(page.locator('#coastalPosition')).toContainText('Ferskvann');
  await expect(page.locator('#analysisSources')).not.toContainText('Kartverket vannstand');
  await expectNoOverflow(page);

  control.state = 'missing';
  await changeFilter('fishType', 'sjoorret', 'fish');
  await expect(page.locator('#marineCard')).toBeVisible();
  for (const label of ['Sjøtemperatur', 'Havstrøm', 'Vannstand inkl. vær', 'Astronomisk tidevann']) {
    await expect(valueRow(page, '#marineGrid', label).locator('strong')).toHaveText('–');
  }
  await expect(valueRow(page, '#weatherGrid', 'Vind').locator('strong')).toHaveText('–');
  await expect(page.locator('#analysisSources')).toContainText('Ingen gyldig verdi ved punktet');
  await expect(page.locator('#coastalContent')).toContainText('Marine modelldata er ikke tilgjengelige ved punktet');
  await openDetails(page.locator('#selectedZone .bite-guide-detail'));
  await expect(factor(page, '.bite-guide-detail', 'Vanntemperatur')).toHaveText('Ukjent');
  await expect(factor(page, '.bite-guide-detail', 'Strøm')).toHaveText('Ukjent · Ukjent');
  await expect(factor(page, '.bite-guide-detail', 'Vannstand (kontekst)')).toHaveText('Ukjent');
  await expectNoOverflow(page);
  await capture(page, testInfo, 'missing-local-conditions', factor(page, '.bite-guide-detail', 'Vanntemperatur'));

  control.state = 'zero';
  await changeFilter('baseRadius', '1000', 'radiusM');
  await expect(valueRow(page, '#marineGrid', 'Sjøtemperatur').locator('strong')).toHaveText('0.0 °C');
  await expect(valueRow(page, '#marineGrid', 'Havstrøm').locator('strong')).toHaveText('0.00 m/s (0.00 km/t)');
  await expect(valueRow(page, '#marineGrid', 'Vannstand inkl. vær').locator('strong')).toHaveText('0 cm over sjøkartnull (CD)');
  await expect(page.locator('[data-marine-field="seaTemp"] b')).toHaveText('0 °C');
  await expect(page.locator('[data-marine-field="seaLevel"] b')).toHaveText('0 cm CD');
  await openDetails(page.locator('#selectedZone .bite-guide-detail'));
  await expect(factor(page, '.bite-guide-detail', 'Vanntemperatur')).toHaveText('0 °C');
  await expect(factor(page, '.bite-guide-detail', 'Vannstand (kontekst)')).toHaveText('0 cm CD');
  await expectNoOverflow(page);
  await capture(page, testInfo, 'zero-local-conditions', page.locator('#marineGrid'));
  expect(control.errors).toEqual([]);
});

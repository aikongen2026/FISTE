'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const bw = require('../lib/barentswatch-data');

const NOW = Date.parse('2026-12-01T12:00:00Z');
const BOUNDS = { west: 10.8, south: 59.0, east: 11.1, north: 59.3 };
const PERIOD = { from: '2026-11-01T12:00:00.000Z', to: '2026-12-01T12:00:00.000Z', days: 30 };
const cache = async (key, ttl, producer) => producer();
const feature = (id = 'gear-1', changes = {}) => ({
  type: 'Feature', id,
  geometry: { type: 'Point', coordinates: [10.95, 59.15] },
  properties: {
    toolid: id, tooltypecode: 'NETS', tooltypename: 'Garn', toolcount: 0,
    setupdatetime: '2026-11-29T10:00:00Z',
    lastchangeddatetime: '2026-12-01T10:00:00Z', removeddatetime: null,
    ...changes
  }
});
const payload = (features = [], extra = {}) => ({
  type: 'FeatureCollection', features, totalFeatures: features.length,
  numberMatched: features.length, numberReturned: features.length,
  timeStamp: new Date(NOW).toISOString(),
  crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4326' } },
  ...extra
});
const collect = (fetchJson, extra = {}) => bw.collect(BOUNDS, { fetchJson, cached: cache, now: NOW, userAgent: 'Fiste integration test', ...extra });

test('REV66 WFS calls are public, bounded, explicit about axes and date-filtered', async () => {
  const calls = [];
  const result = await collect(async (url, headers, timeout) => {
    calls.push({ url: new URL(url), headers, timeout });
    return payload([feature()]);
  });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    const query = call.url.searchParams;
    assert.equal(call.url.origin, 'https://geo.barentswatch.no');
    assert.equal(query.get('version'), '1.0.0');
    assert.equal(query.get('srsName'), 'EPSG:4326');
    assert.equal(query.get('outputFormat'), 'application/json');
    assert.equal(call.headers.Authorization, undefined);
    assert.equal(call.timeout, 7000);
    assert.match(query.get('CQL_FILTER'), /^BBOX\(geom,10\.800000,59\.000000,11\.100000,59\.300000,'EPSG:4326'\)/);
    assert.ok(!query.get('propertyName').includes('comment'));
  }
  assert.equal(calls[0].url.searchParams.get('maxFeatures'), '151');
  assert.equal(calls[1].url.searchParams.get('maxFeatures'), '101');
  assert.match(calls[1].url.searchParams.get('CQL_FILTER'), /setupdatetime >= 2026-11-01T12:00:00\.000Z AND setupdatetime < 2026-12-01T12:00:00\.000Z/);
  assert.deepEqual(result.current.features[0].geometry.coordinates, [10.95, 59.15]);
  assert.equal(result.current.features[0].properties.toolCount, 0);
  assert.deepEqual(result.history.period, PERIOD);
  assert.equal(result.current.sourceUpdatedAt, '2026-12-01T10:00:00.000Z');
  assert.equal(result.current.fetchedAt, '2026-12-01T12:00:00.000Z');
});

test('REV66 optional private/HTML fields cannot escape the property whitelist', async () => {
  const raw = feature('safe-id', { owner: 'PRIVATE OWNER', mmsi: 123456789, comment: '<script>bad()</script>', vesselName: 'PRIVATE VESSEL', tooltypename: '<img onerror=bad()>' });
  raw.properties.__proto__ = { unsafe: 'PRIVATE PROTOTYPE' };
  const result = await collect(async () => payload([raw]));
  const text = JSON.stringify(result);
  assert.doesNotMatch(text, /PRIVATE|script|onerror|123456789|vesselName|comment/);
  assert.equal(result.current.features[0].properties.toolTypeName, 'Garn');
  assert.match(result.attribution, /Data levert av BarentsWatch/);
  assert.match(result.coverageNote, /ikke hvor mye fisk/);
  assert.equal(result.current.features[0].properties.kind, 'current');
  assert.equal(result.history.features[0].properties.kind, 'historical');
});

test('REV66 verified empty, provider failure and filtered invalid records are different results', async () => {
  const empty = await collect(async () => payload([]));
  assert.equal(empty.status, 'empty');
  assert.equal(empty.available, true);
  assert.equal(empty.current.status, 'empty');
  assert.equal(empty.current.available, true);
  assert.equal(empty.current.count, 0);
  const failed = await collect(async () => { throw new Error('Authorization Bearer DO-NOT-LEAK'); });
  assert.equal(failed.available, false);
  assert.equal(failed.current.count, null);
  assert.equal(failed.current.reason, 'upstream_unavailable');
  assert.doesNotMatch(JSON.stringify(failed), /DO-NOT-LEAK/);
  const filtered = await collect(async () => payload([feature('bad-time', { setupdatetime: 'missing' })]));
  assert.equal(filtered.current.status, 'filtered');
  assert.equal(filtered.current.available, false);
  assert.equal(filtered.current.count, null);
  assert.equal(filtered.current.discarded.time, 1);
  const partial = await collect(async url => {
    if (new URL(url).searchParams.get('typeName') === 'bw:fishingfacility_latest') throw new Error('offline');
    return payload([feature()]);
  });
  assert.equal(partial.status, 'partial');
  assert.equal(partial.current.available, false);
  assert.equal(partial.history.available, true);
});

test('REV66 malformed payloads and contradictory zero counts are unavailable', async () => {
  for (const value of [null, {}, { features: [] }, { type: 'FeatureCollection', features: null }]) {
    const result = await collect(async () => value);
    assert.equal(result.current.available, false);
    assert.equal(result.current.count, null);
  }
  const contradiction = await collect(async () => payload([], { totalFeatures: 3, numberMatched: 3 }));
  assert.equal(contradiction.current.reason, 'inconsistent_count');
  assert.equal(contradiction.current.available, false);
});

test('REV66 stale cache and stale or missing source timestamp cannot look fresh', async () => {
  const oldCache = async () => ({ fetchedAt: new Date(NOW - 7 * 3600000).toISOString(), payload: payload([feature()]) });
  const cachedResult = await collect(async () => { assert.fail('cached response should be used'); }, { cached: oldCache });
  assert.equal(cachedResult.current.status, 'stale');
  assert.equal(cachedResult.current.reason, 'stale_cache');
  assert.equal(cachedResult.history.status, 'stale');
  for (const value of [undefined, '2026-12-01T11:30:00Z', '2026-12-01T13:00:00Z']) {
    const result = await collect(async () => payload([feature()], { timeStamp: value }));
    assert.equal(result.current.available, false);
    assert.equal(result.current.status, 'stale');
    assert.equal(result.current.features.length, 0);
  }
  const oldRecord = await collect(async () => payload([feature('old-gear', {
    setupdatetime: '2026-11-10T12:00:00Z', lastchangeddatetime: '2026-11-15T12:00:00Z'
  })]));
  assert.equal(oldRecord.current.available, true);
  assert.equal(oldRecord.current.features[0].properties.recordStale, true);
  assert.equal(oldRecord.current.sourceUpdatedAt, '2026-11-15T12:00:00.000Z');
  assert.notEqual(oldRecord.current.sourceUpdatedAt, oldRecord.checkedAt);
});

test('REV66 inconsistent deployment/removal chronology, missing dates and future timestamps are rejected', async () => {
  const bad = [
    feature('removed-before-setup', { removeddatetime: '2026-11-01T12:00:00Z' }),
    feature('future', { lastchangeddatetime: '2026-12-02T12:00:00Z' }),
    feature('missing-setup', { setupdatetime: null }),
    feature('timezone-missing', { setupdatetime: '2026-11-29T10:00:00' }),
    feature('changed-before-setup', { lastchangeddatetime: '2026-11-01T00:00:00Z' })
  ];
  const result = await collect(async () => payload(bad));
  assert.equal(result.current.discarded.time, 5);
  assert.equal(result.history.discarded.time, 5);
  const removed = feature('removed-valid', { removeddatetime: '2026-12-01T09:00:00Z' });
  const removedResult = await collect(async () => payload([removed]));
  assert.equal(removedResult.current.discarded.removed, 1);
  assert.equal(removedResult.current.available, false);
  assert.equal(removedResult.history.count, 1);
});

test('REV66 historical date period is enforced again after the upstream filter', async () => {
  const result = await collect(async () => payload([
    feature('too-old', { setupdatetime: '2026-10-30T00:00:00Z' }),
    feature('too-new', { setupdatetime: '2026-12-01T12:00:00Z', lastchangeddatetime: '2026-12-01T12:00:00Z' }),
    feature('valid')
  ]));
  assert.equal(result.history.count, 1);
  assert.equal(result.history.features[0].id, 'valid');
  assert.equal(result.history.discarded.period, 2);
});

test('REV66 malformed, swapped or unrelated geometries are excluded; crossing lines are retained', () => {
  for (const geometry of [
    null,
    { type: 'Point', coordinates: [59.15, 10.95] },
    { type: 'Point', coordinates: [null, 59.15] },
    { type: 'Point', coordinates: [10.95, Infinity] },
    { type: 'Point', coordinates: [12.0, 60.0] },
    { type: 'LineString', coordinates: [[10.95, 59.15]] },
    { type: 'LineString', coordinates: Array.from({ length: 2049 }, () => [10.95, 59.15]) },
    { type: 'Polygon', coordinates: [[[10.9, 59.1], [11, 59.2], [11, 59.1], [10.9, 59.1]]] }
  ]) assert.equal(bw.geometryFor(geometry, BOUNDS), null);
  const line = { type: 'LineString', coordinates: [[10.7, 59.15], [11.2, 59.15]] };
  assert.deepEqual(bw.geometryFor(line, BOUNDS), line);
  const unrelated = { type: 'LineString', coordinates: [[10.7, 59.29], [10.85, 59.4]] };
  assert.equal(bw.geometryFor(unrelated, BOUNDS), null);
  assert.deepEqual(bw.geometryFor({ type: 'Point', coordinates: [10.95, 59.15, 4] }, BOUNDS).coordinates, [10.95, 59.15]);
});

test('REV66 source projection changes do not silently move records', async () => {
  const result = await collect(async () => payload([feature()], { crs: { type: 'name', properties: { name: 'EPSG:3857' } } }));
  assert.equal(result.current.reason, 'unexpected_crs');
  assert.equal(result.current.available, false);
});

test('REV66 feature limits, duplicates and incomplete coverage are explicit', async () => {
  const result = await collect(async () => payload(Array.from({ length: 180 }, (_, index) => feature('gear-' + index))));
  assert.equal(result.current.count, 150);
  assert.equal(result.history.count, 100);
  assert.equal(result.current.truncated, true);
  assert.equal(result.history.truncated, true);
  const duplicate = await collect(async () => payload([feature('same'), feature('same')]));
  assert.equal(duplicate.current.count, 1);
  assert.equal(duplicate.current.discarded.duplicate, 1);
});

test('REV66 invalid or oversized map areas and dates cause no external requests', async () => {
  let calls = 0;
  const options = { now: NOW, cached: cache, fetchJson: async () => { calls++; return payload([]); } };
  for (const bounds of [
    null,
    { ...BOUNDS, west: '10.8) OR 1=1' },
    { ...BOUNDS, south: 0 },
    { ...BOUNDS, east: 12 },
    { ...BOUNDS, west: 11.1 },
    { ...BOUNDS, north: Infinity }
  ]) assert.equal((await bw.collect(bounds, options)).status, 'invalid_request');
  for (const historyDays of [0, 61, Infinity, '30', 1.2]) {
    assert.equal((await bw.collect(BOUNDS, { ...options, historyDays })).status, 'invalid_request');
  }
  assert.equal(calls, 0);
  const longest = await bw.collect(BOUNDS, { ...options, historyDays: 60 });
  assert.equal(longest.history.period.days, 60);
  assert.equal(calls, 2);
});

test('REV66 caches remain tied to area, dataset and history period', async () => {
  const keys = [];
  const localCache = async (key, ttl, producer) => { keys.push({ key, ttl }); return producer(); };
  await collect(async () => payload([]), { cached: localCache });
  await bw.collect({ ...BOUNDS, west: 10.81 }, { now: NOW, cached: localCache, fetchJson: async () => payload([]) });
  assert.equal(new Set(keys.map(row => row.key)).size, 4);
  assert.equal(keys[0].ttl, 300000);
  assert.equal(keys[1].ttl, 3600000);
});

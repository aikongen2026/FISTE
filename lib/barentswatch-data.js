'use strict';

// Public, anonymous WFS records. Vessel/owner data requiring a separate agreement
// are deliberately outside this adapter. Gear registrations describe fishing
// activity, never fish abundance, catches or the likelihood of a bite.
const WFS_URL = 'https://geo.barentswatch.no/geoserver/bw/ows';
const SOURCE = 'BarentsWatch / Kystvakten';
const SOURCE_URL = 'https://www.barentswatch.no/data/fisheryactivity';
const ATTRIBUTION = 'Data levert av BarentsWatch. Redskapsdata: Kystvakten.';
const COVERAGE_NOTE = 'Viser innmeldt redskap i valgt kartutsnitt. Registreringene kan være ufullstendige eller forsinket. Historisk aktivitet sier ikke hvor mye fisk som finnes eller om fisken biter.';
const DAY = 86400000;
const FUTURE_TOLERANCE_MS = 5 * 60000;
const MAX_SPAN_DEGREES = 0.5;
const LIMITS = Object.freeze({ current: 150, history: 100 });
const TTL = Object.freeze({ current: 5 * 60000, history: 60 * 60000 });
const MAX_AGE = Object.freeze({ current: 15 * 60000, history: 6 * 3600000 });
const LAYERS = Object.freeze({ current: 'bw:fishingfacility_latest', history: 'bw:fisheryactivity' });
const TYPE_NAMES = Object.freeze({
  NETS: 'Garn', NET: 'Garn', GILLNET: 'Garn', GILLNETS: 'Garn',
  LONGLINE: 'Line', LONGLINES: 'Line', CRABPOT: 'Teine', CRABPOTS: 'Teine',
  POT: 'Teine', POTS: 'Teine', LOBSTERPOT: 'Hummerteine',
  DANPURSEINE: 'Snurpenot', STORAGEPOT: 'Oppbevaringsteine', SENSOR: 'Sensor'
});

function iso(value) { return new Date(value).toISOString(); }
function timestamp(value) {
  // Empty, numeric and timezone-less timestamps cannot establish freshness.
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return null;
  const result = Date.parse(value);
  return Number.isFinite(result) ? result : null;
}
function safeId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9._:-]{1,120}$/.test(value) ? value : null;
}
function boundsFor(value) {
  if (!value || typeof value !== 'object') return null;
  const { west, south, east, north } = value;
  if (![west, south, east, north].every(Number.isFinite) || west >= east || south >= north) return null;
  if (west < 3 || east > 32 || south < 57 || north > 72) return null;
  if (east - west > MAX_SPAN_DEGREES + 1e-9 || north - south > MAX_SPAN_DEGREES + 1e-9) return null;
  return { west, south, east, north };
}
function pointInside(point, bounds) {
  return point[0] >= bounds.west && point[0] <= bounds.east && point[1] >= bounds.south && point[1] <= bounds.north;
}
function segmentIntersects(a, b, bounds) {
  // Liang-Barsky clipping test also retains a line crossing the view when both
  // end points are outside it. Geometry itself is not altered.
  let low = 0, high = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const p = [-dx, dx, -dy, dy];
  const q = [a[0] - bounds.west, bounds.east - a[0], a[1] - bounds.south, bounds.north - a[1]];
  for (let index = 0; index < 4; index++) {
    if (p[index] === 0) { if (q[index] < 0) return false; continue; }
    const ratio = q[index] / p[index];
    if (p[index] < 0) low = Math.max(low, ratio); else high = Math.min(high, ratio);
    if (low > high) return false;
  }
  return true;
}
function geometryFor(raw, bounds) {
  if (!raw || !['Point', 'MultiPoint', 'LineString', 'MultiLineString'].includes(raw.type)) return null;
  const groups = raw.type === 'Point' ? [[raw.coordinates]] : raw.type === 'MultiLineString' ? raw.coordinates : [raw.coordinates];
  if (!Array.isArray(groups) || !groups.length || groups.length > 200) return null;
  let vertexCount = 0, intersects = false;
  const cleanGroups = [];
  const isLine = /LineString$/.test(raw.type);
  for (const group of groups) {
    if (!Array.isArray(group) || group.length < (isLine ? 2 : 1)) return null;
    const points = [];
    for (const point of group) {
      if (++vertexCount > 2048 || !Array.isArray(point) || point.length < 2 || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null;
      // WFS 1.0 with EPSG:4326 is requested explicitly: GeoJSON stays [lon,lat].
      // Reject a swapped axis rather than silently moving a feature elsewhere.
      if (point[0] < -180 || point[0] > 180 || point[1] < -90 || point[1] > 90) return null;
      const cleanPoint = [point[0], point[1]];
      if (pointInside(cleanPoint, bounds)) intersects = true;
      if (isLine && points.length && segmentIntersects(points.at(-1), cleanPoint, bounds)) intersects = true;
      points.push(cleanPoint);
    }
    cleanGroups.push(points);
  }
  if (!intersects) return null;
  return { type: raw.type, coordinates: raw.type === 'Point' ? cleanGroups[0][0] : raw.type === 'MultiLineString' ? cleanGroups : cleanGroups[0] };
}

function normalizeFeature(raw, { bounds, kind, now, period }) {
  if (!raw || raw.type !== 'Feature' || !raw.properties || typeof raw.properties !== 'object') return { reason: 'invalid' };
  const geometry = geometryFor(raw.geometry, bounds);
  if (!geometry) return { reason: 'geometry' };
  const properties = raw.properties;
  const setup = timestamp(properties.setupdatetime);
  const removed = properties.removeddatetime == null ? null : timestamp(properties.removeddatetime);
  const updated = properties.lastchangeddatetime == null ? null : timestamp(properties.lastchangeddatetime);
  const lowerBound = Date.UTC(1999, 0, 1);
  if (setup === null || setup < lowerBound || setup > now + FUTURE_TOLERANCE_MS ||
      (properties.removeddatetime != null && removed === null) ||
      (properties.lastchangeddatetime != null && updated === null) ||
      (removed !== null && (removed < setup || removed > now + FUTURE_TOLERANCE_MS)) ||
      (updated !== null && (updated < setup || updated > now + FUTURE_TOLERANCE_MS || (removed !== null && updated < removed)))) return { reason: 'time' };
  if (kind === 'current' && removed !== null) return { reason: 'removed' };
  if (kind === 'history' && (setup < timestamp(period.from) || setup >= timestamp(period.to))) return { reason: 'period' };
  const toolType = typeof properties.tooltypecode === 'string' && /^[A-Z][A-Z0-9_]{0,39}$/.test(properties.tooltypecode) ? properties.tooltypecode : null;
  if (!toolType) return { reason: 'invalid' };
  const toolId = safeId(properties.toolid);
  const featureId = toolId || safeId(raw.id);
  if (!featureId) return { reason: 'invalid' };
  // No comments, names, MMSI, contact fields, arbitrary HTML or raw provider
  // properties are forwarded. Human-readable names come from this fixed table.
  const reportedAt = updated ?? setup;
  return { feature: {
    type: 'Feature', id: featureId, geometry,
    properties: {
      toolId: toolId || featureId,
      toolType,
      toolTypeName: TYPE_NAMES[toolType] || 'Annet registrert redskap',
      setupAt: iso(setup),
      removedAt: removed === null ? null : iso(removed),
      updatedAt: updated === null ? null : iso(updated),
      toolCount: Number.isInteger(properties.toolcount) && properties.toolcount >= 0 && properties.toolcount <= 100000 ? properties.toolcount : null,
      recordAgeHours: Math.max(0, Math.round((now - reportedAt) / 360000) / 10),
      recordStale: kind === 'current' && now - reportedAt > 7 * DAY,
      source: SOURCE,
      kind: kind === 'current' ? 'current' : 'historical'
    }
  } };
}

function buildWfsUrl(bounds, kind, period) {
  const safeBounds = boundsFor(bounds);
  if (!safeBounds || !Object.hasOwn(LAYERS, kind)) throw new RangeError('Ugyldig kartutsnitt eller datasett');
  const coords = [safeBounds.west, safeBounds.south, safeBounds.east, safeBounds.north].map(number => number.toFixed(6));
  let filter = `BBOX(geom,${coords.join(',')},'EPSG:4326')`;
  if (kind === 'history') {
    const from = timestamp(period?.from), to = timestamp(period?.to);
    if (from === null || to === null || to <= from || to - from > 60 * DAY) throw new RangeError('Ugyldig historikkperiode');
    filter += ` AND setupdatetime >= ${iso(from)} AND setupdatetime < ${iso(to)}`;
  }
  const query = new URLSearchParams({
    service: 'WFS', version: '1.0.0', request: 'GetFeature',
    typeName: LAYERS[kind], outputFormat: 'application/json', srsName: 'EPSG:4326',
    maxFeatures: String(LIMITS[kind] + 1), CQL_FILTER: filter,
    propertyName: 'toolid,tooltypecode,setupdatetime,removeddatetime,lastchangeddatetime,toolcount,geom'
  });
  return `${WFS_URL}?${query}`;
}

function emptySection(kind, period, reason = 'upstream_unavailable') {
  return {
    available: false, status: 'unavailable', reason, features: [], count: null,
    truncated: false, limit: LIMITS[kind], fetchedAt: null, responseAt: null,
    sourceUpdatedAt: null, maxAgeHours: MAX_AGE[kind] / 3600000,
    discarded: { invalid: 0, geometry: 0, time: 0, removed: 0, period: 0, duplicate: 0 },
    sourceUrl: kind === 'current' ? 'https://www.barentswatch.no/fiskinfo/' : SOURCE_URL,
    ...(kind === 'history' ? { period } : {})
  };
}
function featureCollectionValid(payload) {
  return payload && payload.type === 'FeatureCollection' && Array.isArray(payload.features);
}
function parseSection(envelope, kind, bounds, period, now) {
  const result = emptySection(kind, period);
  const fetched = timestamp(envelope?.fetchedAt);
  const payload = envelope?.payload;
  if (!featureCollectionValid(payload)) { result.reason = 'invalid_payload'; return result; }
  if (fetched === null || fetched > now + FUTURE_TOLERANCE_MS || now - fetched > MAX_AGE[kind]) {
    return { ...result, status: 'stale', reason: 'stale_cache' };
  }
  result.fetchedAt = iso(fetched);
  const responseTime = timestamp(payload.timeStamp);
  if (responseTime === null || responseTime > now + FUTURE_TOLERANCE_MS || now - responseTime > MAX_AGE[kind]) {
    return { ...result, status: 'stale', reason: responseTime === null ? 'source_time_missing' : 'stale_source_response' };
  }
  result.responseAt = iso(responseTime);
  const crs = payload.crs?.properties?.name;
  if (payload.features.length && crs && !/(?:EPSG(?::|::|\/0\/)?4326|CRS:?84)$/i.test(crs)) {
    result.reason = 'unexpected_crs'; return result;
  }
  const reportedCount = [payload.numberMatched, payload.totalFeatures].find(value => Number.isInteger(value) && value >= 0);
  result.truncated = payload.features.length > LIMITS[kind] || (reportedCount !== undefined && reportedCount > LIMITS[kind]);
  const seen = new Set();
  for (const raw of payload.features.slice(0, LIMITS[kind] + 1)) {
    const normalized = normalizeFeature(raw, { bounds, kind, now, period });
    if (!normalized.feature) { result.discarded[normalized.reason]++; continue; }
    const feature = normalized.feature;
    const key = `${feature.properties.toolId}:${kind === 'history' ? feature.properties.setupAt : ''}`;
    if (seen.has(key)) { result.discarded.duplicate++; continue; }
    seen.add(key);
    if (result.features.length < LIMITS[kind]) result.features.push(feature);
  }
  result.features.sort((a, b) => (b.properties.updatedAt || b.properties.setupAt).localeCompare(a.properties.updatedAt || a.properties.setupAt));
  result.sourceUpdatedAt = result.features.reduce((latest, feature) => {
    const value = feature.properties.updatedAt;
    return value && (!latest || value > latest) ? value : latest;
  }, null);
  if (payload.features.length && !result.features.length) {
    result.status = 'filtered'; result.reason = 'no_valid_records'; return result;
  }
  // A provider claiming nonzero records while returning none is not proof of
  // an empty area. Keep this distinct from a genuinely empty response.
  if (!payload.features.length && reportedCount > 0) {
    result.reason = 'inconsistent_count'; return result;
  }
  result.available = true;
  result.status = result.features.length ? 'ok' : 'empty';
  result.reason = null;
  result.count = result.features.length;
  return result;
}

async function collect(bounds, options = {}) {
  const now = typeof options.now === 'function' ? options.now() : options.now ?? Date.now();
  if (!Number.isFinite(now)) throw new TypeError('Ugyldig kontrolltidspunkt');
  const historyDays = options.historyDays ?? 30;
  const validDays = Number.isInteger(historyDays) && historyDays >= 1 && historyDays <= 60;
  const safeBounds = boundsFor(bounds);
  // Completed UTC hours make the query and its cache key stable while the user
  // pans; the exact interval is returned rather than relabeling old cached data.
  const periodEnd = Math.floor(now / 3600000) * 3600000;
  const period = { from: iso(periodEnd - (validDays ? historyDays : 30) * DAY), to: iso(periodEnd), days: validDays ? historyDays : 30 };
  const result = {
    available: false, status: 'unavailable', checkedAt: iso(now),
    source: SOURCE, sourceUrl: SOURCE_URL, license: 'NLOD', attribution: ATTRIBUTION,
    bounds: safeBounds,
    current: emptySection('current', period), history: emptySection('history', period),
    coverageNote: COVERAGE_NOTE
  };
  if (!safeBounds || !validDays) {
    result.status = 'invalid_request';
    result.coverageNote = !safeBounds ? 'Zoom nærmere. Hvert kartutsnitt kan være høyst 0,5 grader bredt og høyt innenfor Norge.' : 'Velg en historikkperiode fra 1 til 60 dager.';
    result.current.reason = result.history.reason = 'invalid_request';
    return result;
  }
  if (typeof options.fetchJson !== 'function') {
    result.current.reason = result.history.reason = 'fetcher_missing';
    return result;
  }
  const cached = typeof options.cached === 'function' ? options.cached : async (key, ttl, producer) => producer();
  const headers = { 'User-Agent': options.userAgent || 'Fiste/REV66', Accept: 'application/json' };
  const jobs = await Promise.allSettled(['current', 'history'].map(async kind => {
    const url = buildWfsUrl(safeBounds, kind, period);
    const envelope = await cached(`barentswatch66:${url}`, TTL[kind], async () => {
      const payload = await options.fetchJson(url, headers, 7000);
      if (!featureCollectionValid(payload)) throw new Error('Unexpected WFS response');
      // Only the public property whitelist is requested; serialization below
      // additionally removes any fields a provider nevertheless sends.
      return { fetchedAt: iso(now), payload };
    });
    return parseSection(envelope, kind, safeBounds, period, now);
  }));
  for (const [index, kind] of ['current', 'history'].entries()) {
    if (jobs[index].status === 'fulfilled') result[kind] = jobs[index].value;
    // Provider error strings/URLs can contain sensitive or untrusted text; only
    // a fixed reason code reaches the client.
    result[kind].checkedAt = result.checkedAt;
  }
  const successful = [result.current, result.history].filter(section => section.available);
  result.available = successful.length > 0;
  result.status = successful.length === 2 ? (successful.every(section => section.count === 0) ? 'empty' : 'ok') : successful.length ? 'partial' : 'unavailable';
  return result;
}

module.exports = { collect, buildWfsUrl, boundsFor, geometryFor, normalizeFeature, parseSection, WFS_URL, LIMITS, MAX_SPAN_DEGREES, MAX_AGE };

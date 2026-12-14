'use strict';
// Fiskeforbudsområder i Oslofjorden (forskrift 19.12.2025 nr. 2889 § 7), gjeldende fra 1.1.2026.
// Primærkilde: Fiskeridirektoratets offisielle kartlag. Reserve: koordinatpunktene i § 7.
// Reserven er bevisst todelt: punkter innenfor de rette linjene er sikkert innenfor og
// blokkeres; resten av områdenes utstrekning markeres som usikker inntil kartlaget svarer.

const DATA = require('../public/data/oslofjord-no-fishing-2026.json');
const LAYER_QUERY = DATA.regulation.officialLayer + '/query';
// Oslofjorden med god margin. Geometri utenfor dette avvises som feil lag/projeksjon.
const BOUNDS = {south: 58.7, north: 60.1, west: 9.9, east: 11.4};
const TTL_MS = 24 * 60 * 60 * 1000;

function pointInRing(lat, lon, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].lon, yi = ring[i].lat, xj = ring[j].lon, yj = ring[j].lat;
    if (((yi > lat) !== (yj > lat)) && lon < (xj - xi) * (lat - yi) / ((yj - yi) || Number.EPSILON) + xi) inside = !inside;
  }
  return inside;
}
// Even-odd over all rings: holes (e.g. islands) are handled without relying on ring order.
function insideRings(lat, lon, rings) {
  let hits = 0;
  for (const ring of rings) if (ring.length >= 3 && pointInRing(lat, lon, ring)) hits++;
  return hits % 2 === 1;
}
function ringBox(rings) {
  const pts = rings.flat();
  return {south: Math.min(...pts.map(p => p.lat)), north: Math.max(...pts.map(p => p.lat)), west: Math.min(...pts.map(p => p.lon)), east: Math.max(...pts.map(p => p.lon))};
}
function inBox(lat, lon, box, padDeg = 0) {
  return box && lat >= box.south - padDeg && lat <= box.north + padDeg && lon >= box.west - padDeg && lon <= box.east + padDeg;
}

function fallbackAreas() {
  return DATA.areas.map(area => {
    if (area.lineOnly) return {id: area.id, name: area.name, rings: [], uncertainBox: area.uncertainBox, source: 'fallback'};
    const rings = [area.points.map(p => ({lat: p.lat, lon: p.lon}))];
    return {id: area.id, name: area.name, rings, uncertainBox: ringBox(rings), source: 'fallback'};
  });
}

function featureName(attributes = {}) {
  for (const [key, value] of Object.entries(attributes)) {
    if (/navn|name|omr/i.test(key) && typeof value === 'string' && value.trim()) return value.trim();
  }
  return 'Fiskeforbudsområde Oslofjorden';
}
function matchAreaId(name, rings) {
  const text = String(name).toLowerCase();
  if (/hvaler/.test(text)) return 'hvaler';
  if (/f(æ|ae)rder|tjøme|nøtterøy/.test(text)) return 'faerder';
  if (/indre/.test(text)) return 'indre-oslofjord';
  // Name missing: classify by where the polygon lies.
  const box = ringBox(rings), lat = (box.south + box.north) / 2, lon = (box.west + box.east) / 2;
  return lat > 59.35 ? 'indre-oslofjord' : lon > 10.6 ? 'hvaler' : 'faerder';
}

// Parses an ArcGIS JSON (rings) or GeoJSON response in WGS84. Throws on anything unexpected
// so a wrong layer or projection never silently replaces the legal reserve.
function parseOfficialLayer(json) {
  if (json?.error) throw new Error(json.error.message || 'Fiskeridirektoratet svarte med feil');
  const features = Array.isArray(json?.features) ? json.features : [];
  const areas = [];
  for (const feature of features) {
    let rings = [];
    if (Array.isArray(feature?.geometry?.rings)) rings = feature.geometry.rings;
    else if (feature?.geometry?.type === 'Polygon') rings = feature.geometry.coordinates;
    else if (feature?.geometry?.type === 'MultiPolygon') rings = feature.geometry.coordinates.flat();
    const parsed = rings.map(ring => (Array.isArray(ring) ? ring : []).map(pair => ({lat: Number(pair?.[1]), lon: Number(pair?.[0])})))
      .filter(ring => ring.length >= 3 && ring.every(p => Number.isFinite(p.lat) && Number.isFinite(p.lon)));
    if (!parsed.length) continue;
    if (!parsed.flat().every(p => inBox(p.lat, p.lon, BOUNDS))) throw new Error('Kartlaget ligger utenfor Oslofjorden (feil lag eller projeksjon)');
    const name = featureName(feature.attributes || feature.properties || {});
    areas.push({id: matchAreaId(name, parsed), name, rings: parsed, uncertainBox: null, source: 'official'});
  }
  if (!areas.length) throw new Error('Kartlaget inneholdt ingen flater');
  // The § 7 points are vertices of the official boundary: each named area must contain or
  // lie within a few hundred metres of its own straight-line reserve centre region.
  for (const reserve of fallbackAreas().filter(area => area.rings.length)) {
    const own = areas.filter(area => area.id === reserve.id);
    const probe = reserve.rings[0][Math.floor(reserve.rings[0].length / 2)];
    if (!own.length || !own.some(area => inBox(probe.lat, probe.lon, ringBox(area.rings), .01))) {
      throw new Error('Kartlaget samsvarer ikke med koordinatene i § 7 for ' + reserve.name);
    }
  }
  return areas;
}

let state = {areas: fallbackAreas(), source: 'fallback', loadedAt: null, error: null};
let attemptedAt = null;

async function refresh({cached, fetchJson, userAgent, timeoutMs = 6000} = {}) {
  attemptedAt = new Date().toISOString();
  try {
    const areas = await cached('oslofjord-no-fishing:v1', TTL_MS, async () => {
      const params = new URLSearchParams({where: '1=1', outFields: '*', returnGeometry: 'true', outSR: '4326', f: 'json'});
      return parseOfficialLayer(await fetchJson(LAYER_QUERY + '?' + params, {'User-Agent': userAgent, Accept: 'application/json'}, timeoutMs));
    });
    state = {areas, source: 'official', loadedAt: state.source === 'official' ? state.loadedAt : new Date().toISOString(), error: null};
  } catch (error) {
    // Keep the last official geometry if we had one; otherwise the § 7 reserve.
    const message = String(error.message || error);
    if (state.source !== 'official') state = {areas: fallbackAreas(), source: 'fallback', loadedAt: null, error: message};
    else state = {...state, error: 'Siste oppdatering feilet, bruker forrige offisielle geometri: ' + message};
  }
  return status();
}

function status() {
  return {source: state.source, official: state.source === 'official', loadedAt: state.loadedAt, attemptedAt, error: state.error, areas: state.areas.length};
}

// inside: certainly in a no-fishing area (hard filter). uncertain: only the § 7 reserve is
// loaded and the point lies within the area's extent, so the official map must be checked.
function statusAt(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return {inside: false, uncertain: false, area: null, source: state.source};
  for (const area of state.areas) {
    if (area.rings.length && insideRings(lat, lon, area.rings)) return {inside: true, uncertain: false, area: area.name, areaId: area.id, source: area.source};
  }
  if (state.source !== 'official') {
    for (const area of state.areas) if (inBox(lat, lon, area.uncertainBox, .005)) return {inside: false, uncertain: true, area: area.name, areaId: area.id, source: 'fallback'};
  }
  return {inside: false, uncertain: false, area: null, source: state.source};
}

function geoJson() {
  return {
    type: 'FeatureCollection',
    source: state.source,
    regulation: DATA.regulation,
    features: state.areas.filter(area => area.rings.length).map(area => ({
      type: 'Feature',
      properties: {id: area.id, name: area.name, source: area.source},
      geometry: {type: 'Polygon', coordinates: area.rings.map(ring => ring.map(p => [p.lon, p.lat]))}
    })),
    uncertain: state.source === 'official' ? [] : state.areas.filter(area => area.uncertainBox).map(area => ({id: area.id, name: area.name, box: area.uncertainBox}))
  };
}

function _setStateForTest(next) { attemptedAt = null; state = next ? {...next} : {areas: fallbackAreas(), source: 'fallback', loadedAt: null, error: null}; }

module.exports = {DATA, LAYER_QUERY, refresh, status, statusAt, geoJson, parseOfficialLayer, fallbackAreas, insideRings, _setStateForTest};

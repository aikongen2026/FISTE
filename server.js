const seaTroutV51=require('./lib/sea-trout-strategy');
const marineStructure=require('./lib/marine-structure');
const shoreAccess=require('./lib/shore-access');
const {fetchTopobathyGrid}=require('./lib/topobathy');
const reliefLayers=require('./lib/relief-layers');
const localObs=require('./lib/local-observations');
const windField=require('./lib/wind-field');
const nibioObs=require('./lib/nibio-observations');
const marineConditionsProvider=require('./lib/marine-conditions');
const coastalContext=require('./lib/coastal-context');
const conditionFetch=require('./lib/condition-fetch');
const oslofjordNoFishing=require('./lib/oslofjord-no-fishing');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
let PNG = null;
function pngParser(){ if(!PNG) ({PNG}=require('pngjs')); return PNG; }
const PACKAGE = require('./package.json');
const APP_REVISION = `REV ${String(PACKAGE.appRevision).padStart(2,'0')}`;

const PORT = Number(process.env.PORT || 3000);
const NVE_API_KEY = String(process.env.NVE_API_KEY || '').trim();
const MET_USER_AGENT = process.env.MET_USER_AGENT || 'fiste-guiden/30 (https://github.com/aikongen2026/FISTE)';
const barentsWatchClient=require('./lib/barentswatch-point').createClient({clientId:process.env.BARENTSWATCH_CLIENT_ID,clientSecret:process.env.BARENTSWATCH_CLIENT_SECRET,userAgent:MET_USER_AGENT});
const PUBLIC_DIR = path.join(__dirname, 'public');
const LOWER_GLOMMA = require('./public/data/lower-glomma-coverage.json');
const BATEROD = {
  lat:59.3078, lon:11.1355, stationName:'Baterød, nedre Glomma', source:'NIVA',
  endpoint:'https://thredds.niva.no/thredds/dodsC/datasets/loggers/glomma/baterod.nc'
};
const WATER_READING_MAX_AGE_MS = 48*60*60*1000;
const NEARBY_WATER_LIMIT_M = 50000;
const YR_WATER_FEED = 'https://allemannsdata.com/wiki/api/v1/kilder/badetemp/get_water_temperatures';
const YR_WATER_PAGE = 'https://www.yr.no/nb/badetemperaturer';
// Points on the water side of the five features marked in the supplied Visterflo flyfoto.
const VISTERFLO_AERIAL_HINTS = [
  {id:'visterflo-grunne-vest',lat:59.30639,lon:10.97740,label:'Mulig grunne ved innløpet',detail:'Fisk langs ytterkanten av den lyse banken og inn mot renna.'},
  {id:'visterflo-bukt-nord',lat:59.30718,lon:10.98977,label:'Mulig marbakke i nordbukta',detail:'Søk langs overgangen fra det lyse beltet til mørkere vann.'},
  {id:'visterflo-odde',lat:59.30391,lon:10.99585,label:'Kant utenfor oddespissen',detail:'Prøv kast på skrå forbi spissen og langs begge sider av odda.'},
  {id:'visterflo-bukt-ost',lat:59.30637,lon:11.00290,label:'Lyst belte i nordøstvika',detail:'Fisk utsiden av den lyse kanten ved utløpet av vika.'},
  {id:'visterflo-grunne-ost',lat:59.30450,lon:11.00663,label:'Mulig marbakke langs østbredden',detail:'Dorg eller kast parallelt med ytterkanten av det lyse feltet.'}
];
const OPEN_LURE_PHOTOS = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR,'lures','open','catalog.json'),'utf8')).photos;
const OPEN_LURE_PHOTO_BY_ID = Object.freeze(Object.fromEntries(OPEN_LURE_PHOTOS.map(photo=>[photo.id,photo])));
const USER_LURE_DATA = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR,'data','user-lures.json'),'utf8'));
// ESTIMERTE slukmål (lengde/vekt fra bildevurdering). Brukes bare der brukerens egne tall mangler.
const LURE_SIZE_ESTIMATES = new Map();
try{
  const est=JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR,'data','lure-size-estimates.json'),'utf8'));
  if(est.useInScoring!==false) for(const e of est.estimates||[]) LURE_SIZE_ESTIMATES.set(e.id,e);
}catch{ /* estimater er valgfrie */ }
const SOURCE_BACKED_LURE_DATA = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR,'data','source-backed-lures.json'),'utf8'));
const SOURCE_BACKED_LURES = Object.freeze(SOURCE_BACKED_LURE_DATA.lures);
const OFFICIAL_RESTRICTION_DATA = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR,'data','fishing-restrictions-2024.json'),'utf8'));
const OFFICIAL_NO_FISHING_ZONES = OFFICIAL_RESTRICTION_DATA.zones;
const MAX_ZONE_COUNT = 12;
const MAX_ZONE_CANDIDATES = 120;
const FISH_TYPES = Object.freeze({
  sjoorret:'Sjøørret', makrell:'Makrell', sei:'Sei',
  orret:'Ørret (ferskvann)', abbor:'Abbor', gjedde:'Gjedde'
});
const FRESHWATER_FISH_TYPES = new Set(['orret','abbor','gjedde']);
const NATIONAL_SEATROUT_APP_ID = '1523c2a68ddd446db3582aa01599aec7';
const NATIONAL_SEATROUT_SOURCE_URL = `https://agderfk.maps.arcgis.com/apps/webappviewer/index.html?id=${NATIONAL_SEATROUT_APP_ID}`;
const ARCGIS_PORTAL = 'https://www.arcgis.com';
const ARCGIS_PORTALS = [
  'https://agderfk.maps.arcgis.com',
  'https://www.arcgis.com'
];

function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function optionalNumber(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
function angularDistance(a, b) { return Math.abs((((a - b) % 360) + 540) % 360 - 180); }
function normalizeFishType(value = 'sjoorret') {
  const fishType = String(value || 'sjoorret').trim().toLowerCase();
  if (!Object.hasOwn(FISH_TYPES, fishType)) throw new Error('Ugyldig fisketype. Velg en art fra listen.');
  return fishType;
}
function normalizeFishSelection(value='sjoorret'){
  const selection=String(value||'sjoorret').trim().toLowerCase();
  if(selection==='all') return 'all';
  return normalizeFishType(selection);
}
function isFreshwaterFish(value) { return FRESHWATER_FISH_TYPES.has(normalizeFishType(value)); }
function searchBoundsForBase(lat,lon,radiusM,zoom=14){
  const radius=clamp(Number(radiusM)||0,100,10000);
  const padding=Math.max(radius*1.12,350);
  const latPad=padding/110540;
  const lonPad=padding/(111320*Math.max(.2,Math.cos(lat*Math.PI/180)));
  return {west:lon-lonPad,south:lat-latPad,east:lon+lonPad,north:lat+latPad,zoom:radius<=250?16:radius<=500?15:radius<=1000?14:13};
}
// Samme utsnitt for nærliggende basepunkt: sentrum rundes av til et rutenett, og utsnittet utvides med ett rutetrinn,
// så hele radiusen rundt basen alltid dekkes. Kartverket-prøver og kartdata kan da gjenbrukes når punktet flyttes litt.
// Kandidater utenfor radius rundt selve basen filtreres fortsatt bort senere.
function snappedSearchBoundsForBase(lat,lon,radiusM){
  const radius=clamp(Number(radiusM)||0,100,10000);
  const stepM=clamp(Math.round(radius/4),100,500);
  const snapLat=Math.round(lat/(stepM/110540))*(stepM/110540);
  const lonStep=stepM/(111320*Math.max(.2,Math.cos(snapLat*Math.PI/180)));
  const snapLon=Math.round(lon/lonStep)*lonStep;
  const padding=Math.max(radius*1.12,350)+stepM;
  const latPad=padding/110540,lonPad=padding/(111320*Math.max(.2,Math.cos(snapLat*Math.PI/180)));
  return {west:snapLon-lonPad,south:snapLat-latPad,east:snapLon+lonPad,north:snapLat+latPad,zoom:radius<=250?16:radius<=500?15:radius<=1000?14:13};
}
function distanceMeters(aLat,aLon,bLat,bLon){ const R=6371000,toRad=Math.PI/180,dLat=(bLat-aLat)*toRad,dLon=(bLon-aLon)*toRad,sa=Math.sin(dLat/2),so=Math.sin(dLon/2),h=sa*sa+Math.cos(aLat*toRad)*Math.cos(bLat*toRad)*so*so; return 2*R*Math.asin(Math.min(1,Math.sqrt(h))); }
function normalizeGoal(value='numbers'){ return String(value||'numbers').toLowerCase()==='big'?'big':'numbers'; }

function localDistanceToSegmentM(lat,lon,a,b) {
  const meanLat=(lat+a.lat+b.lat)/3*Math.PI/180;
  const sx=111320*Math.cos(meanLat), sy=110540;
  const px=lon*sx,py=lat*sy,ax=a.lon*sx,ay=a.lat*sy,bx=b.lon*sx,by=b.lat*sy;
  const dx=bx-ax,dy=by-ay,denom=dx*dx+dy*dy;
  const t=denom?clamp(((px-ax)*dx+(py-ay)*dy)/denom,0,1):0;
  return Math.hypot(px-(ax+t*dx),py-(ay+t*dy));
}

function isNearOfficialNoFishingZone(lat,lon) {
  if(!Number.isFinite(lat)||!Number.isFinite(lon)) return false;
  // Fiskeforbudsområdene i Oslofjorden (FOR-2025-12-19-2889 § 7) gjelder alle arter hele året.
  if(oslofjordNoFishing.statusAt(lat,lon).inside) return true;
  // renderBoundary only controls drawing on the map. The legal hard filter must
  // cover every zone in the loaded regulation, also when the line is not drawn.
  return OFFICIAL_NO_FISHING_ZONES.some(zone=>{
    if(!Array.isArray(zone.outerBoundary)||zone.outerBoundary.length<2) return false;
    const buffer=Math.max(160,Math.min(900,zone.lengthM*.55));
    return localDistanceToSegmentM(lat,lon,zone.outerBoundary[0],zone.outerBoundary.at(-1))<=buffer;
  });
}

function createBoundedCache({ maxEntries = 220, now = Date.now } = {}) {
  const entries = new Map();
  function get(key) {
    const entry = entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now()) { entries.delete(key); return undefined; }
    entries.delete(key); entries.set(key, entry);
    return entry.value;
  }
  function set(key, value, ttlMs) {
    entries.delete(key);
    entries.set(key, { value, expiresAt: now() + Math.max(1, ttlMs) });
    while (entries.size > maxEntries) entries.delete(entries.keys().next().value);
    return value;
  }
  return { get, set, delete: key => entries.delete(key), clear: () => entries.clear(), size: () => entries.size };
}

const cache = createBoundedCache();
// Long analyses mostly await cache hits, which resolve as microtasks and never
// let Node serve other sockets. On a 0.1 CPU instance that starved /api/health
// past Render's 5 s check and the instance was restarted (503). The heartbeat
// only runs when the event loop turns; if it is stale, hand the loop over once.
let lastLoopTurn=Date.now();
setInterval(()=>{lastLoopTurn=Date.now();},25).unref();
const EVENT_LOOP_SLICE_MS=60;
function yieldIfBusy(){
  if(Date.now()-lastLoopTurn<EVENT_LOOP_SLICE_MS)return null;
  return new Promise(resolve=>setImmediate(()=>{lastLoopTurn=Date.now();resolve();}));
}
// Coalesce overlapping calls for the same upstream data instead of fetching it twice.
const pendingCache = new Map();
async function cached(key, ttlMs, producer) {
  const pause = yieldIfBusy(); if (pause) await pause;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  if(pendingCache.has(key))return pendingCache.get(key);
  const job=Promise.resolve().then(producer).then(value=>cache.set(key,value,ttlMs));
  pendingCache.set(key,job);
  try{return await job;}finally{if(pendingCache.get(key)===job)pendingCache.delete(key);}
}

function windExposure(windFromDirection, coastNormalDirection) {
  if (!Number.isFinite(windFromDirection) || !Number.isFinite(coastNormalDirection)) return 0.5;
  const distance = angularDistance(windFromDirection, coastNormalDirection);
  return clamp((1 + Math.cos(distance * Math.PI / 180)) / 2, 0, 1);
}

function moonInfo(date = new Date()) {
  const instant = date instanceof Date ? date : new Date(date);
  const synodicDays = 29.53058867;
  const knownNewMoon = Date.UTC(2000,0,6,18,14,0);
  const ageDays = (((instant.getTime() - knownNewMoon) / 86400000) % synodicDays + synodicDays) % synodicDays;
  const phase = ageDays / synodicDays;
  const illumination = (1 - Math.cos(phase * Math.PI * 2)) / 2;
  const labels = [
    [0.03,'Nymåne'],[0.22,'Voksende sigd'],[0.28,'Første kvarter'],[0.47,'Voksende måne'],
    [0.53,'Fullmåne'],[0.72,'Avtagende måne'],[0.78,'Siste kvarter'],[0.97,'Avtagende sigd'],[1.01,'Nymåne']
  ];
  const label = labels.find(([limit]) => phase < limit)?.[1] || 'Månefase';
  return { ageDays:Number(ageDays.toFixed(1)), phase:Number(phase.toFixed(3)), illumination:Number(illumination.toFixed(2)), illuminationPct:Math.round(illumination*100), label, weight:'svak tilleggsfaktor' };
}

function environmentalScoreAdjustments(fishType, input = {}) {
  const result = {};
  const pressureTrend = optionalNumber(input.pressureTrend);
  if (Number.isFinite(pressureTrend)) result.lufttrykk = pressureTrend <= -1.5 ? 2 : pressureTrend <= 1.5 ? 1 : pressureTrend >= 4 ? -2 : 0;
  const moon = optionalNumber(input.moonIllumination);
  if (Number.isFinite(moon)) result.maane = moon >= 0.18 && moon <= 0.82 ? 1 : 0;
  if (FRESHWATER_FISH_TYPES.has(fishType)) return result;

  const seaTemp = optionalNumber(input.seaTemp);
  if (Number.isFinite(seaTemp)) {
    if (fishType === 'makrell') result.sjoetemperatur = seaTemp >= 12 && seaTemp <= 22 ? 4 : seaTemp >= 9 && seaTemp <= 24 ? 1 : -3;
    else if (fishType === 'sei') result.sjoetemperatur = seaTemp >= 6 && seaTemp <= 16 ? 3 : seaTemp >= 3 && seaTemp <= 19 ? 1 : -2;
    else result.sjoetemperatur = seaTemp >= 5 && seaTemp <= 16 ? 4 : seaTemp >= 2 && seaTemp <= 18 ? 1 : -3;
  }
  const wave = optionalNumber(input.waveHeight);
  if (Number.isFinite(wave)) {
    if (fishType === 'makrell') result.boelger = wave >= 0.1 && wave <= 0.9 ? 2 : wave > 1.6 ? -3 : 0;
    else if (fishType === 'sei') result.boelger = wave >= 0.15 && wave <= 1.2 ? 2 : wave > 2 ? -3 : 0;
    else result.boelger = wave >= 0.15 && wave <= 0.9 ? 3 : wave > 1.5 ? -3 : wave < 0.05 ? -1 : 0;
  }
  const currentVelocity = optionalNumber(input.currentVelocity);
  if (Number.isFinite(currentVelocity)) result.havstroem = currentVelocity >= 0.15 && currentVelocity <= 2.5 ? (fishType === 'sei' ? 3 : 2) : currentVelocity > 4 ? -2 : 0;
  const tideTrend = optionalNumber(input.tideTrend3h);
  if (Number.isFinite(tideTrend)) result.tidevann = tideTrend >= 0.04 ? (fishType === 'sjoorret' ? 3 : 2) : tideTrend <= -0.04 ? 1 : 0;
  return result;
}

function computeScore(input = {}) {
  const fishType = normalizeFishType(input.fishType);
  const environment = environmentalScoreAdjustments(fishType,input);
  const wind = Number.isFinite(input.wind) ? input.wind : 4;
  const cloud = Number.isFinite(input.cloud) ? input.cloud : 50;
  const coastQuality = clamp(Number.isFinite(input.coastQuality) ? input.coastQuality : 0.5, 0, 1);
  const exposure = clamp(Number.isFinite(input.exposure) ? input.exposure : 0.5, 0, 1);
  const trend = Number.isFinite(input.tempTrend) ? input.tempTrend : 0;
  const hour = Number.isFinite(input.hour) ? input.hour : 12;
  const windPoints = wind >= 2 && wind <= 8 ? 20 : wind < 2 ? 9 : wind <= 11 ? 8 : 2;
  const cloudPoints = Math.round(clamp(cloud / 100, 0, 1) * 15);
  const coastPoints = Math.round(coastQuality * 20);
  const exposurePoints = Math.round(exposure * 15);
  const temperaturePoints = trend <= -0.3 ? 10 : trend <= 0.5 ? 7 : 3;
  const timePoints = (hour <= 9 || hour >= 18) ? 10 : 5;
  if (fishType === 'orret') {
    const airTemp = Number.isFinite(input.temp) ? input.temp : 10;
    const breakdown = {
      vind: wind >= 1.5 && wind <= 6.5 ? 16 : wind < 1.5 ? 10 : 5,
      skydekke: cloud >= 40 ? 14 : 8,
      vannkant: Math.round(coastQuality * 20),
      eksponering: Math.round((1 - Math.abs(exposure - 0.55)) * 14),
      lufttemperatur: airTemp >= 5 && airTemp <= 17 ? 13 : 6,
      tidspunkt: hour <= 9 || hour >= 18 ? 15 : 8,
      ...environment
    };
    return { score: clamp(8 + Object.values(breakdown).reduce((sum, value) => sum + value, 0), 0, 100), breakdown };
  }
  if (fishType === 'abbor') {
    const airTemp = Number.isFinite(input.temp) ? input.temp : 12;
    const breakdown = {
      vind: wind >= 0.5 && wind <= 5 ? 15 : 7,
      skydekke: cloud >= 25 && cloud <= 85 ? 11 : 7,
      vannkant: Math.round(coastQuality * 22),
      eksponering: Math.round((1 - exposure * 0.55) * 14),
      lufttemperatur: airTemp >= 11 ? 15 : airTemp >= 6 ? 10 : 5,
      tidspunkt: hour >= 6 && hour <= 20 ? 14 : 7,
      ...environment
    };
    return { score: clamp(8 + Object.values(breakdown).reduce((sum, value) => sum + value, 0), 0, 100), breakdown };
  }
  if (fishType === 'gjedde') {
    const airTemp = Number.isFinite(input.temp) ? input.temp : 10;
    const breakdown = {
      vind: wind >= 0.5 && wind <= 6 ? 15 : 7,
      skydekke: cloud >= 45 ? 15 : 8,
      vannkant: Math.round(coastQuality * 24),
      eksponering: Math.round((1 - exposure * 0.5) * 13),
      lufttemperatur: airTemp >= 7 && airTemp <= 20 ? 12 : 6,
      tidspunkt: hour <= 10 || hour >= 17 ? 13 : 8,
      ...environment
    };
    return { score: clamp(7 + Object.values(breakdown).reduce((sum, value) => sum + value, 0), 0, 100), breakdown };
  }
  if (fishType === 'makrell') {
    const depth = Number.isFinite(input.depthMeters) ? input.depthMeters : null;
    const breakdown = {
      vind: wind >= 2 && wind <= 9 ? 18 : wind < 2 ? 10 : 6,
      skydekke: cloud <= 75 ? 10 : 7,
      kyst: Math.round(coastQuality * 14),
      eksponering: Math.round((0.35 + exposure * 0.65) * 18),
      temperatur: trend >= -0.8 ? 7 : 4,
      tidspunkt: hour >= 6 && hour <= 20 ? 13 : 7,
      dybde: depth === null ? 7 : depth >= 5 && depth <= 35 ? 12 : 6,
      ...environment
    };
    return { score: clamp(10 + Object.values(breakdown).reduce((sum, value) => sum + value, 0), 0, 100), breakdown };
  }
  if (fishType === 'sei') {
    const depth = Number.isFinite(input.depthMeters) ? input.depthMeters : null;
    const breakdown = {
      vind: wind >= 1.5 && wind <= 9 ? 16 : 7,
      skydekke: cloud >= 35 ? 11 : 7,
      kyst: Math.round(coastQuality * 16),
      eksponering: Math.round((0.3 + exposure * 0.7) * 18),
      temperatur: trend <= 0.8 ? 8 : 5,
      tidspunkt: hour <= 9 || hour >= 17 ? 12 : 8,
      dybde: depth === null ? 4 : depth >= 8 ? 20 : depth >= 4 ? 8 : 0,
      ...environment
    };
    return { score: clamp(10 + Object.values(breakdown).reduce((sum, value) => sum + value, 0), 0, 100), breakdown };
  }
  const breakdown = { vind: windPoints, skydekke: cloudPoints, kyst: coastPoints, eksponering: exposurePoints, temperatur: temperaturePoints, tidspunkt: timePoints, ...environment };
  return { score: clamp(10 + Object.values(breakdown).reduce((sum, value) => sum + value, 0), 0, 100), breakdown };
}

// REV74: Intl.DateTimeFormat er dyr å opprette; én delt instans gir samme timetall.
const OSLO_HOUR_FORMAT=new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Oslo', hour: '2-digit', hourCycle: 'h23' });
function norwegianHour(date = new Date()) {
  return Number(OSLO_HOUR_FORMAT.format(date));
}

function solarLightProfile({hour,lat,lon,now=new Date(),cloud=50}) {
  const fallbackLow=hour<=8||hour>=19;
  if(!Number.isFinite(lat)||!Number.isFinite(lon)) return {lowLight:fallbackLow,bright:!fallbackLow&&cloud<35,mode:hour<=6||hour>=21?'night':hour<=8||hour>=19?'twilight':cloud>=70?'overcast':'day',elevation:null,basis:'klokkeslett'};
  const base=now instanceof Date?new Date(now):new Date(now);
  if(!Number.isFinite(base.getTime())) return {lowLight:fallbackLow,bright:!fallbackLow&&cloud<35,mode:hour<=6||hour>=21?'night':hour<=8||hour>=19?'twilight':cloud>=70?'overcast':'day',elevation:null,basis:'klokkeslett'};
  const localHour=norwegianHour(base);
  let delta=hour-localHour;
  if(delta>12) delta-=24;
  if(delta<-12) delta+=24;
  const date=new Date(base.getTime()+delta*3600000);
  const year=date.getUTCFullYear();
  const day=Math.floor((Date.UTC(year,date.getUTCMonth(),date.getUTCDate())-Date.UTC(year,0,0))/86400000);
  const utcMinutes=date.getUTCHours()*60+date.getUTCMinutes()+date.getUTCSeconds()/60;
  const gamma=2*Math.PI/365*(day-1+(utcMinutes/60-12)/24);
  const eqTime=229.18*(0.000075+0.001868*Math.cos(gamma)-0.032077*Math.sin(gamma)-0.014615*Math.cos(2*gamma)-0.040849*Math.sin(2*gamma));
  const decl=0.006918-0.399912*Math.cos(gamma)+0.070257*Math.sin(gamma)-0.006758*Math.cos(2*gamma)+0.000907*Math.sin(2*gamma)-0.002697*Math.cos(3*gamma)+0.00148*Math.sin(3*gamma);
  let solarMinutes=(utcMinutes+eqTime+4*lon)%1440;
  if(solarMinutes<0) solarMinutes+=1440;
  const hourAngle=(solarMinutes/4-180)*Math.PI/180;
  const latitude=lat*Math.PI/180;
  const cosZenith=Math.sin(latitude)*Math.sin(decl)+Math.cos(latitude)*Math.cos(decl)*Math.cos(hourAngle);
  const elevation=90-Math.acos(Math.max(-1,Math.min(1,cosZenith)))*180/Math.PI;
  const mode=elevation<=-6?'night':elevation<0?'twilight':cloud>=70?'overcast':'day';
  return {lowLight:elevation<8,bright:elevation>=20&&cloud<35,mode,elevation:Math.round(elevation*10)/10,basis:'beregnet solhøyde'};
}

function buildDataQuality({ weather = null, depth = null, waterType = 'saltwater' } = {}) {
  const weatherFields = ['wind','windDirection','cloud','temp'];
  const weatherAvailable = weatherFields.filter(key => Number.isFinite(weather?.[key]));
  const completeWeather = weatherAvailable.length === weatherFields.length;
  const freshwater = waterType === 'freshwater';
  const depthAvailable = !freshwater && Number.isFinite(depth?.meters);
  let level = 'Begrenset';
  if (completeWeather && depthAvailable) level = 'Godt';
  else if (weatherAvailable.length >= 3) level = 'Middels';
  const missing = [];
  if (!completeWeather) missing.push('værdata');
  if (!depthAvailable) missing.push(freshwater ? 'innlandsdybde' : 'dybde');
  const summary = missing.length ? `${missing.join(' og ')} mangler` : 'værmodell, vannkantanalyse og estimert dybde er tilgjengelig';
  return {
    level,
    summary,
    missing,
    weather: {
      available: weatherAvailable.length > 0,
      complete: completeWeather,
      kind: 'Værmodell',
      source: weather?.source || 'MET Norway',
      updatedAt: weather?.observedAt || null
    },
    coast: {
      available: true,
      kind: 'Beregnet analyse',
      source: freshwater ? 'OSM-vannmaske og innsjø-/elvebredde' : 'OSM-vannmaske og kystgeometri'
    },
    depth: {
      available: depthAvailable,
      kind: depthAvailable ? 'Estimert modell' : 'Mangler',
      source: freshwater ? 'Innlandsdybde er ikke tilgjengelig i denne versjonen' : (depth?.source || 'EMODnet Bathymetry mean DTM'),
      resolutionM: freshwater ? null : (depth?.resolutionM || 125),
      estimated: depthAvailable
    }
  };
}


// REV30: compact HSI-inspired analysis. Habitat and live conditions are scored separately,
// while confidence reports how much source data was actually available.
function rangeSuitability(value, idealMin, idealMax, outerMin, outerMax) {
  if (!Number.isFinite(value)) return null;
  if (value >= idealMin && value <= idealMax) return 100;
  if (value < outerMin || value > outerMax) return 12;
  if (value < idealMin) return Math.round(40 + 60 * (value - outerMin) / Math.max(.001, idealMin - outerMin));
  return Math.round(40 + 60 * (outerMax - value) / Math.max(.001, outerMax - idealMax));
}
function weightedAverage(parts = []) {
  const valid=parts.filter(part=>Number.isFinite(part?.score)&&Number.isFinite(part?.weight)&&part.weight>0);
  if(!valid.length) return null;
  const totalWeight=valid.reduce((sum,part)=>sum+part.weight,0);
  return Math.round(valid.reduce((sum,part)=>sum+part.score*part.weight,0)/totalWeight);
}
function destinationPoint(lat,lon,bearingDeg,distanceM){
  const R=6371000,brg=bearingDeg*Math.PI/180,phi1=lat*Math.PI/180,lambda1=lon*Math.PI/180,delta=distanceM/R;
  const phi2=Math.asin(Math.sin(phi1)*Math.cos(delta)+Math.cos(phi1)*Math.sin(delta)*Math.cos(brg));
  const lambda2=lambda1+Math.atan2(Math.sin(brg)*Math.sin(delta)*Math.cos(phi1),Math.cos(delta)-Math.sin(phi1)*Math.sin(phi2));
  return {lat:phi2*180/Math.PI,lon:((lambda2*180/Math.PI+540)%360)-180};
}
function depthSuitability(fishType,meters){
  if(!Number.isFinite(meters)) return null;
  if(fishType==='sjoorret') return meters<=.7?58:meters<=5?100:meters<=10?88:meters<=18?66:38;
  if(fishType==='makrell') return meters<3?40:meters<=8?72:meters<=35?96:meters<=60?82:58;
  if(fishType==='sei') return meters<4?28:meters<=8?62:meters<=35?98:meters<=70?86:65;
  if(fishType==='orret') return meters<=1?82:meters<=6?100:meters<=15?82:62;
  if(fishType==='abbor') return meters<=1?72:meters<=8?100:meters<=15?86:68;
  if(fishType==='gjedde') return meters<=1?90:meters<=5?100:meters<=10?82:60;
  return 70;
}
function classifyQuickStructure(depth,offshoreDepth,distanceM=280){
  if(!Number.isFinite(depth)||!Number.isFinite(offshoreDepth)) return {available:false,label:'Struktur ikke beregnet',score:null,slopeMPer100:null,depthDelta:null,offshoreDepth:Number.isFinite(offshoreDepth)?offshoreDepth:null,offshoreDistanceM:distanceM};
  const delta=offshoreDepth-depth;
  const slope=Math.abs(delta)/Math.max(1,distanceM)*100;
  let label='Slak overgang',score=62;
  if(slope>=2.2){label='Bratt marbakke / kant';score=98;}
  else if(slope>=1.15){label='Tydelig dybdekant';score=90;}
  else if(slope>=.55){label='Moderat dybdeovergang';score=78;}
  else if(depth<=5&&offshoreDepth<=7){label='Grunt, relativt flatt område';score=67;}
  else {label='Jevn / svak dybdeendring';score=58;}
  return {available:true,label,score,slopeMPer100:Number(slope.toFixed(1)),depthDelta:Number(delta.toFixed(1)),offshoreDepth:Number(offshoreDepth.toFixed(1)),offshoreDistanceM:distanceM};
}
function computeLiveScore(input={}){
  const fishType=normalizeFishType(input.fishType);
  const factors=[];
  const add=(key,label,score,weight)=>{if(Number.isFinite(score))factors.push({key,label,score:clamp(Math.round(score),0,100),weight});};
  const wind=optionalNumber(input.wind),cloud=optionalNumber(input.cloud),hour=Number.isFinite(input.hour)?input.hour:12,exposure=optionalNumber(input.exposure);
  if(fishType==='sjoorret') add('vind','Vindstyrke',rangeSuitability(wind,2,8,.3,13),18);
  else if(fishType==='makrell') add('vind','Vindstyrke',rangeSuitability(wind,1.5,9,.2,14),15);
  else if(fishType==='sei') add('vind','Vindstyrke',rangeSuitability(wind,1.5,10,.2,15),15);
  else add('vind','Vindstyrke',rangeSuitability(wind,.8,6,0,11),18);
  if(Number.isFinite(exposure)){
    const expScore=fishType==='sjoorret'?clamp(45+exposure*60,0,100):fishType==='sei'||fishType==='makrell'?clamp(42+exposure*58,0,100):clamp(100-Math.abs(exposure-.55)*90,20,100);
    add('eksponering','Vind mot området',expScore,14);
  }
  if(Number.isFinite(cloud)){
    const cloudScore=fishType==='sjoorret'||fishType==='orret'?clamp(48+cloud*.52,35,100):fishType==='makrell'?clamp(96-Math.max(0,cloud-70)*.8,45,100):clamp(58+cloud*.35,45,96);
    add('skydekke','Lys / skydekke',cloudScore,10);
  }
  const solar=Number.isFinite(input.lat)&&Number.isFinite(input.lon)?solarLightProfile({hour,lat:input.lat,lon:input.lon,now:input.now||new Date(),cloud:cloud??50}):null;
  const lowLight=solar?solar.lowLight:hour<=9||hour>=18;
  const timeScore=(fishType==='sjoorret'||fishType==='orret')?(lowLight?100:68):fishType==='sei'?(hour<=9||hour>=17?94:76):(hour>=6&&hour<=21?92:58);
  add('tidspunkt','Tidspunkt / lys',fishType==='sjoorret'&&solar?Math.round(68+25*seaTroutV51.lightConditions({...solar,cloud}).fade):timeScore,8);
  const seaTemp=optionalNumber(input.seaTemp),airTemp=optionalNumber(input.temp);
  if(!FRESHWATER_FISH_TYPES.has(fishType)){
    if(fishType==='sjoorret') add('sjoetemperatur','Sjøtemperatur',rangeSuitability(seaTemp,5,16,1,20),17);
    else if(fishType==='makrell') add('sjoetemperatur','Sjøtemperatur',rangeSuitability(seaTemp,12,22,7,25),17);
    else add('sjoetemperatur','Sjøtemperatur',rangeSuitability(seaTemp,6,16,2,21),17);
    const wave=optionalNumber(input.waveHeight);
    if(fishType==='sjoorret') add('boelger','Bølger',rangeSuitability(wave,.15,.9,0,1.8),9);
    else if(fishType==='makrell') add('boelger','Bølger',rangeSuitability(wave,.05,.9,0,1.9),8);
    else add('boelger','Bølger',rangeSuitability(wave,.1,1.2,0,2.4),8);
    const current=optionalNumber(input.currentVelocity);
    add('havstroem','Havstrøm',rangeSuitability(current,.12,fishType==='sei'?2.5:1.8,0,4.5),8);
    const tide=optionalNumber(input.tideTrend3h);
    if(Number.isFinite(tide)) add('tidevann','Tidevann',fishType==='sjoorret'?(tide>=.04?100:tide<=-.04?78:58):(Math.abs(tide)>=.03?90:64),7);
  } else {
    if(fishType==='orret') add('lufttemperatur','Lufttemperatur',rangeSuitability(airTemp,5,17,-2,24),18);
    else if(fishType==='abbor') add('lufttemperatur','Lufttemperatur',rangeSuitability(airTemp,11,24,3,30),18);
    else add('lufttemperatur','Lufttemperatur',rangeSuitability(airTemp,7,20,0,28),18);
  }
  const pressureTrend=optionalNumber(input.pressureTrend);
  if(Number.isFinite(pressureTrend)) add('lufttrykk','Trykktrend',pressureTrend<=1.5&&pressureTrend>=-3?88:pressureTrend>4?48:70,4);
  const score=weightedAverage(factors)??65;
  return {score,factors,top:factors.slice().sort((a,b)=>b.score-a.score).slice(0,3)};
}
function marineOverlayScore(fishType,habitat={}){
  if(!habitat.serviceAvailable) return null;
  let score=55;
  if(habitat.eelgrass) score+=fishType==='sjoorret'?20:fishType==='sei'?5:8;
  if(habitat.kelp) score+=fishType==='sjoorret'?17:fishType==='sei'?18:10;
  if(habitat.shellSand) score+=fishType==='sjoorret'?11:6;
  if(habitat.softBottom) score+=fishType==='sjoorret'?3:fishType==='makrell'?2:0;
  if(habitat.spawningArea) score+=fishType==='sei'?10:fishType==='makrell'?8:fishType==='sjoorret'?5:4;
  if(habitat.nurseryArea) score+=fishType==='sjoorret'?8:fishType==='sei'?7:6;
  return clamp(score,35,100);
}
function computeHabitatScore({fishType,coastQuality,depth,structure,habitat,photoHint,goal='numbers'}){
  const parts=[];
  if(Number.isFinite(coastQuality)) parts.push({key:'kyststruktur',label:fishType==='sjoorret'?'Kystform (sekundær faktor)':'Kyst / vannkant',score:clamp(45+coastQuality*55,0,100),weight:fishType==='sjoorret'?8:32});
  const ds=depthSuitability(fishType,depth?.meters); if(Number.isFinite(ds)) parts.push({key:'dybde',label:'Dybde',score:ds,weight:fishType==='sjoorret'?28:25});
  if(structure?.available) parts.push({key:'struktur',label:structure.label,score:structure.score,weight:fishType==='sjoorret'?42:23});
  if(photoHint) parts.push({key:'flyfoto',label:photoHint.label+' · flyfoto',score:84,weight:12});
  const overlay=marineOverlayScore(fishType,habitat); if(Number.isFinite(overlay)) parts.push({key:'naturtype',label:'Marine naturtyper',score:fishType==='sjoorret'?clamp(overlay+(habitat?.adjacentVegetation?15:0)+(habitat?.vegetationBoundary?8:0),0,100):overlay,weight:fishType==='sjoorret'?30:20});
  let score=weightedAverage(parts)??65;
  if(goal==='big'&&structure?.available) score=clamp(score+Math.round((structure.score-60)/20),0,100);
  return {score,factors:parts,top:parts.slice().sort((a,b)=>b.score-a.score).slice(0,3)};
}
function buildAnalysisConfidence({weather=null,marine=null,depth=null,structure=null,habitat=null,waterType='saltwater'}={}){
  const components=[];const add=(key,label,score,weight,note)=>components.push({key,label,score:clamp(Math.round(score),0,100),weight,note});
  const weatherFields=['wind','windDirection','cloud','temp'];const wc=weatherFields.filter(k=>Number.isFinite(weather?.[k])).length;
  if(waterType==='freshwater'){
    add('weather','MET-vær',wc/weatherFields.length*100,35,`${wc}/${weatherFields.length} værfelt`);
    add('coast','Vannkantgeometri',100,25,'OSM vannflate / vannkant');
    add('depth','NVE-dybde',Number.isFinite(depth?.meters)?100:0,25,Number.isFinite(depth?.meters)?`${depth.source||'NVE Dybdekart'} · interpolert fra oppmålte kurver/punkter`:'ingen oppmålt NVE-dybde i utsnittet');
    add('structure','Undervannsstruktur',structure?.available?100:0,15,structure?.available?structure.label:'ikke beregnet uten dybdedata');
  }else{
    add('weather','MET-vær',wc/weatherFields.length*100,20,`${wc}/${weatherFields.length} værfelt`);
    const marineFields=['seaTemp','waveHeight','currentVelocity','tideTrend3h'];const mc=marineFields.filter(k=>Number.isFinite(marine?.[k])).length;
    add('marine','Sjøforhold',mc/marineFields.length*100,24,`${mc}/${marineFields.length} marine felt`);
    add('depth','Dybde',Number.isFinite(depth?.meters)?100:0,20,Number.isFinite(depth?.meters)?`${depth.source||'dybdekilde'} · modellert`:'mangler');
    add('structure','Dybdestruktur',structure?.available?100:0,14,structure?.available?structure.label:'ikke beregnet');
    const coverage=Number(habitat?.serviceCoveragePercent);add('habitat','Marine naturtyper',Number.isFinite(coverage)?coverage:0,17,Number.isFinite(coverage)?`${coverage}% av habitatkildene svarte`:'kildestatus ukjent');
    add('coast','Kystgeometri',100,5,'OSM vannmaske / kystkant');
  }
  const confidence=weightedAverage(components)??0;
  return {confidence,level:confidence>=85?'Svært godt':confidence>=70?'Godt':confidence>=50?'Middels':'Begrenset',components};
}
function analysisSummary({habitatScore,liveScore,structure,habitat}){
  const reasons=[];
  if(structure?.available&&structure.score>=78) reasons.push(structure.label.toLowerCase());
  if(habitat?.eelgrass) reasons.push('ålegras');
  if(habitat?.kelp) reasons.push('tareskog');
  if(habitat?.shellSand) reasons.push('skjellsand');
  if(habitat?.nurseryArea) reasons.push('oppvekstområde');
  if(liveScore?.top?.[0]) reasons.push(liveScore.top[0].label.toLowerCase());
  if(!reasons.length) reasons.push('vannkant og aktuelle forhold');
  return reasons.slice(0,3).join(' · ');
}
function arcgisPointInsideFeature(feature,lat,lon){
  const rings=feature?.geometry?.rings;if(!Array.isArray(rings))return false;
  let hits=0;
  for(const ring of rings){
    const normalized=Array.isArray(ring)?ring.map(pair=>({lat:Number(pair?.[1]),lon:Number(pair?.[0])})).filter(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lon)):[];
    if(normalized.length>=3&&pointInPolygon(lat,lon,normalized)) hits++;
  }
  return hits%2===1;
}
async function arcgisEnvelopeFeatures(url,{west,south,east,north},timeoutMs=2400){
  const params=new URLSearchParams({where:'1=1',geometry:`${west},${south},${east},${north}`,geometryType:'esriGeometryEnvelope',inSR:'4326',spatialRel:'esriSpatialRelIntersects',outFields:'*',returnGeometry:'true',outSR:'4326',f:'json',resultRecordCount:'2000'});
  const json=await fetchJson(`${url}?${params}`,{'User-Agent':MET_USER_AGENT,'Accept':'application/json'},timeoutMs);
  if(json?.error) throw new Error(json.error.message||'ArcGIS-kilde svarte med feil');
  return Array.isArray(json?.features)?json.features:[];
}
async function fetchMarineHabitatContext(bounds){
  const key=`habitat:${bounds.west.toFixed(5)},${bounds.south.toFixed(5)},${bounds.east.toFixed(5)},${bounds.north.toFixed(5)}`;
  return cached(key,20*60*1000,async()=>{
    const md='https://kart3.miljodirektoratet.no/arcgis/rest/services/naturtyper_marine_hb19/FeatureServer';
    const fd='https://gis.fiskeridir.no/server/rest/services/fiskeridirWMS/MapServer';
    const specs=[['kelp',`${md}/1/query`],['softBottom',`${md}/6/query`],['eelgrass',`${md}/7/query`],['shellSand',`${md}/8/query`],['spawningArea',`${fd}/108/query`],['nurseryArea',`${fd}/109/query`]];
    const settled=await Promise.allSettled(specs.map(([,url])=>arcgisEnvelopeFeatures(url,bounds)));
    const layers={};let answered=0;
    settled.forEach((result,index)=>{const name=specs[index][0];if(result.status==='fulfilled'){answered++;layers[name]={available:true,features:result.value};}else layers[name]={available:false,features:[],error:String(result.reason?.message||result.reason||'utilgjengelig')};});
    return {available:answered>0,answered,total:specs.length,coveragePercent:Math.round(answered/specs.length*100),layers,source:'Miljødirektoratet Marine naturtyper (HB19) + Fiskeridirektoratet kystnære fiskeridata'};
  });
}
function marineHabitatAtPoint(lat,lon,context){
  if(!context?.layers) return {serviceAvailable:false,serviceCoveragePercent:0,signals:[]};
  const result={serviceAvailable:Boolean(context.available),serviceCoveragePercent:context.coveragePercent||0,signals:[],source:context.source};
  const labels={kelp:'Tareskog',softBottom:'Bløtbunn',eelgrass:'Ålegras',shellSand:'Skjellsand',spawningArea:'Gyteområde',nurseryArea:'Oppvekst-/beiteområde'};
  for(const [key,layer] of Object.entries(context.layers)){
    const hit=Boolean(layer.available&&layer.features.some(feature=>arcgisPointInsideFeature(feature,lat,lon)));
    result[key]=hit;
    if(hit) result.signals.push(labels[key]||key);
  }
  result.noneRegistered=result.serviceAvailable&&!result.signals.length;
  return result;
}
function legalStatusForPoint(lat,lon){
  const fjord=oslofjordNoFishing.statusAt(lat,lon),fjordRule=oslofjordNoFishing.DATA.regulation;
  if(fjord.inside) return {blocked:true,uncertain:false,status:'Fiskeforbudsområde i Oslofjorden – alt fiske forbudt hele året',name:fjord.area,sourceRef:fjordRule.section,url:fjordRule.url,regulationId:fjordRule.id,geometrySource:fjord.source==='official'?'Fiskeridirektoratets kartlag':'Koordinatpunktene i § 7 (reserve)',caveat:fjordRule.rule+' '+fjordRule.seaTrout};
  const zone=OFFICIAL_NO_FISHING_ZONES.find(item=>{
    if(!Array.isArray(item.outerBoundary)||item.outerBoundary.length<2) return false;
    const buffer=Math.max(160,Math.min(900,item.lengthM*.55));
    return localDistanceToSegmentM(lat,lon,item.outerBoundary[0],item.outerBoundary.at(-1))<=buffer;
  });
  const regulation=OFFICIAL_RESTRICTION_DATA.regulation||{};
  if(zone) return {blocked:true,uncertain:false,status:'Helårsforbud i innlastet regionalt lag',name:zone.name,sourceRef:zone.sourceRef,url:regulation.url||null,regulationId:regulation.id||null,caveat:zone.legalText||'Kontroller alltid gjeldende forskrift.'};
  if(fjord.uncertain) return {blocked:false,uncertain:true,status:'Kan ligge i fiskeforbudsområdet '+fjord.area+' – kontroller offisielt kart',name:fjord.area,sourceRef:fjordRule.section,url:fjordRule.url,regulationId:fjordRule.id,geometrySource:'Koordinatpunktene i § 7 (reserve)',caveat:'Fiskeridirektoratets kartlag svarte ikke. Grensen langs kysten, Løperen og Skjærhaldfjorden kan bare avgjøres i det offisielle kartet. '+fjordRule.rule};
  return {blocked:false,uncertain:false,status:'Ingen kjent helårsforbud i innlastet regionalt lag',name:null,sourceRef:null,url:regulation.url||null,regulationId:regulation.id||null,caveat:'Hardfilteret dekker munningssonene i den innlastede regionale forskriften og fiskeforbudsområdene i Oslofjorden. Lokale regler utenfor dette laget må fortsatt kontrolleres.'};
}
function classifyDepthProfile(samples=[]){
  const valid=samples.filter(s=>Number.isFinite(s.meters));
  if(valid.length<2) return {available:false,label:'For få dybdedata',maxSlopeMPer100:null,rangeM:null};
  let maxSlope=0;
  for(let i=1;i<valid.length;i++){
    const dd=Math.abs(valid[i].meters-valid[i-1].meters),dist=Math.max(1,valid[i].distanceM-valid[i-1].distanceM);
    maxSlope=Math.max(maxSlope,dd/dist*100);
  }
  const depths=valid.map(s=>s.meters),range=Math.max(...depths)-Math.min(...depths);
  let label=maxSlope>=2.2?'Bratt marbakke / kant':maxSlope>=1.1?'Tydelig dybdekant':maxSlope>=.55?'Moderat overgang':'Jevn / flat profil';
  if(valid.length>=4){
    const interior=valid.slice(1,-1),min=interior.reduce((a,b)=>a.meters<b.meters?a:b),max=interior.reduce((a,b)=>a.meters>b.meters?a:b),endMean=(valid[0].meters+valid.at(-1).meters)/2;
    if(endMean-min.meters>=2) label='Grunne / undervannsrygg';
    if(max.meters-endMean>=2) label='Renne / grop';
  }
  return {available:true,label,maxSlopeMPer100:Number(maxSlope.toFixed(1)),rangeM:Number(range.toFixed(1))};
}
async function depthProfileAtPoint(lat,lon,coastNormal){
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||!Number.isFinite(coastNormal)||coastNormal<0||coastNormal>360)throw new Error('Mangler gyldig posisjon eller kystnormal for dybdeprofil');
  const outward=(coastNormal+180)%360,distances=[0,75,150,300,500];
  const samples=await Promise.all(distances.map(async distanceM=>{
    const point=distanceM?destinationPoint(lat,lon,outward,distanceM):{lat,lon};
    try{const depth=await depthAtPoint(point.lat,point.lon);return {distanceM,lat:Number(point.lat.toFixed(6)),lon:Number(point.lon.toFixed(6)),meters:Number.isFinite(depth?.meters)?depth.meters:null};}
    catch{return {distanceM,lat:Number(point.lat.toFixed(6)),lon:Number(point.lon.toFixed(6)),meters:null};}
  }));
  const classification=classifyDepthProfile(samples);
  return {available:classification.available,kind:'Modellert',source:'EMODnet Bathymetry mean DTM',resolutionM:125,bearing:Math.round(outward),samples,...classification,caveat:'Profilen er modellert fra EMODnet (~125 m). Den er ikke ekkolodd, navigasjonsdata eller en målt lokal dybdeprofil.'};
}

const lureCatalog = Object.freeze(USER_LURE_DATA.lures.map(item=>Object.freeze(item)));

// REV45: the user's lure box contains 121 individually registered lure entries; strategy is computed before inventory matching.
// Water environment is a hard gate; speciesPrior is an evidence-weighted suitability prior,
// not a catch probability. BiteGuide is calculated independently before this matcher runs.
function lureIsVerifiedForSpecies(item, fishType) {
  const freshwater=isFreshwaterFish(fishType);
  if(fishType==='sjoorret'&&item.userExcludedSeaTrout===true)return false;
  if(freshwater && item.allowFreshwaterAuto===false) return false;
  if(!freshwater && item.allowSaltwaterAuto===false) return false;
  const required=freshwater?'freshwater':'saltwater';
  if(Array.isArray(item.waterTypes)&&!item.waterTypes.includes(required)) return false;
  const prior=Number(item.speciesPrior?.[fishType]);
  const minPrior={orret:.42,abbor:.42,gjedde:.42,sjoorret:.42,makrell:.32,sei:.32}[fishType]??.35;
  return Number.isFinite(prior)?prior>=minPrior:Array.isArray(item.species)&&item.species.includes(fishType);
}

function stableLureNumber(text) {
  let value = 2166136261;
  for (const char of text) { value ^= char.charCodeAt(0); value = Math.imul(value, 16777619); }
  return value >>> 0;
}

// REV73: samme tekst blir klassifisert igjen og igjen (hver sone rangerer hele slukkatalogen), så resultatet huskes.
const colorTagCache=new Map();
function colorTagsFromText(text='') {
  const raw=String(text||'');
  const rawHit=colorTagCache.get(raw);if(rawHit)return [...rawHit]; // toLocaleLowerCase er treg, så ferdig tekst slås opp først
  const value=raw.toLocaleLowerCase('no-NO');
  const hit=colorTagCache.get(value);if(hit){colorTagCache.set(raw,hit);return [...hit];}
  const tags=new Set();
  const rules=[
    ['silver',/(sølv|silver|holograf|perlemor|blank|chrome)/],['blue',/(blå|blue)/],['green',/(grønn|green|oliven)/],
    ['pink',/(rosa|pink)/],['red',/(rød|red)/],['orange',/(oransj|orange)/],['yellow',/(gul|yellow|chartreuse|lime)/],
    ['gold',/(gull|gold)/],['copper',/(kobber|copper|bronse|brass)/],['dark',/(sort|svart|mørk|black|brown|brun|lilla|purple)/],
    ['natural',/(natur|ørret|tobis|sild|mort|abbor|småfisk|oliven)/],['contrast',/(kontrast|prikk|stripe|rød|rosa|oransj|sort|svart|uv)/],
    ['holographic',/(holograf|glitter|flash|perlemor|uv)/],['bright',/(blank|hvit|white|sølv|gul|lime|chartreuse)/]
  ];
  for(const [tag,rx] of rules) if(rx.test(value)) tags.add(tag);
  const result=[...tags];if(colorTagCache.size>3000)colorTagCache.clear();colorTagCache.set(value,result);colorTagCache.set(raw,result);return [...result];
}
function effectiveLureTags(item={}) {
  return new Set([...(item.tags||[]),...colorTagsFromText(`${item.color||''} ${item.name||''} ${item.bestConditions||''}`)]);
}
function estimatedWaterClarity({precipitation,wind,depthMeters,freshwater=false,waterClarity=null,measuredSecchiM=null,waveHeight=null}={}){
  const supplied=waterClarity&&typeof waterClarity==='object'?waterClarity:null;
  const secchi=optionalNumber(supplied?.secchiM??measuredSecchiM);
  const kind=['measured','manual','estimated'].includes(supplied?.kind)?supplied.kind:measuredSecchiM!=null?'measured':null;
  const validSecchi=kind==='measured'&&Number.isFinite(secchi)&&secchi>=0&&secchi<=80;
  const suppliedId=supplied&&['clear','normal','stained'].includes(supplied.id)?supplied.id:null;
  if(validSecchi||(suppliedId&&kind)){
    const id=validSecchi?(secchi<1?'stained':secchi>=3?'clear':'normal'):suppliedId;
    return {id,label:validSecchi?`Målt siktdyp ${secchi.toLocaleString('nb-NO')} m`:kind==='manual'?{clear:'Oppgitt klar sikt',normal:'Oppgitt normal sikt',stained:'Oppgitt redusert sikt'}[id]:{clear:'Kildebasert klar sikt',normal:'Kildebasert normal sikt',stained:'Kildebasert redusert sikt'}[id],kind,secchiM:validSecchi?secchi:null,source:supplied?.source|| (validSecchi?'Oppgitt siktdyp':'Oppgitt sikt'),time:supplied?.time||null,confidence:kind==='measured'?'høy':kind==='manual'?'middels':'lav',reason:validSecchi?'siktdyp påvirker kontrast og presentasjon; det er ikke en lysmåling':kind==='manual'?'brukeropplysning, ikke automatisk måling':'sikt fra eksplisitt datakilde'};
  }
  const rain=optionalNumber(precipitation),w=optionalNumber(wind),depth=optionalNumber(depthMeters);
  if(Number.isFinite(rain)&&rain>=3) return {id:'stained',label:'antatt farget',kind:'estimated',confidence:'lav',reason:'nedbør kan øke partikler og avrenning'};
  // REV79: bølger virvler opp bunnmateriale på grunt saltvann, og regn med bølger gir ekstra uklarhet. Lav sikkerhet, ingen måling.
  const wave=optionalNumber(waveHeight);
  if(!freshwater&&Number.isFinite(wave)&&Number.isFinite(depth)&&((wave>=.8&&depth<=6)||(wave>=.5&&depth<=3)||(wave>=.5&&Number.isFinite(rain)&&rain>=1.5)))return {id:'stained',label:'antatt redusert sikt (bølger)',kind:'estimated',confidence:'lav',reason:'bølger på grunt vann eller regn med bølger gir mer partikler'};
  if(freshwater&&Number.isFinite(w)&&w>=8&&Number.isFinite(depth)&&depth<=4) return {id:'stained',label:'antatt litt farget',kind:'estimated',confidence:'lav',reason:'vind over grunt vann kan redusere sikten'};
  if(Number.isFinite(rain)&&rain<=.1&&Number.isFinite(w)&&w<=4&&!(Number.isFinite(wave)&&wave>.4)) return {id:'clear',label:'antatt klart/normal sikt',kind:'estimated',confidence:'lav',reason:'lite nedbør og moderat vind'};
  return {id:'normal',label:'Ukjent sikt – nøytral fargeantakelse',kind:'unknown',confidence:'lav',reason:'ingen direkte siktmåling'};
}
function lureStrategyKey(item={},tags=new Set()){
  const cls=lureTypeClass(item,tags);
  const depthBand=(tags.has('deep')||tags.has('sinking'))?'deep':(tags.has('shallow')?'shallow':'mid');
  if(cls==='minnow'||cls==='spoon'||cls==='casting-metal') return `${cls}-${depthBand}`;
  return cls||item.lureType||item.family||item.id;
}

// REV43 strategy engine: location -> fish behaviour -> presentation -> ideal lure -> owned lure.
// Scores are absolute fit scores, not relative rankings. A top lure can therefore score 72/100
// when the box lacks a strong match instead of being promoted to a misleading 100/100.
function lureTypeClass(item={},tags=effectiveLureTags(item)){
  const type=String(item.lureType||'').toLowerCase();
  if(tags.has('fly')||/fly/.test(type)) return 'fly';
  if(tags.has('terminal')||/jig_head|jighead/.test(type)) return 'terminal';
  if(tags.has('softbait')||tags.has('shad')||/soft_shad|softbait|shad/.test(type)) return 'shad';
  if(/spinnerbait/.test(type)) return 'spinnerbait';
  if(/pike_specialist/.test(type)) return 'large-predator';
  if(tags.has('lipless')||/lipless|vibe/.test(type)) return 'vibration';
  if(tags.has('spinner')||/spinner/.test(type)) return 'spinner';
  if(tags.has('sea-metal')||/coast_metal/.test(type)) return 'casting-metal';
  if(tags.has('vibration')) return 'vibration';
  if(tags.has('minnow')||tags.has('wobbler')||/minnow|prey|rapala|duo/.test(type)) return 'minnow';
  if(tags.has('spoon')||/spoon|tas_dev/.test(type)) return 'spoon';
  if(tags.has('pike-specialist')) return 'large-predator';
  return 'other';
}
function lurePhysicalProfile(item={}){
  const tags=effectiveLureTags(item),has=t=>tags.has(t),typeClass=lureTypeClass(item,tags),colorTags=new Set(colorTagsFromText(item.color||'')),hasColor=t=>colorTags.has(t);
  let weightRaw=item.weightG,lengthRaw=item.lengthCm;const lureType=String(item.lureType||'').toLowerCase();
  const sizeEst=LURE_SIZE_ESTIMATES.get(item.id),isBlank=v=>v===null||v===undefined||v==='';
  let weightEstimated=false,lengthEstimated=false;
  if(sizeEst){
    if(isBlank(weightRaw)&&Number.isFinite(sizeEst.weightG)){weightRaw=sizeEst.weightG;weightEstimated=true;}
    if(isBlank(lengthRaw)&&Number.isFinite(sizeEst.lengthMm)){lengthRaw=sizeEst.lengthMm/10;lengthEstimated=true;}
  }
  const estimateTrust=!sizeEst?0:sizeEst.confidence==='middels'?.7:.4;
  const weight=(weightRaw===null||weightRaw===undefined||weightRaw==='')?null:Number(weightRaw);
  const length=(lengthRaw===null||lengthRaw===undefined||lengthRaw==='')?null:Number(lengthRaw);
  const hasWeight=Number.isFinite(weight)&&weight>0,hasLength=Number.isFinite(length)&&length>0;
  let size=hasLength?clamp(length/20,0.15,1):hasWeight?clamp(Math.sqrt(weight/70),0.15,1):0.45;
  if(!hasLength&&!hasWeight){
    if(/big_spinner/.test(lureType)) size=.86;
    else if(/big_minnow/.test(lureType)) size=.82;
    else if(/deep_minnow/.test(lureType)) size=.70;
    else if(/prey_cross|duo_flatfish/.test(lureType)) size=.62;
    else if(/coast_metal|coast_spinner/.test(lureType)) size=.58;
    else if(/rapala_minnow/.test(lureType)) size=.54;
    else if(/spoon_cross/.test(lureType)) size=.50;
    else if(/spoon_trout|tas_dev/.test(lureType)) size=.38;
    else if(/small_minnow|small_crank|lipless_vibe|small_spinner/.test(lureType)) size=.30;
    else if(typeClass==='shad') size=.45;
    else if(has('large')||has('pike-specialist')||/big_/.test(lureType)) size=.82;
    else if(has('compact')||/small_/.test(lureType)) size=.30;
    else if(typeClass==='casting-metal') size=.63;
    else if(typeClass==='spoon') size=.48;
    else if(typeClass==='spinner') size=.38;
    else if(typeClass==='minnow') size=.46;
  }
  // Visibility traits come primarily from the photographed lure's colour description, not
  // broad legacy tags. This prevents one lure from being simultaneously 'natural', 'dark',
  // 'bright' and 'low-light' just because an old tag list was generous.
  const natural=clamp((hasColor('natural')?.88:has('natural')?.56:.24)+(has('attractor')?-.12:0),0,1);
  const contrast=clamp((hasColor('contrast')?.82:.24)+(hasColor('dark')?.10:0),0,1);
  const flash=clamp((hasColor('silver')?.52:0)+(hasColor('holographic')?.34:0)+(hasColor('bright')?.18:0)+(hasColor('gold')?.10:0),0,1);
  const warm=clamp((hasColor('copper')?.40:0)+(hasColor('gold')?.28:0)+(hasColor('orange')?.28:0)+(hasColor('red')?.22:0)+(hasColor('yellow')?.14:0),0,1);
  // A dark stripe or a dark spot is not equivalent to a predominantly dark body.
  // Reviewed photo tones are qualitative evidence, not measured reflectance.
  const photoTone=item.photoReview?.revision>=60?item.photoReview.bodyTone:null;
  const observedDark={dark:.86,mixed:.48,'light-reflective':.22}[photoTone];
  const textDark=hasColor('dark')?.82:.10;
  const dark=Number.isFinite(observedDark)?clamp(observedDark*.75+textDark*.25,0,1):textDark;
  const castability=clamp((has('casting')?.72:.35)+(has('sea-metal')?.18:0)+(hasWeight?Math.min(.18,weight/200):0),0,1);
  // Diving and sinking describe the same depth tendency. Heavy coastal spinners still
  // fish deeper than light spinners, while keeping their own action and lure type.
  const depthTrait=Math.max(has('deep') ? .48 : 0,has('sinking') ? .42 : 0);
  const weightedBody=typeClass==='casting-metal'||lureType==='coast_spinner';
  const sink=typeClass==='shad'?.50:clamp(.25+depthTrait+(has('lipless')||weightedBody ? .18 : 0)-(has('shallow') ? .25 : 0),0,1);
  const vibration=typeClass==='shad'?.42:clamp((has('vibration')?.55:0)+(has('spinner')?.36:0)+(has('lipless')?.34:0)+(typeClass==='spoon'?.16:0)+.08,0,1);
  const pause=typeClass==='shad'?.85:clamp((has('pause')?.85:.32)+(typeClass==='minnow'?.08:0),0,1);
  const weedability=typeClass==='shad'?.48:clamp((has('vegetation')?.5:0)+(has('shallow')?.20:0)+(typeClass==='spinner'?.12:0),0,1);
  return {typeClass,size,weightG:hasWeight?weight:null,lengthCm:hasLength?length:null,weightEstimated:hasWeight&&weightEstimated,lengthEstimated:hasLength&&lengthEstimated,estimateTrust,natural,contrast,flash,warm,dark,castability,sink,vibration,pause,weedability,tags};
}
function scoreNear(value,target,tolerance=.28){return clamp(Math.round(100-Math.abs(Number(value)-Number(target))/Math.max(.01,tolerance)*55),5,100);}
function strategyTypeScore(typeClass,targets={}){const direct=optionalNumber(targets[typeClass]);if(Number.isFinite(direct))return clamp(Math.round(direct*100),10,100);return 28;}
function lakeSizeClass(areaKm2){if(!Number.isFinite(areaKm2))return 'unknown';return areaKm2<.08?'small':areaKm2<.8?'medium':'large';}
function deriveStrategyProfile({fishType,goal='numbers',hour,cloud,wind,windKnown=Number.isFinite(wind),cloudKnown=Number.isFinite(cloud),fishingMode='boat',temp,waterTemp,seaTemp,tempTrend,precipitation,waterClarity=null,measuredSecchiM=null,tideTrend3h,tideState,exposed,sheltered,depthMeters,lowLight,lightProfile,conservativeShallow=false,habitat={},waveHeight,currentVelocity,windDirection,waveDirection,currentDirection,localConditions={},waterTempSource=null,weatherObserved=true,structureLabel='',shorelineShape='',coastQuality=.5,waterName='',lakeAreaKm2=null,referenceChoice=null}){
  const freshwater=isFreshwaterFish(fishType),structure=String(structureLabel||'').toLocaleLowerCase('no-NO'),shore=String(shorelineShape||'').toLocaleLowerCase('no-NO');
  const shallow=Number.isFinite(depthMeters)&&depthMeters<=3.5,deep=Number.isFinite(depthMeters)&&depthMeters>=8;
  const edge=/dybdekant|dypkant|marbakke|renne|grop|bratt kant/.test(structure),ridge=/grunn[et]|rygg|odde|platå/.test(structure)||/odde|utstikk/.test(shore),bay=/bukt|innsving|vik/.test(shore),vegetation=/vegetasjon|siv|tang|ålegras|tare/.test(structure)||Boolean(habitat.eelgrass||habitat.kelp);
  const actualWaterTemp=freshwater?optionalNumber(waterTemp):optionalNumber(waterTemp)??optionalNumber(seaTemp);
  const clarity=estimatedWaterClarity({precipitation,wind:windKnown?wind:null,depthMeters,freshwater,waterClarity,measuredSecchiM,waveHeight});
  const lightMode=lightProfile?.mode||(lowLight?'night':cloudKnown&&cloud>=70?'overcast':'day');
  const dark=Boolean(lowLight)||(cloudKnown&&cloud>=72),bright=!lowLight&&cloudKnown&&cloud<30;
  const habitatClass=vegetation&&shallow?'vegetation':edge?'edge':vegetation?'vegetation':deep?'deep':ridge?'point':bay?'bay':shallow?'shallow':'shore';
  let seaPlan=null,targetTypes={},targetSize=.48,targetDepth=.45,targetVibration=.40,targetCast=windKnown?clamp(.30+wind/14+(exposed?.20:0),.2,1):.5,targetPause=.45;
  if(fishType==='orret'){
    // Trout deliberately changes tackle strategy with microhabitat and activity.
    // Cold/low-activity fish favour pause-friendly minnow/spoon profiles; active fish
    // on points/shallows can favour spinner/vibration. No random rotation is used.
    const cold=Number.isFinite(actualWaterTemp)&&actualWaterTemp<=7,activeWarm=Number.isFinite(actualWaterTemp)&&actualWaterTemp>=11;
    if(habitatClass==='edge'||habitatClass==='deep') targetTypes={minnow:.99,spoon:.94,vibration:.64,spinner:.50,'large-predator':.34};
    else if(habitatClass==='vegetation') targetTypes={minnow:cold?.98:.84,spinner:activeWarm?1:.91,spoon:.68,vibration:.75,'large-predator':.30};
    else if(habitatClass==='bay') targetTypes={minnow:cold?.99:.90,spinner:activeWarm?.96:.82,vibration:.79,spoon:.88,'large-predator':.30};
    else if(habitatClass==='point'||habitatClass==='shallow') targetTypes={spinner:activeWarm?1:.86,spoon:cold?.94:1,minnow:cold?.97:.76,vibration:.72,'large-predator':.30};
    else targetTypes={spoon:.94,minnow:.92,spinner:activeWarm?.91:.82,vibration:.72,'large-predator':.30};
    const lakeClass=lakeSizeClass(lakeAreaKm2);
    targetSize=goal==='big'?(edge||deep?.70:lakeClass==='large'?.63:.53):(lakeClass==='small'?.32:edge||deep?.46:.40);
    targetDepth=(edge||deep)?0.74:vegetation?0.12:(shallow||ridge?0.22:bay?0.30:0.42);
    targetVibration=activeWarm?0.60:cold?0.28:0.45;targetPause=cold?0.82:actualWaterTemp>=15?0.30:0.50;
  }else if(fishType==='abbor'){
    const cold=actualWaterTemp!==null&&actualWaterTemp<=8,warm=actualWaterTemp!==null&&actualWaterTemp>=13,stained=clarity.id==='stained';
    if(habitatClass==='edge'||habitatClass==='deep'){
      targetTypes=cold?{shad:1,minnow:.87,spoon:.81,vibration:.64,spinner:.48}:{shad:.96,vibration:warm?1:.88,minnow:.82,spoon:.70,spinner:.64};
      targetDepth=deep?.85:.68;
    }else if(habitatClass==='vegetation'){
      targetTypes=cold?{shad:1,minnow:.88,spinner:.72,vibration:.58,spoon:.56}:{spinner:1,shad:.96,minnow:.82,vibration:.78,spoon:.62};
      targetDepth=.20;
    }else{
      targetTypes=cold?{minnow:1,shad:.94,spoon:.82,spinner:.66,vibration:.62}:stained?{spinner:1,vibration:.98,shad:.87,minnow:.77,spoon:.70}:{spinner:warm?1:.93,minnow:.93,shad:.88,vibration:.86,spoon:.78};
      targetDepth=shallow||ridge?.23:.42;
    }
    targetTypes['large-predator']=goal==='big'?.50:.24;
    targetSize=goal==='big'?.56:cold?.34:.40;
    targetVibration=cold?.33:stained?.88:warm?.76:.56;targetPause=cold?.86:warm?.32:.53;
  }else if(fishType==='gjedde'){
    const cold=actualWaterTemp!==null&&actualWaterTemp<=7,warm=actualWaterTemp!==null&&actualWaterTemp>=13,stained=clarity.id==='stained';
    if(habitatClass==='vegetation'){
      targetTypes=cold?{shad:1,minnow:.95,spinnerbait:.80,spoon:.76,spinner:.58,vibration:.45}:{spinnerbait:1,spinner:.97,shad:.92,minnow:.80,spoon:.76,vibration:.63};
      targetDepth=.18;
    }else if(habitatClass==='edge'||habitatClass==='deep'){
      targetTypes=cold?{shad:1,spoon:.96,minnow:.89,spinnerbait:.62,spinner:.51,vibration:.48}:stained?{spinnerbait:.98,spinner:.95,shad:1,spoon:.88,minnow:.80,vibration:.79}:{shad:.96,minnow:.97,spoon:1,spinner:.81,spinnerbait:.82,vibration:.74};
      targetDepth=deep?.86:depthMeters<=5?.62:.75;
    }else{
      targetTypes=cold?{minnow:1,shad:.94,spoon:.86,spinnerbait:.63,spinner:.57,vibration:.48}:stained?{spinnerbait:1,spinner:.98,shad:.90,spoon:.85,minnow:.78,vibration:.76}:{minnow:1,spoon:.95,shad:.92,spinner:.88,spinnerbait:.85,vibration:.65};
      targetDepth=shallow||ridge?.22:.38;
    }
    targetTypes['large-predator']=goal==='big'?.92:.79;
    targetSize=goal==='big'?.92:cold?.61:.70;
    targetVibration=cold?.28:stained?.86:warm?.70:.48;targetPause=cold?.88:warm?.38:.55;
  }else if(fishType==='sjoorret'){
    ({seaPlan,targetTypes,targetSize,targetDepth,targetVibration,targetCast,targetPause}=seaTroutV51.seaTroutStrategy({goal,lightMode,actualWaterTemp,wind,cloud,windKnown,cloudKnown,fishingMode,depthMeters,conservativeShallow,habitatClass,vegetation,exposed,waveHeight,currentVelocity,clarity,waterTempSource,weatherObserved,habitat,lightProfile,localConditions,windDirection,waveDirection,currentDirection,tideTrend3h}));
  }else if(fishType==='makrell'){
    targetTypes={'casting-metal':1,spoon:.90,minnow:.62,vibration:.52};targetSize=.67;targetDepth=deep?0.72:0.46;targetVibration=.50;targetPause=.28;
  }else{
    targetTypes={'casting-metal':1,spoon:.88,minnow:.68,'large-predator':.55};targetSize=.72;targetDepth=deep?0.78:0.58;targetVibration=.48;targetPause=.40;
  }
  const visibility=seaPlan?seaTroutV51.seaTroutVisibility(seaPlan.colorMode):clarity.id==='stained'?{natural:.35,contrast:.90,flash:.62,warm:.78,dark:.66}:dark?{natural:.52,contrast:.82,flash:.45,warm:.68,dark:.78}:bright?{natural:.90,contrast:.35,flash:.70,warm:.26,dark:.22}:{natural:.76,contrast:.58,flash:.62,warm:.42,dark:.42};
  const activityBase=(Number.isFinite(actualWaterTemp)?(fishType==='sjoorret'?rangeSuitability(actualWaterTemp,7,14,1,23):fishType==='orret'?rangeSuitability(actualWaterTemp,6,15,1,22):fishType==='abbor'?rangeSuitability(actualWaterTemp,12,23,4,29):fishType==='gjedde'?rangeSuitability(actualWaterTemp,7,19,1,27):80):70);
  const lightActivity=seaPlan?(seaPlan.cold?(lightMode==='night'?48:88):seaPlan.warm?(lightMode==='night'||lightMode==='twilight'?93:55):lightMode==='night'?83:78):(lowLight?92:cloud>=65?82:68);
  const activity=clamp(Math.round((activityBase??70)*.55+lightActivity*.25+(wind>=1&&wind<=7?86:wind>10?52:72)*.20),20,100);
  const targetDepthText=seaPlan?`${seaPlan.depthBand.minM.toLocaleString('nb-NO')}–${seaPlan.depthBand.maxM.toLocaleString('nb-NO')} m under overflaten (anbefalt søkebånd)` :fishType==='orret'?(targetDepth>.62?'1–3 m, særlig langs kant/renne':targetDepth<.3?'0,2–1,2 m langs grunt land/odde':'0,5–2 m, søk trinnvis'):fishType==='gjedde'?(targetDepth>.55?'langs dypkant, men over bunnen':'0,5–2 m over vegetasjon/strandkant'):fishType==='abbor'?(targetDepth>.55?'0,5–1,5 m over bunn langs kant':'grunt til midtvann rundt struktur'):targetDepth>.6?'midtre/nedre vannlag langs kant':'øvre/midtre vannlag';
  let presentation=seaPlan?seaPlan.presentation:targetPause>.65?'Rolig til moderat fart med tydelige stopp og kontrollert synk.':targetVibration>.72?'Søk aktivt med tydelig vibrasjon; senk farten og legg inn korte stopp ved kontakt.':'Jevn moderat fart med korte fartsendringer og stopp.';
  const confidenceParts=[{ok:Number.isFinite(depthMeters),w:24},{ok:Boolean(structureLabel)&&!/ikke|ingen|ukjent/i.test(structureLabel),w:20},{ok:Number.isFinite(actualWaterTemp),w:13},{ok:clarity.confidence!=='lav',w:8},{ok:windKnown&&Number.isFinite(wind),w:12},{ok:cloudKnown&&Number.isFinite(cloud),w:8},{ok:Boolean(waterName),w:7},{ok:Number.isFinite(coastQuality),w:8}];
  const known=confidenceParts.reduce((a,p)=>a+(p.ok?p.w:0),0),total=confidenceParts.reduce((a,p)=>a+p.w,0),confidence=clamp(Math.round(38+known/total*62),38,100);
  const typeNames={minnow:'minnow/wobbler',spoon:'skjesluk',spinner:'spinner',spinnerbait:'spinnerbait',shad:'myk shad / softbait',vibration:'vibrasjonsagn','casting-metal':'langtkastende metallsluk','large-predator':'større predatoragn',fly:'flue'};
  const rankedTypes=Object.entries(targetTypes).sort((a,b)=>b[1]-a[1]);const primaryType=rankedTypes[0]?.[0]||'spoon';
  const sizeText=targetSize>=.8?'stor profil':targetSize>=.6?'middels–stor profil':targetSize<=.36?'liten profil':'liten–middels profil';
  const color=seaPlan?seaTroutV51.colors[seaPlan.colorMode]:visibility.natural>=.8?'Naturtro sølv/grønn/blå eller dempet byttefisk':visibility.warm>=.7?'Kobber/gull/oransje med tydelig kontrast':visibility.dark>=.7?'Mørk silhuett med moderat flash':'Balansert naturtro profil med moderat kontrast';
  const preferredTags=rankedTypes.slice(0,3).map(([k])=>k==='casting-metal'?'sea-metal':k==='vibration'?'vibration':k==='large-predator'?'large':k).concat(targetDepth>.6?['sinking','deep']:['shallow'],targetPause>.65?['pause']:[]);
  const colorTags=visibility.natural>=.8?['natural','silver','green','blue']:visibility.warm>=.7?['copper','gold','orange','contrast']:visibility.dark>=.7?['dark','contrast','copper']:['natural','contrast','silver'];
  const contextBits=[waterName||null,habitatClass==='edge'?'dybdekant/renne':habitatClass==='point'?'odde/utstikk':habitatClass==='bay'?'bukt/innsving':habitatClass==='vegetation'?'vegetasjon':habitatClass==='shallow'?'grunt område':habitatClass==='deep'?'dypere område':'vannkant',Number.isFinite(depthMeters)?`${depthMeters.toFixed(1).replace('.',',')} m`:null,seaPlan?(seaPlan.light?.label||lightMode):lowLight?'lavt lys':bright?'klart lys':'dempet lys',clarity.label,Number.isFinite(actualWaterTemp)?`${actualWaterTemp.toFixed(1).replace('.',',')} °C vann`:null].filter(Boolean);
  const sources=seaPlan?seaTroutV51.seaTroutSources(seaPlan):[];const guidance=SOURCE_BACKED_LURE_DATA.guidanceSources?.[fishType];if(guidance)sources.push({label:guidance.label,url:guidance.url,kind:guidance.kind});if(referenceChoice?.sourceLabel)sources.push({label:referenceChoice.sourceLabel,url:referenceChoice.sourceUrl,kind:'Produsentdata / modellreferanse'});
  return {engine:seaPlan?'REV67 contextual conditions':'REV43 strategy-first',seaPlan,fishingMode,lightMode,lightProfile:lightProfile||null,habitatClass,activity,targetTypes,targetSize,targetDepth,targetVibration,targetCast,targetPause,visibility,clarity,confidence,waterTemp:actualWaterTemp,type:`${typeNames[primaryType]||primaryType} · ${sizeText}`,size:sizeText,color,targetDepthText,presentation,preferredTags:[...new Set(preferredTags)],colorTags:[...new Set(colorTags)],whyNow:`Strategien er laget fra ${contextBits.join(', ')}. Slukboksen vurderes først etter denne analysen.`,basis:'Sted/habitat → fiskens aktivitet og sannsynlige fiskedybde → presentasjon → idealagn → match mot dine egne sluker. Poeng er absolutt match, ikke fangstsannsynlighet.',sources,referenceModel:referenceChoice?{id:referenceChoice.id,name:referenceChoice.name,family:referenceChoice.family,variant:referenceChoice.variant,image:referenceChoice.image,sourceLabel:referenceChoice.sourceLabel,sourceUrl:referenceChoice.sourceUrl}:null,site:{waterName,shorelineShape,structureLabel,lakeAreaKm2,coastQuality,exposed,sheltered}};
}
function deriveIdealLureProfile(input){return deriveStrategyProfile(input);}
function seaTroutPhotoTraits(item,t){
  const shape=item.photoReview?.bodyShape||'',kind=item.lureType||'';
  // Different photo forms should not all inherit one spoon-family action. These are
  // uncertain relative presentation traits, not weights, sink rates or measured dimensions.
  const formTraits={
    'slender-spoon':{sink:.40,castability:.76,vibration:.34,pause:.71,size:.49},
    'broad-or-compact-spoon':{sink:.20,castability:.49,vibration:.34,pause:.83,size:.39},
    'slender-metal':{sink:.56,castability:.88,vibration:.27,pause:.55,size:.55},
    'large-lip-minnow':{sink:.77,castability:.57,vibration:.48,pause:.65},
    'fish-shaped':{sink:.24,castability:.55,vibration:.31,pause:.80},
    'spinner':{sink:kind==='coast_spinner'?.46:.24,castability:kind==='coast_spinner'?.76:.44,vibration:.84,pause:.29},
    'lipless':{sink:.65,castability:.73,vibration:.88,pause:.46},
    'winged-inline':{sink:.38,castability:.78,vibration:.52,pause:.74}
  };
  const f=formTraits[shape];if(!f)return t;
  const blend=(k,w)=>Number.isFinite(f[k])?t[k]*(1-w)+f[k]*w:t[k];
  const color=item.color||'',isNatural=/(sølv|grønn|blå|oliven|natur|sild|tobis)/i.test(color),warmMark=/(rød|rosa|oransje|gul)/i.test(color);
  const natural=clamp((isNatural?.72:.24)+(warmMark?-.16:0)+(t.flash*.08),0,1);
  // A known mass remains evidence after the qualitative photo-shape blend.
  // These are relative tendencies only: no sinking speed is inferred from mass.
  const massBias=Number.isFinite(t.weightG)?clamp((t.weightG-14)/30,-.3,.8):0;
  const massAffectsDepth=['spoon','casting-metal','spinner'].includes(t.typeClass);
  return {...t,sink:clamp(blend('sink',.78)+(massAffectsDepth?massBias*.16:0),0,1),castability:clamp(blend('castability',.68)+massBias*.12,0,1),vibration:blend('vibration',.75),pause:blend('pause',.70),size:t.weightG||t.lengthCm?t.size:blend('size',.70),natural};
}
function lureComponentScores(item,strategy,fishType,goal='numbers'){
  const raw=lurePhysicalProfile(item),t=fishType==='sjoorret'?seaTroutPhotoTraits(item,raw):raw,prior=clamp(optionalNumber(item.speciesPrior?.[fishType])??.35,0,1),hab=strategy.habitatClass;
  const species=clamp(Math.round(35+prior*65),0,100);
  const typeClass=t.typeClass; // A pike-specialist spinner remains a spinner; a wobbler remains a wobbler.
  const type=strategyTypeScore(typeClass,strategy.targetTypes);
  let size=scoreNear(t.size,strategy.targetSize,.34),weight=65;
  if(fishType==='sjoorret'&&strategy.seaPlan){const [lo,hi]=strategy.seaPlan.weightRange;weight=Number.isFinite(t.weightG)?rangeSuitability(t.weightG,lo,hi,Math.max(1,lo*.35),hi*2):65;}
  const adaptive=fishType==='gjedde'||fishType==='abbor'||fishType==='sjoorret';
  // Soft plastics can change working depth with the rig; the head weight is not measured.
  const workingSink=t.typeClass==='shad'?clamp(strategy.targetDepth,.20,.80):t.sink;
  let depth=scoreNear(workingSink,strategy.targetDepth,.30)-(t.typeClass==='shad'?9:0);
  if(fishType==='sjoorret'&&strategy.seaPlan){const plan=strategy.seaPlan;if(!plan.depthKnown)depth=Math.min(depth,72);else if(plan.depthBand.maxM<=.6&&workingSink>.30)depth=Math.min(depth,Math.round(90-workingSink*65));}
  const v=strategy.visibility||{};let color=weightedAverage([{score:scoreNear(t.natural,v.natural,.5),weight:3},{score:scoreNear(t.contrast,v.contrast,.5),weight:2},{score:scoreNear(t.flash,v.flash,.5),weight:2},{score:scoreNear(t.warm,v.warm,.5),weight:1.5},{score:scoreNear(t.dark,v.dark,.5),weight:1.5}] )||55;
  if(fishType==='sjoorret'&&strategy.seaPlan)color=seaTroutV51.seaTroutColorFit(item,t,strategy,colorTagsFromText);
  let habitat=58;if(hab==='edge'||hab==='deep')habitat=weightedAverage([{score:scoreNear(t.sink,.75,.45),weight:4},{score:scoreNear(t.castability,.65,.5),weight:2},{score:Math.max(type,45),weight:4}])||58;else if(hab==='vegetation')habitat=weightedAverage([{score:scoreNear(t.weedability,.72,.6),weight:4},{score:scoreNear(t.sink,.28,.45),weight:3},{score:Math.max(type,45),weight:3}])||58;else if(hab==='point'||hab==='shallow')habitat=weightedAverage([{score:scoreNear(t.sink,.28,.45),weight:4},{score:scoreNear(t.castability,.58,.55),weight:2},{score:Math.max(type,45),weight:4}])||58;else if(hab==='bay')habitat=weightedAverage([{score:scoreNear(t.vibration,.52,.55),weight:3},{score:scoreNear(t.sink,.28,.45),weight:3},{score:Math.max(type,45),weight:4}])||58;
  if(adaptive){habitat=weightedAverage([{score:scoreNear(workingSink,strategy.targetDepth,.36),weight:5},{score:hab==='vegetation'?scoreNear(t.weedability,.65,.55):scoreNear(t.pause,strategy.targetPause,.55),weight:3},{score:type,weight:2}])||58;}
  // Sea trout: the habitat component previously repeated depth/pause/type, so the
  // structure at a zone (edge, point, bay, vegetation) never changed the lure. Each
  // structure now asks for its own relative presentation traits. These are explicit
  // product heuristics from the cited sea-trout guidance (edges: reach and controlled
  // sink; points: current-swept, long casts and movement; bays/vegetation: slow, high,
  // snag-safe), not measured effect sizes.
  if(fishType==='sjoorret'&&strategy.seaPlan){
    const td=strategy.targetDepth,near=(trait,target,tol,w)=>({score:scoreNear(trait,target,tol),weight:w});
    const rows={
      edge:[near(t.castability,.72,.40,3),near(workingSink,clamp(td+.12,0,1),.36,3),near(t.pause,strategy.targetPause,.55,1)],
      deep:[near(t.castability,.76,.40,3),near(workingSink,clamp(td+.15,0,1),.36,3),near(t.vibration,strategy.targetVibration,.55,1)],
      point:[near(t.castability,.72,.40,2),near(t.vibration,clamp(strategy.targetVibration+.12,0,1),.45,2),near(workingSink,clamp(td-.05,0,1),.36,2)],
      bay:[near(t.pause,clamp(strategy.targetPause+.08,0,1),.45,3),near(workingSink,clamp(td-.06,0,1),.36,2),near(t.vibration,clamp(strategy.targetVibration-.06,0,1),.45,1)],
      vegetation:[near(t.weedability,.65,.55,3),near(workingSink,clamp(td-.08,0,1),.36,3)],
      shallow:[near(workingSink,clamp(td-.05,0,1),.36,3),near(t.pause,strategy.targetPause,.45,2)]
    }[hab];
    if(rows)habitat=weightedAverage(rows)||habitat;
  }
  const tempSeason=weightedAverage([{score:scoreNear(t.pause,strategy.targetPause,.55),weight:5},{score:scoreNear(t.vibration,strategy.targetVibration,.6),weight:3},{score:type,weight:2}])||60;
  const windWater=fishType==='sjoorret'?scoreNear(t.castability,strategy.targetCast,.40):weightedAverage([{score:scoreNear(t.castability,strategy.targetCast,.40),weight:8},{score:color,weight:2}])||60;
  const timeLight=color;
  if(goal==='big'&&t.size<.45) size=Math.min(size,strategy.targetSize>=.65?30:40);
  if(goal!=='big'&&strategy.targetSize<.45&&t.size>.78) size=Math.min(size,42);
  return {species,type,size,weight,depth,color,habitat,tempSeason,windWater,timeLight,traits:t};
}
function absoluteLureMatch(item,strategy,fishType,goal='numbers'){
  const c=lureComponentScores(item,strategy,fishType,goal),weights=fishType==='sjoorret'?{species:3,habitat:9,depth:19,type:16,size:8,weight:10,color:12,tempSeason:13,windWater:10,timeLight:0}:['abbor','gjedde'].includes(fishType)?{species:8,habitat:12,depth:17,type:20,size:10,color:13,tempSeason:14,windWater:4,timeLight:2}:{species:15,habitat:15,depth:15,type:15,size:10,color:10,tempSeason:8,windWater:7,timeLight:5};
  const labels={species:'art/bytteprofil',habitat:'habitat',depth:'arbeidsdybde',type:'agntype',size:'størrelse',weight:'agnvekt',color:'lys/sikt',tempSeason:'temperatur/presentasjon',windWater:'vind/kast',timeLight:'tidspunkt/lys'};
  // REV68: an unknown catalogue mass is missing evidence, not a poor fit. Only 5 of
  // ~120 sea-trout photos have a stamped/measured weight; scoring the rest as a flat
  // 65 plus a lure-specific penalty made those few lures universal winners in every
  // condition. Unknown mass is therefore scored neutrally as the lure's own weighted
  // mean of the evaluated components (equivalent to excluding the factor and
  // renormalising). Known mass can still raise or lower the fit relative to that mean.
  const lureDataGaps=[];
  if(weights.weight>0&&!Number.isFinite(c.traits.weightG)){
    const others=Object.entries(weights).filter(([key,w])=>key!=='weight'&&w>0);
    c.weight=others.reduce((sum,[key,w])=>sum+c[key]*w,0)/others.reduce((sum,[,w])=>sum+w,0);
    lureDataGaps.push('weight');
  }
  if(weights.weight>0&&c.traits.weightEstimated){
    // Estimert vekt teller mindre: bland mot lurens egen nøytrale snittscore etter sikkerhetsgrad.
    const others=Object.entries(weights).filter(([key,w])=>key!=='weight'&&w>0);
    const neutral=others.reduce((sum,[key,w])=>sum+c[key]*w,0)/others.reduce((sum,[,w])=>sum+w,0);
    c.weight=c.weight*c.traits.estimateTrust+neutral*(1-c.traits.estimateTrust);
    lureDataGaps.push('weight-estimated');
  }
  const scoreBreakdown=Object.entries(weights).filter(([,weight])=>weight>0).map(([key,weight])=>({key,label:key==='weight'&&lureDataGaps.includes('weight')?'agnvekt ukjent (nøytral)':key==='weight'&&c.traits.weightEstimated?'agnvekt (ESTIMAT)':labels[key],score:Math.round(c[key]),weight,contribution:Number((c[key]*weight/100).toFixed(2))}));
  const exactRaw=Object.entries(weights).reduce((sum,[key,weight])=>sum+(weight>0?c[key]*weight/100:0),0);
  const rawMatchScore=Math.round(scoreBreakdown.reduce((sum,row)=>sum+row.contribution,0));
  // Condition-data uncertainty is identical for every candidate and lowers the
  // displayed score. Missing catalogue data for one lure is reported separately in
  // lureDataGaps so it cannot reorder the box independent of the conditions.
  let uncertaintyPenalty=0;
  if(fishType==='sjoorret'&&strategy.seaPlan){const plan=strategy.seaPlan;uncertaintyPenalty=(plan.depthKnown?0:8)+(plan.waterTempKnown?0:6)+(plan.windKnown?0:3)+(plan.cloudKnown?0:2);}
  const score=clamp(rawMatchScore-uncertaintyPenalty,0,100);
  const exactScore=Number(clamp(exactRaw-uncertaintyPenalty,0,100).toFixed(4));
  // Explain the contributions that actually drive the weighted score, rather
  // than putting a small 100/100 colour score first regardless of its weight.
  const reasons=[...scoreBreakdown].sort((a,b)=>b.contribution-a.contribution||b.weight-a.weight).slice(0,4).map(x=>`${x.label} ${x.score}/100`);
  return {score,exactScore,rawMatchScore,uncertaintyPenalty,lureDataGaps,scoreBreakdown,components:Object.fromEntries(Object.keys(weights).map(k=>[k,Math.round(c[k])])),traits:c.traits,reasons};
}
function alternativeTacticLabel(profile,strategy,bestProfile){
  if(profile.typeClass!==bestProfile.typeClass&&profile.natural>=.65)return 'Mer naturlig / annen agntype';
  if(profile.contrast+profile.flash>bestProfile.contrast+bestProfile.flash+.25)return 'Mer synlig';
  if(profile.sink>bestProfile.sink+.22)return 'Fisk dypere';
  if(profile.sink<bestProfile.sink-.22)return 'Fisk grunnere';
  if(profile.vibration>bestProfile.vibration+.25)return 'Mer vibrasjon';
  return 'Alternativ taktikk';
}
function lureTacticKey(row){
  const p=row.traits||{},base=row.strategyKey||p.typeClass||'other';
  const visual=p.natural>=.68?'natural':(p.contrast+p.flash)>=1.15?'visible':p.warm>=.62?'warm':p.dark>=.68?'dark':'balanced';
  const action=p.vibration>=.72?'vibe':p.pause>=.68?'pause':p.sink>=.68?'deep':'steady';
  return `${base}|${visual}|${action}`;
}
function seaTroutColourGroup(item,t){
  const c=String(item.color||'').toLowerCase();
  if(t.dark>=.66&&!/sølv|holograf/.test(c))return 'dark';
  if(/rosa|hvit|perlemor/.test(c)&&!/gull|kobber/.test(c))return 'light-contrast';
  if(/rød|oransje|kobber|gul|gull/.test(c)&&t.warm>=.42)return 'warm';
  if(/blå|grønn|oliven|sølv|holograf/.test(c))return 'natural-metal';
  return t.dark>.58?'dark':'mixed';
}
function chooseDiverseSeaTrout(ranked,strategy){
  const best=ranked[0],picked=[best],used=new Set([best.item.id]);
  const mode=strategy.seaPlan||{},family=r=>r.traits.typeClass,shape=r=>r.item.photoReview?.bodyShape||family(r),group=r=>r.item.visualGroup||r.item.id;
  // REV73: fargegruppen (regex) beregnes én gang per rad, ikke for hver sammenligning i sorteringen.
  const colorCache=new Map(),color=r=>{let v=colorCache.get(r);if(v===undefined){v=seaTroutColourGroup(r.item,r.traits);colorCache.set(r,v);}return v;};
  const limit=mode.depthBand?.maxM<=.6?.36:mode.nearSurface?.55:.85;
  while(picked.length<10){
    const possible=ranked.filter(r=>!used.has(r.item.id)&&!picked.some(q=>group(q)===group(r))&&r.score>=Math.max(45,best.score-23)&&(!mode.nearSurface||r.traits.sink<=limit||r.traits.typeClass==='shad'));
    if(!possible.length)break;
    const merit=r=>r.score+(!picked.some(q=>family(q)===family(r))?11:0)+(!picked.some(q=>shape(q)===shape(r))?8:0)+(!picked.some(q=>color(q)===color(r))?8:0)-picked.filter(q=>family(q)===family(r)).length*4-picked.filter(q=>color(q)===color(r)).length*3;
    // Samme rangering som før, men merit regnes én gang per kandidat i hver runde.
    const meritOf=new Map(possible.map(r=>[r,merit(r)]));
    possible.sort((a,b)=>meritOf.get(b)-meritOf.get(a)||b.score-a.score||a.item.id.localeCompare(b.item.id));const row=possible[0];picked.push(row);used.add(row.item.id);
  }
  // Keep the meaningful diversity pass, then fill vacant places with the
  // strongest remaining distinct, eligible photos. Prefer the working-depth
  // constraint before showing a clearly flagged, less suitable reserve.
  for(const depthCompatible of [true,false]){
    for(const row of ranked){
      if(picked.length>=10)break;
      if(used.has(row.item.id)||picked.some(q=>group(q)===group(row)))continue;
      if(depthCompatible&&mode.nearSurface&&row.traits.sink>limit&&row.traits.typeClass!=='shad')continue;
      picked.push({...row,reserve:true});used.add(row.item.id);
    }
  }
  return picked;
}
function eligiblePhotographedLures(fishType){
  const requiredWaterType=isFreshwaterFish(fishType)?'freshwater':'saltwater';
  return lureCatalog.filter(item=>lureIsVerifiedForSpecies(item,fishType)&&item.waterTypes.includes(requiredWaterType)&&lureTypeClass(item)!=='terminal'&&!(fishType==='sjoorret'&&lureTypeClass(item)==='fly'));
}
function rankPhotographedLures(eligible,strategy,fishType,goal='numbers'){
  return eligible.map(item=>{const match=absoluteLureMatch(item,strategy,fishType,goal);const strategyKey=lureStrategyKey(item,match.traits.tags);const row={item,...match,strategyKey};row.tacticKey=lureTacticKey(row);return row;}).sort((a,b)=>b.exactScore-a.exactScore||b.score-a.score||b.components.habitat-a.components.habitat||a.item.id.localeCompare(b.item.id));
}
function selectPhotographedLures({ fishType='sjoorret', goal='numbers', hour, cloud, wind, temp, waterTemp, seaTemp, precipitation, tideTrend3h, exposure, coastQuality, depthMeters, conservativeShallow, exposed, sheltered, lowLight: lowLightOverride, lat, lon, structureLabel='', shorelineShape='', waterName='', lakeAreaKm2=null, idealProfile=null }) {
  const freshwater=isFreshwaterFish(fishType),requiredWaterType=freshwater?'freshwater':'saltwater';
  const eligible=eligiblePhotographedLures(fishType);
  if(!eligible.length) throw new Error(`Ingen fotograferte sluker er klassifisert for ${fishType} i ${requiredWaterType}`);
  const lowLight=typeof lowLightOverride==='boolean'?lowLightOverride:(hour<=8||hour>=19);
  const strategy=idealProfile?.engine?idealProfile:deriveStrategyProfile({fishType,goal,hour,cloud,wind,temp,waterTemp,seaTemp,precipitation,tideTrend3h,exposed,sheltered,depthMeters,lowLight,structureLabel,shorelineShape,coastQuality,waterName,lakeAreaKm2});
  const ranked=rankPhotographedLures(eligible,strategy,fishType,goal);
  const best=ranked[0];
  let picked;
  if(fishType==='sjoorret'&&strategy.seaPlan)picked=chooseDiverseSeaTrout(ranked,strategy);
  else {
  picked=[best];const used=new Set([best.item.id]),usedTactics=new Set([best.tacticKey]);
  if(['gjedde','abbor'].includes(fishType)){
    const classes=new Set([best.traits.typeClass]);
    for(const row of ranked){if(row.score<Math.max(58,best.score-18)||classes.has(row.traits.typeClass))continue;picked.push(row);used.add(row.item.id);usedTactics.add(row.tacticKey);classes.add(row.traits.typeClass);if(picked.length>=4)break;}
  }
  // 1) Prefer distinct, still well-scoring tactical profiles: depth/action/visibility can
  // legitimately produce a different backup even within the same lure family.
  for(const row of ranked){if(picked.length>=7)break;if(used.has(row.item.id)||row.score<best.score-19||usedTactics.has(row.tacticKey))continue;picked.push(row);used.add(row.item.id);usedTactics.add(row.tacticKey);if(picked.length>=7)break;}
  // 2) Fill with strongest remaining absolute matches. Never rotate randomly.
  for(const row of ranked){if(used.has(row.item.id)||row.score<Math.max(58,best.score-28))continue;picked.push(row);used.add(row.item.id);if(picked.length>=10)break;}
  }
  // Apply the same distinct-photo rule to the other species, keeping their
  // existing tactical choices. Do not manufacture candidates if fewer exist.
  if(fishType!=='sjoorret'||!strategy.seaPlan){
    const unique=[],groups=new Set();
    for(const row of [...picked,...ranked]){
      const group=row.item.visualGroup||row.item.id;
      if(groups.has(group))continue;
      groups.add(group);unique.push(picked.some(q=>q.item.id===row.item.id)?row:{...row,reserve:true});
      if(unique.length>=10)break;
    }
    picked=unique;
  }
  // Display selected diverse choices in absolute condition-score order. Stable
  // tie-breaking keeps the best-scoring primary exactly as originally ranked.
  const position=new Map(ranked.map((row,index)=>[row.item.id,index]));
  picked.sort((a,b)=>position.get(a.item.id)-position.get(b.item.id));
  const bestProfile=best.traits;
  const choices=picked.map((row,index)=>({
    ...row.item,rank:index+1,reserve:Boolean(row.reserve),matchScore:clamp(row.score,0,100),conditionScore:row.score,rawMatchScore:row.rawMatchScore,uncertaintyPenalty:row.uncertaintyPenalty,scoreBreakdown:row.scoreBreakdown,matchReasons:row.reasons,componentScores:row.components,strategy:index===0?'Beste totalmatch':fishType==='sjoorret'&&row.traits.typeClass!==bestProfile.typeClass?'Annen agntype':fishType==='sjoorret'&&seaTroutColourGroup(row.item,row.traits)!==seaTroutColourGroup(best.item,bestProfile)?'Annen fargeprofil':alternativeTacticLabel(row.traits,strategy,bestProfile),strategyKey:row.strategyKey,matchQuality:row.score>=86?'Svært god':row.score>=74?'God':row.score>=62?'Brukbar':'Svak',engineConfidence:strategy.confidence,physicalProfile:{typeClass:row.traits.typeClass,size:Number(row.traits.size.toFixed(2)),sink:Number(row.traits.sink.toFixed(2)),castability:Number(row.traits.castability.toFixed(2)),natural:Number(row.traits.natural.toFixed(2)),contrast:Number(row.traits.contrast.toFixed(2)),flash:Number(row.traits.flash.toFixed(2)),weightG:row.traits.weightG,lengthCm:row.traits.lengthCm,weightEstimated:row.traits.weightEstimated,lengthEstimated:row.traits.lengthEstimated}
  }));
  choices.rankingAudit={inventory:lureCatalog.length,evaluated:ranked.length,notEligible:lureCatalog.length-ranked.length,shown:choices.length,photoReviewed:ranked.filter(row=>row.item.photoReview?.revision>=60).length};
  return choices;
}

function genericLureCombinations({fishType,lowLight,cloud,exposed}) {
  const bright=cloud<35&&!lowLight;
  const choices={
    sjoorret:[
      {type:'Inline-spinner med smalt blad',weight:'8–15 g',color:lowLight?'Kobber/sort med rødt punkt':'Sølv/blå eller sølv/grønn',photoId:'inline-spinner',rigging:'Enkeltagn på fortom',use:'Jevn innsveiving med korte spinnstopp'},
      {type:'Myk shad på lett jigghode',weight:'7–10 cm · 5–12 g hode',color:bright?'Perlemor/oliven':'Kobber/brun med mørk rygg',photoId:'soft-shad',rigging:'Rettmontert shad med én krok',use:'Rolige løft over bunn, tang og renner'}
    ],
    makrell:[
      {type:'Slank metallsluk / casting-jig-type',weight:exposed?'30–45 g':'20–35 g',color:lowLight?'Sølv/rosa med kontrast':'Sølv/blå eller holografisk sølv',photoId:'spoon',rigging:'Enkeltagn eller enkel assistkrok',use:'Tell ned og sveiv raskt gjennom stimen'},
      {type:'Sildelignende skjesluk',weight:'18–35 g',color:bright?'Blank sølv/blå':'Sølv/grønn eller sølv/rosa',photoId:'spoon',rigging:'Enkeltagn på slitesterk fortom',use:'Varier mellom rask innsveiving og korte synkepauser'}
    ],
    sei:[
      {type:'Myk shad på jigghode',weight:'10–15 cm · 20–50 g hode',color:lowLight?'Sort/lilla over sølv':'Blå/sølv eller seifarget rygg',photoId:'soft-shad',rigging:'Rettmontert shad med kraftig enkeltkrok',use:'Fisk trinnvis ned mot kanter og dypere vann'},
      {type:'Kompakt metallsluk / casting-jig-type',weight:exposed?'40–70 g':'30–55 g',color:bright?'Sølv/blå':'Sølv med mørk eller selvlysende kontrast',photoId:'spoon',rigging:'Enkel assistkrok for mindre hekting',use:'Kontrollerte løft og fall i midtre/nedre vannlag'}
    ],
    orret:[
      {type:'Liten inline-spinner',weight:'4–8 g',color:lowLight?'Kobber/sort':'Sølv/blå eller sølv/grønn',photoId:'inline-spinner',rigging:'Enkeltagn på tynn fortom',use:'Jevn fart langs land, innløp og odder'},
      {type:'Mikrojigg eller liten shad',weight:'4–7 cm · 3–7 g hode',color:bright?'Naturfarget oliven/perlemor':'Brun, kobber eller mørk rygg',photoId:'micro-jig',rigging:'Lett jigghode med én krok',use:'Korte løft og pauser langs bunnkanter'}
    ],
    abbor:[
      {type:'Liten shad på jigghode',weight:'5–9 cm · 4–10 g hode',color:cloud>=60?'Chartreuse/brun kontrast':'Naturfarget grønn/perlemor',photoId:'soft-shad',rigging:'Rettmontert shad med én krok',use:'Små hopp langs bunn, brygger og sivkanter'},
      {type:'Liten spinner eller blade bait',weight:'5–12 g',color:lowLight?'Kobber/oransje':'Sølv/grønn eller abborfarget',photoId:'inline-spinner',rigging:'Enkeltagn på fluorokarbonfortom',use:'Søk raskt i midtre vannlag, senk farten ved kontakt'}
    ],
    gjedde:[
      {type:'Stor myk shad',weight:'12–20 cm · 20–50 g samlet',color:cloud>=50?'Mørk rygg med chartreuse/oransje':'Mort- eller abborfarget',photoId:'soft-shad',rigging:'Én egnet krok-rigg og bitefast fortom',use:'Rolig over vegetasjon og langs dypkanter'},
      {type:'Spinnerbait med én krok',weight:'15–30 g',color:lowLight?'Sort/oransje eller kobber':'Hvit/sølv eller grønn/gul',photoId:'spinnerbait',rigging:'Bitefast fortom; hold over vegetasjonen',use:'Jevn innsveiving gjennom sivbukter og grunne kanter'}
    ]
  };
  return (choices[fishType]||choices.sjoorret).map(({photoId,...choice})=>{
    const photo=OPEN_LURE_PHOTO_BY_ID[photoId];
    return {...choice,image:photo.localPath,photo:{sourcePage:photo.sourcePage,creator:photo.creator,license:photo.license,usageNote:photo.usageNote}};
  });
}

function sourceBackedLureChoice({fishType,hour,cloud,wind,temp,tempTrend,precipitation,exposed,depthMeters,lowLight: lowLightOverride}) {
  const lowLight=typeof lowLightOverride==='boolean'?lowLightOverride:(hour<=8||hour>=19);
  const bright=!lowLight&&cloud<35;
  const heavyRain=Number.isFinite(precipitation)&&precipitation>=4;
  const falling=Number.isFinite(tempTrend)&&tempTrend<=-.5;
  const shallow=Number.isFinite(depthMeters)&&depthMeters<=4;
  const deep=Number.isFinite(depthMeters)&&depthMeters>=12;
  const eligible=SOURCE_BACKED_LURES.filter(item=>item.species.includes(fishType));
  const signature=[fishType,hour,Math.round(cloud),Math.round(wind*10),Math.round(temp),Math.round((tempTrend||0)*10),Math.round((precipitation||0)*10),exposed?'x':'l',depthMeters===null?'u':Math.round(depthMeters)].join(':');
  const ranked=eligible.map(item=>{
    const has=tag=>item.tags.includes(tag);
    let score=20;
    if(lowLight) score+=(has('warm')?5:0)+(has('contrast')?4:0);
    if(bright) score+=(has('natural')?4:0)+(has('silver')?3:0);
    if(exposed) score+=(has('casting')?8:0)+(has('heavy')?5:0);
    if(deep) score+=(has('sinking')?6:0)+(has('depth-control')?5:0)+(has('heavy')?4:0);
    if(shallow) score+=(has('shallow')?9:0)+(has('vegetation')?8:0)-(has('deep')?5:0);
    if(heavyRain) score+=(has('contrast')?5:0)+(has('warm')?3:0);
    if(heavyRain||falling) score+=has('pause')?4:0;
    if(falling) score+=(has('slow')?4:0)+(has('sinking')?2:0);
    if(['makrell','sei'].includes(fishType)&&item.id==='solvkroken-stingsilda'&&(exposed||deep)) score+=12;
    if(fishType==='sjoorret'&&item.id==='solvkroken-stingsilda'&&exposed) score+=7;
    if(fishType==='sjoorret'&&item.id==='solvkroken-bris'&&lowLight&&exposed) score+=12;
    if(fishType==='sjoorret'&&item.id==='solvkroken-morild-inline'&&bright&&(exposed||deep)) score+=12;
    if(fishType==='orret'&&item.id==='solvkroken-spesial-classic-uv'&&(falling||heavyRain)) score+=12;
    // No fixed shallow-water bonus for a small lipless lure.
    const tie=(stableLureNumber(`${signature}|${item.id}`)%1000)/1000;
    return {item,score,tie};
  }).sort((a,b)=>b.score-a.score||b.tie-a.tie||a.item.id.localeCompare(b.item.id));
  const selected=ranked[0]?.item;
  if(!selected) return null;
  let variant=selected.documentedRange, color=lowLight?'Mørk eller varm kontrast':'Naturlig sølv, blå eller grønn', presentation='Start med jevn innsveiving og varier fart og korte pauser.';
  if(selected.id==='abu-toby') {
    variant=fishType==='orret'?'7–10 g':exposed?'20–28 g':'10–20 g';
    color=lowLight?'Kobber/gull med mørk eller rød detalj':'Sølv/blå eller sølv/grønn';
    presentation=shallow?'Jevn fart med stangtuppen høyt over grunnen.':'Jevn innsveiving med korte spinnstopp.';
  } else if(selected.id==='abu-droppen') {
    variant=fishType==='gjedde'?'12 g':'4–8 g'; color=lowLight?'Kobber/sort':'Sølv/blå eller sølv/grønn'; presentation='Jevn fart langs land, innløp og struktur.';
  } else if(selected.id==='abu-atom') {
    variant=deep||exposed?'35–55 g':'20–35 g'; color=lowLight||heavyRain?'Kobber, sort eller tydelig varm kontrast':'Sølv/grønn eller naturlig byttefisk'; presentation='Fisk rolig og jevnt langs vegetasjons- og dypkanter.';
  } else if(selected.id==='rapala-countdown') {
    variant='Liten/mellomstor variant · tell ned ca. 30 cm per sekund'; color=lowLight?'Gull/kobber med mørk rygg':'Naturlig sølv/grønn'; presentation='Tell ned likt på hvert kast og søk høyere over vegetasjon eller dypere langs struktur.';
  } else if(selected.id==='savage-cannibal-shad') {
    variant=fishType==='gjedde'?'4–5 tommer':'2,5–3 tommer'; color=lowLight||heavyRain?'Mørk rygg eller tydelig kontrast':'Naturfarget oliven/perlemor'; presentation='Fisk med kontrollerte løft og pauser; hold agnet over vegetasjon eller bunn.';
  } else if(selected.id==='savage-sandeel') {
    variant=fishType==='sei'?'5–7 tommer':'5 tommer'; color=lowLight?'Mørk rygg over sølv/perlemor':'Tobisfarget blå/oliven over sølv'; presentation='Jigg trinnvis gjennom vannlagene; unngå ukontrollert bunnkontakt.';
  } else if(selected.id==='solvkroken-bris') {
    variant=exposed?'25 g':'15 g'; color=lowLight||heavyRain?'Tydelig kontrast eller varm detalj':'Naturlig sølv/småfisk'; presentation='Varier tempoet, legg inn korte spinnstopp og start grunt før du øker kastelengden.';
  } else if(selected.id==='solvkroken-morild-inline') {
    variant=exposed||deep?'22 g':'15 g'; color=lowLight?'Mørk rygg med sølv/kontrast':'Tobisnær blå eller oliven over sølv'; presentation='Bruk korte spinnstopp og la den vibrerende synkefasen arbeide kontrollert i valgt vannlag.';
  } else if(selected.id==='solvkroken-spesial-classic-uv') {
    variant=exposed?'10–18 g':'4–10 g'; color=lowLight||heavyRain?'Tydelig kontrast eller varm detalj':'Naturtro sølv/grønn'; presentation='Varier mellom rolig og raskere innsveiving og legg inn korte pauser.';
  } else if(selected.id==='solvkroken-uro') {
    variant=fishType==='gjedde'?'6 cm / 10 g · lite gjeddeagn':'4,6 cm / 6 g eller 6 cm / 10 g'; color=lowLight||heavyRain?'Tydelig kontrast':'Naturtro byttefisk'; presentation='Tell ned til ønsket vannlag og varier jevn innsveiving, stopp og korte løft.';
  } else if(selected.id==='solvkroken-stingsilda') {
    variant=fishType==='sjoorret'?'18 g':fishType==='makrell'?(exposed?'28–40 g':'18–28 g'):(deep?'40–60 g':'28–40 g');
    color=lowLight?'Sølv med mørk eller varm kontrast':'Sølv/blå eller holografisk småfisk';
    presentation=fishType==='sei'?'Tell kontrollert ned og fisk gjennom midtre/nedre vannlag med løft og fall.':'Varier rask innsveiving med korte kontrollerte synkepauser.';
  }
  const conditions=[lowLight?'lavt lys':bright?'klart dagslys':'dempet dagslys',`${wind.toFixed(1)} m/s vind`,Number.isFinite(depthMeters)?`${depthMeters.toLocaleString('no-NO',{maximumFractionDigits:1})} m estimert dybde`:'ukjent dybde'];
  if(Number.isFinite(precipitation)) conditions.push(precipitation>=4?`kraftig nedbør ${precipitation.toFixed(1)} mm/t`:precipitation>=.2?`nedbør ${precipitation.toFixed(1)} mm/t`:'lite eller ingen nedbør');
  if(Number.isFinite(tempTrend)) conditions.push(tempTrend<=-.5?'fallende temperatur':tempTrend>=.5?'stigende temperatur':'stabil temperatur');
  const photo=OPEN_LURE_PHOTO_BY_ID[selected.photoId];
  const guidance=SOURCE_BACKED_LURE_DATA.guidanceSources?.[fishType]||null;
  return {id:selected.id,photoId:selected.photoId,name:selected.name,maker:selected.maker,family:selected.family,variant,color,presentation,whyNow:`Valgt som startpunkt ved ${conditions.join(', ')}.`,documented:selected.documented,sourceLabel:selected.sourceLabel,sourceUrl:selected.sourceUrl,norwayAvailability:selected.norwayAvailability||null,norwayRetailLabel:selected.norwayRetailLabel||null,norwayRetailUrl:selected.norwayRetailUrl||null,guidanceLabel:guidance?.label||null,guidanceUrl:guidance?.url||null,guidanceKind:guidance?.kind||null,image:photo.localPath,photo:{sourcePage:photo.sourcePage,creator:photo.creator,license:photo.license,usageNote:photo.usageNote},evidenceLevel:'Produsentdata for modell og størrelse; norsk produktside bekrefter sortiment ved kontrolltidspunktet; vær-/stedsmatch er en veiledende tommelfingerregel.'};
}

function deriveIdealLureProfileLegacy({fishType,goal='numbers',hour,cloud,wind,temp,waterTemp,seaTemp,tempTrend,precipitation,tideTrend3h,tideState,exposed,sheltered,depthMeters,lowLight,structureLabel='',referenceChoice=null}) {
  const freshwater=isFreshwaterFish(fishType),structure=String(structureLabel||'').toLocaleLowerCase('no-NO');
  const shallow=Number.isFinite(depthMeters)&&depthMeters<=4,deep=Number.isFinite(depthMeters)&&depthMeters>=10;
  const edge=/kant|marbakke|renne|grop|dyp/.test(structure),ridge=/grunne|rygg|odde|platå/.test(structure),vegetation=/vegetasjon|siv/.test(structure);
  const dark=Boolean(lowLight)||cloud>=70,bright=!lowLight&&cloud<35;
  const clarity=estimatedWaterClarity({precipitation,wind,depthMeters,freshwater});
  const actualWaterTemp=optionalNumber(waterTemp) ?? optionalNumber(seaTemp);
  let type='Slank skjesluk / inlinesluk',size='15–22 g',color=dark?'Kobber/gull eller sølv med mørk/varm kontrast':'Sølv/blå, sølv/grønn eller naturtro småfisk',targetDepth='0,5–2 m',presentation='Jevn innsveiving med korte fartsendringer og spinnstopp.',preferredTags=['spoon','inline','casting','slim'],colorTags=dark?['copper','gold','warm','contrast','dark']:['silver','blue','green','natural'];
  if(clarity.id==='stained'){color='Kobber/gull, mørk silhuett eller tydelig kontrast';colorTags=['copper','gold','orange','contrast','dark','bright'];}
  if(clarity.id==='clear'&&!dark){color='Naturtro sølv/blå, sølv/grønn eller diskret småfisk';colorTags=['silver','blue','green','natural'];}
  if(fishType==='sjoorret') {
    if(shallow||ridge){type='Gruntgående kystsluk eller minnowwobbler';size='10–18 g · wobbler ca. 8–12 cm';targetDepth='0,2–1,2 m';preferredTags=['shallow','minnow','wobbler','spoon','slim'];}
    else if(exposed||wind>=7){type='Langtkastende slank kystsluk / inlinesluk';size='18–28 g';targetDepth='0,8–3 m';preferredTags=['casting','sea-metal','spoon','inline','slim'];}
    else if(edge||deep){type='Synkende inlinesluk eller slank kystsluk';size='15–25 g';targetDepth='1–4 m, søk langs kanten';preferredTags=['sinking','deep','spoon','inline','sea-metal'];}
    else if(sheltered){type='Minnowwobbler eller lett skjesluk';size='9–12 cm / 12–18 g';targetDepth='0,5–2 m';preferredTags=['minnow','wobbler','shallow','spoon','natural'];}
    if(Number.isFinite(actualWaterTemp)&&actualWaterTemp<=6){presentation='Fisk roligere enn normalt med tydelige pauser; start grunt hvis sola varmer, ellers søk kanter.';preferredTags.push('pause');}
    if(Number.isFinite(actualWaterTemp)&&actualWaterTemp>=15){presentation='Prioriter morgen/kveld, skygge og litt dypere vann; øk farten når fisk følger.';preferredTags.push('sinking');}
  } else if(fishType==='orret') {
    type=(edge||deep)?'Liten synkende wobbler, skjesluk eller kompakt jigg':'Liten spinner, minnow eller skjesluk';size=(edge||deep)?'7–12 g · wobbler 5–8 cm':'4–10 g · wobbler 4–7 cm';targetDepth=(edge||deep)?'1–3 m / langs dybdekant':'0,3–1,5 m langs land, odde eller innløp';preferredTags=(edge||deep)?['sinking','wobbler','spoon','structure']:['spinner','spoon','minnow','shallow','natural'];
    if(Number.isFinite(actualWaterTemp)&&actualWaterTemp>=16){targetDepth='Søk kjøligere vann, skygge og dypere kanter';preferredTags.push('deep','sinking');}
    if(Number.isFinite(actualWaterTemp)&&actualWaterTemp<=7){presentation='Roligere innsveiving og flere pauser; små profiler først.';preferredTags.push('pause');}
  } else if(fishType==='abbor') {
    if(vegetation||shallow){type='Liten spinner, crankbait eller vibrasjonsagn';size='4–8 cm / ca. 5–12 g';targetDepth='Rett over vegetasjon eller 0,5–1,5 m';preferredTags=['spinner','crankbait','vibration','shallow','compact'];}
    else {type='Lipless/vibrasjonswobbler, shad eller synkende minnow';size=goal==='big'?'8–12 cm':'5–9 cm';targetDepth='0,5–1,5 m over bunn eller langs kant';preferredTags=['vibration','lipless','sinking','compact','wobbler'];}
    color=dark||clarity.id==='stained'?'Kobber/oransje, chartreuse eller mørk kontrast':'Naturtro grønn/perlemor, sølv eller abborfarge';colorTags=dark||clarity.id==='stained'?['copper','orange','yellow','contrast','dark']:['green','natural','silver','holographic'];
  } else if(fishType==='gjedde') {
    if(goal==='big'||deep||edge){type='Stor wobbler, spinner eller stor skjeprofil';size='12–25 cm / større profil';targetDepth='Over vegetasjon eller langs overgangen til dypere vann';preferredTags=['wobbler','large','deep','pike-specialist','spinner'];}
    else {type=vegetation?'Stor spinner eller gruntgående wobbler':'Større wobbler, spinner eller bred skjesluk';size='10–20 cm / middels–stor profil';targetDepth='0,5–2 m over vegetasjon / langs kant';preferredTags=['spinner','wobbler','large','shallow','pike-specialist'];}
    color=dark||clarity.id==='stained'?'Mørk rygg med chartreuse/oransje eller kobberkontrast':'Mort-/abborfarget, grønn/sølv eller hvit/sølv';colorTags=dark||clarity.id==='stained'?['dark','yellow','orange','copper','contrast']:['natural','green','silver','bright'];
  } else if(fishType==='makrell') {
    type=(exposed||deep)?'Kompakt casting-jig / metallsluk':'Slank metallsluk';size=(exposed||deep)?'25–45 g':'18–30 g';targetDepth=deep?'Søk fra midtvann og nedover':'Start høyt og tell gradvis ned';preferredTags=['sea-metal','casting','silver','slim','sinking'];color=dark?'Sølv/rosa eller sølv med mørk kontrast':'Blank/holografisk sølv/blå';colorTags=dark?['silver','pink','contrast','dark']:['silver','blue','holographic','bright'];
  } else if(fishType==='sei') {
    type=deep?'Kompakt metallagn eller synkende småfiskprofil':'Kompakt metallagn / kystsluk';size=deep?'30–60 g':'20–40 g';targetDepth=deep?'Midtre til nedre vannlag, over bunn':'Søk trinnvis gjennom vannsøylen';preferredTags=['sea-metal','sinking','deep','casting'];color=dark?'Sølv med mørk/lilla kontrast':'Blå/sølv, tobis/oliven eller holografisk sølv';colorTags=dark?['silver','dark','contrast']:['silver','blue','green','natural','holographic'];
  }
  const conditionBits=[lowLight?'lavt lys':bright?'klart lys':'dempet lys',`${Number(wind||0).toFixed(1)} m/s vind`,clarity.label];
  if(Number.isFinite(actualWaterTemp))conditionBits.push(`${actualWaterTemp.toFixed(1).replace('.',',')} °C vann`);
  if(Number.isFinite(depthMeters))conditionBits.push(`${depthMeters.toFixed(1).replace('.',',')} m ved punktet`);if(structureLabel)conditionBits.push(structureLabel);
  if(!freshwater&&tideState)conditionBits.push(`${tideState} tidevann`);
  const sources=[];const guidance=SOURCE_BACKED_LURE_DATA.guidanceSources?.[fishType];if(guidance)sources.push({label:guidance.label,url:guidance.url,kind:guidance.kind});if(referenceChoice?.sourceLabel)sources.push({label:referenceChoice.sourceLabel,url:referenceChoice.sourceUrl,kind:'Produsentdata / dokumentert modellreferanse'});
  const referenceNote=referenceChoice?` Modellreferanse brukt som kontroll: ${referenceChoice.family||referenceChoice.name}.`:'';
  return {type,size,color,targetDepth,presentation,preferredTags:[...new Set(preferredTags)],colorTags:[...new Set(colorTags)],clarity,waterTemp:actualWaterTemp,whyNow:`Valgt ut fra ${conditionBits.join(', ')}.${referenceNote}`,basis:'Art + vannmiljø + lys/vær + dybde/struktur + vann-/sjøtemperatur der tilgjengelig + kildekontrollert sportsfiske- og produsentveiledning. Egne sluk vurderes først etter at idealprofilen er beregnet.',sources,referenceModel:referenceChoice?{id:referenceChoice.id,name:referenceChoice.name,family:referenceChoice.family,variant:referenceChoice.variant,image:referenceChoice.image,sourceLabel:referenceChoice.sourceLabel,sourceUrl:referenceChoice.sourceUrl}:null};
}

function lurePresentationAdvice({fishType,depthMeters,lowLight,wind,exposed}) {
  const known=Number.isFinite(depthMeters);
  let band,reference='under overflaten',method;
  if(fishType==='sei') {
    band=known&&depthMeters>=12?'Start 2–5 m over bunnen':'Start i midtre vannlag og søk trinnvis nedover';
    reference=known&&depthMeters>=12?'over bunnen':'i vannsøylen';
    method='Tell sluken ned i faste intervaller; løft den over bunnkontakt for å redusere hekting.';
  } else if(fishType==='makrell') {
    band=known&&depthMeters>=10?'Start 2–5 m under overflaten':'Start 0,5–2 m under overflaten';
    method='Begynn høyt og tell 3–5 sekunder dypere per kast til du finner stimen.';
  } else if(fishType==='sjoorret') {
    band=known&&depthMeters<=4?'0,2–0,8 m under overflaten':lowLight?'0,3–1,2 m under overflaten':'Start 1–3 m under overflaten';
    method=known&&depthMeters<=4?'Hold stangtuppen høyt og bruk jevn, rolig fart over grunnen.':'Varier innsveivingsfart og korte stopp; unngå å slepe i bunnen.';
  } else if(fishType==='orret') {
    band=lowLight?'0,3–1,0 m under overflaten':'Start 0,8–2 m under overflaten';
    method='Fisk høyt morgen/kveld; tell gradvis ned i klart dagslys eller kaldt vann.';
  } else if(fishType==='abbor') {
    band='Start 0,5–1,5 m over bunnen'; reference='over bunnen';
    method='Bruk korte løft og pauser; søk midtvanns hvis du ser jagende fisk.';
  } else {
    band='Start 0,5–1,5 m over vegetasjon eller bunn'; reference='over vegetasjon/bunn';
    method='Hold agnet over vegetasjonen og senk det langs kanten mot dypere vann.';
  }
  if(!known&&['sjoorret','makrell','sei'].includes(fishType)) {
    band=fishType==='sei'?'Start i midtre vannlag og søk trinnvis nedover':fishType==='makrell'?'Start øverst og søk trinnvis nedover':'Start 0,5–1,5 m under overflaten og søk trinnvis';
  }
  return {band,reference,method,basis:known?'Tommelfingerregel basert på estimert dybde og forhold – ikke en målt fiskedybde.':'Søketrinn fordi lokal dybde/fiskedybde ikke er bekreftet.'};
}

function dropperFlyAdvice({fishType,lowLight,cloud,wind,exposed}) {
  const rulesNote='Kontroller fiskekort og lokale regler: opphengerfluen kan telle som ekstra krok/agn.';
  const baitfishColor=lowLight?'Sort/lilla med litt oransje':'Hvit/sølv med blå eller oliven rygg';
  if(fishType==='sjoorret') return {recommended:wind<=7, distance:'45–60 cm foran sluken', pattern:'Liten reke-, kutling- eller børstemarkflue', color:lowLight?'Sort/lilla eller kobber/oransje':'Oliven/hvit eller sølv/perlemor', image:wind<=7?`/lures/generated/fly-shrimp-${lowLight?'dark':'light'}.svg`:null, reason:wind<=7?'Aktuelt som ekstra, lett bytte ved rolig til moderat fiske.':'Ikke førstevalg i hard vind; riggen kan tvinne og hekte.', rulesNote};
  if(fishType==='makrell') return {recommended:wind<=8,distance:'50–80 cm foran sluken',pattern:'Liten silde-/tobisstreamer',color:baitfishColor,image:wind<=8?`/lures/generated/fly-baitfish-${lowLight?'dark':'light'}.svg`:null,reason:wind<=8?'Kan gi en liten byttefisk foran metallagnet når makrellen jager.':'Dropp opphengeren i hard vind for enklere og sikrere kast.',rulesNote};
  if(fishType==='sei') return {recommended:wind<=8&&!exposed,distance:'50–80 cm foran sluken',pattern:'Slank tobis- eller småfiskstreamer',color:baitfishColor,image:wind<=8&&!exposed?`/lures/generated/fly-baitfish-${lowLight?'dark':'light'}.svg`:null,reason:wind<=8&&!exposed?'Aktuelt i håndterbare forhold når seien tar små byttefisk.':'Bruk ett agn i vind/eksponert sjø for mindre floke og bedre kontroll.',rulesNote};
  if(fishType==='orret') return {recommended:lowLight&&wind<=4,distance:'40–60 cm foran sluken',pattern:'Liten våtflue eller nymfe',color:lowLight?'Sort/brun eller kobber':'Oliven/brun',image:lowLight&&wind<=4?'/lures/generated/fly-wet-dark.svg':null,reason:lowLight&&wind<=4?'Kan vurderes i rolig vann der lokale regler tillater ekstra krok.':'Ikke standardvalg; bruk én sluk når forhold eller regler er uklare.',rulesNote};
  if(fishType==='abbor') return {recommended:false,distance:'Ikke anbefalt som standard',pattern:'Ingen opphengerflue',color:'Ikke aktuelt',image:null,reason:'Jigg, spinner eller blade bait alene gir bedre kontroll rundt struktur.',rulesNote};
  return {recommended:false,distance:'Ikke anbefalt',pattern:'Ingen opphengerflue',color:'Ikke aktuelt',image:null,reason:'Ved gjeddefiske prioriteres bitefast fortom og ett kontrollert agn.',rulesNote};
}

function recommendLure(input = {}) {
  const fishType = normalizeFishType(input.fishType);
  const goal = normalizeGoal(input.goal);
  const fishingMode=input.fishingMode==='shore'?'shore':'boat';
  const freshwater = isFreshwaterFish(fishType);
  const analysisTime=input.now?new Date(input.now):new Date();
  const hour = Number.isFinite(input.hour) ? input.hour : norwegianHour(analysisTime);
  const cloud = Number.isFinite(input.cloud) ? input.cloud : 50;
  const wind = Number.isFinite(input.wind) ? input.wind : 4;
  const temp = Number.isFinite(input.temp) ? input.temp : 10;
  const tempTrend = Number.isFinite(input.tempTrend) ? input.tempTrend : null;
  const precipitation = Number.isFinite(input.precipitation) ? input.precipitation : null;
  const exposure = clamp(Number.isFinite(input.exposure) ? input.exposure : 0.5, 0, 1);
  const coastQuality = clamp(Number.isFinite(input.coastQuality) ? input.coastQuality : 0.5, 0, 1);
  const depthMeters = Number.isFinite(input.depthMeters) ? clamp(input.depthMeters, 0, 12000) : null;
  const lightProfile={...solarLightProfile({hour,lat:input.lat,lon:input.lon,now:analysisTime,cloud}),solarEvidence:input.solarEvidence||null};
  const lowLight=lightProfile.lowLight;
  const exposed = exposure >= 0.72 || wind >= 6;
  const sheltered = exposure <= 0.35 && wind < 4;
  const conservativeShallow = !freshwater && (depthMeters !== null ? depthMeters<=3.5 : input.shallowRisk===true||coastQuality>=.75);
  const noDepth = depthMeters === null ? null : depthMeters.toLocaleString('no-NO', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  let type = 'Smal kystsluk';
  let weight = '18–22 g';
  if (conservativeShallow) { type = 'Lett, gruntgående skjesluk'; weight = '7–12 g'; }
  else if (exposed) { type = 'Langtkastende, kompakt kystsluk'; weight = '22–28 g'; }
  else if (sheltered) { type = 'Saktegående skjesluk eller liten wobbler'; weight = '12–18 g'; }

  if (fishType === 'makrell') {
    type = exposed || (depthMeters !== null && depthMeters > 12) ? 'Langtkastende, kompakt metallagn' : 'Kompakt kastsluk eller metallagn';
    weight = conservativeShallow ? '12–20 g' : exposed ? '25–40 g' : '18–30 g';
  } else if (fishType === 'sei') {
    type = depthMeters !== null && depthMeters > 12 ? 'Pilk eller kompakt metallagn' : 'Kompakt metallagn for variert innsveiving';
    weight = conservativeShallow ? '18–28 g' : depthMeters !== null && depthMeters > 12 ? '30–50 g' : '20–35 g';
  } else if (fishType === 'orret') {
    type = exposed ? 'Liten, langtkastende skjesluk' : 'Liten skjesluk eller spinner';
    weight = '4–12 g';
  } else if (fishType === 'abbor') {
    type = 'Liten spinner, skjesluk eller jigg';
    weight = '3–10 g';
  } else if (fishType === 'gjedde') {
    type = goal==='big' ? 'Stor shad, jerkbait, spinnerbait eller stor wobbler' : 'Gjeddesluk, spinnerbait eller wobbler';
    weight = goal==='big' ? '25–70 g' : '15–35 g';
  }

  // Independent ideal profile is computed before any reference model or owned lure.
  const idealProfile=deriveIdealLureProfile({fishType,goal,fishingMode,hour,cloud:optionalNumber(input.cloud),wind:optionalNumber(input.wind),windKnown:Number.isFinite(input.wind),cloudKnown:Number.isFinite(input.cloud),temp:optionalNumber(input.temp),waterTemp:input.waterTemp,seaTemp:input.seaTemp,tempTrend,precipitation,waterClarity:input.waterClarity||null,measuredSecchiM:optionalNumber(input.measuredSecchiM),tideTrend3h:input.tideTrend3h,tideState:input.tideState,exposed,sheltered,depthMeters,lowLight,lightProfile,conservativeShallow,habitat:input.habitat||{},waveHeight:input.waveHeight,currentVelocity:input.currentVelocity,windDirection:input.windDirection,waveDirection:input.waveDirection,currentDirection:input.currentDirection,localConditions:input.localConditions||{},waterTempSource:input.waterTempSource||input.fieldSources?.seaTemp||null,weatherObserved:Number.isFinite(input.wind)&&Number.isFinite(input.cloud),structureLabel:input.structureLabel||'',shorelineShape:input.shorelineShape||'',coastQuality,waterName:input.waterName||'',lakeAreaKm2:input.lakeAreaKm2});
  idealProfile.analysisAt=Number.isFinite(analysisTime.getTime())?analysisTime.toISOString():null;
  const marineFields=['seaTemp','seaTempTrend3h','salinity','waveHeight','waveMaxHeight','wavePeriod','waveDirection','currentVelocity','currentDirection','seaLevel','tideTrend3h','tidePrediction'];
  const marineMetadata=Object.fromEntries(marineFields.filter(key=>input.fieldMetadata?.[key]).map(key=>[key,{...input.fieldMetadata[key]}]));
  const marineFieldMap=name=>Object.fromEntries(marineFields.filter(key=>input[name]?.[key]!=null).map(key=>[key,input[name][key]]));
  idealProfile.inputSummary={fishingMode,point:{lat:optionalNumber(input.lat),lon:optionalNumber(input.lon)},windSource:input.windSource||(Number.isFinite(input.wind)?'MET Norway værmodell':'Vinddata mangler'),windTime:input.windTime||input.observedAt||null,windGust:optionalNumber(input.windGust),windModelLat:optionalNumber(input.windModelLat),windModelLon:optionalNumber(input.windModelLon),windSampleDistanceKm:optionalNumber(input.windSampleDistanceKm),modelWind:optionalNumber(input.modelWind),windObservationWeight:optionalNumber(input.windObservationWeight),solarEvidence:input.solarEvidence||null,solarRadiation:optionalNumber(input.solarRadiation),solarTime:input.solarTime||null,wind:Number.isFinite(input.wind)?input.wind:null,windDirection:Number.isFinite(input.windDirection)?input.windDirection:null,cloud:Number.isFinite(input.cloud)?input.cloud:null,precipitation,seaTemp:optionalNumber(input.seaTemp),seaTempTrend3h:optionalNumber(input.seaTempTrend3h),salinity:optionalNumber(input.salinity),waterTemp:idealProfile.waterTemp,waterTempSource:idealProfile.seaPlan?.waterTempSource||input.waterTempSource||null,waterClarity:idealProfile.clarity,weatherTime:input.observedAt||null,marineTime:input.marineTime||null,fieldMetadata:marineMetadata,fieldSources:marineFieldMap('fieldSources'),fieldTimes:marineFieldMap('fieldTimes'),fieldUnits:marineFieldMap('fieldUnits'),depthMeters,depthSource:input.depthSource||null,waveHeight:optionalNumber(input.waveHeight),waveMaxHeight:optionalNumber(input.waveMaxHeight),wavePeriod:optionalNumber(input.wavePeriod),waveDirection:optionalNumber(input.waveDirection),currentVelocity:optionalNumber(input.currentVelocity),currentDirection:optionalNumber(input.currentDirection),seaLevel:optionalNumber(input.seaLevel),seaLevelReference:input.seaLevelReference||null,tidePrediction:optionalNumber(input.tidePrediction),tideTrend3h:optionalNumber(input.tideTrend3h),tideState:input.tideState||null,nextHigh:input.nextHigh||null,nextLow:input.nextLow||null,pressureTrend:optionalNumber(input.pressureTrend),moonIllumination:optionalNumber(input.moonIllumination),airTemp:optionalNumber(input.temp),airTempTrend:tempTrend};
  const referenceCards=biteReferenceCards({fishType,profile:idealProfile});
  const referenceChoice=referenceCards[0]?.model||null;
  if(referenceChoice){idealProfile.referenceModel=referenceChoice;idealProfile.sources.push({label:referenceChoice.sourceLabel,url:referenceChoice.sourceUrl,kind:'Produsentdata / eksempelmodell'});}
  const choices = selectPhotographedLures({ fishType, goal, hour, cloud, wind, temp, waterTemp:input.waterTemp,seaTemp:input.seaTemp,precipitation,tideTrend3h:input.tideTrend3h, exposure, coastQuality, depthMeters, conservativeShallow, exposed, sheltered, lowLight, lat:input.lat, lon:input.lon, structureLabel:input.structureLabel||'', shorelineShape:input.shorelineShape||'', waterName:input.waterName||'', lakeAreaKm2:input.lakeAreaKm2, idealProfile });
  const primary = choices[0];
  type=primary.family||type;
  const solarNote=Number.isFinite(lightProfile.elevation)?` (beregnet solhøyde ${lightProfile.elevation.toFixed(1)}°)`:'';
  const timeReason = fishType==='sjoorret'?`${lightProfile.mode==='night'?'mørke':lightProfile.mode==='twilight'?'skumring/grålysning':lightProfile.mode==='overcast'?'overskyet dagslys':'dagslys'}${solarNote}`:lowLight?`lavt lys${solarNote}`:cloud<25?`klart dagslys${solarNote}`:`dempet dagslys${solarNote}`;
  const placeReason = exposed ? 'åpen og vindutsatt plass' : sheltered ? 'lun plass' : freshwater ? 'middels eksponert vannkant' : 'middels eksponert kyst';
  const depthReason = noDepth ? `estimert dybde ${noDepth} m` : freshwater ? 'innlandsdybde utilgjengelig' : 'dybdedata utilgjengelig';
  const tackleReason = conservativeShallow && fishType === 'sjoorret' ? `${depthReason}; svært grunt eller svært kystnært, velger lett og gruntgående konservativt` : `${depthReason}; ${placeReason}`;

  let wobbler;
  if (fishType === 'makrell') {
    wobbler = { type: 'Slank, synkende minnowvobbler', size: '8–12 cm', color: lowLight ? 'Sølv med rosa eller mørk kontrast' : 'Sølv/blå med mørk rygg', image: lowLight ? '/lures/gold-orange-lowlight.jpg' : '/lures/blue-silver-shallow.jpg' };
  } else if (fishType === 'sei') {
    wobbler = { type: depthMeters !== null && depthMeters > 12 ? 'Synkende minnowvobbler' : 'Stabil minnowvobbler', size: '9–13 cm', color: lowLight ? 'Sort rygg over sølvside' : 'Blå/sort rygg og sølvside', image: '/lures/black-silver-diving.jpg' };
  } else if (fishType === 'orret') {
    wobbler = { type: lowLight ? 'Sakte synkende ørretwobbler' : 'Flytende, gruntgående ørretwobbler', size: '5–8 cm', color: lowLight ? 'Kobber/gull med mørk rygg' : 'Naturlig sølv/grønn', image: lowLight ? '/lures/gold-orange-lowlight.jpg' : '/lures/trout-natural.jpg' };
  } else if (fishType === 'abbor') {
    wobbler = { type: 'Liten crankbait eller minnowvobbler', size: '4–7 cm', color: cloud >= 60 ? 'Gull/oransje eller tydelig kontrast' : 'Sølv/grønn med mørk rygg', image: cloud >= 60 ? '/lures/gold-orange-lowlight.jpg' : '/lures/trout-natural.jpg' };
  } else if (fishType === 'gjedde') {
    wobbler = { type: goal==='big'?'Stor gjeddewobbler / jerkbait':'Større gjeddewobbler', size: goal==='big'?'14–20 cm':'10–16 cm', color: cloud >= 50 ? 'Mørk rygg med varm kontrast' : 'Naturlig sølv/grønn', image: cloud >= 50 ? '/lures/black-silver-diving.jpg' : '/lures/trout-natural.jpg' };
  } else if (conservativeShallow) {
    wobbler = { type: 'Flytende, gruntgående minnowvobbler', size: '6–9 cm', color: lowLight ? 'Gull/oransje med rød buk' : 'Sølv/blå med mørk rygg', image: lowLight ? '/lures/gold-orange-lowlight.jpg' : '/lures/blue-silver-shallow.jpg' };
  } else if (lowLight) {
    wobbler = { type: sheltered ? 'Flytende, gruntgående minnowvobbler' : 'Sakte synkende minnowvobbler', size: '9–11 cm', color: 'Gull/oransje med rød buk', image: '/lures/gold-orange-lowlight.jpg' };
  } else if (exposed) {
    wobbler = { type: 'Dykkende, stabil minnowvobbler', size: '10–13 cm', color: 'Blå/sort rygg og sølvside', image: '/lures/black-silver-diving.jpg' };
  } else if (temp < 8 || cloud >= 70) {
    wobbler = { type: 'Suspending ørretimitasjon', size: '8–11 cm', color: 'Naturlig grønn/sølv med rosa stripe', image: '/lures/trout-natural.jpg' };
  } else {
    wobbler = { type: 'Gruntgående minnowvobbler', size: '8–11 cm', color: 'Sølv/blå med mørk rygg', image: '/lures/blue-silver-shallow.jpg' };
  }
  const depth = { meters: depthMeters, label: noDepth ? `${noDepth} m estimert${conservativeShallow && fishType === 'sjoorret' ? ' · gruntvannsvalg' : ''}` : freshwater ? 'Innlandsdybde ikke tilgjengelig' : `Ukjent${conservativeShallow && fishType === 'sjoorret' ? ' · konservativt gruntvannsvalg' : ''}`, source: depthMeters === null ? null : input.depthSource||'Dybdekilde ikke oppgitt', estimated: depthMeters !== null, conservativeShallow };
  const environmentId=freshwater?'freshwater':'saltwater';
  const environmentLabel=freshwater?'Ferskvann':'Saltvann';
  const waterEnvironment={
    id:environmentId,
    label:environmentLabel,
    classification:primary.waterTypes.length===1?'Miljøspesifikk bildegruppe':'Allroundprofil for begge vannmiljøer',
    basis:'Eget bilde er klassifisert etter synlig agntype, form og farge. Ukjent modell, vekt og krokfinish behandles ikke som produsentdokumentasjon.',
    caveat:freshwater?'Kontroller lokale regler, fiskekort og tillatt krokoppsett.':'Saltvannsegnet krok og rustbeskyttelse kan ikke bekreftes fra bildet; skyll agnet i ferskvann og kontroller krok og splittring etter bruk.'
  };
  const candidates=choices.slice(0,10).map(choice=>({id:choice.id,rank:choice.rank,reserve:choice.reserve,name:choice.name,type:choice.family,color:choice.color,image:choice.image,inventoryNote:choice.inventoryNote,ownedPhoto:true,matchScore:choice.matchScore,conditionScore:choice.conditionScore,rawMatchScore:choice.rawMatchScore,uncertaintyPenalty:choice.uncertaintyPenalty,scoreBreakdown:choice.scoreBreakdown,matchReasons:choice.matchReasons,matchQuality:choice.matchQuality,strategy:choice.strategy,componentScores:choice.componentScores,engineConfidence:choice.engineConfidence,physicalProfile:choice.physicalProfile,identificationConfidence:choice.identificationConfidence,modelIdentification:choice.modelIdentification,weight:choice.weightG?`${choice.weightG} g${choice.physicalProfile?.weightEstimated?' (estimat)':''}`:'Vekt ukjent'}));
  const alternatives=candidates.slice(1);
  const genericCombinations=[];
  const researchedChoice=referenceChoice;
  const presentation={...lurePresentationAdvice({fishType,depthMeters,lowLight,wind,exposed}),band:idealProfile.targetDepthText||lurePresentationAdvice({fishType,depthMeters,lowLight,wind,exposed}).band,method:lureTypeClass(primary)==='shad'?`Monter softbaiten på et passende jighode eller egnet rigg; faktisk vekt er ukjent. ${idealProfile.presentation}`:idealProfile.presentation||lurePresentationAdvice({fishType,depthMeters,lowLight,wind,exposed}).method,basis:`${idealProfile.seaPlan?.ruleVersion||'REV43'} strategi · ${idealProfile.confidence}% datatillit`};
  const dropperFly=dropperFlyAdvice({fishType,lowLight,cloud,wind,exposed});
  if(!Number.isFinite(input.wind)){dropperFly.recommended=false;dropperFly.image=null;dropperFly.reason='Vinddata mangler: opphenger vurderes først når kasteforholdene er kjent.';}
  const speciesReason = fishType === 'makrell' ? 'Makrell: søk i frie vannmasser og rundt strøm, odder eller stimer av småfisk' : fishType === 'sei' ? 'Sei: prioriter strøm, bratte kanter og vann med litt dybde' : fishType === 'orret' ? 'Ferskvannsørret: fisk langs vannkanter, odder, innløp og vindpåvirkede bredder' : fishType === 'abbor' ? 'Abbor: søk langs struktur, sivkanter, odder og lune bukter' : fishType === 'gjedde' ? 'Gjedde: prioriter grunne bukter, vegetasjon og kanter mot dypere vann' : null;
  const trophyNote=goal==='big'&&fishType==='gjedde'?' Stor-fisk-modus: fisk større agn sakte med tydelige pauser langs vegetasjon, odder og overgangen mot dypere vann.':'';
  const ownWeight=primary.weightG!==null&&primary.weightG!==undefined&&Number.isFinite(Number(primary.weightG))?`${Number(primary.weightG).toLocaleString('no-NO',{maximumFractionDigits:1})} g`:'Vekt ukjent';
  return { id:primary.id, rank:1, name:primary.name, type, weight:ownWeight, color:primary.color, image:primary.image, inventoryNote:primary.inventoryNote, ownedPhoto:true, matchScore:primary.matchScore, matchQuality:primary.matchQuality, conditionScore:primary.conditionScore, rawMatchScore:primary.rawMatchScore, uncertaintyPenalty:primary.uncertaintyPenalty, scoreBreakdown:primary.scoreBreakdown, matchReasons:primary.matchReasons, componentScores:primary.componentScores, engineConfidence:primary.engineConfidence, physicalProfile:primary.physicalProfile, strategy:primary.strategy, identificationConfidence:primary.identificationConfidence, modelIdentification:primary.modelIdentification, waterEnvironment, rankingAudit:choices.rankingAudit, reason: `${speciesReason ? `${speciesReason}; ` : ''}${timeReason}; ${tackleReason}.${trophyNote}`, depth, wobbler:null, alternatives, candidates, idealProfile, strategyProfile:idealProfile, genericCombinations, researchedChoice, presentation, dropperFly };
}

function formatReason({ breakdown = {}, weather = {}, coastQuality = 0.5, exposure = 0.5, waterType = 'saltwater' } = {}) {
  const parts = [];
  if (Number.isFinite(weather.wind)) parts.push(`Vind ${weather.wind.toFixed(1)} m/s${Number.isFinite(weather.windDirection) ? ` fra ${Math.round(weather.windDirection)}°` : ''}`);
  const edge = waterType === 'freshwater' ? 'vannkanten' : 'kysten';
  parts.push(exposure >= 0.67 ? `vinden treffer ${edge} gunstig` : exposure <= 0.33 ? 'området ligger delvis i le' : 'moderat vindeksponering');
  parts.push(coastQuality >= 0.7 ? `tydelig ${waterType === 'freshwater' ? 'vannkant' : 'kystkant'} med flere landtreff` : `brukbar nærhet til ${edge}`);
  if (Number.isFinite(weather.cloud)) parts.push(`${Math.round(weather.cloud)} % skydekke`);
  if (Number.isFinite(weather.tempTrend)) parts.push(weather.tempTrend < -0.3 ? 'fallende temperatur' : weather.tempTrend > 0.5 ? 'stigende temperatur' : 'stabil temperatur');
  if (Number.isFinite(weather.pressureTrend)) parts.push(`lufttrykk ${weather.pressureTrend > 0 ? '+' : ''}${weather.pressureTrend.toFixed(1)} hPa / 3 t`);
  if (waterType === 'saltwater' && Number.isFinite(weather.seaTemp)) parts.push(`sjø ${weather.seaTemp.toFixed(1)} °C`);
  if (waterType === 'saltwater' && weather.tideState) parts.push(`${weather.tideState} vann`);
  const strongest = Object.entries(breakdown).sort((a,b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0,2).map(([name]) => name).join(' og ');
  return `${parts.join(', ')}.${strongest ? ` Sterkest bidrag: ${strongest}.` : ''}`;
}

function resolveDepthFocus({west,south,east,north},lat,lon){
  const y=optionalNumber(lat),x=optionalNumber(lon);
  if(y!==null&&x!==null&&y>=south&&y<=north&&x>=west&&x<=east)return {focusLat:y,focusLon:x};
  return {focusLat:(south+north)/2,focusLon:(west+east)/2};
}
function validateZoneRequest(bboxText, zoomText) {
  const bbox = String(bboxText || '').split(',').map(optionalNumber);
  const zoom = Number(zoomText);
  if (bbox.length !== 4 || bbox.some(v => !Number.isFinite(v))) throw new Error('Mangler gyldig bbox med vest,sør,øst,nord');
  const [west, south, east, north] = bbox;
  if (west >= east || south >= north) throw new Error('Ugyldig rekkefølge: vest må være mindre enn øst og sør mindre enn nord');
  if (west < 3 || east > 32 || south < 57 || north > 72) throw new Error('Kartutsnittet må ligge i Norge');
  if (east - west > 2.5 || north - south > 2.5) throw new Error('Kartutsnittet er for stort; zoom nærmere kysten');
  if (!Number.isFinite(zoom) || zoom < 7 || zoom > 18) throw new Error('Zoom må være mellom 7 og 18');
  return { west, south, east, north, zoom };
}

function sameCoordinate(a,b) { return a && b && Math.abs(a.lat-b.lat)<1e-7 && Math.abs(a.lon-b.lon)<1e-7; }
function pointInPolygon(lat,lon,ring) {
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++) {
    const xi=ring[i].lon, yi=ring[i].lat, xj=ring[j].lon, yj=ring[j].lat;
    if (((yi>lat)!==(yj>lat)) && lon < (xj-xi)*(lat-yi)/((yj-yi)||Number.EPSILON)+xi) inside=!inside;
  }
  return inside;
}
function stitchWaterRings(rawSegments=[]) {
  const segments=rawSegments.filter(segment=>Array.isArray(segment)&&segment.length>=2).map(segment=>segment.map(point=>({lat:Number(point.lat),lon:Number(point.lon)})));
  const rings=[];
  while(segments.length) {
    let ring=segments.shift();
    let changed=true;
    while(changed && !sameCoordinate(ring[0],ring[ring.length-1])) {
      changed=false;
      for(let i=0;i<segments.length;i++) {
        const segment=segments[i], start=ring[0], end=ring[ring.length-1], segStart=segment[0], segEnd=segment[segment.length-1];
        if(sameCoordinate(end,segStart)) ring=ring.concat(segment.slice(1));
        else if(sameCoordinate(end,segEnd)) ring=ring.concat([...segment].reverse().slice(1));
        else if(sameCoordinate(start,segEnd)) ring=segment.slice(0,-1).concat(ring);
        else if(sameCoordinate(start,segStart)) ring=[...segment].reverse().slice(0,-1).concat(ring);
        else continue;
        segments.splice(i,1); changed=true; break;
      }
    }
    if(ring.length>=4 && sameCoordinate(ring[0],ring[ring.length-1])) rings.push(ring);
  }
  return rings;
}
function parseFreshwaterAreas(json={}) {
  const areas=[];
  const add=(ring,tags={},id='',holes=[])=>{
    if(!Array.isArray(ring)||ring.length<4||!sameCoordinate(ring[0],ring[ring.length-1])) return;
    const restricted=String(tags.fishing||'').toLowerCase()==='no'||['no','private'].includes(String(tags.access||'').toLowerCase());
    areas.push({ring,holes:holes.filter(hole=>Array.isArray(hole)&&hole.length>=4&&sameCoordinate(hole[0],hole[hole.length-1])),name:tags.name||'Navnløst vann',restricted,tags,id});
  };
  for(const element of json.elements||[]) {
    const tags=element.tags||{};
    if(element.type==='way') add((element.geometry||[]).map(point=>({lat:Number(point.lat),lon:Number(point.lon)})),tags,`way/${element.id}`);
    if(element.type==='relation') {
      const outerRings=stitchWaterRings((element.members||[]).filter(member=>(member.role||'outer')==='outer').map(member=>member.geometry||[]));
      const innerRings=stitchWaterRings((element.members||[]).filter(member=>member.role==='inner').map(member=>member.geometry||[]));
      for(const ring of outerRings) add(ring,tags,`relation/${element.id}`,innerRings.filter(hole=>pointInPolygon(hole[0].lat,hole[0].lon,ring)));
    }
  }
  return areas;
}
function pointIsInFreshwaterArea(lat,lon,area) {
  return Boolean(area?.ring&&pointInPolygon(lat,lon,area.ring)&&!(area.holes||[]).some(hole=>pointInPolygon(lat,lon,hole)));
}
function freshwaterAtPoint(lat,lon,areas=[]) {
  for(const area of areas) if(pointIsInFreshwaterArea(lat,lon,area)) return area;
  return null;
}

function freshwaterRingMetrics(ring=[]){
  if(!Array.isArray(ring)||ring.length<4)return {areaKm2:null,perimeterKm:null};
  const lat0=ring.reduce((a,p)=>a+p.lat,0)/ring.length,latScale=111320,lonScale=111320*Math.cos(lat0*Math.PI/180);
  let twiceArea=0,perimeter=0;
  for(let i=0;i<ring.length-1;i++){const a=ring[i],b=ring[i+1],ax=a.lon*lonScale,ay=a.lat*latScale,bx=b.lon*lonScale,by=b.lat*latScale;twiceArea+=ax*by-bx*ay;perimeter+=Math.hypot(bx-ax,by-ay);}
  return {areaKm2:Math.abs(twiceArea)/2/1e6,perimeterKm:perimeter/1000,orientation:Math.sign(twiceArea)||1};
}
function freshwaterCoastInfo(lat,lon,area) {
  const ring=area?.ring;if(!Array.isArray(ring)||ring.length<4)return null;let best=null;
  for(let i=0;i<ring.length-1;i++){
    const a=ring[i],b=ring[i+1],midLat=(a.lat+b.lat)/2,lonScale=Math.cos(midLat*Math.PI/180),ax=a.lon*lonScale,ay=a.lat,bx=b.lon*lonScale,by=b.lat,px=lon*lonScale,py=lat,dx=bx-ax,dy=by-ay,length2=dx*dx+dy*dy;if(length2===0)continue;
    const t=clamp(((px-ax)*dx+(py-ay)*dy)/length2,0,1),nx=ax+dx*t,ny=ay+dy*t,distance2=(px-nx)*(px-nx)+(py-ny)*(py-ny);if(!best||distance2<best.distance2)best={dx,dy,distance2,i,t};
  }
  if(!best)return null;const tangent=Math.atan2(best.dy,best.dx),coastNormal=((tangent-Math.PI/2)*180/Math.PI+360)%360,metrics=freshwaterRingMetrics(ring);
  const vi=Math.max(1,Math.min(ring.length-2,best.t<.5?best.i:best.i+1)),a=ring[vi-1],b=ring[vi],c=ring[vi+1],lat0=b.lat*Math.PI/180,scale=Math.cos(lat0),v1x=(b.lon-a.lon)*scale,v1y=b.lat-a.lat,v2x=(c.lon-b.lon)*scale,v2y=c.lat-b.lat;
  const cross=v1x*v2y-v1y*v2x,dot=v1x*v2x+v1y*v2y,turn=Math.atan2(cross,dot)*180/Math.PI,convex=turn*(metrics.orientation||1)>0,curvature=clamp(Math.abs(turn)/80,0,1);
  const shorelineShape=curvature<.16?'Jevn vannkant':convex?'Odde / utstikk':'Bukt / innsving';
  const quality=clamp(.55+curvature*.38,0.52,.96);
  return {tangent,coastNormal,landCount:1,quality,shorelineShape,curvature:Number(curvature.toFixed(2)),lakeAreaKm2:Number.isFinite(metrics.areaKm2)?Number(metrics.areaKm2.toFixed(3)):null,lakePerimeterKm:Number.isFinite(metrics.perimeterKm)?Number(metrics.perimeterKm.toFixed(2)):null};
}

function polygonMostlyInFreshwater(poly,area) {
  if(!area?.ring||!Array.isArray(poly)||!poly.length) return false;
  return poly.every(([lat,lon])=>pointIsInFreshwaterArea(lat,lon,area));
}
function postFormText(url,form,timeoutMs=14000) {
  return new Promise((resolve,reject)=>{
    const body=new URLSearchParams(form).toString();
    const request=https.request(url,{method:'POST',headers:{'User-Agent':MET_USER_AGENT,'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8','Content-Length':Buffer.byteLength(body)}},response=>{
      const chunks=[]; let size=0;
      response.on('data',chunk=>{size+=chunk.length;if(size>12*1024*1024)request.destroy(new Error('OSM-responsen var for stor'));else chunks.push(chunk);});
      response.on('end',()=>{
        const text=Buffer.concat(chunks).toString('utf8');
        if(response.statusCode<200||response.statusCode>=300) reject(new Error(`OSM ferskvannskontroll svarte ${response.statusCode}`));
        else resolve(text);
      });
    });
    request.setTimeout(timeoutMs,()=>request.destroy(new Error('OSM ferskvannskontroll fikk tidsavbrudd')));
    request.on('error',reject); request.end(body);
  });
}
function getJsonHttps(url,timeoutMs=9000) {
  return new Promise((resolve,reject)=>{
    const request=https.get(url,{headers:{'User-Agent':MET_USER_AGENT,'Accept':'application/json'}},response=>{
      const chunks=[]; let size=0;
      response.on('data',chunk=>{size+=chunk.length;if(size>2*1024*1024)request.destroy(new Error('OSM-responsen var for stor'));else chunks.push(chunk);});
      response.on('end',()=>{
        const text=Buffer.concat(chunks).toString('utf8');
        if(response.statusCode<200||response.statusCode>=300) reject(new Error(`OSM punktoppslag svarte ${response.statusCode}`));
        else { try { resolve(JSON.parse(text)); } catch(error) { reject(error); } }
      });
    });
    request.setTimeout(timeoutMs,()=>request.destroy(new Error('OSM punktoppslag fikk tidsavbrudd')));
    request.on('error',reject);
  });
}
function parseNominatimWater(data) {
  if(!data||!Array.isArray(data.boundingbox)||data.boundingbox.length!==4) return null;
  const tags=data.extratags||{};
  const waterTypes=new Set(['water','lake','reservoir','river','stream','canal','pond','basin']);
  if(data.category!=='water'&&tags.natural!=='water'&&!tags.waterway&&!waterTypes.has(data.type)) return null;
  const [south,north,west,east]=data.boundingbox.map(Number);
  if(![south,north,west,east].every(Number.isFinite)||south>=north||west>=east) return null;
  return {
    id:`${data.osm_type||'osm'}:${data.osm_id||data.place_id||'water'}`,
    name:data.name||String(data.display_name||'').split(',')[0]||'Navnløst vann',
    tags,
    restricted:tags.fishing==='no'||tags.access==='no'||tags.access==='private',
    ring:[{lat:south,lon:west},{lat:south,lon:east},{lat:north,lon:east},{lat:north,lon:west},{lat:south,lon:west}],
    lookup:'nominatim'
  };
}
async function fetchNominatimWater({west,south,east,north}) {
  const lat=(south+north)/2,lon=(west+east)/2;
  const key=`freshwater-point:${lat.toFixed(3)},${lon.toFixed(3)}`;
  return cached(key,30*60*1000,async()=>{
    const params=new URLSearchParams({format:'jsonv2',lat:String(lat),lon:String(lon),zoom:'14',layer:'natural',addressdetails:'0',extratags:'1'});
    return parseNominatimWater(await getJsonHttps(`https://nominatim.openstreetmap.org/reverse?${params}`,9000));
  });
}
// Overpass mirrors may answer 200 with an XML/HTML error page or a JSON
// "remark" runtime error. Treat both as a failed source, never as map data.
const OVERPASS_ENDPOINTS=['https://overpass-api.de/api/interpreter','https://overpass.private.coffee/api/interpreter','https://overpass.kumi.systems/api/interpreter'];
function parseOverpassJson(text){
  const body=String(text??'').trim();
  if(!body.startsWith('{'))throw new Error('OSM/Overpass svarte med en feilside i stedet for kartdata');
  let json;try{json=JSON.parse(body);}catch{throw new Error('OSM/Overpass sendte ufullstendige kartdata');}
  if(typeof json.remark==='string'&&/runtime error|timed out|out of memory|rate/i.test(json.remark))throw new Error('OSM/Overpass fikk tidsavbrudd');
  return json;
}
async function fetchFreshwaterAreas({west,south,east,north}) {
  const key=`freshwater:${west.toFixed(3)},${south.toFixed(3)},${east.toFixed(3)},${north.toFixed(3)}`;
  return cached(key,30*60*1000,async()=>{
    const query=`[out:json][timeout:18];(way["natural"="water"](${south},${west},${north},${east});relation["natural"="water"](${south},${west},${north},${east});way["water"~"lake|reservoir|pond|river|stream|basin"](${south},${west},${north},${east});relation["water"~"lake|reservoir|pond|river|stream|basin"](${south},${west},${north},${east});way["waterway"="riverbank"](${south},${west},${north},${east});relation["waterway"="riverbank"](${south},${west},${north},${east}););out geom;`;
    const endpoints=OVERPASS_ENDPOINTS;
    let lastError=null;
    for(const endpoint of endpoints) {
      try {
        const text=await postFormText(endpoint,{data:query},14000);
        return parseFreshwaterAreas(parseOverpassJson(text));
      } catch(error) { lastError=error; }
    }
    throw lastError||new Error('OSM ferskvannskontroll svarte ikke');
  });
}

async function fetchText(url, headers = {}, timeoutMs = 7000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    const text = await response.text();
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}: ${text.slice(0,120)}`);
    return text;
  } finally { clearTimeout(timeout); }
}
async function fetchJson(url, headers, timeoutMs) { return JSON.parse(await fetchText(url, headers, timeoutMs)); }
function parseDepthFeatureInfo(json) {
  const value = optionalNumber(json?.features?.[0]?.properties?.Depth);
  if (!Number.isFinite(value) || value < 0 || value > 12000) return null;
  const meters = Number(value.toFixed(1));
  const category = meters <= 2.5 ? 'very-shallow' : meters <= 5 ? 'shallow' : meters <= 12 ? 'medium' : 'deep';
  return { meters, category, source: 'EMODnet Bathymetry mean DTM', resolutionM: 125, estimated: true };
}
async function depthAtPoint(lat, lon) {
  const key = `depth:${lat.toFixed(5)},${lon.toFixed(5)}`;
  return cached(key, 6 * 60 * 60 * 1000, async () => {
    const delta = 0.01;
    const params = new URLSearchParams({ SERVICE:'WMS', VERSION:'1.3.0', REQUEST:'GetFeatureInfo', LAYERS:'emodnet:mean', QUERY_LAYERS:'emodnet:mean', STYLES:'', CRS:'EPSG:4326', BBOX:`${lat-delta},${lon-delta},${lat+delta},${lon+delta}`, WIDTH:'101', HEIGHT:'101', I:'50', J:'50', INFO_FORMAT:'application/json', FEATURE_COUNT:'1', FORMAT:'image/png' });
    return parseDepthFeatureInfo(await fetchJson(`https://ows.emodnet-bathymetry.eu/ows?${params}`, { 'User-Agent': MET_USER_AGENT }, 6500));
  });
}
async function fetchBuffer(url, headers = {}, timeoutMs = 7000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    return Buffer.from(await response.arrayBuffer());
  } finally { clearTimeout(timeout); }
}

function osloDateKey(value) {
  const date=value instanceof Date?value:new Date(value);
  if(Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Oslo',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
}
function fishingHourScore(item,fishType,position=null) {
  const fish=normalizeFishType(fishType);
  const hour=norwegianHour(new Date(item.time));
  const solar=position&&Number.isFinite(position.lat)&&Number.isFinite(position.lon)?solarLightProfile({hour,lat:position.lat,lon:position.lon,now:new Date(item.time),cloud:optionalNumber(item.cloud)??50}):null;
  const lowLight=solar?solar.lowLight:hour<=9||hour>=18;
  let score=38;
  let lightText='normale lysforhold';
  if(['sjoorret','orret'].includes(fish)) {
    if(solar&&fish==='sjoorret'){const light=seaTroutV51.lightConditions({...solar,cloud:optionalNumber(item.cloud)});score+=10+18*light.fade;lightText=light.label;}
    else if(lowLight){score+=28;lightText='gunstig morgen-/kveldslys';}
    else {score+=10;lightText='lysere dagperiode';}
  } else if(fish==='sei') {
    if(hour<=8||hour>=19){score+=25;lightText='lavt lys som ofte er aktuelt for sei';}
    else {score+=12;lightText='daglys';}
  } else if(fish==='makrell') {
    if((hour>=6&&hour<=11)||(hour>=16&&hour<=21)){score+=23;lightText='morgen-/ettermiddagsperiode for makrell';}
    else {score+=10;lightText='øvrig dagperiode';}
  } else if(fish==='abbor') {
    if((hour>=6&&hour<=11)||(hour>=16&&hour<=21)){score+=22;lightText='aktiv morgen-/kveldsperiode for abbor';}
    else {score+=9;lightText='roligere lysperiode';}
  } else if(fish==='gjedde') {
    if(lowLight){score+=20;lightText='morgen-/kveldslys for gjedde';}
    else {score+=12;lightText='dagperiode';}
  }
  const wind=optionalNumber(item.wind);
  let windText='vinddata mangler';
  const freshwater=isFreshwaterFish(fish);
  if(Number.isFinite(wind)) {
    if(wind>13){score-=14;windText='kraftig vind trekker ned';}
    else if(wind>10){score+=3;windText='frisk vind';}
    else if(wind>=(freshwater?1:2)&&wind<=(freshwater?7:9)){score+=20;windText='moderat vind';}
    else {score+=10;windText='svak vind';}
  }
  const cloud=optionalNumber(item.cloud);
  let cloudText='skydata mangler';
  if(Number.isFinite(cloud)) {
    if(cloud>=35&&cloud<=90){score+=16;cloudText='gunstig skydekke';}
    else if(cloud>90){score+=11;cloudText='tett skydekke';}
    else {score+=4;cloudText='klart vær';}
  }
  const precipitation=optionalNumber(item.precipitation);
  if(Number.isFinite(precipitation)&&precipitation>4) score-=8;
  return {score:clamp(Math.round(score),0,100),reason:`${lightText}, ${windText} og ${cloudText}`};
}
function bestFishingTimes(hourly=[],fishType='sjoorret',now=new Date()) {
  const source='MET Norway timeprognose + artstilpasset tommelfingerregel';
  const disclaimer='Veiledende forholdsscore – ikke fangstsannsynlighet eller garanti for fangst.';
  const today=osloDateKey(now);
  const usable=(Array.isArray(hourly)?hourly:[]).filter(item=>{
    const time=new Date(item?.time);
    return item&&today&&osloDateKey(time)===today&&!Number.isNaN(time.getTime())&&time.getTime()>=now.getTime()-15*60*1000;
  }).sort((a,b)=>new Date(a.time)-new Date(b.time));
  if(!usable.length) return {available:false,windows:[],source,disclaimer,message:'Ingen gjenværende timeprognose er tilgjengelig for i dag.'};
  const candidates=[];
  for(let i=0;i<usable.length;i++) {
    const group=[usable[i]];
    for(let j=i+1;j<usable.length&&group.length<3;j++) {
      const previous=new Date(group[group.length-1].time).getTime();
      const next=new Date(usable[j].time).getTime();
      if(next-previous>75*60*1000) break;
      group.push(usable[j]);
    }
    const scored=group.map(item=>fishingHourScore(item,fishType));
    const score=Math.round(scored.reduce((sum,item)=>sum+item.score,0)/scored.length);
    const start=group[0].time;
    const end=new Date(new Date(group[group.length-1].time).getTime()+60*60*1000).toISOString();
    const best=scored.slice().sort((a,b)=>b.score-a.score)[0];
    candidates.push({start,end,score,label:score>=82?'Svært gode forhold':score>=68?'Gode forhold':score>=52?'Brukbare forhold':'Svake forhold',reason:best.reason});
  }
  candidates.sort((a,b)=>b.score-a.score||new Date(a.start)-new Date(b.start));
  const windows=[];
  for(const candidate of candidates) {
    const overlaps=windows.some(existing=>new Date(candidate.start)<new Date(existing.end)&&new Date(candidate.end)>new Date(existing.start));
    if(!overlaps) windows.push(candidate);
    if(windows.length===3) break;
  }
  return {available:true,windows,source,disclaimer,generatedAt:new Date(now).toISOString()};
}

async function weather(lat, lon) {
  const key = `weather65:${lat.toFixed(3)},${lon.toFixed(3)}`;
  return cached(key, 30 * 60 * 1000, async () => {
    const url = `https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`;
    const json = await fetchJson(url, { 'User-Agent': MET_USER_AGENT });
    const series = json.properties.timeseries;
    const first = series[0];
    const details = first.data.instant.details;
    const next = first.data.next_1_hours || first.data.next_6_hours || {};
    const future = series[Math.min(3, series.length - 1)].data.instant.details;
    const temp = details.air_temperature ?? null;
    const futureTemp = future.air_temperature ?? temp;
    const pressure = details.air_pressure_at_sea_level ?? null;
    const futurePressure = future.air_pressure_at_sea_level ?? pressure;
    const hourly=series.slice(0,36).map(item=>{const instant=item.data?.instant?.details||{},nextHour=item.data?.next_1_hours||{};return {time:item.time,wind:instant.wind_speed??null,windDirection:instant.wind_from_direction??null,cloud:instant.cloud_area_fraction??null,temp:instant.air_temperature??null,pressure:instant.air_pressure_at_sea_level??null,precipitation:nextHour.details?.precipitation_amount??null,symbol:nextHour.summary?.symbol_code||null};});
    return {
      wind:details.wind_speed??null, windDirection:details.wind_from_direction??null, windGust:details.wind_speed_of_gust??null, cloud:details.cloud_area_fraction??null,
      temp, precipitation:next.details?.precipitation_amount??null,
      tempTrend:Number.isFinite(temp)&&Number.isFinite(futureTemp)?Number((futureTemp-temp).toFixed(1)):null,
      pressure, pressureTrend:Number.isFinite(pressure)&&Number.isFinite(futurePressure)?Number((futurePressure-pressure).toFixed(1)):null,
      symbol:next.summary?.symbol_code||null, observedAt:first.time, source:'MET Norway', hourly
    };
  });
}

function deriveMarineSummary(json={}) {
  const current=json.current||{};
  const hourly=json.hourly||{};
  const times=Array.isArray(hourly.time)?hourly.time:[];
  const levels=Array.isArray(hourly.sea_level_height_msl)?hourly.sea_level_height_msl:[];
  let index=0;
  if(current.time&&times.length){const target=new Date(current.time).getTime();let best=Infinity;times.forEach((time,i)=>{const distance=Math.abs(new Date(time).getTime()-target);if(distance<best){best=distance;index=i;}});}
  const currentLevel=Number.isFinite(current.sea_level_height_msl)?current.sea_level_height_msl:optionalNumber(levels[index]);
  const futureLevel=optionalNumber(levels[index+3]);
  const tideTrend3h=Number.isFinite(currentLevel)&&Number.isFinite(futureLevel)?Number((futureLevel-currentLevel).toFixed(2)):null;
  const tideState=!Number.isFinite(tideTrend3h)?null:tideTrend3h>0.03?'stigende':tideTrend3h<-0.03?'fallende':'nesten stille';
  let nextHigh=null,nextLow=null;
  for(let i=Math.max(1,index+1);i<Math.min(levels.length-1,index+30);i++){
    const prev=optionalNumber(levels[i-1]),cur=optionalNumber(levels[i]),next=optionalNumber(levels[i+1]);
    if(![prev,cur,next].every(Number.isFinite)) continue;
    if(!nextHigh&&cur>=prev&&cur>next) nextHigh={time:times[i],level:Number(cur.toFixed(2))};
    if(!nextLow&&cur<=prev&&cur<next) nextLow={time:times[i],level:Number(cur.toFixed(2))};
    if(nextHigh&&nextLow) break;
  }
  return {
    seaTemp:Number.isFinite(current.sea_surface_temperature)?current.sea_surface_temperature:null,
    waveHeight:Number.isFinite(current.wave_height)?current.wave_height:null,
    waveDirection:Number.isFinite(current.wave_direction)?current.wave_direction:null,
    wavePeriod:Number.isFinite(current.wave_period)?current.wave_period:null,
    seaLevel:Number.isFinite(currentLevel)?Number(currentLevel.toFixed(2)):null,
    currentVelocity:Number.isFinite(current.ocean_current_velocity)?current.ocean_current_velocity:null,
    currentDirection:Number.isFinite(current.ocean_current_direction)?current.ocean_current_direction:null,
    tideTrend3h,tideState,nextHigh,nextLow,observedAt:current.time||null,source:'Open-Meteo Marine',
    caveat:'Tidevann og havstrøm er modellverdier med begrenset nøyaktighet nær kysten; ikke bruk dem til navigasjon.'
  };
}

async function marine(lat,lon) {
  const data=await marineConditionsProvider.collect({lat,lon},{cached,fetchJson:conditionFetch.fetchJson,fetchText:conditionFetch.fetchText,userAgent:MET_USER_AGENT,barentsWatchClient});
  if(!data.available)throw new Error('Ingen ferske marine modelldata for valgt punkt.');
  return data;
}

function nearestSolar(readings,point,now=Date.now()) {
  const valid=readings.filter(value=>value&&Number.isFinite(value.value)&&Number.isFinite(Date.parse(value.time))&&Date.parse(value.time)<=now+60000&&now-Date.parse(value.time)<=75*60000);
  return localObs.nearest(valid,point,65);
}

async function measuredConditions(point,{freshwater=false,frostHeaders=null,now=Date.now()}={}) {
  const options={cached,fetchJson:conditionFetch.fetchJson,fetchText:conditionFetch.fetchText,userAgent:MET_USER_AGENT,frostHeaders,freshwater,now};
  const [regional,solar]=await Promise.allSettled([localObs.collect(point,options),nibioObs.collectSolar(point,options)]);
  const out=regional.status==='fulfilled'?regional.value:{point,status:{}};
  out.status=out.status||{};
  if(solar.status==='fulfilled'){
    const selected=nearestSolar([out.solar,solar.value.solar],point,now);
    out.solar=selected;
    out.status.nibio=solar.value.status;
    if(selected?.source==='NIBIO LMT')out.status.solar=solar.value.status;
    if(!selected)out.status.solar='ingen godkjent solmåling siste 75 minutter innen 65 km';
  }
  return out;
}

function stationCoordinates(station={}) {
  const lat=Number(station.latitude??station.lat??station.location?.latitude??station.coordinate?.latitude);
  const lon=Number(station.longitude??station.lon??station.lng??station.location?.longitude??station.coordinate?.longitude);
  return Number.isFinite(lat)&&Number.isFinite(lon)?{lat,lon}:null;
}
function latestObservation(series={}) {
  const observations=series.observations||series.data||series.values||[];
  const item=Array.isArray(observations)?observations.at(-1):null;
  const value=optionalNumber(item?.value??item?.observationValue??item?.v);
  return Number.isFinite(value)?{value,time:item?.time??item?.referenceTime??item?.dateTime??null}:null;
}
function lowerGlommaCoverage(lat,lon,waterName) {
  const [west,south,east,north]=LOWER_GLOMMA.bounds;
  if(lat<south||lat>north||lon<west||lon>east) return null;
  const name=String(waterName||'').trim();
  if(name&&!/gl[åo]m(m|v)|visterflo|greåkerelv|navnløst|ukjent vann/i.test(name)) return null;
  const stationDistance=distanceMeters(lat,lon,BATEROD.lat,BATEROD.lon);
  if(stationDistance<=500) return 'near-station';
  function nearLine(lines,maxDistance) {
    return lines.some(line=>line.slice(1).some(([x,y],i)=>{
      const [x0,y0]=line[i];
      return localDistanceToSegmentM(lat,lon,{lat:y0,lon:x0},{lat:y,lon:x})<=maxDistance;
    }));
  }
  if(geoJsonContainsPoint(LOWER_GLOMMA.visterflo,lon,lat)||nearLine(LOWER_GLOMMA.visterfloOutlet,225))
    return 'visterflo';
  if(nearLine(LOWER_GLOMMA.main,350))
    return lat>=59.2767&&stationDistance<=6000 ? 'near-station' : 'regional';
  return null;
}
function parseBaterodReadings(ascii,now=Date.now()) {
  function readSeries(name) {
    const row=ascii.match(new RegExp(`^${name}\\[\\d+\\]\\r?\\n([^\\r\\n]+)`,'m'));
    return row ? row[1].split(',').map(optionalNumber) : [];
  }
  const times=readSeries('time');
  function latest(name,min,max) {
    const values=readSeries(name);
    if(values.length!==times.length) return null;
    let latestTime=0,latestValue=null;
    for(let index=0;index<times.length;index++) {
      const time=times[index]*1000,value=values[index];
      if(time<=latestTime||time>now||value===null||value<min||value>max) continue;
      latestTime=time;
      latestValue=value;
    }
    return latestTime ? {value:latestValue,time:new Date(latestTime).toISOString()} : null;
  }
  return {waterTemp:latest('temp_water_avg',-2,40),turbidity:latest('turbidity_avg',0,Infinity)};
}
let pendingBaterodReadings=null;
function baterodReadings() {
  if(!pendingBaterodReadings) {
    pendingBaterodReadings=cached('niva:baterod-readings',15*60*1000,async()=>{
      try {
        const headers={'User-Agent':MET_USER_AGENT};
        const descriptor=await fetchText(`${BATEROD.endpoint}.dds`,headers,10000);
        const count=Number(descriptor.match(/\btime\[time\s*=\s*(\d+)\]/)?.[1]);
        if(!Number.isSafeInteger(count)||count<1) return null;
        const slice=encodeURIComponent(`[${Math.max(0,count-168)}:1:${count-1}]`);
        const fields=['time','temp_water_avg','turbidity_avg'].map(name=>name+slice).join(',');
        return parseBaterodReadings(await fetchText(`${BATEROD.endpoint}.ascii?${fields}`,headers,10000));
      } catch {
        return null;
      }
    }).finally(()=>{pendingBaterodReadings=null;});
  }
  return pendingBaterodReadings;
}
function datedWaterReading(item,now) {
  if(!item||!Number.isFinite(item.value)) return null;
  const observedAt=Date.parse(item.time);
  if(!Number.isFinite(observedAt)||observedAt>now) return null;
  const validUntil=observedAt+WATER_READING_MAX_AGE_MS;
  return {...item,validUntil,stale:now>validUntil};
}
let pendingYrWaterStations=null;
function yrWaterStations() {
  if(!pendingYrWaterStations) {
    pendingYrWaterStations=cached('yr:water-stations',10*60*1000,async()=>{
      const headers={'User-Agent':MET_USER_AGENT,'Accept':'application/json'};
      const page=offset=>fetchJson(`${YR_WATER_FEED}?limit=100&offset=${offset}`,headers,5500);
      const first=await page(0);
      const total=optionalNumber(first?.data?.total_matches)??0;
      const pages=await Promise.allSettled(Array.from({length:Math.max(0,Math.ceil(Math.min(total,1000)/100)-1)},(_,i)=>page((i+1)*100)));
      const rows=[first,...pages.filter(result=>result.status==='fulfilled').map(result=>result.value)]
        .flatMap(result=>result?.data?.temperatures||[]);
      const stations=new Map();
      for(const row of rows) {
        const lat=optionalNumber(row.lat),lon=optionalNumber(row.lon),value=optionalNumber(row.temperature_c);
        if(!row.location_id||!row.name||lat===null||lon===null||value===null||value<-2||value>31) continue;
        if(row.heated_water||row.heatedWater||/basseng|badeland|badstu|badstue|svømmehall|hotell|\bspa\b/i.test(row.name)) continue;
        stations.set(row.location_id,{lat,lon,stationName:row.name,source:'Badetemperaturer levert av Yr',sourceUrl:YR_WATER_PAGE,waterTemp:{value,time:row.time}});
      }
      return [...stations.values()];
    }).catch(()=>[]).finally(()=>{pendingYrWaterStations=null;});
  }
  return pendingYrWaterStations;
}
async function waterStationsForSearch(lat,lon,freshwater) {
  const [yr,niva,nve]=await Promise.all([
    yrWaterStations(),
    freshwater&&distanceMeters(lat,lon,BATEROD.lat,BATEROD.lon)<=NEARBY_WATER_LIMIT_M
      ? baterodReadings() : null,
    freshwater&&NVE_API_KEY ? nveWaterStations(lat,lon).catch(()=>[]) : []
  ]);
  const stations=[...yr,...nve];
  if(niva) stations.push({...BATEROD,...niva,sourceUrl:`${BATEROD.endpoint}.html`,waterType:'freshwater'});
  return stations;
}
function selectWaterReference({lat,lon,freshwater,area,areas=[],stations=[],now=Date.now()}) {
  const normalizeName=name=>String(name||'').toLocaleLowerCase('nb-NO').replace(/[^\p{L}\p{N}]+/gu,'').trim();
  const waterName=normalizeName(area?.name);
  let best=null;
  for(const station of stations) {
    const distanceM=distanceMeters(lat,lon,station.lat,station.lon);
    if(distanceM>NEARBY_WATER_LIMIT_M) continue;
    const waterTemp=datedWaterReading(station.waterTemp,now);
    const turbidity=datedWaterReading(station.turbidity,now);
    if(!waterTemp&&!turbidity) continue;
    const glomma=station.source==='NIVA' ? lowerGlommaCoverage(lat,lon,area?.name) : null;
    const stationArea=freshwaterAtPoint(station.lat,station.lon,areas);
    const inSameArea=area&&area.lookup!=='nominatim'&&pointIsInFreshwaterArea(station.lat,station.lon,area);
    const sameName=waterName&&waterName===normalizeName(station.stationName)&&distanceM<=2000;
    const sameWater=freshwater&&Boolean(glomma==='near-station'||inSameArea||sameName);
    const knownFreshwater=station.waterType==='freshwater'||Boolean(stationArea);
    if(!freshwater&&knownFreshwater) continue;
    const confirmed=Boolean(sameWater||glomma||knownFreshwater);
    const rank=sameWater&&waterTemp&&!waterTemp.stale ? 0 : sameWater&&waterTemp ? 1 : glomma&&waterTemp ? 2
      : confirmed&&waterTemp&&!waterTemp.stale ? 3 : confirmed&&waterTemp ? 4 : waterTemp&&!waterTemp.stale ? 5 : waterTemp ? 6 : 7;
    if(best&&(best.rank<rank||best.rank===rank&&best.distanceM<=distanceM)) continue;
    const caveat=sameWater ? 'Målt i samme vann eller elvestrekning. Lokale forhold kan avvike.'
      : glomma ? 'Regional referanse fra Baterød. Forhold nedstrøms og i vestre løp kan avvike.'
      : knownFreshwater ? 'Nærmeste tilgjengelige ferskvannsmåling. Temperaturen i fiskevannet kan avvike.'
      : 'Nærliggende badeplass. Vannmiljøet ved målepunktet er ikke bekreftet for fiskesonen.';
    best={rank,distanceM,available:true,stationName:station.stationName,stationId:station.id,source:station.source,
      sourceUrl:station.sourceUrl,waterTemp,turbidity,sameWater,caveat,
      usedInBiteGuide:Boolean(waterTemp&&!waterTemp.stale&&(sameWater||(freshwater&&(glomma||knownFreshwater))))};
  }
  if(!best) return {available:false,reason:'Fant ingen tilgjengelig vanntemperaturmåling innen 50 km.'};
  const {rank,distanceM,...reference}=best;
  return {...reference,distanceM:Math.round(distanceM)};
}
async function hydrology(lat,lon,freshwater=true) {
  const bounds=searchBoundsForBase(lat,lon,1200,14);
  const [stations,areas,other]=await Promise.all([
    waterStationsForSearch(lat,lon,freshwater),
    fetchNveFreshwaterAreas(bounds).catch(()=>[]),
    freshwater&&NVE_API_KEY ? nveHydrology(lat,lon).catch(()=>null) : null
  ]);
  const area=freshwaterAtPoint(lat,lon,areas);
  const reference=selectWaterReference({lat,lon,freshwater,area,areas,stations});
  if(!reference.available) return other?.available ? other : reference;
  return other?.stationId&&other.stationId===reference.stationId
    ? {...reference,stage:other.stage,discharge:other.discharge} : reference;
}
async function nveWaterStations(lat,lon) {
  const headers={'User-Agent':MET_USER_AGENT,'X-API-Key':NVE_API_KEY,'Accept':'application/json'};
  const [stations,series]=await Promise.all([
    cached('nve:stations:active',4*60*60*1000,()=>fetchJson('https://hydapi.nve.no/api/v1/Stations?Active=OnlyActive',headers,5500)),
    cached('nve:series:water-temperature',4*60*60*1000,()=>fetchJson('https://hydapi.nve.no/api/v1/Series?Parameter=1003',headers,5500))
  ]);
  const measured=new Set((series?.data||[]).map(item=>String(item.stationId)));
  const nearest=(stations?.data||[]).flatMap(station=>{
    const id=String(station.stationId??station.id??''),point=stationCoordinates(station);
    if(!point||!measured.has(id)) return [];
    const distance=distanceMeters(lat,lon,point.lat,point.lon);
    if(distance>NEARBY_WATER_LIMIT_M) return [];
    return [{...point,id,distance,stationName:station.stationName??station.name??id}];
  }).sort((a,b)=>a.distance-b.distance).slice(0,8);
  if(!nearest.length) return [];
  const ids=nearest.map(station=>station.id).sort().join(',');
  const params=new URLSearchParams({StationId:ids,Parameter:'1003'});
  const data=await cached(`nve:water-readings:${ids}`,15*60*1000,()=>fetchJson(`https://hydapi.nve.no/api/v1/Observations?${params}`,headers,5500));
  const readings=new Map((data?.data||[]).map(item=>[String(item.stationId),latestObservation(item)]));
  return nearest.flatMap(station=>{
    const waterTemp=readings.get(station.id);
    return waterTemp ? [{...station,waterTemp,waterType:'freshwater',source:'NVE HydAPI',
      sourceUrl:`https://sildre.nve.no/station/${encodeURIComponent(station.id)}`}] : [];
  });
}
async function nveHydrology(lat,lon) {
  if(!NVE_API_KEY) return {available:false,source:'NVE HydAPI',reason:'NVE_API_KEY er ikke konfigurert på serveren.',setup:'Legg gratis NVE HydAPI-nøkkel inn som miljøvariabel NVE_API_KEY.'};
  return cached(`hydrology:${lat.toFixed(2)},${lon.toFixed(2)}`,20*60*1000,async()=>{
    const headers={'User-Agent':MET_USER_AGENT,'X-API-Key':NVE_API_KEY,'Accept':'application/json'};
    const stationsJson=await cached('nve:stations:active',4*60*60*1000,()=>fetchJson('https://hydapi.nve.no/api/v1/Stations?Active=OnlyActive',headers,12000));
    const stations=Array.isArray(stationsJson?.data)?stationsJson.data:Array.isArray(stationsJson)?stationsJson:[];
    const nearest=stations.map(station=>{const c=stationCoordinates(station);return c?{station,c,distanceM:distanceMeters(lat,lon,c.lat,c.lon)}:null;}).filter(Boolean).sort((a,b)=>a.distanceM-b.distanceM)[0];
    if(!nearest) return {available:false,source:'NVE HydAPI',reason:'Fant ingen NVE-stasjon med koordinater.'};
    const stationId=nearest.station.stationId??nearest.station.id;
    const stationName=nearest.station.stationName??nearest.station.name??String(stationId||'NVE-stasjon');
    if(!stationId) return {available:false,source:'NVE HydAPI',reason:'Nærmeste stasjon mangler stasjons-ID.'};
    const params=new URLSearchParams({StationId:String(stationId),Parameter:'1000,1001,1003'});
    const obs=await fetchJson(`https://hydapi.nve.no/api/v1/Observations?${params}`,headers,10000);
    const series=Array.isArray(obs?.data)?obs.data:[];
    const values={};
    for(const item of series){const parameter=Number(item.parameter??item.parameterId);const last=latestObservation(item);if(!last)continue;if(parameter===1000)values.stage=last;if(parameter===1001)values.discharge=last;if(parameter===1003)values.waterTemp=last;}
    return {available:true,source:'NVE HydAPI',stationId:String(stationId),stationName,distanceM:Math.round(nearest.distanceM),...values,caveat:nearest.distanceM>20000?'Nærmeste målestasjon er over 20 km unna og bør bare brukes som regional referanse.':'Målestasjonen kan ligge i et annet vassdrag; bruk dataene som referanse, ikke som lokal fasit.'};
  });
}

function lonLatToTile(lon, lat, z) {
  const n = 2 ** z; const latRad = lat * Math.PI / 180;
  const x = (lon + 180) / 360 * n;
  const y = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n;
  return { xi: Math.floor(x), yi: Math.floor(y), px: Math.floor((x % 1) * 256), py: Math.floor((y % 1) * 256) };
}
async function getOsmPngTile(x, y, z) {
  return cached(`tile:${z}:${x}:${y}`, 12 * 60 * 60 * 1000, async () => {
    const sub = ['a','b','c'][Math.abs(x + y) % 3];
    return pngParser().sync.read(await fetchBuffer(`https://${sub}.tile.openstreetmap.org/${z}/${x}/${y}.png`, { 'User-Agent': MET_USER_AGENT }));
  });
}
async function isWater(lat, lon, zoom = 14) {
  const pause = yieldIfBusy(); if (pause) await pause;
  const z = clamp(Math.round(zoom), 13, 15); const tile = lonLatToTile(lon, lat, z); const png = await getOsmPngTile(tile.xi, tile.yi, z);
  let votes = 0;
  for (const [dx,dy] of [[0,0],[2,0],[-2,0],[0,2],[0,-2]]) {
    const x = clamp(tile.px + dx, 0, 255), y = clamp(tile.py + dy, 0, 255), i = (y * png.width + x) * 4;
    const [r,g,b,a] = [png.data[i],png.data[i+1],png.data[i+2],png.data[i+3]];
    if (a > 200 && b >= 170 && g >= 155 && r <= 210 && b - r >= 10) votes++;
  }
  return votes >= 3;
}

async function nearCoastInfo(lat, lon, width, height, zoom) {
  if (!(await isWater(lat, lon, zoom))) return null;
  const dLon = clamp(width * 0.018, 0.00055, 0.0022), dLat = clamp(height * 0.026, 0.00045, 0.0018);
  const dirs = [{lat,lon:lon+dLon,vx:1,vy:0},{lat,lon:lon-dLon,vx:-1,vy:0},{lat:lat+dLat,lon,vx:0,vy:1},{lat:lat-dLat,lon,vx:0,vy:-1},{lat:lat+dLat,lon:lon+dLon,vx:1,vy:1},{lat:lat+dLat,lon:lon-dLon,vx:-1,vy:1},{lat:lat-dLat,lon:lon+dLon,vx:1,vy:-1},{lat:lat-dLat,lon:lon-dLon,vx:-1,vy:-1}];
  // Independent map lookups: run together so cold tiles are fetched in parallel.
  const water = await Promise.all(dirs.map(direction => isWater(direction.lat, direction.lon, zoom)));
  const land = dirs.filter((_, index) => !water[index]);
  if (!land.length) return null;
  const avg = land.reduce((a,d) => ({ vx:a.vx+d.vx, vy:a.vy+d.vy }), {vx:0,vy:0});
  const normal = Math.atan2(avg.vy, avg.vx);
  return { tangent: normal + Math.PI / 2, coastNormal: ((90-normal * 180 / Math.PI) + 360) % 360, landCount: land.length, quality: clamp(land.length / 4, 0.25, 1) };
}
function makeRibbon(lat, lon, angle, length, width) {
  const dx=Math.cos(angle),dy=Math.sin(angle),px=-dy,py=dx,left=[],right=[],count=10;
  for (let i=0;i<count;i++) { const t=i/(count-1)-0.5,wob=Math.sin(i*1.4)*0.12,cx=lon+dx*length*t+px*width*wob,cy=lat+dy*length*t*0.62+py*width*wob*0.42,local=width*(0.45+0.55*Math.sin(Math.PI*i/(count-1))); left.push([cy+py*local*0.6,cx+px*local]); right.unshift([cy-py*local*0.6,cx-px*local]); }
  return left.concat(right);
}
async function polygonMostlyWater(poly, zoom) {
  const center=poly.reduce((a,p)=>[a[0]+p[0]/poly.length,a[1]+p[1]/poly.length],[0,0]); const samples=[center,...poly.filter((_,i)=>i%3===0).slice(0,7)];
  const ok=(await Promise.all(samples.map(([lat,lon])=>isWater(lat,lon,zoom)))).filter(Boolean).length;
  return ok >= Math.ceil(samples.length*0.7);
}
function freshwaterCandidateGrid(areas=[],{west,south,east,north}={}) {
  const points=[];
  const viewWidth=Math.max(east-west,Number.EPSILON),viewHeight=Math.max(north-south,Number.EPSILON);
  for(const area of areas) {
    if(!Array.isArray(area.ring)||area.ring.length<4) continue;
    const minLat=Math.max(south,Math.min(...area.ring.map(point=>point.lat)));
    const maxLat=Math.min(north,Math.max(...area.ring.map(point=>point.lat)));
    const minLon=Math.max(west,Math.min(...area.ring.map(point=>point.lon)));
    const maxLon=Math.min(east,Math.max(...area.ring.map(point=>point.lon)));
    if(!(minLat<maxLat&&minLon<maxLon)) continue;
    const rows=clamp(Math.ceil((maxLat-minLat)/viewHeight*28),6,28);
    const cols=clamp(Math.ceil((maxLon-minLon)/viewWidth*40),6,40);
    for(let row=0;row<rows;row++) for(let col=0;col<cols;col++) {
      const lat=minLat+(row+.5)*(maxLat-minLat)/rows;
      const lon=minLon+(col+.5)*(maxLon-minLon)/cols;
      if(!pointIsInFreshwaterArea(lat,lon,area)) continue;
      points.push({lat,lon,seed:Math.sin(lat*911+lon*613)});
    }
  }
  return points.sort((a,b)=>b.seed-a.seed).slice(0,MAX_ZONE_CANDIDATES);
}

function candidateGrid(west,south,east,north,fishType='sjoorret') {
  const points=[]; const rows=28,cols=40;
  const speciesSalt={sjoorret:0,makrell:7.31,sei:13.77}[fishType]||0;
  for(let r=1;r<rows;r++) for(let c=1;c<cols;c++) { if((r*11+c*7)%3) continue; const lon=west+(east-west)*c/cols,lat=south+(north-south)*r/rows; points.push({lat,lon,seed:Math.sin(lat*911+lon*613+speciesSalt)}); }
  return points.sort((a,b)=>b.seed-a.seed).slice(0,MAX_ZONE_CANDIDATES);
}
// Whole-area depth samples: bounded to at most four batches, cached separately
// from weather and ranking; no shoreline requirement for confirmed sea cells.
// A failed Kartverket grid lookup is remembered briefly. Without this every
// request repeated up to three slow attempts (12+15+18 s) before falling back.
const marineSearchFailures=new Map(),MARINE_SEARCH_FAILURE_TTL_MS=10*60*1000;
async function marineSearchCells(bounds,{fetchBatch=points=>kartverketPointBatch(points,{attempts:2,timeoutMs:6000}),now=Date.now}={}){
  const plan=marineStructure.gridPlan(bounds);
  const key='marine-search-v52:'+['west','south','east','north'].map(k=>bounds[k].toFixed(5)).join(',')+':'+plan.rows+'x'+plan.cols;
  const failure=marineSearchFailures.get(key);
  if(failure&&now()-failure.at<MARINE_SEARCH_FAILURE_TTL_MS)throw new Error(failure.message);
  marineSearchFailures.delete(key);
  try{return await cached(key,6*60*60*1000,async()=>{
    const batches=[];for(let i=0;i<plan.points.length;i+=50)batches.push(plan.points.slice(i,i+50));
    const settled=await Promise.allSettled(batches.map(batch=>fetchBatch(batch)));
    const cells=[];settled.forEach((result,i)=>{if(result.status!=='fulfilled')return;result.value.forEach((p,j)=>{
      const v=classifyKartverketHeight(p);cells.push({...batches[i][j],...v,dataSource:String(p?.datakilde||p?.dataKilde||'')});
    });});
    const valid=cells.filter(c=>c.isSea||c.isLand).length;
    if(valid<Math.max(1,Math.ceil(plan.points.length*.65)))throw new Error('For få lokale dybde-/landprøver fra Kartverket');
    return {plan,cells,valid};
  });}catch(error){
    if(marineSearchFailures.size>200)marineSearchFailures.clear();
    marineSearchFailures.set(key,{at:now(),message:error.message||String(error)});throw error;
  }
}
async function verifiedCastSuggestion(point,primaryBearing,zoom,checkWater=isWater){
  if(!Number.isFinite(primaryBearing))return null;
  // Try both directions along the contour, never blindly draw over dry land.
  for(const length of [60,35]){
    for(const bearing of [primaryBearing,(primaryBearing+180)%360]){
      const checks=Array.from({length:Math.ceil(length/10)+1},(_,i)=>destinationPoint(point.lat,point.lon,bearing,length*i/Math.ceil(length/10)));
      try{if(!checks.some(p=>isNearOfficialNoFishingZone(p.lat,p.lon))&&(await Promise.all(checks.map(p=>checkWater(p.lat,p.lon,Math.max(15,zoom))))).every(Boolean))
        return {bearing:Math.round(bearing)%360,lengthM:length,end:checks[checks.length-1],basis:'Veiledende kast langs beregnet kant; kontrollert med vannmaske.'};
      }catch{return null;}
    }
  }
  return null;
}
// Kartverket fallback samples independently of OSM; never use arbitrary offshore points.
async function terrainShoreCandidates(bounds,{sample=kartverketPointBatch}={}){
  const key='shore-terrain55:'+['west','south','east','north'].map(k=>bounds[k].toFixed(5)).join(',');
  return cached(key,30*60000,async()=>{
    const plan=marineStructure.gridPlan(bounds);
    const read=async points=>{const groups=[];for(let i=0;i<points.length;i+=50)groups.push(points.slice(i,i+50));const out=await Promise.allSettled(groups.map(group=>sample(group,{attempts:1,timeoutMs:7000})));return groups.flatMap((group,i)=>group.map((p,j)=>{const row=out[i].status==='fulfilled'?out[i].value?.[j]:null;return {...p,...classifyKartverketHeight(row),terrain:row?.terreng||row?.terrengtype||null,dataSource:String(row?.datakilde||row?.dataKilde||'')};}));};
    const cells=await read(plan.points);if(cells.filter(c=>shoreAccess.terrainClass(c)).length<Math.ceil(plan.points.length*.55))throw new Error('For få land-/dybdeprøver fra Kartverket');
    const edges=shoreAccess.terrainEdges(cells),points=edges.flatMap(e=>e.points),values=await read(points);let offset=0;
    const refined=edges.map(e=>{const rows=values.slice(offset,offset+e.points.length);offset+=e.points.length;return rows;});
    return {points:shoreAccess.terrainCandidates(edges,refined,bounds),samples:cells.length+points.length};
  });
}
// Last-resort shore fallback when both Kartverket and Overpass fail: the OSM
// map-tile water mask. A water sample counts only when a land pixel lies within
// 50 m; the cast origin is that land sample, so the 60 m cast limit holds.
async function maskShoreCandidates(bounds,{checkWater=isWater,zoom=15,maxSamples=144,maxPoints=120}={}){
  const {west,south,east,north}=bounds;
  const widthM=distanceMeters(south,west,south,east),heightM=distanceMeters(south,west,north,west);
  const step=Math.max(40,Math.sqrt(Math.max(1,widthM*heightM)/maxSamples));
  const rows=Math.max(1,Math.min(40,Math.floor(heightM/step))),cols=Math.max(1,Math.min(40,Math.floor(widthM/step)));
  const z=Math.max(15,Math.round(zoom)),out=[],seen=new Set();
  for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
    const p={lat:south+(north-south)*(r+.5)/rows,lon:west+(east-west)*(c+.5)/cols};
    if(isNearOfficialNoFishingZone(p.lat,p.lon)||!(await checkWater(p.lat,p.lon,z)))continue;
    let best=null;
    for(const d of [10,20,30,40,50]){
      for(let b=0;b<360;b+=45){const q=destinationPoint(p.lat,p.lon,b,d);if(!(await checkWater(q.lat,q.lon,z))){best={origin:q,distanceM:d};break;}}
      if(best)break;
    }
    if(!best||best.distanceM<15)continue;
    const key=p.lat.toFixed(5)+','+p.lon.toFixed(5);if(seen.has(key))continue;seen.add(key);
    const point={...p,shore:{origin:{lat:best.origin.lat,lon:best.origin.lon},distanceM:shoreAccess.distance(best.origin,p),bearing:shoreAccess.bearing(best.origin,p),source:'OpenStreetMap vannmaske (kartfliser)',method:'water-mask',estimated:true},group:out.length};
    if(shoreAccess.validShore(point))out.push(point);
    if(out.length>=maxPoints)return out;
  }
  return out;
}
// OSM coastline geometry defines the alternate cast origin.
async function fetchShoreLines(bounds){
  const {west,south,east,north}=bounds;
  if(distanceMeters(south,west,north,east)>22000)throw new Error('Zoom nærmere land for 60 m kastanalyse.');
  const pad=.0015,plon=pad/Math.max(.3,Math.cos((south+north)/2*Math.PI/180));
  const box=[south-pad,west-plon,north+pad,east+plon].map(v=>v.toFixed(5)).join(',');
  return cached('shore54:'+box,6*3600000,async()=>{
    const query='[out:json][timeout:10];way["natural"="coastline"]('+box+');out geom;';
    let lastError;
    for(const endpoint of OVERPASS_ENDPOINTS){
      try{const json=parseOverpassJson(await postFormText(endpoint,{data:query},12000));
        return (json.elements||[]).filter(x=>x.type==='way'&&Array.isArray(x.geometry)).map(x=>x.geometry.map(p=>({lat:p.lat,lon:p.lon})));
      }catch(error){lastError=error;}
    }
    throw lastError||new Error('Kystlinjen svarte ikke');
  });
}
async function shorePointConfirmed(point,{freshwater=false,area=null,zoom=15,checkWater=isWater}={}){
  if(!shoreAccess.validShore(point)||freshwater&&(!area||area.lookup==='nominatim'))return false;
  const s=point.shore,checks=[.35,.65,1].map(f=>shoreAccess.destination(s.origin,s.bearing,s.distanceM*f));
  if(freshwater)return checks.every(p=>pointIsInFreshwaterArea(p.lat,p.lon,area));
  if([s.origin,...checks].some(p=>isNearOfficialNoFishingZone(p.lat,p.lon)))return false;
  if(s.method==='terrain')return shoreAccess.terrainProof(point);
  // Map-water check of the full casting corridor after the mapped shoreline.
  return (await Promise.all(checks.map(p=>checkWater(p.lat,p.lon,Math.max(15,zoom))))).every(Boolean);
}
// Regional providers are shared across at most three points. Havvarsel is then
// queried at each fishing point: an 800 m grid boundary can pass between two
// points less than 250 m apart. Bounded concurrency avoids a request burst.
// Per-point refinement has a total time budget. Points that are not refined in
// time keep the validated regional values, so a slow upstream (BarentsWatch,
// Havvarsel) can delay the zone list by at most budgetMs instead of N×timeout.
const ZONE_MARINE_BUDGET_MS=Number(process.env.ZONE_MARINE_BUDGET_MS)||7000,ZONE_MARINE_POINT_TIMEOUT_MS=4000;
async function marineForZones(zones,fallback,fetchMarine=marine,refineMarine=null,{budgetMs=ZONE_MARINE_BUDGET_MS,concurrency=4}={}){
  const cells=new Map(),cellKey=p=>p.lat.toFixed(2)+','+p.lon.toFixed(2),pointKey=p=>p.lat.toFixed(4)+','+p.lon.toFixed(4);
  for(const zone of zones){
    const p=zone.marker,key=cellKey(p);
    if(cells.has(key)||cells.size>=3)continue;
    cells.set(key,Promise.resolve().then(()=>fetchMarine(p.lat,p.lon)).catch(()=>null));
  }
  await Promise.all(cells.values());
  const regional=new Map();for(const [key,value] of cells)regional.set(key,await value);
  const refine=refineMarine||(fetchMarine===marine?(base,point)=>marineConditionsProvider.refineForPoint(base,point,{cached,fetchJson:conditionFetch.fetchJson,userAgent:MET_USER_AGENT,barentsWatchClient,timeoutMs:ZONE_MARINE_POINT_TIMEOUT_MS}):null);
  const exact=new Map(),queue=[...new Map(zones.slice(0,MAX_ZONE_COUNT).map(z=>[pointKey(z.marker),z.marker])).entries()];
  const regionalAt=point=>{const local=marineConditionsProvider.revalidateForPoint(regional.get(cellKey(point))||fallback,point);return local?.available?local:null;};
  let cursor=0,expired=false,timer=null;
  const deadline=new Promise(resolve=>{timer=setTimeout(()=>{expired=true;resolve();},Math.max(0,budgetMs));});
  const workers=Promise.all(Array.from({length:Math.min(Math.max(1,concurrency),queue.length)},async()=>{
    while(!expired&&cursor<queue.length){
      const [key,point]=queue[cursor++],base=regional.get(cellKey(point))||fallback;
      let local;
      try{local=refine?await refine(base,point):marineConditionsProvider.revalidateForPoint(base,point);}
      catch{local=marineConditionsProvider.revalidateForPoint(base,point);}
      if(!expired)exact.set(key,local?.available?local:null);
    }
  }));
  try{await Promise.race([workers,deadline]);}finally{clearTimeout(timer);expired=true;}
  for(const [key,point] of queue)if(!exact.has(key))exact.set(key,regionalAt(point));
  return zone=>exact.get(pointKey(zone.marker))||null;
}
async function generateZones({west,south,east,north,zoom}, currentWeather, selectedFishType='sjoorret', options={}) {
  const analysisTime=new Date();
  const goal=normalizeGoal(options.goal),fishingMode=shoreAccess.normalizeMode(options.fishingMode),landMode=fishingMode==='shore';
  const zoneLimit=clamp(Number(options.limit)||MAX_ZONE_COUNT,1,MAX_ZONE_COUNT);
  const base=Number.isFinite(options.baseLat)&&Number.isFinite(options.baseLon)?{lat:options.baseLat,lon:options.baseLon}:null;
  const radiusM=Number.isFinite(options.radiusM)&&options.radiusM>0?clamp(options.radiusM,100,10000):null;
  const fishType = normalizeFishType(selectedFishType);
  const marineConditions = options.marine || null;
  const moon = options.moon || moonInfo();
  const environment = {...(currentWeather||{}),moonIllumination:moon.illumination};
  const freshwater = isFreshwaterFish(fishType);
  const waterType = freshwater ? 'freshwater' : 'saltwater';
  const environmentAt=point=>({...environment,...(!freshwater?marineConditionsProvider.revalidateForPoint(marineConditions,point,{now:analysisTime.getTime()}):{})});
  let habitatError=null;
  const habitatContextPromise=freshwater?Promise.resolve(null):fetchMarineHabitatContext({west,south,east,north}).catch(error=>{habitatError=error.message||String(error);return {available:false,coveragePercent:0,layers:{},source:'Marine habitatdata utilgjengelig'};});
  const width=east-west,height=north-south,zones=[]; let tested=0,rejected=0,maskError=null,depthError=null,freshwaterMaskError=null,restrictedWaters=0;
  let freshwaterDepthError=null;
  // Dybdegrid trenger bare bbox: start den parallelt med vannlookupen under.
  const freshwaterBathyPromise=freshwater?nveFreshwaterBathymetryGrid({west,south,east,north,zoom,quality:'mobile'}).catch(error=>{freshwaterDepthError=error.message||String(error);return null;}):null;
  let freshwaterAreas=[];
  let freshwaterLookup='OSM geometri';
  if(freshwater) {
    // NVE's lake polygons are the stable first choice for Norwegian lakes. OSM remains the
    // fallback for rivers, very small waters and places not represented in NVE's lake database.
    try{
      freshwaterAreas=await fetchNveFreshwaterAreas({west,south,east,north});
      if(freshwaterAreas.length)freshwaterLookup='NVE Innsjødatabase';
    }catch(error){freshwaterMaskError=error.message||String(error);}
    if(!freshwaterAreas.length){
      try {
        freshwaterAreas=await fetchFreshwaterAreas({west,south,east,north});freshwaterLookup='OSM geometri';
        if(!freshwaterAreas.length){
          const fallback=await fetchNominatimWater({west,south,east,north});
          freshwaterAreas=fallback?[fallback]:[];
          if(fallback) freshwaterLookup='OSM punktkontroll + kartvann';
        }
        if(freshwaterAreas.length)freshwaterMaskError=null;
      } catch(error) {
        try {
          const fallback=await fetchNominatimWater({west,south,east,north});
          freshwaterAreas=fallback?[fallback]:[];
          if(fallback){freshwaterLookup='OSM punktkontroll + kartvann';freshwaterMaskError=null;}
        } catch(fallbackError) { freshwaterMaskError=fallbackError.message||error.message||freshwaterMaskError||String(fallbackError); }
      }
    }
  }
  let freshwaterBathy=null;
  if(freshwater)freshwaterBathy=await freshwaterBathyPromise;
  const photoCandidates=freshwater?VISTERFLO_AERIAL_HINTS.filter(({lat,lon})=>lat>=south&&lat<=north&&lon>=west&&lon<=east)
    .map(photoHint=>({lat:photoHint.lat,lon:photoHint.lon,photoHint})):[];
  const habitatContext=await habitatContextPromise;
  let marineGrid=null,marineGridError=null,marineCandidates=[];
  if(fishType==='sjoorret'&&!landMode){
    try{marineGrid=await marineSearchCells({west,south,east,north});marineCandidates=marineStructure.analyseCells(marineGrid.plan,marineGrid.cells,(lat,lon)=>marineHabitatAtPoint(lat,lon,habitatContext));}
    catch(error){marineGridError=error.message||String(error);}
  }
  const grid=freshwater?freshwaterCandidateGrid(freshwaterAreas,{west,south,east,north}):marineGrid?marineCandidates:candidateGrid(west,south,east,north,fishType);
  let shoreError=null,shoreCandidates=[],shoreSource=null,shoreSamples=null;
  if(landMode){
    const bounds={west,south,east,north};
    if(!freshwater){
      try{
        const result=await terrainShoreCandidates(bounds);
        shoreCandidates=result.points.filter(p=>(!base||!radiusM||distanceMeters(base.lat,base.lon,p.lat,p.lon)<=radiusM)&&!isNearOfficialNoFishingZone(p.lat,p.lon)&&!isNearOfficialNoFishingZone(p.shore.origin.lat,p.shore.origin.lon));
        shoreSamples=result.samples;if(shoreCandidates.length)shoreSource='Kartverket land- og dybdeprøver';
      }catch(error){shoreError='Kartverket: '+(error.message||String(error));}
    }
    if(!shoreCandidates.length){
      try{
        const lines=freshwater?freshwaterAreas.filter(a=>a.lookup!=='nominatim').flatMap(a=>[a.ring,...(a.holes||[])]):await fetchShoreLines(bounds);
        shoreCandidates=shoreAccess.shorelineSamples(lines,bounds,{bothSides:freshwater,maxPoints:120});if(shoreCandidates.length){shoreError=null;shoreSource=freshwater?'NVE/OSM vanngeometri':'OpenStreetMap kystlinje';}
        else shoreError=(shoreError?shoreError+' · ':'')+'Ingen kartlagt vannkant i valgt utsnitt.';
      }catch(error){shoreError=(shoreError?shoreError+' · ':'')+'Kystlinje: '+(error.message||String(error));}
    }
    if(!shoreCandidates.length&&!freshwater){
      try{
        shoreCandidates=(await maskShoreCandidates(bounds,{zoom})).filter(p=>!base||!radiusM||distanceMeters(base.lat,base.lon,p.lat,p.lon)<=radiusM);
        if(shoreCandidates.length)shoreSource='OpenStreetMap vannmaske (reserve)';
      }catch(error){shoreError=(shoreError?shoreError+' · ':'')+'Vannmaske: '+(error.message||String(error));}
    }
    if(shoreCandidates.length)shoreError=null;
  }
  const candidates=landMode?shoreCandidates:[...photoCandidates,...(freshwaterMaskError?[]:grid)];
  const preselectLimit=Math.min(36,Math.max(zoneLimit*2,20));
  for (const point of candidates) {
    if (!marineGrid&&zones.length>=preselectLimit) break; tested++;
    try {
      if(base&&radiusM&&distanceMeters(base.lat,base.lon,point.lat,point.lon)>radiusM){rejected++;continue;}
      if(!freshwater&&isNearOfficialNoFishingZone(point.lat,point.lon)){restrictedWaters++;rejected++;continue;}
      const freshwaterArea=freshwater?freshwaterAtPoint(point.lat,point.lon,freshwaterAreas):null;
      if(freshwater&&!freshwaterArea&&!point.photoHint){rejected++;continue;}
      if(freshwaterArea?.restricted){restrictedWaters++;rejected++;continue;}
      if(landMode&&!(await shorePointConfirmed(point,{freshwater,area:freshwaterArea,zoom}))){rejected++;continue;}
      const fallbackFreshwater=freshwater&&(!freshwaterArea||freshwaterArea.lookup==='nominatim');
      // A Nominatim fallback is only a coarse bounding box. Never trust the box as
      // water geometry: verify the actual map pixel and derive the shoreline from
      // the rendered OSM water mask so recommendations cannot spill onto land.
      let coast=landMode?{tangent:null,coastNormal:(point.shore.bearing+180)%360,quality:.65,shorelineShape:'Kartlagt strandlinje',orientationBasis:point.shore.source}:marineGrid?{tangent:null,coastNormal:Number.isFinite(point.structure?.shallowBearing)?point.structure.shallowBearing:null,orientationBasis:point.structure?.orientationBasis??null,quality:point.landNearby?.65:.45,shorelineShape:point.locationKind}
        :freshwater
        ? (fallbackFreshwater ? await nearCoastInfo(point.lat,point.lon,width,height,zoom) : freshwaterCoastInfo(point.lat,point.lon,freshwaterArea))
        : await nearCoastInfo(point.lat,point.lon,width,height,zoom);
      if(!coast&&point.photoHint&&await isWater(point.lat,point.lon,15))
        coast={tangent:null,coastNormal:null,quality:.62,shorelineShape:'Grunne avlest fra flyfoto'};
      if(!coast){rejected++;continue;}
      const polygon=landMode||freshwater||marineGrid?[]:makeRibbon(point.lat,point.lon,coast.tangent,width*0.045,width*0.0055);
      const waterConfirmed=landMode?true:marineGrid?point.isSea&&point.depth>0: freshwater ? (fallbackFreshwater ? await isWater(point.lat,point.lon,point.photoHint?15:zoom) : true) : await polygonMostlyWater(polygon,zoom);
      if(!waterConfirmed){rejected++;continue;}
      const exposure=fishType==='sjoorret'&&Number.isFinite(coast.coastNormal)?windExposure(currentWeather?.windDirection,(coast.coastNormal+180)%360):windExposure(currentWeather?.windDirection,coast.coastNormal); const hour=norwegianHour(analysisTime); const scoring=computeScore({...environmentAt(point),coastQuality:coast.quality,exposure,hour,fishType});
      const measured=freshwaterBathy?freshwaterStructureFromGrid(freshwaterBathy,point.lat,point.lon):null;
      const structureBonus=measured?.structure?.score>=78?4:0;
      const initialScore=scoring.score+(point.photoHint?5:0)+structureBonus;
      zones.push({fishingMode,shore:landMode?{...point.shore,distanceM:Math.round(point.shore.distanceM*10)/10}:null,id:`zone-${zones.length+1}-${Math.round(point.lat*10000)}-${Math.round(point.lon*10000)}`,score:initialScore,name:scoring.score>=82?'Svært høy':scoring.score>=68?'Høy':'Moderat',breakdown:scoring.breakdown,polygon,marker:{lat:point.lat,lon:point.lon},distanceM:base?Math.round(distanceMeters(base.lat,base.lon,point.lat,point.lon)):null,castBearing:Number.isFinite(point.structure?.edgeBearing)?Math.round((point.structure.edgeBearing+90)%360):Number.isFinite(coast.tangent)?Math.round(((90-coast.tangent*180/Math.PI)+360)%360):null,goal,photoHint:point.photoHint||null,_point:point,_coast:coast,_exposure:exposure,_hour:hour,_measuredStructure:measured,_freshwaterName:freshwaterArea?.name||(point.photoHint?'Visterflo':null)});
    } catch(error) { maskError=error.message; rejected++; if(!freshwater&&tested>12&&!zones.length) break; }
  }
  const regionalWind=await windField.fetchField(zones.length?zones.map(z=>z.marker):[{lat:(south+north)/2,lon:(west+east)/2}],{cached,fetchJson,userAgent:MET_USER_AGENT,now:analysisTime.getTime(),fetchWeather:weather});
  const weatherAt=zone=>localObs.effectiveWeather(windField.atPoint(regionalWind,zone.marker,currentWeather,analysisTime.getTime()),options.observations,zone.marker,analysisTime.getTime());
  for(const z of zones){const wx=weatherAt(z),normal=z._coast.coastNormal;z._exposure=windExposure(wx?.windDirection,fishType==='sjoorret'&&Number.isFinite(normal)?(normal+180)%360:normal);const sc=computeScore({...environmentAt(z.marker),...(wx||{}),coastQuality:z._coast.quality,exposure:z._exposure,hour:z._hour,fishType});z.score=sc.score+(z.photoHint?5:0)+(z._measuredStructure?.structure?.score>=78?4:0);}
  zones.sort((a,b)=>b.score-a.score);
  if(!marineGrid&&zones.length>zoneLimit) zones.splice(zoneLimit);
  // All measured candidates receive depth/habitat ranking before selection.
  if(marineGrid){
    for(const z of zones){const p=z._point,depth={meters:p.depth},structure=p.structure,habitat=p.habitat;
      const local=computeHabitatScore({fishType,coastQuality:z._coast.quality,depth,structure,habitat,goal});
      const live=computeLiveScore({...environmentAt(z.marker),...(weatherAt(z)||{}),lat:p.lat,lon:p.lon,now:analysisTime,coastQuality:z._coast.quality,exposure:z._exposure,hour:z._hour,depthMeters:p.depth,fishType});
      z.score=clamp(Math.round(local.score*.57+live.score*.43),0,100);
    }
    zones.sort((a,b)=>b.score-a.score||b._point.priority-a._point.priority);
    const spacing=Math.max(35,Math.min(100,marineGrid.plan.spacingM*.85));
    const picked=marineStructure.separatedRanked(zones,zoneLimit,spacing,(a,b)=>distanceMeters(a.marker.lat,a.marker.lon,b.marker.lat,b.marker.lon));
    zones.splice(0,zones.length,...picked);
  }
  const marineAt=freshwater?()=>null:await marineForZones(zones,marineConditions);
  await Promise.all(zones.map(async zone => {
    const zoneMarine=marineAt(zone),zoneWeather=weatherAt(zone);
    const zoneEnvironment={...environment,...(zoneWeather||{}),...(zoneMarine||{})};
    const displayedWeather=zoneWeather?{...zoneWeather}:null;if(displayedWeather)delete displayedWeather.hourly;
    zone.conditions={point:{...zone.marker},analysisAt:analysisTime.toISOString(),weather:displayedWeather,marine:zoneMarine};
    let depth=null,offshoreDepth=null,structure=null;
    if (freshwater) {
      const freshInfo=zone._measuredStructure;
      if(Number.isFinite(freshInfo?.depth))depth={meters:freshInfo.depth,category:freshInfo.depth<=2?'shallow':freshInfo.depth<=8?'mid':'deep',source:'NVE Dybdekart',resolutionM:freshwaterBathy.samplingApproxM||null,estimated:true,survey:freshwaterBathy.survey||null};
      structure=freshInfo?.structure||{available:false,label:'Ingen oppmålt NVE-dybde ved punktet',score:null,slopeMPer100:null,depthDelta:null,offshoreDepth:null,offshoreDistanceM:null};
      if(!structure.available&&zone._coast?.shorelineShape&&zone._coast.shorelineShape!=='Jevn vannkant'){structure={...structure,available:true,kind:'shoreline',label:zone._coast.shorelineShape,score:zone._coast.shorelineShape.startsWith('Odde')?84:74};}
    } else if(marineGrid){
      const p=zone._point;depth={meters:p.depth,category:p.depth<=2?'shallow':p.depth<=8?'mid':'deep',source:'Kartverket Høyde- og dybdedata',dataSource:p.dataSource||null,resolutionM:null,samplingApproxM:marineGrid.plan.spacingM,estimated:true};structure=p.structure;zone.locationKind=p.locationKind;
    } else {
      if(landMode&&shoreAccess.terrainProof(zone._point)){const v=zone._point.depth;depth={meters:v,category:v<=2?'shallow':v<=8?'mid':'deep',source:'Kartverket Høyde- og dybdedata',resolutionM:null,estimated:true};}
      else try { depth=await depthAtPoint(zone._point.lat,zone._point.lon); } catch(error) { depthError=error.message; }
      if(Number.isFinite(depth?.meters)&&Number.isFinite(zone._coast?.coastNormal)){
        try{
          const offshorePoint=destinationPoint(zone._point.lat,zone._point.lon,(zone._coast.coastNormal+180)%360,280);
          offshoreDepth=await depthAtPoint(offshorePoint.lat,offshorePoint.lon);
        }catch(error){ depthError=depthError||error.message; }
      }
      structure=classifyQuickStructure(depth?.meters,offshoreDepth?.meters,280);
    }
    const shallowRisk=freshwater ? (Number.isFinite(depth?.meters)?depth.meters<=2.2:false) : depth ? depth.meters<=5 || zone._coast.quality>=0.95 : zone._coast.quality>=0.75;
    zone.depth=depth || { meters:null, category:'unknown', source:freshwater?'NVE Dybdekart':null, resolutionM:null, estimated:false };
    const habitat=marineGrid?zone._point.habitat:freshwater?{serviceAvailable:false,serviceCoveragePercent:0,signals:[],noneRegistered:false,source:'Marine habitatdata brukes ikke i ferskvann'}:marineHabitatAtPoint(zone._point.lat,zone._point.lon,habitatContext);
    const liveAnalysis=computeLiveScore({...zoneEnvironment,lat:zone.marker.lat,lon:zone.marker.lon,now:analysisTime,coastQuality:zone._coast.quality,exposure:zone._exposure,hour:zone._hour,depthMeters:depth?.meters,fishType});
    const habitatAnalysis=computeHabitatScore({fishType,coastQuality:zone._coast.quality,depth,structure,habitat,photoHint:zone.photoHint,goal});
    const totalScore=clamp(Math.round(habitatAnalysis.score*.57+liveAnalysis.score*.43),0,100);
    const confidence=buildAnalysisConfidence({weather:zoneWeather,marine:zoneMarine,depth,structure,habitat,waterType});
    const legal=legalStatusForPoint(zone._point.lat,zone._point.lon);
    zone.score=totalScore;
    zone.analysis={habitat:habitatAnalysis.score,now:liveAnalysis.score,total:totalScore,confidence:confidence.confidence,summary:analysisSummary({habitatScore:habitatAnalysis,liveScore:liveAnalysis,structure,habitat}),habitatFactors:habitatAnalysis.factors,liveFactors:liveAnalysis.factors,confidenceComponents:confidence.components};
    zone.structure={...structure,shorelineShape:zone._coast?.shorelineShape||null,shorelineCurvature:zone._coast?.curvature??null,lakeAreaKm2:zone._coast?.lakeAreaKm2??null,coastNormal:Number.isFinite(zone._coast?.coastNormal)?Number(zone._coast.coastNormal.toFixed(1)):null,profileAvailable:!freshwater&&Number.isFinite(zone._coast?.coastNormal)};
    zone.habitat=habitat;
    zone.legal=legal;
    const castArea=freshwater?freshwaterAtPoint(zone.marker.lat,zone.marker.lon,freshwaterAreas):null;
    const castWater=castArea&&castArea.lookup!=='nominatim'?(lat,lon)=>pointIsInFreshwaterArea(lat,lon,castArea):isWater;
    const cast=landMode?shoreAccess.landCast(zone._point):await verifiedCastSuggestion(zone.marker,zone.castBearing,zoom,castWater);zone.cast=cast;zone.castBearing=cast?.bearing??null;
    zone.dataQuality={...buildDataQuality({weather:zoneWeather,depth,waterType}),level:confidence.level,confidence:confidence.confidence,components:confidence.components,summary:`${confidence.confidence}% datadekning · ${confidence.level.toLowerCase()}`};
    zone.breakdown={habitat:Math.round((habitatAnalysis.score-50)/5),forhold:Math.round((liveAnalysis.score-50)/5)};
    zone.name=zone.score>=82?'Svært høy':zone.score>=68?'Høy':'Moderat';
    const area=freshwaterAtPoint(zone._point.lat,zone._point.lon,freshwaterAreas);
    zone.waterReference=selectWaterReference({lat:zone._point.lat,lon:zone._point.lon,freshwater,area,areas:freshwaterAreas,stations:options.waterStations});
    const zoneHydrology={waterTemp:zone.waterReference.usedInBiteGuide ? zone.waterReference.waterTemp.value : null,waterTempSource:zone.waterReference.usedInBiteGuide?(zone.waterReference.sameWater?'lokal måling':'nærliggende måling'):Number.isFinite(zoneMarine?.seaTemp)?(zoneMarine.fieldSources?.seaTemp||zoneMarine.source||'Marin modell'):null};
    const structureLabel=depth&&structure?.available ? structure.label : zone.photoHint?.label||structure?.label||'';
    const solar=options.observations?.solar;const stationTime=solar?new Date(solar.representativeTime||solar.time):null;
    const stationElevation=stationTime?solarLightProfile({hour:norwegianHour(stationTime),lat:solar.lat,lon:solar.lon,now:stationTime,cloud:0}).elevation:null;
    const localSolar=solarLightProfile({hour:zone._hour,lat:zone.marker.lat,lon:zone.marker.lon,now:analysisTime,cloud:zoneWeather?.cloud??50});
    const solarEvidence=localObs.solarAdjustment(localSolar,solar,zone.marker,stationElevation,analysisTime.getTime())||localObs.modelSolarAdjustment(localSolar,zoneWeather,analysisTime.getTime());
    zone.lure=recommendLure({...zoneWeather,...(zoneMarine||{}),...zoneHydrology,fishingMode,solarEvidence,observedAt:zoneWeather?.observedAt||null,marineTime:zoneMarine?.observedAt||null,moonIllumination:moon.illumination,now:analysisTime,localConditions:{shallowBearing:Number.isFinite(zone._coast.coastNormal)?zone._coast.coastNormal:null,orientationBasis:zone._coast.orientationBasis||(!marineGrid?'kystgeometri':null)},coastQuality:zone._coast.quality,exposure:zone._exposure,hour:zone._hour,lat:zone._point.lat,lon:zone._point.lon,depthMeters:depth?.meters,depthSource:depth?.source,shallowRisk,fishType,goal,habitat,structureLabel,shorelineShape:zone._coast?.shorelineShape||'',waterName:zone._freshwaterName||'',lakeAreaKm2:zone._coast?.lakeAreaKm2});
    zone.biteGuide=buildZoneBiteGuide({zone,currentWeather:zoneWeather,fishType});
    const waterName=zone._freshwaterName?` i ${zone._freshwaterName}`:'';
    const depthPhrase=Number.isFinite(depth?.meters)?` NVE-dybde ved punktet er ca. ${depth.meters.toFixed(1).replace('.',',')} m${structure?.available?` og området har ${structure.label.toLowerCase()}`:''}.`:'';
    const fishReason=fishType==='makrell'?'Makrell: kystnært, åpnere vann der stimer kan trekke forbi.':fishType==='sei'?(Number.isFinite(depth?.meters)&&depth.meters>=8?'Sei: dybde og kyststruktur gjør sonen aktuell.':Number.isFinite(depth?.meters)?'Sei: grunt kystområde; søk mot renner og dypere vann.':'Sei: dybden er ikke bekreftet; se etter renner og bratte kanter i sjøkartet.'):fishType==='orret'?`Ferskvannsørret${waterName}: modellen prioriterer vannkant, lys/vind og – når NVE-data finnes – ørretens passende dybde og dybdekanter.${depthPhrase}`:fishType==='abbor'?`Abbor${waterName}: modellen prioriterer vannkant og – når NVE-data finnes – ca. 1–8 m og tydelig struktur.${depthPhrase}`:fishType==='gjedde'?`Gjedde${waterName}: modellen prioriterer grunne kanter og – når NVE-data finnes – ca. 0–5 m nær struktur.${depthPhrase}`:'Sjøørret: vurderer hele søkeområdet, lokale dybdeoverganger, registrert vegetasjon og dagens forhold. '+(zone.locationKind||'');
    zone.reason=`${fishReason} ${zone.analysis.summary}.`;
    if(goal==='big') zone.reason=`Stor-fisk-modus prioriterer tydelig struktur og kantsoner. ${zone.reason}`;
    if(zone._freshwaterName) zone.waterName=zone._freshwaterName;
    delete zone._point; delete zone._coast; delete zone._exposure; delete zone._hour; delete zone._measuredStructure; delete zone._freshwaterName;
  }));
  zones.sort((a,b)=>b.score-a.score||b.analysis.confidence-a.analysis.confidence);
  const uncertainLegal=zones.filter(z=>z.legal?.uncertain).length;
  const nveDepthServiceFailure=freshwaterDepthError&&!/har ikke registrert oppmålt dybdekart|Fant ikke et NVE-vann|for lite NVE-dybdedata|for lite målegeometri/i.test(freshwaterDepthError);
  const warning=[landMode&&shoreError?'Landfiske: '+shoreError+' Ingen punkter uten bekreftet strandlinje.':null,landMode&&!zones.length&&!shoreError?'Ingen kastbare vannpunkter bekreftet innen 60 m fra kartlagt land.':null,marineGridError?'Kartverkets lokale dybdeprøver mangler; bruker kystnær reserveanalyse, ikke verifisert analyse av frittliggende grunner.':null,maskError?'Vannmasken svarte ikke; prøv igjen om litt.':null,freshwaterMaskError&&!freshwaterAreas.length?'Vanngeometrien kunne ikke bekreftes akkurat nå.':null,freshwater&&nveDepthServiceFailure?'NVE-dybdetjenesten svarte ikke; analysen fortsetter uten dybde.':null,restrictedWaters?`${restrictedWaters} kandidat(er) i kjent helårsforbud ble hardfiltrert bort.`:null,uncertainLegal?`${uncertainLegal} sone(r) kan ligge i et fiskeforbudsområde i Oslofjorden; det offisielle kartet svarte ikke. Kontroller før fiske.`:null,depthError?'Dybde/struktur er midlertidig ufullstendig for noen soner.':null,habitatError?'Marine habitatdata svarte ikke; analysen fortsetter uten dette laget.':null].filter(Boolean).join(' ')||null;
  const source=landMode&&shoreSource?`${shoreSource} + MET Norway${marineConditions?' + '+marineConditions.source:''}`:freshwater?`${freshwaterLookup} + MET Norway${freshwaterBathy?' + NVE Dybdekart (automatisk)':''}`:`${marineGrid?'Kartverket lokale dybdeprøver':'OSM vannmaske + EMODnet dybde/struktur'} + MET Norway${marineConditions?' + '+marineConditions.source:''}${habitatContext?.available?' + Miljødirektoratet/Fiskeridirektoratet habitat':''}`;
  const searchPoint=base??{lat:(south+north)/2,lon:(west+east)/2};
  const searchArea=freshwaterAtPoint(searchPoint.lat,searchPoint.lon,freshwaterAreas);
  const waterReference=selectWaterReference({...searchPoint,freshwater,area:searchArea,areas:freshwaterAreas,stations:options.waterStations});
  return {zones,waterReference,stats:{tested,rejected,goal,fishingMode,shoreSource,shoreSamples,windModelSamples:regionalWind.length,shoreMaxM:landMode?60:null,base,radiusM,strictLandmask:true,waterType,waterMaskAvailable:!maskError&&!freshwaterMaskError,freshwaterAreas:freshwater?freshwaterAreas.length:null,freshwaterLookup:freshwater?freshwaterLookup:null,freshwaterDepthSource:freshwaterBathy?'NVE Dybdekart':null,freshwaterLake:freshwaterBathy?.lakeName||null,freshwaterDepthNote:freshwaterDepthError||null,restrictedWaters,hardRestrictionFilter:true,habitatCoveragePercent:freshwater?null:(habitatContext?.coveragePercent||0),depthAvailable:zones.filter(z=>Number.isFinite(z.depth?.meters)).length,depthResolutionM:freshwater?(freshwaterBathy?.samplingApproxM||null):marineGrid?null:125,marineSamplingM:marineGrid?.plan.spacingM??null,marineSamples:marineGrid?.valid??null,marineCandidateCount:marineGrid?marineCandidates.length:null,marineWholeArea:Boolean(marineGrid),marineSource:marineConditions?.source||null,warning,generatedAt:new Date().toISOString(),source}};
}

async function boatRamps({west,south,east,north}) {
  const key=`ramps:${west.toFixed(2)},${south.toFixed(2)},${east.toFixed(2)},${north.toFixed(2)}`;
  return cached(key,30*60*1000,async()=>{
    const query=`[out:json][timeout:12];(node[\"leisure\"=\"slipway\"](${south},${west},${north},${east});way[\"leisure\"=\"slipway\"](${south},${west},${north},${east});relation[\"leisure\"=\"slipway\"](${south},${west},${north},${east}););out center tags;`;
    const endpoints=OVERPASS_ENDPOINTS;
    let lastError=null;
    for(const endpoint of endpoints){
      try{
        const json=parseOverpassJson(await postFormText(endpoint,{data:query},14000));
        const ramps=(json.elements||[]).map(item=>{const lat=Number(item.lat??item.center?.lat),lon=Number(item.lon??item.center?.lon);if(!Number.isFinite(lat)||!Number.isFinite(lon))return null;return {id:`${item.type}/${item.id}`,lat,lon,name:item.tags?.name||'Båtrampe / slip',access:item.tags?.access||null,fee:item.tags?.fee||null,surface:item.tags?.surface||null,source:'OpenStreetMap'};}).filter(Boolean).slice(0,80);
        return {ramps,source:'OpenStreetMap',generatedAt:new Date().toISOString()};
      }catch(error){lastError=error;}
    }
    throw lastError||new Error('Båtrampedata svarte ikke');
  });
}

async function bathymetryRaster({west,south,east,north,zoom=13}) {
  const spanLon=east-west,spanLat=north-south;
  if(spanLon<=0||spanLat<=0||spanLon>0.18||spanLat>0.18) throw new Error('Zoom nærmere for 3D-bunn (maks ca. 15–20 km utsnitt).');
  const samples=Math.max(36,Math.min(64,Math.round(42+(zoom-10)*3)));
  const resx=spanLon/samples,resy=spanLat/samples;
  const key=`bathy-tif:${west.toFixed(4)},${south.toFixed(4)},${east.toFixed(4)},${north.toFixed(4)},${samples}`;
  return cached(key,6*60*60*1000,async()=>{
    const params=new URLSearchParams({service:'wcs',version:'1.0.0',request:'getcoverage',coverage:'emodnet:mean',crs:'EPSG:4326',BBOX:`${west},${south},${east},${north}`,format:'image/tiff',interpolation:'bilinear',resx:String(resx),resy:String(resy)});
    const buffer=await fetchBuffer(`https://ows.emodnet-bathymetry.eu/wcs?${params}`,{'User-Agent':MET_USER_AGENT},14000);
    if(!buffer?.length||buffer.length<512) throw new Error('EMODnet returnerte ikke et gyldig dybderaster.');
    return {buffer,samples,source:'EMODnet Bathymetry DTM',sourceResolutionM:115,samplingApproxM:Math.round(Math.max(resx*111320*Math.cos(((south+north)/2)*Math.PI/180),resy*110540))};
  });
}


// REV36: Primary 3D seabed source with a reduced mobile grid for faster phone rendering. Kartverket's open height/depth API returns signed
// terrain/depth samples and avoids the fragile browser-side GeoTIFF/WCS pipeline used in REV34.
function lonLatToUtm33(lon,lat) {
  const a=6378137,f=1/298.257222101,k0=.9996,e2=f*(2-f),ep2=e2/(1-e2);
  const phi=lat*Math.PI/180,lambda=lon*Math.PI/180,lambda0=15*Math.PI/180;
  const sin=Math.sin(phi),cos=Math.cos(phi),tan=Math.tan(phi),N=a/Math.sqrt(1-e2*sin*sin);
  const T=tan*tan,C=ep2*cos*cos,A=cos*(lambda-lambda0);
  const M=a*((1-e2/4-3*e2**2/64-5*e2**3/256)*phi-(3*e2/8+3*e2**2/32+45*e2**3/1024)*Math.sin(2*phi)+(15*e2**2/256+45*e2**3/1024)*Math.sin(4*phi)-(35*e2**3/3072)*Math.sin(6*phi));
  const easting=500000+k0*N*(A+(1-T+C)*A**3/6+(5-18*T+T*T+72*C-58*ep2)*A**5/120);
  const northing=k0*(M+N*tan*(A*A/2+(5-T+9*C+4*C*C)*A**4/24+(61-58*T+T*T+600*C-330*ep2)*A**6/720));
  return [easting,northing];
}
function bathymetryGridPlan({west,south,east,north,zoom=13,quality='standard'}) {
  const spanLon=east-west,spanLat=north-south;
  if(spanLon<=0||spanLat<=0||spanLon>0.18||spanLat>0.18) throw new Error('Zoom nærmere for 3D-bunn (maks ca. 15–20 km utsnitt).');
  const midLat=(south+north)/2,widthM=Math.max(1,spanLon*111320*Math.cos(midLat*Math.PI/180)),heightM=Math.max(1,spanLat*110540);
  const mobile=quality==='mobile',longest=Math.max(widthM,heightM),zoomBoost=clamp((Number(zoom)||13)-11,0,5);
  // REV39: denser mobile grid for smoother FjordSpot-like 3D without making phones wait forever.
  const minLongest=mobile?36:40,maxLongest=mobile?48:54;
  let longestCells=Math.round(clamp(minLongest+zoomBoost*(mobile?1.7:2.2),minLongest,maxLongest));
  let width=Math.max(mobile?20:24,Math.round(longestCells*widthM/longest));
  let height=Math.max(mobile?20:24,Math.round(longestCells*heightM/longest));
  const maxPoints=mobile?1500:2400;
  if(width*height>maxPoints){const scale=Math.sqrt(maxPoints/(width*height));width=Math.max(16,Math.floor(width*scale));height=Math.max(16,Math.floor(height*scale));}
  const spacingM=Math.round(Math.max(widthM/Math.max(1,width-1),heightM/Math.max(1,height-1)));
  return {width,height,widthM,heightM,spacingM,totalPoints:width*height,quality:mobile?'mobile':'standard'};
}
function classifyKartverketHeight(point) {
  const rawValue=point?.z;
  if(rawValue===null||rawValue===undefined||rawValue==='') return {elevation:null,depth:null,isSea:false,isLand:false};
  const raw=Number(rawValue);
  if(!Number.isFinite(raw)||Math.abs(raw)>12000) return {elevation:null,depth:null,isSea:false,isLand:false};
  const terrain=String(point?.terreng||point?.terrengtype||'').toLowerCase();
  const seaHint=/hav|sjø|sjo|saltvann|sea/.test(terrain);
  if(raw<-.02||seaHint&&raw<=.05) return {elevation:raw<0?raw:-Math.abs(raw),depth:Math.max(0,-raw),isSea:true,isLand:false};
  return {elevation:Math.max(0,raw),depth:null,isSea:false,isLand:true};
}
async function kartverketPointBatch(points,{attempts=3,timeoutMs=12000}={}) {
  const projected=points.map(({lon,lat})=>{const [e,n]=lonLatToUtm33(lon,lat);return [Number(e.toFixed(2)),Number(n.toFixed(2))];});
  const params=new URLSearchParams({koordsys:'25833',punkter:JSON.stringify(projected),geojson:'false'});
  let lastError=null;
  for(let attempt=0;attempt<attempts;attempt++){
    try{
      const json=await fetchJson(`https://ws.geonorge.no/hoydedata/v1/punkt?${params}`,{'User-Agent':MET_USER_AGENT,'Accept':'application/json'},timeoutMs+attempt*3000);
      const result=Array.isArray(json?.punkter)?json.punkter:[];
      if(result.length!==points.length) throw new Error(`Kartverket returnerte ${result.length} av ${points.length} punkter`);
      return result;
    }catch(error){lastError=error;if(attempt<attempts-1) await new Promise(resolve=>setTimeout(resolve,250*(attempt+1)));}
  }
  throw lastError||new Error('Kartverket høydedata svarte ikke');
}

function geoJsonPolygonRings(geometry) {
  if(!geometry) return [];
  if(geometry.type==='Polygon') return [geometry.coordinates||[]];
  if(geometry.type==='MultiPolygon') return geometry.coordinates||[];
  return [];
}
function geoJsonContainsPoint(geometry,lon,lat) {
  for(const polygon of geoJsonPolygonRings(geometry)) {
    const outer=(polygon[0]||[]).map(([x,y])=>({lon:Number(x),lat:Number(y)})).filter(p=>Number.isFinite(p.lon)&&Number.isFinite(p.lat));
    if(outer.length<3||!pointInPolygon(lat,lon,outer)) continue;
    let inHole=false;
    for(const holeCoords of polygon.slice(1)) {
      const hole=(holeCoords||[]).map(([x,y])=>({lon:Number(x),lat:Number(y)})).filter(p=>Number.isFinite(p.lon)&&Number.isFinite(p.lat));
      if(hole.length>=3&&pointInPolygon(lat,lon,hole)){inHole=true;break;}
    }
    if(!inHole) return true;
  }
  return false;
}
function geoJsonGeometryCenter(geometry) {
  const coords=[];
  for(const polygon of geoJsonPolygonRings(geometry)) for(const ring of polygon||[]) for(const pair of ring||[]) {
    const lon=Number(pair?.[0]),lat=Number(pair?.[1]);if(Number.isFinite(lon)&&Number.isFinite(lat)) coords.push([lon,lat]);
  }
  if(!coords.length) return null;
  const sum=coords.reduce((acc,[lon,lat])=>[acc[0]+lon,acc[1]+lat],[0,0]);
  return {lon:sum[0]/coords.length,lat:sum[1]/coords.length};
}
async function nveLakeQuery(layer,{west,south,east,north,where='1=1',outFields='*',returnGeometry=true,resultRecordCount=2000,resultOffset=0}={}) {
  const params=new URLSearchParams({
    where,
    geometry:`${west},${south},${east},${north}`,
    geometryType:'esriGeometryEnvelope',
    inSR:'4326',
    spatialRel:'esriSpatialRelIntersects',
    outFields,
    returnGeometry:returnGeometry?'true':'false',
    outSR:'4326',
    resultOffset:String(Math.max(0,resultOffset||0)),
    resultRecordCount:String(resultRecordCount),
    f:'geojson'
  });
  return fetchJson(`https://kart.nve.no/enterprise/rest/services/Innsjodatabase2/MapServer/${layer}/query?${params}`,{'User-Agent':MET_USER_AGENT,'Accept':'application/geo+json,application/json'},16000);
}
async function nveLakeQueryAll(layer,options={},maxFeatures=10000) {
  const pageSize=Math.min(2000,Math.max(100,Number(options.resultRecordCount)||2000));
  const features=[];let offset=0,pages=0;
  while(features.length<maxFeatures&&pages<Math.ceil(maxFeatures/pageSize)+1){
    const page=await nveLakeQuery(layer,{...options,resultRecordCount:pageSize,resultOffset:offset});
    const rows=Array.isArray(page?.features)?page.features:[];features.push(...rows.slice(0,Math.max(0,maxFeatures-features.length)));pages++;
    if(rows.length<pageSize)break;offset+=rows.length;
  }
  return {type:'FeatureCollection',features,pages,truncated:features.length>=maxFeatures};
}
function nveFeatureProperties(feature={}) { return feature.properties||feature.attributes||{}; }
function nveLakeId(props={}) { return Number(props.vatnlnr??props.vatnLnr??props.vatn_lnr??props.VATN_LNR); }
function nveLakeName(props={}) { return String(props.innsjonavn??props.navn??props.name??'Ukjent vann').trim()||'Ukjent vann'; }
function nveSurveyQuality(props={}) {
  const product=String(props.digitaltprodukt??props.digitaltProdukt??'').trim();
  const method=String(props.oppmaltmetode??props.oppmaalingsmetode??props.malemetode??'').trim();
  const year=Number(props.oppmaltaar??props.oppmaaltaar);
  let grade='B',label='Digitalisert dybdekart';
  if(/oppmålte punkter|oppmalte punkter/i.test(product)){grade='A';label='Vektor fra oppmålte punkter';}
  else if(/vektor/i.test(product)){grade='B';label='Vektorisert dybdekart';}
  else if(/skannet|papir/i.test(product)){grade='C';label='Skannet eldre dybdekart';}
  else if(!product&&method){grade='B';label=method;}
  else if(!product&&!method){grade='C';label='NVE-dybdekart – metode ikke oppgitt';}
  return {grade,label,product:product||null,method:method||null,year:Number.isFinite(year)?year:null,equidistanceM:Number.isFinite(Number(props.ekvidistanse_m))?Number(props.ekvidistanse_m):null};
}
function pickNveLake(features=[],centerLon,centerLat) {
  const containing=features.filter(f=>geoJsonContainsPoint(f.geometry,centerLon,centerLat));
  if(containing.length) return containing.sort((a,b)=>{
    const aa=Number(nveFeatureProperties(a).areal_km2||Infinity),bb=Number(nveFeatureProperties(b).areal_km2||Infinity);return aa-bb;
  })[0];
  let best=null,bestDistance=Infinity;
  for(const feature of features){const c=geoJsonGeometryCenter(feature.geometry);if(!c)continue;const d=distanceMeters(centerLat,centerLon,c.lat,c.lon);if(d<bestDistance){bestDistance=d;best=feature;}}
  return bestDistance<=2500?best:null;
}

async function resolveNveDepthContext({west,south,east,north,centerLon=(west+east)/2,centerLat=(south+north)/2}={}) {
  const all=await nveLakeQuery(5,{west,south,east,north,outFields:'vatnlnr,navn,areal_km2,dybdekart',resultRecordCount:500});
  const lake=pickNveLake(all?.features||[],centerLon,centerLat);
  if(!lake) return {lake:null,lakeId:null,lakeName:null,where:null,meta:{type:'FeatureCollection',features:[]},hasDepthMap:false};
  const props=nveFeatureProperties(lake),lakeId=nveLakeId(props),lakeName=nveLakeName(props);
  if(!Number.isFinite(lakeId)) return {lake,lakeId:null,lakeName,where:null,meta:{type:'FeatureCollection',features:[]},hasDepthMap:false};
  const where=`vatnlnr=${Math.trunc(lakeId)}`;
  const meta=await nveLakeQuery(4,{west,south,east,north,where,outFields:'vatnlnr,innsjonavn,middeldyp_m,maksdyp_m,oppmaltav,oppmaltaar,oppmaltmetode,malemetode,digitaltprodukt,ekvidistanse_m',returnGeometry:false,resultRecordCount:20});
  return {lake,lakeId,lakeName,where,meta,hasDepthMap:Boolean(meta?.features?.length)};
}
function nveFeaturesToFreshwaterAreas(features=[]) {
  const areas=[];
  for(const feature of features){
    const props=nveFeatureProperties(feature),polygons=geoJsonPolygonRings(feature.geometry),name=nveLakeName(props),id=nveLakeId(props);
    for(const polygon of polygons){
      const outer=(polygon?.[0]||[]).map(([lon,lat])=>({lat:Number(lat),lon:Number(lon)})).filter(pt=>Number.isFinite(pt.lat)&&Number.isFinite(pt.lon));
      if(outer.length<4)continue;if(!sameCoordinate(outer[0],outer[outer.length-1]))outer.push({...outer[0]});
      const holes=[];
      for(const ring of (polygon||[]).slice(1)){
        const hole=(ring||[]).map(([lon,lat])=>({lat:Number(lat),lon:Number(lon)})).filter(pt=>Number.isFinite(pt.lat)&&Number.isFinite(pt.lon));
        if(hole.length>=4){if(!sameCoordinate(hole[0],hole[hole.length-1]))hole.push({...hole[0]});holes.push(hole);}
      }
      areas.push({ring:outer,holes,name,restricted:false,tags:{source:'NVE Innsjødatabase2',dybdekart:props.dybdekart||null},id:`nve/${Number.isFinite(id)?id:'lake'}`,lookup:'nve'});
    }
  }
  return areas;
}
async function fetchNveFreshwaterAreas({west,south,east,north}) {
  const key=`freshwater-nve:${west.toFixed(3)},${south.toFixed(3)},${east.toFixed(3)},${north.toFixed(3)}`;
  return cached(key,6*60*60*1000,async()=>{
    const result=await nveLakeQuery(5,{west,south,east,north,outFields:'vatnlnr,navn,areal_km2,dybdekart',resultRecordCount:1000});
    return nveFeaturesToFreshwaterAreas(result?.features||[]);
  });
}
function densifyGeoJsonLines(features=[],maxSamples=1800) {
  const raw=[];
  for(const feature of features) {
    const depth=Number(nveFeatureProperties(feature).dybde_m);if(!Number.isFinite(depth)||depth<0)continue;
    const g=feature.geometry||{};const lines=g.type==='LineString'?[g.coordinates]:g.type==='MultiLineString'?g.coordinates:[];
    for(const line of lines||[]) for(const pair of line||[]) {const lon=Number(pair?.[0]),lat=Number(pair?.[1]);if(Number.isFinite(lon)&&Number.isFinite(lat))raw.push({lon,lat,depth});}
  }
  if(raw.length<=maxSamples)return raw;
  const step=raw.length/maxSamples,out=[];for(let i=0;i<maxSamples;i++)out.push(raw[Math.floor(i*step)]);return out;
}
function nvePointSamples(features=[],maxSamples=700) {
  const raw=[];
  for(const feature of features){const depth=Number(nveFeatureProperties(feature).dybde_m),c=feature.geometry?.coordinates;if(!Number.isFinite(depth)||depth<0||!Array.isArray(c))continue;const lon=Number(c[0]),lat=Number(c[1]);if(Number.isFinite(lon)&&Number.isFinite(lat))raw.push({lon,lat,depth});}
  if(raw.length<=maxSamples)return raw;
  const step=raw.length/maxSamples,out=[];for(let i=0;i<maxSamples;i++)out.push(raw[Math.floor(i*step)]);return out;
}
function nveShorelineSamples(geometry,maxSamples=650){
  const raw=[];
  for(const polygon of geoJsonPolygonRings(geometry)){
    const outer=polygon?.[0]||[];for(const pair of outer){const lon=Number(pair?.[0]),lat=Number(pair?.[1]);if(Number.isFinite(lon)&&Number.isFinite(lat))raw.push({lon,lat,depth:0});}
  }
  if(raw.length<=maxSamples)return raw;
  const step=raw.length/maxSamples,out=[];for(let i=0;i<maxSamples;i++)out.push(raw[Math.floor(i*step)]);return out;
}
function inverseDistanceDepth(samples,lon,lat,centerLat,maxDepth){
  const sx=111320*Math.cos(centerLat*Math.PI/180),sy=110540;const nearest=[];
  for(const s of samples){const dx=(s.lon-lon)*sx,dy=(s.lat-lat)*sy,d2=dx*dx+dy*dy;if(d2<1)return clamp(s.depth,0,maxDepth);if(nearest.length<8){nearest.push({d2,depth:s.depth});nearest.sort((a,b)=>a.d2-b.d2);}else if(d2<nearest[7].d2){nearest[7]={d2,depth:s.depth};nearest.sort((a,b)=>a.d2-b.d2);}}
  if(!nearest.length)return null;let sum=0,weight=0;for(const n of nearest){const w=1/Math.max(16,n.d2);sum+=n.depth*w;weight+=w;}return weight?clamp(sum/weight,0,maxDepth):null;
}
async function nveFreshwaterBathymetryGrid({west,south,east,north,zoom=13,quality='standard',focusLat=null,focusLon=null}) {
  const plan=bathymetryGridPlan({west,south,east,north,zoom,quality});
  const {focusLon:centerLon,focusLat:centerLat}=resolveDepthFocus({west,south,east,north},focusLat,focusLon);
  const key=`bathy-grid-nve:${plan.quality}:${west.toFixed(4)},${south.toFixed(4)},${east.toFixed(4)},${north.toFixed(4)},${plan.width}x${plan.height}:focus=${centerLat.toFixed(5)},${centerLon.toFixed(5)}`;
  return cached(key,12*60*60*1000,async()=>{
    // Resolve the lake from NVE's complete lake database first, then verify that the SAME lake
    // has a Dybdekart record. This prevents accidentally borrowing depths from a nearby lake.
    const context=await resolveNveDepthContext({west,south,east,north,centerLon,centerLat});
    if(!context.lake)throw new Error('Fant ikke et NVE-vann i kartutsnittet.');
    if(!context.hasDepthMap)throw new Error(`NVE har ikke registrert oppmålt dybdekart for ${context.lakeName}.`);
    const lake=context.lake,props=nveFeatureProperties(lake),lakeId=context.lakeId,where=context.where,meta=context.meta;
    const [curves,points]=await Promise.all([
      nveLakeQueryAll(2,{west,south,east,north,where,outFields:'vatnlnr,innsjonavn,dybde_m',resultRecordCount:2000},12000),
      nveLakeQueryAll(1,{west,south,east,north,where,outFields:'vatnlnr,innsjonavn,dybde_m',resultRecordCount:2000},8000)
    ]);
    const contourSamples=densifyGeoJsonLines(curves?.features||[],3000),depthPointSamples=nvePointSamples(points?.features||[],1300),shoreSamples=nveShorelineSamples(lake.geometry,1000);
    const samples=[...contourSamples,...depthPointSamples,...shoreSamples];
    if(contourSamples.length<6&&depthPointSamples.length<4)throw new Error(`NVE har dybdekart for ${context.lakeName}, men dette utsnittet inneholder for lite målegeometri. Zoom nærmere dybdekotene.`);
    const metaProps=nveFeatureProperties(meta?.features?.[0]||{}),surveyQuality=nveSurveyQuality(metaProps),documentedMax=Number(metaProps.maksdyp_m??metaProps.maksdyp);
    const observedMax=Math.max(0,...samples.map(s=>Number(s.depth)||0));const maxDepth=Math.max(1,Number.isFinite(documentedMax)?documentedMax:observedMax,observedMax);
    const elevations=Array.from({length:plan.height},()=>Array(plan.width).fill(null)),depths=Array.from({length:plan.height},()=>Array(plan.width).fill(null));let validSea=0;
    for(let row=0;row<plan.height;row++){
      const lat=north-(north-south)*row/Math.max(1,plan.height-1);
      for(let col=0;col<plan.width;col++){
        const lon=west+(east-west)*col/Math.max(1,plan.width-1);if(!geoJsonContainsPoint(lake.geometry,lon,lat))continue;
        const depth=inverseDistanceDepth(samples,lon,lat,centerLat,maxDepth);if(!Number.isFinite(depth))continue;depths[row][col]=depth;elevations[row][col]=-depth;validSea++;
      }
    }
    if(validSea<Math.max(40,plan.totalPoints*.08))throw new Error(`For lite NVE-dybdedata i kartutsnittet for ${context.lakeName}. Zoom nærmere vannet.`);
    return {west,south,east,north,width:plan.width,height:plan.height,quality:plan.quality,elevations,depths,maxDepth,maxLand:0,validSea,validLand:0,source:'NVE Innsjødatabase2',dataSource:surveyQuality.label,sourceResolution:null,samplingApproxM:plan.spacingM,generatedAt:new Date().toISOString(),waterType:'freshwater',lakeId,lakeName:context.lakeName,survey:{maxDepth:Number.isFinite(documentedMax)?documentedMax:null,meanDepth:Number.isFinite(Number(metaProps.middeldyp_m))?Number(metaProps.middeldyp_m):null,quality:surveyQuality,curveCount:curves.features.length,pointCount:points.features.length,pages:{curves:curves.pages,points:points.pages}},navigationWarning:'NVE-dybder og interpolert flate er kun for fiskeplanlegging, ikke navigasjon.'};
  });
}

function sampleBathymetryGridDepth(grid,lat,lon){
  if(!grid||!Array.isArray(grid.depths)||lon<grid.west||lon>grid.east||lat<grid.south||lat>grid.north)return null;
  const x=(lon-grid.west)/Math.max(Number.EPSILON,grid.east-grid.west)*Math.max(1,grid.width-1);
  const y=(grid.north-lat)/Math.max(Number.EPSILON,grid.north-grid.south)*Math.max(1,grid.height-1);
  const c0=Math.floor(x),c1=Math.min(grid.width-1,c0+1),r0=Math.floor(y),r1=Math.min(grid.height-1,r0+1),tx=x-c0,ty=y-r0;
  const vals=[[r0,c0,(1-tx)*(1-ty)],[r0,c1,tx*(1-ty)],[r1,c0,(1-tx)*ty],[r1,c1,tx*ty]];
  let sum=0,weight=0;for(const [r,c,w] of vals){const d=grid.depths?.[r]?.[c];if(Number.isFinite(d)){sum+=d*w;weight+=w;}}
  if(weight>0)return Number((sum/weight).toFixed(2));
  const rr=Math.max(0,Math.min(grid.height-1,Math.round(y))),cc=Math.max(0,Math.min(grid.width-1,Math.round(x))),d=grid.depths?.[rr]?.[cc];return Number.isFinite(d)?Number(d.toFixed(2)):null;
}
function freshwaterStructureFromGrid(grid,lat,lon){
  const center=sampleBathymetryGridDepth(grid,lat,lon);if(!Number.isFinite(center))return {depth:null,structure:{available:false,label:'NVE-dybde finnes ikke ved punktet',score:null,slopeMPer100:null,depthDelta:null,offshoreDepth:null,offshoreDistanceM:null}};
  let best=null;
  for(const distanceM of [60,120,180])for(let bearing=0;bearing<360;bearing+=45){const p=destinationPoint(lat,lon,bearing,distanceM),d=sampleBathymetryGridDepth(grid,p.lat,p.lon);if(!Number.isFinite(d))continue;const delta=Math.abs(d-center);if(!best||delta>best.delta)best={depth:d,delta,distanceM,bearing};}
  const structure=best?classifyQuickStructure(center,best.depth,best.distanceM):{available:false,label:'Dybde registrert, men struktur kunne ikke beregnes',score:null,slopeMPer100:null,depthDelta:null,offshoreDepth:null,offshoreDistanceM:null};
  if(structure.available)structure.direction=best.bearing;
  return {depth:center,structure};
}
async function freshwaterDepthOverlay({west,south,east,north,zoom=13,focusLat=null,focusLon=null}){
  const {focusLon:centerLon,focusLat:centerLat}=resolveDepthFocus({west,south,east,north},focusLat,focusLon);
  const key=`nve-overlay:${west.toFixed(3)},${south.toFixed(3)},${east.toFixed(3)},${north.toFixed(3)}@${Math.round(zoom)}:focus=${centerLat.toFixed(5)},${centerLon.toFixed(5)}`;
  return cached(key,2*60*60*1000,async()=>{
    const context=await resolveNveDepthContext({west,south,east,north,centerLon,centerLat});
    const base=context.lake,baseProps=nveFeatureProperties(base||{});
    if(!base)return {available:false,measured:false,lakeName:null,lakeId:null,curveCount:0,pointCount:0,maxDepth:null,surveyMethod:null,surveyQuality:null,curves:{type:'FeatureCollection',features:[]},points:{type:'FeatureCollection',features:[]},lake:{type:'FeatureCollection',features:[]},source:'NVE Innsjødatabase2',message:'Fant ikke et NVE-vann i utsnittet.'};
    if(!context.hasDepthMap)return {available:false,measured:false,lakeName:context.lakeName,lakeId:context.lakeId,curveCount:0,pointCount:0,maxDepth:null,surveyMethod:null,surveyQuality:null,curves:{type:'FeatureCollection',features:[]},points:{type:'FeatureCollection',features:[]},lake:{type:'FeatureCollection',features:[base]},source:'NVE Innsjødatabase2',message:`NVE har ikke registrert oppmålt dybdekart for ${context.lakeName}.`};
    const where=context.where,lakeId=context.lakeId,lakeName=context.lakeName,meta=context.meta;
    const [curves,points]=await Promise.all([
      nveLakeQueryAll(2,{west,south,east,north,where,outFields:'vatnlnr,innsjonavn,dybde_m',resultRecordCount:2000},12000),
      nveLakeQueryAll(1,{west,south,east,north,where,outFields:'vatnlnr,innsjonavn,dybde_m',resultRecordCount:2000},8000)
    ]);
    const cf=(curves?.features||[]).map(f=>({...f,properties:{...nveFeatureProperties(f),fisteKind:'curve'}}));
    const pf=(points?.features||[]).map(f=>({...f,properties:{...nveFeatureProperties(f),fisteKind:'point'}}));
    const mp=nveFeatureProperties(meta?.features?.[0]||{}),maxDepth=Number(mp.maksdyp_m??mp.maksdyp),surveyQuality=nveSurveyQuality(mp);
    return {available:cf.length>0||pf.length>0,measured:true,lakeName,lakeId,curveCount:cf.length,pointCount:pf.length,maxDepth:Number.isFinite(maxDepth)?maxDepth:null,meanDepth:Number.isFinite(Number(mp.middeldyp_m))?Number(mp.middeldyp_m):null,surveyMethod:surveyQuality.label,surveyQuality,curves:{type:'FeatureCollection',features:cf},points:{type:'FeatureCollection',features:pf},lake:{type:'FeatureCollection',features:[base]},source:'NVE Innsjødatabase2 · Dybdekart + DybdeKurve/DybdePunkt',pages:{curves:curves.pages,points:points.pages},generatedAt:new Date().toISOString()};
  });
}

// Reference profiles are independent of the personal inventory. Images illustrate the type,
// never claim to be an exact manufacturer's model or its recommended colour.
function biteReferenceCards({fishType,profile={}}){
  if(fishType==='sjoorret'&&profile.seaPlan)return seaTroutV51.seaTroutReferenceCards(profile,SOURCE_BACKED_LURES);
  const predator=fishType==='gjedde',perch=fishType==='abbor',sea=['sjoorret','makrell','sei'].includes(fishType);
  const p=profile,targets=p.targetTypes||{},targetDepth=p.targetDepth??.45,targetSize=p.targetSize??.45,targetPause=p.targetPause??.45,targetVibration=p.targetVibration??.45;
  // [id, type class, name, photo, depth tendency, action/vibration, pause, model example]
  const options=[
    ['shad-deep','shad','Myk shad på jighode','soft-shad',.80,.40,.85,'savage-cannibal-shad'],
    ['shad-shallow','shad','Grunt rigget shad / softbait','soft-shad',.22,.42,.84,'savage-cannibal-shad'],
    ['minnow-deep','minnow','Synkende eller dykkende wobbler','wobbler',.76,.32,.76,'rapala-countdown'],
    ['minnow-shallow','minnow','Gruntgående wobbler / suspending','wobbler',.20,.30,.82,null],
    ['spoon-deep','spoon','Synkende skjesluk','spoon',.74,.42,.70,predator?'abu-atom':'abu-toby'],
    ['spoon-shallow','spoon','Bred, rolig skjesluk','spoon',.25,.34,.63,predator?'abu-atom':'abu-toby'],
    ['weedless','spoon','Sivsluk med krokbeskyttelse','weedless-spoon',.17,.30,.55,null],
    ['spinner','spinner','Inline-spinner','inline-spinner',.28,.79,.30,'abu-droppen'],
    ['spinnerbait','spinnerbait','Spinnerbait / vegetasjonsagn','spinnerbait',.19,.86,.36,null],
    ['vibration','vibration','Vibrasjonsagn / leppeløs wobbler','wobbler',.64,.89,.45,perch?'solvkroken-uro':null],
    ['microjig','shad','Liten jigg / softbait','micro-jig',.65,.27,.86,null],
    ['metal','casting-metal','Kompakt kastsluk / metalljigg','spoon',.75,.54,.48,'solvkroken-stingsilda'],
    ['metal-shallow','casting-metal','Slank kystsluk','spoon',.28,.45,.54,'solvkroken-bris'],
    ['large','large-predator','Stor wobbler / jerkbait','wobbler',.36,.35,.82,null]
  ];
  const candidates=options.filter(([id,cls])=>{
    if(id==='microjig')return !predator&&!sea;
    if(id==='weedless'||cls==='spinnerbait'||cls==='large-predator')return predator;
    if(cls==='casting-metal')return sea;
    if(cls==='shad')return predator||perch||fishType==='orret'||fishType==='sei';
    if(cls==='vibration')return predator||perch;
    if(cls==='spinner')return !['makrell','sei'].includes(fishType);
    return true;
  }).map(([id,cls,title,photoId,depth,vibration,pause,modelId])=>{
    const typeFit=targets[cls]??(cls==='shad'&&fishType==='orret'?.70:cls==='shad'&&fishType==='sei'?.85:.25);
    const fit=Math.round(100*(.68*typeFit+.18*(1-Math.abs(depth-targetDepth))+.08*(1-Math.abs(pause-targetPause))+.06*(1-Math.abs(vibration-targetVibration))));
    return {id,cls,title,photoId,depth,vibration,pause,modelId,fit};
  }).sort((a,b)=>b.fit-a.fit||a.id.localeCompare(b.id));
  const best=candidates[0];if(!best)return [];
  // Keep genuinely different useful tactics, with no random rotation or inventory influence.
  const selected=[best],usedClasses=new Set([best.cls]);
  for(const row of candidates){if(usedClasses.has(row.cls)||selected.some(x=>x.photoId===row.photoId)||row.fit<best.fit-24)continue;selected.push(row);usedClasses.add(row.cls);if(selected.length===3)break;}
  for(const row of candidates){if(selected.length===3)break;if(selected.includes(row)||selected.some(x=>x.photoId===row.photoId)||row.fit<best.fit-24)continue;selected.push(row);}
  const bestColor=p.color||'Naturtro profil med moderat kontrast';
  return selected.map((row,i)=>{
    const photo=OPEN_LURE_PHOTO_BY_ID[row.photoId];
    const cls=row.cls,big=targetSize>=.80,small=targetSize<=.40,deep=row.depth>.55;
    let size=predator?(big?'15–22 cm':'10–16 cm'):perch?(small?'4–7 cm':'6–10 cm'):fishType==='orret'?(small?'3–6 cm':'6–10 cm'):fishType==='sei'?'10–18 cm':'7–12 cm';
    if(cls==='spoon'||cls==='spinner'||cls==='spinnerbait'||cls==='casting-metal'){
      size=predator?(cls==='spinnerbait'?(big?'20–40 g':'15–30 g'):cls==='spinner'?(big?'15–25 g':'10–20 g'):(big?'35–55 g':deep?'25–40 g':'15–25 g')):perch?(deep?'7–15 g':'4–10 g'):fishType==='orret'?(deep?'7–15 g':'4–8 g'):fishType==='sei'?'30–60 g':fishType==='makrell'?'18–40 g':deep?'18–28 g':'7–15 g';
    }else if(cls==='shad'){size+=' · tilpass jighode til måldybden';}
    const method=cls==='shad'?(deep?'Rolige løft og pauser, hold kontakt over bunnen.':'Lett eller ubelastet rigg, fisk over vegetasjonen.'):cls==='spinnerbait'||cls==='spinner'?'Jevn innsveiving med nok fart til at bladet går.':cls==='vibration'?'Tell ned, søk aktivt og varier korte løft.':deep?'Tell ned eller bruk dokumentert arbeidsdybde; hold over bunnen.':'Fisk grunt med kontrollerte stopp og fartsendringer.';
    let model=SOURCE_BACKED_LURES.find(x=>x.id===row.modelId&&x.species.includes(fishType));
    if(predator&&(big&&cls==='shad'||cls==='spinner'||cls==='minnow'))model=null; // no small lure presented as a large-pike model
    if(model&&row.id==='metal-shallow'&&fishType!=='sjoorret')model=null;
    const modelRef=model?{id:model.id,name:model.name,maker:model.maker,family:model.family,variant:model.documentedRange,image:photo.localPath,sourceLabel:model.sourceLabel,sourceUrl:model.sourceUrl}:null;
    const colour=i===0?bestColor:i===1?'Naturtro sølv, grønn eller dempet byttefisk':'Tydelig kontrast; mørk rygg eller kobber/oransje';
    return {mode:i===0?'Beste nå':i===1?'Annen taktikk · naturtro':'Annen taktikk · kontrast',title:row.title,type:row.cls,color:colour,size,image:photo.localPath,why:method+(model?' Eksempelmodell: '+model.maker+' '+model.name+'.':'')+' Illustrasjonsfoto av agntypen.',sourceLabel:model?.sourceLabel||'Fiste referanseprofil',sourceUrl:model?.sourceUrl,model:modelRef,referenceOnly:true,fit:row.fit,profileId:row.id};
  });
}
function buildZoneBiteGuide({zone,currentWeather,fishType}){
  const habitat=clamp(Number(zone?.analysis?.habitat)||50,0,100),hourly=Array.isArray(currentWeather?.hourly)?currentWeather.hourly:[];
  const timeline=hourly.slice(0,12).map(item=>{const live=fishingHourScore(item,fishType,zone?.marker);const score=clamp(Math.round(habitat*.58+live.score*.42),0,100);return {time:item.time,score,label:score>=82?'Svært bra':score>=68?'Bra':score>=52?'Brukbart':'Svakt'};});
  const current=timeline[0]?.score??clamp(Math.round(Number(zone?.score)||0),0,100),best=timeline.slice().sort((a,b)=>b.score-a.score)[0]||null;
  const profile=zone?.lure?.idealProfile||{},references=biteReferenceCards({fishType,profile});
  return {score:current,label:current>=82?'Svært gode huggforhold':current>=68?'Gode huggforhold':current>=52?'Brukbare huggforhold':'Svake huggforhold',timeline,bestTime:best?.time||null,recommended:{type:profile.type||'Sluk/wobbler tilpasset forholdene',color:profile.color||'Tilpass lys og vannfarge',size:profile.size||'Middels størrelse',targetDepth:profile.targetDepthText||profile.targetDepth||'',method:profile.presentation||'Varier fart og korte pauser.',whyNow:profile.whyNow||'',basis:profile.basis||'',sources:profile.sources||[],referenceModel:profile.referenceModel||null,clarity:profile.clarity||null,waterTemp:profile.waterTemp??null,confidence:profile.confidence??null,activity:profile.activity??null,habitatClass:profile.habitatClass||null,lightMode:profile.lightMode||null,lightProfile:profile.lightProfile||null,seaPlan:profile.seaPlan||null,analysisAt:profile.analysisAt||null,inputSummary:profile.inputSummary||null},references,referenceAudit:references.audit||null,disclaimer:'BiteScore er en veiledende forholdsscore, ikke sannsynlighet eller garanti for fangst. Referanseagnene er uavhengige av din slukboks; deretter matches bare dine egne fotograferte sluker.'};
}
// REV70: tett 3D-bunn i små biter fra Kartverket Topobathy (opptil 1 m). Celler uten ekte målinger (nøyaktig 0 = ingen data,
// typisk åpent dypvann) returneres som null; klienten fyller dem fra det grove rutenettet.
async function bathymetryDetailTile({west,south,east,north,width,height}) {
  const key=`bathy-detail:${west.toFixed(5)},${south.toFixed(5)},${east.toFixed(5)},${north.toFixed(5)},${width}x${height}`;
  return cached(key,6*60*60*1000,async()=>{
    const g=await fetchTopobathyGrid({west,south,east,north,width,height},fetchBuffer,{timeoutMs:12000});
    const cells=width*height;let real=0;
    const rows=g.elevations.map(row=>row.map(z=>{if(z===null||z===0)return null;real++;return z;}));
    return {west,south,east,north,width,height,elevations:rows,realShare:Number((real/cells).toFixed(3)),source:'Kartverket Topobathy (NHM DTM)',generatedAt:new Date().toISOString()};
  });
}

async function kartverketBathymetryGrid({west,south,east,north,zoom=13,quality='standard'}) {
  const plan=bathymetryGridPlan({west,south,east,north,zoom,quality});
  const key=`bathy-grid-kv:${plan.quality}:${west.toFixed(4)},${south.toFixed(4)},${east.toFixed(4)},${north.toFixed(4)},${plan.width}x${plan.height}`;
  return cached(key,6*60*60*1000,async()=>{
    const cells=[];
    for(let row=0;row<plan.height;row++){
      const lat=north-(north-south)*row/Math.max(1,plan.height-1);
      for(let col=0;col<plan.width;col++){
        const lon=west+(east-west)*col/Math.max(1,plan.width-1);
        cells.push({row,col,lat,lon});
      }
    }
    const batches=[];for(let i=0;i<cells.length;i+=50)batches.push(cells.slice(i,i+50));
    const responses=new Array(batches.length);let next=0;
    const workers=Array.from({length:Math.min(5,batches.length)},async()=>{
      while(true){const index=next++;if(index>=batches.length)return;responses[index]=await kartverketPointBatch(batches[index],{attempts:2,timeoutMs:9000});}
    });
    await Promise.all(workers);
    const elevations=Array.from({length:plan.height},()=>Array(plan.width).fill(null));
    const depths=Array.from({length:plan.height},()=>Array(plan.width).fill(null));
    const sources=new Map();let maxDepth=0,maxLand=0,validSea=0,validLand=0,valid=0;
    const interp=Array.from({length:plan.height},()=>Array(plan.width).fill('0'));
    batches.forEach((batch,batchIndex)=>batch.forEach((cell,i)=>{
      const point=responses[batchIndex]?.[i]||null,classified=classifyKartverketHeight(point);
      // REV72: dybdekurve-baserte sjøceller er interpolert mellom koter (flate terrasser); klienten glatter dem.
      if(classified.isSea&&/dybdekurv/i.test(String(point?.datakilde||point?.dataKilde||'')))interp[cell.row][cell.col]='1';
      elevations[cell.row][cell.col]=classified.elevation;depths[cell.row][cell.col]=classified.depth;
      if(classified.elevation!==null)valid++;
      if(classified.isSea){validSea++;maxDepth=Math.max(maxDepth,classified.depth||0);}
      if(classified.isLand){validLand++;maxLand=Math.max(maxLand,classified.elevation||0);}
      const source=String(point?.datakilde||point?.dataKilde||'').trim();if(source)sources.set(source,(sources.get(source)||0)+1);
    }));
    if(valid<Math.max(80,plan.totalPoints*.55)) throw new Error('For lite Kartverket-data i dette utsnittet. Zoom nærmere og prøv igjen.');
    if(validSea<Math.max(12,plan.totalPoints*.015)) throw new Error('Utsnittet inneholder for lite registrert sjødybde. Flytt kartet mot sjøen eller zoom nærmere.');
    const dominantSource=[...sources.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0]||'Kartverket høydedata';
    return {west,south,east,north,width:plan.width,height:plan.height,quality:plan.quality,elevations,depths,interp:interp.map(r=>r.join('')),maxDepth,maxLand,validSea,validLand,source:'Kartverket Høyde- og dybdedata',dataSource:dominantSource,sourceResolution:null,samplingApproxM:plan.spacingM,generatedAt:new Date().toISOString(),navigationWarning:'Dybdene er kun for planlegging og må ikke brukes til navigasjon.'};
  });
}


function isArcgisItemId(value){ return /^[0-9a-f]{32}$/i.test(String(value||'').trim()); }
function collectArcgisItemIds(value,out=new Set()){
  if(typeof value==='string'){ if(isArcgisItemId(value)) out.add(value); return out; }
  if(Array.isArray(value)){ value.forEach(item=>collectArcgisItemIds(item,out)); return out; }
  if(value&&typeof value==='object') Object.values(value).forEach(item=>collectArcgisItemIds(item,out));
  return out;
}
function normalizeLayerWords(value=''){
  return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[øØ]/g,'o').replace(/[åÅ]/g,'a').replace(/[æÆ]/g,'ae').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
}
function classifyNationalSeaTroutLayerTitle(title=''){
  const t=normalizeLayerWords(title);
  if(!t) return null;
  if(/bekke?utlop|utlop|utos|munning/.test(t)) return 'outlet';
  if(/menneske.*hinder|hinder.*menneske|kulvert|ror.*hinder|dam.*hinder/.test(t)) return 'barrier-human';
  if(/naturlig.*hinder|hinder.*naturlig|foss.*hinder/.test(t)) return 'barrier-natural';
  if(/annet.*hinder|andre.*hinder|vandringshinder|hinder|sperre/.test(t)) return 'barrier-other';
  if(/bekkeforlop|bekkelop|anadrom.*strek|bekk.*linje|sjoorretbekk|sjoaurebekk|sjoorret.*strek|sjoaure.*strek|vassdrag|bekk|elv/.test(t)) return 'stream';
  if(/sjoorret|sjoaure|orret|laks|fisk|bestand|registrering|forekomst|yngel/.test(t)) return 'fish-presence';
  if(/observasjon|infopunkt|gytegrop|aal/.test(t)) return 'observation';
  return null;
}
function flattenArcgisOperationalLayers(layers=[],parentTitle=''){
  const result=[];
  for(const layer of Array.isArray(layers)?layers:[]){
    if(!layer||typeof layer!=='object') continue;
    const title=[parentTitle,layer.title||layer.name||''].filter(Boolean).join(' / ');
    const descriptor={title,url:layer.url||null,itemId:layer.itemId||null,layerId:Number.isInteger(layer.layerId)?layer.layerId:null};
    if(descriptor.url||descriptor.itemId) result.push(descriptor);
    if(Array.isArray(layer.layers)) result.push(...flattenArcgisOperationalLayers(layer.layers,title));
    if(Array.isArray(layer.featureCollection?.layers)) result.push(...flattenArcgisOperationalLayers(layer.featureCollection.layers,title));
  }
  return result;
}
function arcgisGeometryToGeoJson(geometry){
  if(!geometry||typeof geometry!=='object') return null;
  if(Number.isFinite(geometry.x)&&Number.isFinite(geometry.y)) return {type:'Point',coordinates:[geometry.x,geometry.y]};
  if(Array.isArray(geometry.points)&&geometry.points.length) return {type:'MultiPoint',coordinates:geometry.points};
  if(Array.isArray(geometry.paths)&&geometry.paths.length){ return geometry.paths.length===1?{type:'LineString',coordinates:geometry.paths[0]}:{type:'MultiLineString',coordinates:geometry.paths}; }
  if(Array.isArray(geometry.rings)&&geometry.rings.length) return {type:'Polygon',coordinates:geometry.rings};
  return null;
}
async function fetchArcgisItemAcrossPortals(itemId,{data=false}={}){
  let lastError=null;
  for(const portal of ARCGIS_PORTALS){
    try{
      const suffix=data?'/data':'';
      const json=await fetchJson(`${portal}/sharing/rest/content/items/${encodeURIComponent(itemId)}${suffix}?f=json`,{'User-Agent':MET_USER_AGENT},12000);
      if(json&&json.error) throw new Error(json.error.message||'ArcGIS item-feil');
      if(json&&Object.keys(json).length) return json;
    }catch(error){ lastError=error; }
  }
  throw lastError||new Error('ArcGIS-item kunne ikke hentes');
}
async function arcgisItemMeta(itemId){ return fetchArcgisItemAcrossPortals(itemId,{data:false}); }
async function arcgisItemData(itemId){ return fetchArcgisItemAcrossPortals(itemId,{data:true}); }
async function expandArcgisLayerDescriptor(descriptor){
  let url=String(descriptor.url||'').replace(/\/$/,'');
  let title=descriptor.title||'';
  if(!url&&isArcgisItemId(descriptor.itemId)){
    try{const meta=await arcgisItemMeta(descriptor.itemId);url=String(meta?.url||'').replace(/\/$/,'');title=[title,meta?.title].filter(Boolean).join(' / ');}catch{}
  }
  if(!url) return [];
  if(Number.isInteger(descriptor.layerId)&&!/\/(?:FeatureServer|MapServer)\/\d+$/i.test(url)) url+=`/${descriptor.layerId}`;
  if(/\/(?:FeatureServer|MapServer)\/\d+$/i.test(url)){
    try{const meta=await fetchJson(`${url}?f=json`,{'User-Agent':MET_USER_AGENT},8000);title=[title,meta?.name].filter(Boolean).join(' / ');}catch{}
    return [{url,title,category:classifyNationalSeaTroutLayerTitle(title)}];
  }
  if(/\/(?:FeatureServer|MapServer)$/i.test(url)){
    try{
      const meta=await fetchJson(`${url}?f=json`,{'User-Agent':MET_USER_AGENT},10000);
      return (meta?.layers||[]).map(layer=>({url:`${url}/${layer.id}`,title:[title,layer.name].filter(Boolean).join(' / '),category:classifyNationalSeaTroutLayerTitle([title,layer.name].join(' / '))}));
    }catch{return [];}
  }
  return [];
}
async function resolveNationalSeaTroutLayers(){
  return cached('national-seatrout:layers:v4',6*60*60*1000,async()=>{
    const queue=[NATIONAL_SEATROUT_APP_ID];
    const visited=new Set();
    const descriptors=[];
    const webMapIds=[];
    let rounds=0;
    while(queue.length&&visited.size<180&&rounds<220){
      rounds++;
      const id=queue.shift();
      if(!isArcgisItemId(id)||visited.has(id)) continue;
      visited.add(id);
      let meta=null,data=null;
      try{meta=await arcgisItemMeta(id);}catch{}
      try{data=await arcgisItemData(id);}catch{}
      if(meta?.url&&/(?:FeatureServer|MapServer)/i.test(String(meta.url))){
        descriptors.push({title:meta.title||'',url:meta.url,itemId:id});
      }
      const type=String(meta?.type||'').toLowerCase();
      if(type.includes('web map')||Array.isArray(data?.operationalLayers)){
        if(type.includes('web map')) webMapIds.push(id);
        descriptors.push(...flattenArcgisOperationalLayers(data?.operationalLayers||[]));
      }
      for(const nested of collectArcgisItemIds(data||{})) if(!visited.has(nested)) queue.push(nested);
      for(const nested of collectArcgisItemIds(meta||{})) if(!visited.has(nested)) queue.push(nested);
      const mapIds=[data?.map?.itemId,data?.webmap,data?.webMapId,data?.map?.webmap].filter(isArcgisItemId);
      for(const nested of mapIds) if(!visited.has(nested)) queue.unshift(nested);
    }
    const expanded=[];
    for(const descriptor of descriptors.slice(0,260)){
      try{expanded.push(...await expandArcgisLayerDescriptor(descriptor));}catch{}
    }
    const seen=new Set();
    const relevant=expanded.filter(layer=>{
      if(!layer?.url||seen.has(layer.url)) return false;
      seen.add(layer.url);
      return true;
    }).map(layer=>({...layer,category:layer.category||classifyNationalSeaTroutLayerTitle(layer.title)||'observation'}));
    if(!relevant.length) throw new Error('Fant ingen kartlag i det oppgitte sjøørretkartet.');
    return {webMapId:webMapIds[0]||null,layers:relevant,visitedItems:visited.size};
  });
}
async function queryNationalSeaTroutLayer(layer,input){
  const params=new URLSearchParams({
    f:'json',where:'1=1',outFields:'*',returnGeometry:'true',outSR:'4326',
    geometry:`${input.west},${input.south},${input.east},${input.north}`,
    geometryType:'esriGeometryEnvelope',inSR:'4326',spatialRel:'esriSpatialRelIntersects',
    resultRecordCount:'1000',geometryPrecision:'6',returnZ:'false',returnM:'false'
  });
  const json=await fetchJson(`${layer.url}/query?${params}`,{'User-Agent':MET_USER_AGENT,'Accept':'application/json'},10000);
  if(json?.error) throw new Error(json.error.message||'ArcGIS-laget svarte med feil');
  const features=(json?.features||[]).map((feature,index)=>{
    const geometry=arcgisGeometryToGeoJson(feature.geometry);if(!geometry)return null;
    return {type:'Feature',id:`${layer.category}-${index}`,geometry,properties:{...(feature.attributes||{}),_fisteCategory:layer.category,_fisteLayerTitle:layer.title,_fisteSource:'Sjøørretbekker – ArcGIS originalkart',_fisteSourceUrl:NATIONAL_SEATROUT_SOURCE_URL}};
  }).filter(Boolean);
  return {layer,features,exceededTransferLimit:Boolean(json?.exceededTransferLimit)};
}

async function nationalSeaTroutFeatures(input){
  const intersectsNorway=input.east>=3.0&&input.west<=32.0&&input.north>=57.0&&input.south<=72.5;
  if(!intersectsNorway) return {available:true,inCoverage:false,source:'Sjøørretbekker – ArcGIS originalkart',sourceUrl:NATIONAL_SEATROUT_SOURCE_URL,layers:[],features:[],count:0};
  const key=`agder-arcgis-seatrout:v6:${input.west.toFixed(3)},${input.south.toFixed(3)},${input.east.toFixed(3)},${input.north.toFixed(3)}:${input.zoom}`;
  return cached(key,10*60*1000,async()=>{
    const resolved=await resolveNationalSeaTroutLayers();
    const results=await Promise.allSettled(resolved.layers.map(layer=>queryNationalSeaTroutLayer(layer,input)));
    const ok=results.filter(result=>result.status==='fulfilled').map(result=>result.value);
    if(!ok.length) throw new Error('Kartlagene bak det oppgitte ArcGIS-kartet svarte ikke.');
    const features=ok.flatMap(result=>result.features).slice(0,5000);
    return {
      available:true,
      inCoverage:true,
      source:'Sjøørretbekker – ArcGIS originalkart',
      sourceUrl:NATIONAL_SEATROUT_SOURCE_URL,
      appId:NATIONAL_SEATROUT_APP_ID,
      webMapId:resolved.webMapId,
      layers:ok.map(result=>({title:result.layer.title,category:result.layer.category,count:result.features.length,truncated:result.exceededTransferLimit})),
      features,
      count:features.length,
      generatedAt:new Date().toISOString()
    };
  });
}

function send(res, code, data, type='application/json; charset=utf-8', extraHeaders={}) {
  res.writeHead(code, {'Content-Type':type,'X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin','Access-Control-Allow-Origin':'*','Cache-Control':type.startsWith('application/json')?'no-store':'public, max-age=3600', ...extraHeaders});
  const body=type.startsWith('application/json')&&!Buffer.isBuffer(data)&&typeof data!=='string'?JSON.stringify(data):data;
  res.end(body);
}

async function optionalBathyRaster(kind,bounds){
  const meta=reliefLayers.SOURCES[kind];
  const key='3d-wms-rev62:'+kind+':'+[bounds.west,bounds.south,bounds.east,bounds.north].map(n=>n.toFixed(5)).join(',');
  try{
    return await cached(key,6*60*60*1000,async()=>{
      const layer=await cached('3d-wms-capabilities:'+kind,24*60*60*1000,async()=>{
        if(kind==='current')return reliefLayers.CURRENT_LAYER;
        if(kind==='bottom')return reliefLayers.BOTTOM_LAYER;
        const xml=await fetchBuffer(reliefLayers.capabilitiesURL(kind),{'User-Agent':MET_USER_AGENT},8000);
        const selected=reliefLayers.selectLayer(xml.toString('utf8'),kind);
        if(!selected)throw Error('Ingen entydig kartlagsdefinisjon');
        return selected;
      });
      const data=await fetchBuffer(reliefLayers.mapURL(kind,layer.name,bounds),{'User-Agent':MET_USER_AGENT},8000);
      if(data.length>1024*1024||data.length<24||data.readUInt32BE(0)!==0x89504e47||data.readUInt32BE(16)!==128||data.readUInt32BE(20)!==128)throw Error('Ugyldig raster');
      const png=pngParser().sync.read(data);
      if(!reliefLayers.rasterHasCoverage(png))return {available:false,source:meta.label,reason:'Ingen bekreftet rasterdekning'};
      return {available:true,source:meta.label,layer:layer.name,title:layer.title,image:'data:image/png;base64,'+data.toString('base64')};
    });
  }catch(error){return {available:false,source:meta.label,reason:'Kartkilden svarte ikke eller laget kunne ikke identifiseres'};}
}

function refreshOslofjordNoFishing(){return oslofjordNoFishing.refresh({cached,fetchJson,userAgent:MET_USER_AGENT});}
// The legal geometry must not wait for the first zone analysis: load it at startup and
// refresh it in the background so /api/health reports the real source and any error.
const OSLOFJORD_REFRESH_MS=6*60*60*1000;
function startOslofjordNoFishingRefresh(){
  refreshOslofjordNoFishing().then(status=>{if(!status.official)console.warn('Oslofjord fiskeforbudsområder: bruker § 7-reserve:',status.error);}).catch(()=>{});
  const timer=setInterval(()=>{refreshOslofjordNoFishing().catch(()=>{});},OSLOFJORD_REFRESH_MS);timer.unref?.();
  return timer;
}
// Identical analyses within a few minutes (re-render, retry, toggling panels,
// two tabs) reuse the serialized answer instead of recomputing for 5-15 s.
const zoneResponses=createBoundedCache({maxEntries:24}),pendingZoneResponses=new Map(),ZONE_RESPONSE_TTL_MS=5*60*1000;
function zoneResponseKey(params){
  const num=(name,digits)=>{const text=params.get(name);if(text===null||text==='')return '';const n=Number(text);return Number.isFinite(n)?n.toFixed(digits):'x'+text;};
  const bbox=String(params.get('bbox')||'').split(',').map(v=>{const n=Number(v);return Number.isFinite(n)?n.toFixed(3):v;}).join(',');
  return ['zones1',bbox,params.get('zoom')||'',params.get('fish')||'',params.get('goal')||'',params.get('fishingMode')||'',params.get('limit')||'',num('baseLat',4),num('baseLon',4),num('radiusM',0)].join('|');
}
async function zonesResponse(res,url,okZones){
      let input,fishSelection;
      try{input=validateZoneRequest(url.searchParams.get('bbox'),url.searchParams.get('zoom')||'12');fishSelection=normalizeFishSelection(url.searchParams.get('fish')||'sjoorret');}
      catch(error){return send(res,400,{error:error.message});}
      const goal=normalizeGoal(url.searchParams.get('goal'));let fishingMode;try{fishingMode=shoreAccess.normalizeMode(url.searchParams.get('fishingMode'));}catch(error){return send(res,400,{error:error.message});}
      const baseLatText=url.searchParams.get('baseLat'),baseLonText=url.searchParams.get('baseLon'),radiusText=url.searchParams.get('radiusM');
      const baseLat=baseLatText===null?NaN:Number(baseLatText),baseLon=baseLonText===null?NaN:Number(baseLonText),radiusM=radiusText===null?NaN:Number(radiusText);
      const hasBase=Number.isFinite(baseLat)&&Number.isFinite(baseLon)&&baseLat>=57&&baseLat<=72&&baseLon>=3&&baseLon<=32;
      const hasRadius=hasBase&&Number.isFinite(radiusM)&&radiusM>0;
      // Med aktivt avstandsfilter analyserer vi området rundt basen, ikke et gammelt/tilfeldig kartutsnitt.
      if(hasRadius) input=snappedSearchBoundsForBase(baseLat,baseLon,radiusM);
      const allMode=fishSelection==='all';
      if(!allMode&&isFreshwaterFish(fishSelection)&&(input.east-input.west>0.5||input.north-input.south>0.5)) return send(res,400,{error:'Zoom nærmere vannet for ferskvannsanalyse.'});
      const lat=(input.south+input.north)/2,lon=(input.west+input.east)/2;
      let current=null,marineConditions=null,hydrologyConditions=null,waterStations=[],observations={},weatherWarning=null,marineWarning=null;
      const moon=moonInfo();
      const freshwater=!allMode&&isFreshwaterFish(fishSelection);
      const searchLat=hasRadius?baseLat:lat,searchLon=hasRadius?baseLon:lon;
      // Rev69: start the bbox-only map lookups now, so they overlap the weather/marine/station calls below
      // instead of starting after them. Both are cached + coalesced (cached()), so generateZones reuses the same request.
      if(!freshwater&&fishingMode!=='shore'){
        fetchMarineHabitatContext(input).catch(()=>{});
        if(allMode||fishSelection==='sjoorret') marineSearchCells(input).catch(()=>{});
      }
      // Landfiske: Kartverkets land-/dybdeprøver trenger bare bbox. Start dem nå, parallelt med vær/marine,
      // i stedet for først når analysen kommer til kantsjekken (cached() slår sammen kallene).
      if(!freshwater&&fishingMode==='shore') terrainShoreCandidates(input).catch(()=>{});
      const tasks=[weather(lat,lon).then(value=>{current=value;}).catch(()=>{weatherWarning='Værdata er midlertidig utilgjengelig.';})];
      tasks.push(waterStationsForSearch(searchLat,searchLon,freshwater).then(stations=>{waterStations=stations;}));
      const frostId=String(process.env.FROST_CLIENT_ID||'').trim();const frostHeaders=frostId?{'User-Agent':MET_USER_AGENT,Authorization:'Basic '+Buffer.from(frostId+':').toString('base64')}:null;
      tasks.push(measuredConditions({lat:searchLat,lon:searchLon},{frostHeaders,freshwater}).then(v=>{observations=v;}).catch(()=>{}));
      if(allMode||!isFreshwaterFish(fishSelection)) tasks.push(refreshOslofjordNoFishing());
      if(allMode||!isFreshwaterFish(fishSelection)) tasks.push(marine(lat,lon).then(value=>{marineConditions=value;}).catch(()=>{marineWarning='Marine modelldata er midlertidig utilgjengelig; score beregnes uten sjøtemperatur, bølger, strøm og tidevann.';}));
      if(freshwater&&NVE_API_KEY) {
        tasks.push(nveHydrology(lat,lon).then(value=>{if(value?.available)hydrologyConditions={waterTemp:value.waterTemp?.value??null,waterLevel:value.stage?.value??null,discharge:value.discharge?.value??null,hydrologyStation:value.stationName||null};}).catch(()=>{}));
      }
      await Promise.all(tasks);
      // Brukeren har flyttet punktet igjen og lukket denne forespørselen: ikke bruk Kartverket/kartfliser på et svar ingen venter på.
      if(res.destroyed||res.socket?.destroyed) return;
      if(allMode){
        const seaTypes=['sjoorret','makrell','sei'];
        const results=[];
        // Artene kjøres parallelt. Kartdata (kystlinje, Kartverket-prøver, kartfliser) deles via cached(), som slår sammen like kall,
        // så ingen kilde belastes mer enn før. Rekkefølgen i results er uendret.
        results.push(...await Promise.all(seaTypes.map(type=>generateZones(input,current,type,{goal:'numbers',fishingMode,baseLat,baseLon,radiusM,marine:marineConditions,waterStations,observations,moon,limit:12}))));
        const zones=results.flatMap((result,groupIndex)=>result.zones.slice(0,4).map((zone,index)=>({...zone,id:`${seaTypes[groupIndex]}-${zone.id}`,fishType:seaTypes[groupIndex],fishLabel:FISH_TYPES[seaTypes[groupIndex]],speciesRank:index+1}))).sort((a,b)=>b.score-a.score);
        const stats={tested:results.reduce((sum,r)=>sum+(r.stats.tested||0),0),rejected:results.reduce((sum,r)=>sum+(r.stats.rejected||0),0),goal:'numbers',fishingMode,windModelSamples:Math.max(...results.map(r=>r.stats.windModelSamples||0)),shoreMaxM:fishingMode==='shore'?60:null,base:hasBase?{lat:baseLat,lon:baseLon}:null,radiusM:hasRadius?radiusM:null,strictLandmask:true,waterType:'saltwater',waterMaskAvailable:results.every(r=>r.stats.waterMaskAvailable!==false),restrictedWaters:Math.max(...results.map(r=>r.stats.restrictedWaters||0)),hardRestrictionFilter:true,habitatCoveragePercent:Math.max(...results.map(r=>r.stats.habitatCoveragePercent||0)),depthAvailable:zones.filter(z=>Number.isFinite(z.depth?.meters)).length,depthResolutionM:125,generatedAt:new Date().toISOString(),marineSource:marineConditions?.source||null,source:'Flerartsanalyse: sjøørret + makrell + sei · OSM + EMODnet + MET'+(marineConditions?' + '+marineConditions.source:'')+' + marine habitatlag der tilgjengelig'};
        const publicWeather=current?{...current}:null;if(publicWeather) delete publicWeather.hourly;
        const bestTimes=bestFishingTimes(current?.hourly||[],'sjoorret');
        const resultWarnings=results.map(r=>r.stats.warning).filter(Boolean);
        return okZones({zones,stats,fishType:'all',fishLabel:'Alle sjøarter',weather:publicWeather,marine:marineConditions,observations,waterReference:results[0].waterReference,moon,bestTimes,warnings:[weatherWarning,marineWarning,...resultWarnings].filter(Boolean)});
      }
      const fishType=fishSelection;
      const result=await generateZones(input,current,fishType,{goal,fishingMode,baseLat,baseLon,radiusM,marine:marineConditions,waterStations,observations,moon});
      result.zones=result.zones.map(zone=>({...zone,fishType,fishLabel:FISH_TYPES[fishType]}));
      const bestTimes=bestFishingTimes(current?.hourly||[],fishType);
      const publicWeather=current?{...current}:null;if(publicWeather) delete publicWeather.hourly;
      return okZones({...result,fishType,fishLabel:FISH_TYPES[fishType],weather:publicWeather,marine:marineConditions,observations,hydrology:hydrologyConditions,moon,bestTimes,warnings:[weatherWarning,marineWarning,result.stats.warning].filter(Boolean)});
}
async function handleApi(req,res,url) {
  try {
    if(url.pathname==='/api/no-fishing-areas'){await refreshOslofjordNoFishing();return send(res,200,oslofjordNoFishing.geoJson(),'application/json; charset=utf-8',{'Cache-Control':'public, max-age=600'});}
    if(url.pathname==='/api/health'){if(!oslofjordNoFishing.status().attemptedAt)refreshOslofjordNoFishing().catch(()=>{});}
    if(url.pathname==='/api/health') return send(res,200,{ok:true,version:`v21-rev${PACKAGE.appRevision}`,revision:APP_REVISION,buildCommit:process.env.RENDER_GIT_COMMIT||null,runtime:process.version,marine:true,hsiSplit:true,habitatLayers:true,depthProfiles:true,hardRestrictionFilter:true,terrain3d:true,bathymetry3d:true,bathymetrySource:'kartverket-hoydedata+nve-dybdekart',freshwaterBathymetry3d:true,freshwaterDepthOverlay:true,freshwaterSpeciesDepthRanking:true,ownedLureInventoryV2:true,biteGuideReferenceCards:true,strictWaterEnvironmentLures:true,photoReviewedLureMatchingV60:true,biteGuide:true,biteGuideIndependent:true,smartOwnedLureMatching:true,strategyEngineV3:true,contextualSeaTroutV51:true,wholeAreaMarineV52:true,selectedCastDirectionV52:true,continuousLightV53:true,localMarineConditionsV53:true,shoreFishingV54:true,shoreTerrainFallbackV55:true,bathymetryOverlayV56:true,topobathyDetailV70:true,distinctBathymetryModesV62:true,seaTroutLibraryV63:true,seaTroutReferenceCount:require('./lib/sea-trout-reference').profiles.length,localObservationsV54:true,regionalWindFieldV54:true,localWeatherSourcesV65:true,localConditionsV67:true,havvarselV67:true,kartverketWaterLevelV67:true,barentsWatchConfigured:barentsWatchClient.configured,barentsWatchV66:true,metAlertsV66:true,metOceanforecastV66:true,nibioSolarV66:true,frostConfigured:Boolean(String(process.env.FROST_CLIENT_ID||'').trim()),absoluteOwnedLureMatch:true,explainableLureScore:true,shorelineMicrohabitat:true,nveDepthMetadataCheck:true,nveLakeGeometryFallback:true,nvePagination:true,nationalSeaTroutLayers:true,nationalSeaTroutAppId:NATIONAL_SEATROUT_APP_ID,nveHydApiConfigured:Boolean(NVE_API_KEY),oslofjordNoFishing:oslofjordNoFishing.status()});
    if(url.pathname==='/api/weather') {
      const lat=Number(url.searchParams.get('lat')),lon=Number(url.searchParams.get('lon'));
      if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat<57||lat>72||lon<3||lon>32) return send(res,400,{error:'Ugyldig lat/lon for Norge'});
      return send(res,200,await weather(lat,lon));
    }
    if(url.pathname==='/api/coastal-context') {
      let bounds,point;
      try{
        bounds=validateZoneRequest(url.searchParams.get('bbox'),url.searchParams.get('zoom')||'12');
        const lat=optionalNumber(url.searchParams.get('lat')),lon=optionalNumber(url.searchParams.get('lon'));
        if((url.searchParams.has('lat')&&lat===null)||(url.searchParams.has('lon')&&lon===null))throw new Error('Ugyldig valgt punkt.');
        point={lat:lat??(bounds.south+bounds.north)/2,lon:lon??(bounds.west+bounds.east)/2};
        coastalContext.validate(bounds,point);
      }catch(error){return send(res,400,{error:error.message});}
      return send(res,200,await coastalContext.collect(bounds,point,{cached,fetchJson:conditionFetch.fetchJson,fetchText:conditionFetch.fetchText,userAgent:MET_USER_AGENT,barentsWatchClient,freshwater:url.searchParams.get('waterType')==='freshwater'}));
    }
    if(url.pathname==='/api/marine') {
      const lat=Number(url.searchParams.get('lat')),lon=Number(url.searchParams.get('lon'));
      if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat<57||lat>72||lon<3||lon>32) return send(res,400,{error:'Ugyldig lat/lon for norskekysten'});
      return send(res,200,await marine(lat,lon));
    }
    if(url.pathname==='/api/hydrology') {
      const lat=Number(url.searchParams.get('lat')),lon=Number(url.searchParams.get('lon'));
      if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat<57||lat>72||lon<3||lon>32) return send(res,400,{error:'Ugyldig lat/lon for Norge'});
      return send(res,200,await hydrology(lat,lon,url.searchParams.get('waterType')!=='saltwater'));
    }
    if(url.pathname==='/api/national-seatrout') {
      let input;try{input=validateZoneRequest(url.searchParams.get('bbox'),url.searchParams.get('zoom')||'12');}catch(error){return send(res,400,{error:error.message});}
      if(input.zoom<9) return send(res,200,{available:true,inCoverage:true,zoomRequired:9,source:'Sjøørretbekker – ArcGIS originalkart',sourceUrl:NATIONAL_SEATROUT_SOURCE_URL,layers:[],features:[],count:0});
      try{return send(res,200,await nationalSeaTroutFeatures(input),'application/json; charset=utf-8',{'Cache-Control':'public, max-age=600'});}catch(error){return send(res,502,{available:false,error:error.message,source:'Nasjonal portal for sjøørretbekker',sourceUrl:NATIONAL_SEATROUT_SOURCE_URL});}
    }
    if(url.pathname==='/api/ramps') {
      let input;try{input=validateZoneRequest(url.searchParams.get('bbox'),url.searchParams.get('zoom')||'12');}catch(error){return send(res,400,{error:error.message});}
      return send(res,200,await boatRamps(input));
    }
    if(url.pathname==='/api/freshwater-depth-overlay') {
      let input;try{input=validateZoneRequest(url.searchParams.get('bbox'),url.searchParams.get('zoom')||'13');}catch(error){return send(res,400,{error:error.message});}
      input={...input,...resolveDepthFocus(input,url.searchParams.get('focusLat'),url.searchParams.get('focusLon'))};
      try{return send(res,200,await freshwaterDepthOverlay(input),'application/json; charset=utf-8',{'Cache-Control':'public, max-age=7200'});}catch(error){return send(res,502,{error:error.message});}
    }
    if(url.pathname==='/api/bathymetry-overlay') {
      let input;try{input=validateZoneRequest(url.searchParams.get('bbox'),url.searchParams.get('zoom')||'13');}catch(error){return send(res,400,{error:error.message});}
      const kind=url.searchParams.get('kind');
      if(!Object.hasOwn(reliefLayers.SOURCES,kind)||input.east-input.west>.18||input.north-input.south>.18)return send(res,400,{error:'Ugyldig kartlag eller utsnitt'});
      return send(res,200,await optionalBathyRaster(kind,input));
    }
    if(url.pathname==='/api/bathymetry-grid') {
      let input;try{input=validateZoneRequest(url.searchParams.get('bbox'),url.searchParams.get('zoom')||'13');}catch(error){return send(res,400,{error:error.message});}
      const quality=url.searchParams.get('quality')==='mobile'?'mobile':'standard';
      const water=url.searchParams.get('water')==='freshwater'?'freshwater':'saltwater';
      const focus=resolveDepthFocus(input,url.searchParams.get('focusLat'),url.searchParams.get('focusLon'));
      try{const data=water==='freshwater'?await nveFreshwaterBathymetryGrid({...input,quality,...focus}):await kartverketBathymetryGrid({...input,quality});return send(res,200,data,'application/json; charset=utf-8',{'Cache-Control':'public, max-age=21600'});}catch(error){return send(res,502,{error:error.message});}
    }
    if(url.pathname==='/api/bathymetry-detail') {
      let input;try{input=validateZoneRequest(url.searchParams.get('bbox'),url.searchParams.get('zoom')||'16');}catch(error){return send(res,400,{error:error.message});}
      const width=Math.round(Number(url.searchParams.get('w'))),height=Math.round(Number(url.searchParams.get('h')));
      if(!Number.isInteger(width)||!Number.isInteger(height)||width<2||height<2||width>80||height>80) return send(res,400,{error:'Ugyldig rutenettstørrelse (2–80)'});
      if(input.east-input.west>0.06||input.north-input.south>0.06) return send(res,400,{error:'Detaljbiten er for stor'});
      try{const data=await bathymetryDetailTile({...input,width,height});return send(res,200,data,'application/json; charset=utf-8',{'Cache-Control':'public, max-age=21600'});}catch(error){return send(res,502,{error:error.message});}
    }
    if(url.pathname==='/api/bathymetry-raster') {
      let input;try{input=validateZoneRequest(url.searchParams.get('bbox'),url.searchParams.get('zoom')||'13');}catch(error){return send(res,400,{error:error.message});}
      try{const result=await bathymetryRaster(input);return send(res,200,result.buffer,'image/tiff',{'X-Fiste-Bathymetry-Source':result.source,'X-Fiste-Source-Resolution-M':String(result.sourceResolutionM),'X-Fiste-Sampling-M':String(result.samplingApproxM),'Cache-Control':'public, max-age=21600'});}catch(error){return send(res,502,{error:error.message});}
    }
    if(url.pathname==='/api/depth-profile') {
      const lat=optionalNumber(url.searchParams.get('lat')),lon=optionalNumber(url.searchParams.get('lon')),coastNormal=optionalNumber(url.searchParams.get('coastNormal'));
      if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat<57||lat>72||lon<3||lon>32) return send(res,400,{error:'Ugyldig lat/lon for norskekysten'});
      if(!Number.isFinite(coastNormal)||coastNormal<0||coastNormal>360) return send(res,400,{error:'Mangler gyldig kystnormal for dybdeprofil'});
      return send(res,200,await depthProfileAtPoint(lat,lon,coastNormal));
    }
    if(url.pathname==='/api/zones') {
      const zoneKey=zoneResponseKey(url.searchParams);
      const hit=zoneResponses.get(zoneKey);
      if(hit!==undefined) return send(res,200,hit,'application/json; charset=utf-8',{'X-Fiste-Cache':'hit'});
      if(pendingZoneResponses.has(zoneKey)){
        const shared=await pendingZoneResponses.get(zoneKey);
        if(shared) return send(res,200,shared,'application/json; charset=utf-8',{'X-Fiste-Cache':'shared'});
      }
      let finish;const pending=new Promise(resolve=>{finish=resolve;});pendingZoneResponses.set(zoneKey,pending);
      let produced=null;
      const okZones=data=>{const text=JSON.stringify(data);if(Array.isArray(data?.zones)&&data.zones.length){produced=text;zoneResponses.set(zoneKey,text,ZONE_RESPONSE_TTL_MS);}return send(res,200,text,'application/json; charset=utf-8',{'X-Fiste-Cache':'miss'});};
      try{return await zonesResponse(res,url,okZones);}
      finally{finish(produced);if(pendingZoneResponses.get(zoneKey)===pending)pendingZoneResponses.delete(zoneKey);}
    }
    return send(res,404,{error:'Ukjent API'});
  } catch(error) { return send(res,500,{error:error.message||String(error)}); }
}
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json; charset=utf-8','.svg':'image/svg+xml; charset=utf-8','.jpg':'image/jpeg','.jpeg':'image/jpeg'};
function createServer() {
  return http.createServer((req,res)=>{ let url;try{url=new URL(req.url,'http://localhost');}catch{return send(res,400,{error:'Ugyldig forespørsel'});} if(!['GET','HEAD'].includes(req.method))return send(res,405,{error:'Metoden er ikke tillatt'},'application/json; charset=utf-8',{Allow:'GET, HEAD'}); if(url.pathname.startsWith('/api/')) return handleApi(req,res,url); const relative=url.pathname==='/'?'index.html':url.pathname.replace(/^\/+/, ''); const full=path.resolve(PUBLIC_DIR,relative); if(!full.startsWith(PUBLIC_DIR+path.sep)&&full!==path.join(PUBLIC_DIR,'index.html')) return send(res,403,'Forbudt','text/plain; charset=utf-8'); fs.readFile(full,(error,data)=>{ if(error) return send(res,404,'Ikke funnet','text/plain; charset=utf-8'); const noStore = ['index.html','sw.js','manifest.webmanifest'].includes(relative) || /^(app|style|fishing-insights|coastal)\.(js|css)$/.test(relative); return send(res,200,data,mime[path.extname(full)]||'application/octet-stream',noStore?{'Cache-Control':'no-store, max-age=0'}:{}); }); });
}
function startServer(port=PORT, host=process.env.HOST || undefined) {
  const server = createServer();
  startOslofjordNoFishingRefresh();
  return server.listen(port, host, () => {
    console.log(`Fiste guiden kjører på http://${host || 'localhost'}:${server.address().port}`);
  });
}
if(require.main===module) startServer();
module.exports={snappedSearchBoundsForBase,zoneResponseKey,zoneResponses,nearCoastInfo,polygonMostlyWater,parseOverpassJson,maskShoreCandidates,nearestSolar,measuredConditions,coastalContext,chooseDiverseSeaTrout,seaTroutPhotoTraits,seaTroutColourGroup,eligiblePhotographedLures,rankPhotographedLures,terrainShoreCandidates,shorePointConfirmed,marineForZones,marineSearchCells,verifiedCastSuggestion,generateZones,destinationPoint,solarLightProfile,resolveDepthFocus,cached,selectWaterReference,parseBaterodReadings,classifyNationalSeaTroutLayerTitle,flattenArcgisOperationalLayers,arcgisGeometryToGeoJson,nationalSeaTroutFeatures,deriveStrategyProfile,lurePhysicalProfile,absoluteLureMatch,freshwaterRingMetrics,nveLakeQuery,nveLakeQueryAll,nveSurveyQuality,resolveNveDepthContext,nveFeaturesToFreshwaterAreas,fetchNveFreshwaterAreas,deriveIdealLureProfile,colorTagsFromText,selectPhotographedLures,sourceBackedLureChoice,kartverketBathymetryGrid,nveFreshwaterBathymetryGrid,freshwaterDepthOverlay,sampleBathymetryGridDepth,freshwaterStructureFromGrid,geoJsonContainsPoint,inverseDistanceDepth,buildZoneBiteGuide,bathymetryGridPlan,classifyKartverketHeight,lonLatToUtm33,bathymetryRaster,computeScore,computeLiveScore,computeHabitatScore,buildAnalysisConfidence,classifyQuickStructure,classifyDepthProfile,depthProfileAtPoint,fetchMarineHabitatContext,marineHabitatAtPoint,legalStatusForPoint,environmentalScoreAdjustments,moonInfo,deriveMarineSummary,marine,hydrology,boatRamps,validateZoneRequest,createBoundedCache,windExposure,formatReason,recommendLure,lureCatalog,parseDepthFeatureInfo,depthAtPoint,norwegianHour,buildDataQuality,normalizeFishType,normalizeFishSelection,searchBoundsForBase,isFreshwaterFish,isNearOfficialNoFishingZone,parseFreshwaterAreas,freshwaterAtPoint,freshwaterCandidateGrid,freshwaterCoastInfo,polygonMostlyInFreshwater,parseNominatimWater,fetchNominatimWater,fetchFreshwaterAreas,bestFishingTimes,MAX_ZONE_COUNT,MAX_ZONE_CANDIDATES,FISH_TYPES,createServer,startServer,weather,generateZones};

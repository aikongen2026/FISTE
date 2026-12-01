'use strict';

const activity = require('./barentswatch-data');
const forecasts = require('./coastal-forecast');
const alerts = require('./met-alerts');

function validate(bounds, point) {
  if (!bounds || !['west','south','east','north'].every(k => Number.isFinite(bounds[k])) ||
      bounds.west >= bounds.east || bounds.south >= bounds.north ||
      bounds.west < 3 || bounds.east > 32 || bounds.south < 57 || bounds.north > 72) {
    throw new Error('Velg et gyldig kartutsnitt i Norge.');
  }
  if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lon) ||
      point.lat < bounds.south || point.lat > bounds.north || point.lon < bounds.west || point.lon > bounds.east) {
    throw new Error('Velg et punkt innenfor kartutsnittet.');
  }
  return bounds.east - bounds.west <= .5 && bounds.north - bounds.south <= .5;
}

async function collect(bounds, point, options = {}) {
  const detailed = validate(bounds, point);
  const freshwater = options.freshwater === true;
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const checkedAt = new Date(now).toISOString();
  const skipped = {available:false,status:freshwater?'not-applicable':'zoom-required',features:[],checkedAt};
  const getAlerts = options.alertProvider || alerts.collect;
  const getActivity = options.activityProvider || activity.collect;
  const getWaves = options.waveProvider || forecasts.collectWaves;
  const getMarine = options.marineProvider || require('./marine-conditions').collect;
  // Each provider fails independently. Missing data must not become a green
  // all-clear, zero fishing effort, or a zero-valued environmental observation.
  const fallback = (type) => ({available:false,status:'unavailable',checkedAt,...(type==='alerts'?{alerts:[]}:{features:[]})});
  const safe = (fn, type) => Promise.resolve().then(fn).catch(() => fallback(type));
  const [warningData, activityData, waveData, marineData] = await Promise.all([
    safe(() => getAlerts(point,{...options,now,freshwater}), 'alerts'),
    !freshwater && detailed ? safe(() => getActivity(bounds,{...options,now,historyDays:30}), 'activity') : skipped,
    !freshwater && detailed ? safe(() => getWaves(bounds,{...options,now,maxFeatures:150}), 'waves') : skipped,
    !freshwater && detailed ? safe(() => getMarine(point,{...options,now}), 'marine') : null
  ]);
  return {point:{lat:point.lat,lon:point.lon},bounds,checkedAt,freshwater,detailed,
    alerts:warningData,activity:activityData,waves:waveData,marine:marineData?.available?marineData:null,
    note:!detailed?'Zoom nærmere for bølgepunkter og redskapsregistreringer.':null};
}

module.exports = {collect,validate};

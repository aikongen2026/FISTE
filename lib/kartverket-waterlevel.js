'use strict';

// Kartverket's locationdata already applies the relevant tidal-zone height and
// time correction. The returned "observation" is an estimate away from the
// permanent gauge: never relabel it as a measurement at the fishing point.
const SOURCE = 'Kartverket vannstand';
const SOURCE_URL = 'https://vannstand.kartverket.no/tideapi_no.html';
const API = 'https://vannstand.kartverket.no/tideapi.php';
const HOUR = 3600000, MINUTE = 60000, MAX_BYTES = 512 * 1024;
const MAX_OBSERVATION_AGE = 90 * MINUTE, MAX_INTERPOLATION_GAP = 20 * MINUTE;
const finite = Number.isFinite;
const number = value => typeof value === 'number' && finite(value) ? value :
  typeof value === 'string' && value.trim() && finite(Number(value)) ? Number(value) : null;
const iso = value => new Date(value).toISOString();
const round = value => Number(value.toFixed(3));
const time = value => typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? Date.parse(value) : NaN;
const validPoint = point => point && finite(point.lat) && finite(point.lon) && point.lat >= 57 && point.lat <= 81 && point.lon >= 3 && point.lon <= 35;
const references = {CD:'Sjøkartnull', MSL:'Middelvann (1996–2014)', NN2000:'NN2000'};

function distanceKm(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin((b.lat-a.lat)*r/2)**2 + Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((b.lon-a.lon)*r/2)**2;
  return 12742*Math.asin(Math.min(1,Math.sqrt(h)));
}

function decode(value) {
  return String(value || '').replace(/&(?:amp|lt|gt|quot|apos);/g, entity =>
    ({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"}[entity]));
}

function attrs(text) {
  return Object.fromEntries([...text.matchAll(/([A-Za-z][\w]*)\s*=\s*(["'])(.*?)\2/g)]
    .map(match => [match[1], decode(match[3])]));
}

function checkedXml(input) {
  const xml = Buffer.isBuffer(input) ? input.toString('utf8') : typeof input === 'string' ? input : '';
  if (!xml || Buffer.byteLength(xml) > MAX_BYTES || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Ugyldig vannstandssvar.');
  if (/<error\b/i.test(xml)) throw new Error('Kartverket returnerte en datafeil.');
  return xml;
}

function parseStations(input) {
  const xml = checkedXml(input);
  // The public response uses <location>; the published PDF example uses
  // <station>. Support both, without silently returning an empty gauge list.
  return [...xml.matchAll(/<(?:station|location)\b([^>]*)\/?\s*>/g)].map(match => attrs(match[1]))
    .filter(row => row.type === 'PERM' && /^[A-Z]{3}$/.test(row.code || ''))
    .map(row => ({code:row.code,name:String(row.name || row.code).slice(0,160),lat:number(row.latitude),lon:number(row.longitude)}))
    .filter(validPoint);
}

function parseDocument(input, point, {expectedRef='CD'}={}) {
  const xml = checkedXml(input);
  if (!validPoint(point) || !references[expectedRef]) throw new Error('Ugyldig punkt eller høydereferanse.');
  const container = xml.match(/<locationdata\b[^>]*>([\s\S]*?)<\/locationdata>/i);
  if (!container) throw new Error('Mangler vannstandsdata for punktet.');
  const locationMatch = container[1].match(/<location\b([^>]*)\/?\s*>/i);
  if (!locationMatch) throw new Error('Mangler vannstandsposisjon.');
  const location = attrs(locationMatch[1]);
  const position = {lat:number(location.latitude),lon:number(location.longitude)};
  // The API rounds coordinates to six decimals. A response for another point
  // must never pass merely because the same reference station is named.
  if (!validPoint(position) || distanceKm(point,position) > .1 || location.nodata || /<nodata\b/i.test(container[1])) throw new Error('Ingen lokal vannstandsdekning.');
  const reference = decode(container[1].match(/<reflevelcode\b[^>]*>\s*([^<]+)\s*<\/reflevelcode>/i)?.[1]).trim().toUpperCase();
  if (reference !== expectedRef) throw new Error('Vannstanden har feil eller ukjent høydereferanse.');
  const series = {observation:[],prediction:[],forecast:[],weathereffect:[]};
  const qualities = {};
  const flags = {observation:['obs'],prediction:['pre','high','low'],forecast:['forecast'],weathereffect:['']};
  for (const block of container[1].matchAll(/<data\b([^>]*)>([\s\S]*?)<\/data>/gi)) {
    const header = attrs(block[1]), kind = String(header.type || '').toLowerCase();
    if (!series[kind] || header.unit !== 'cm' || (header.reflevelcode && header.reflevelcode.toUpperCase() !== reference)) continue;
    qualities[kind] = {flag:header.qualityFlag || null,class:header.qualityClass || null,description:header.qualityDescription || null};
    for (const match of block[2].matchAll(/<waterlevel\b([^>]*)\/?\s*>/gi)) {
      if (series[kind].length >= 5000) throw new Error('For mange vannstandspunkter.');
      const row = attrs(match[1]), value = number(row.value), stamp = time(row.time), flag = row.flag || '';
      if (value === null || value < -1500 || value > 1500 || !finite(stamp) || !flags[kind].includes(flag)) continue;
      series[kind].push({value:round(value/100),time:stamp,flag});
    }
    series[kind].sort((a,b) => a.time-b.time);
    // Duplicate timestamps must not turn into zero-length interpolation spans.
    series[kind] = series[kind].filter((row,index,rows) => !index || row.time !== rows[index-1].time);
  }
  const service = [...xml.matchAll(/<service\b([^>]*)\/?\s*>/gi)].map(match => attrs(match[1]))
    .map(row => row.cominfo || row.info || '').filter(Boolean).map(value => value.slice(0,600));
  return {position,location,reference,series,qualities,service};
}

function atTime(rows, target) {
  const exact = rows.find(row => row.time === target);
  if (exact) return {...exact,interpolated:false};
  const right = rows.findIndex(row => row.time > target);
  if (right < 1) return null;
  const before = rows[right-1], after = rows[right];
  if (after.time-before.time > MAX_INTERPOLATION_GAP) return null;
  const fraction = (target-before.time)/(after.time-before.time);
  return {value:round(before.value+(after.value-before.value)*fraction),time:target,interpolated:true};
}

function empty(point, now, status='unavailable') {
  return {available:false,status,source:SOURCE,sourceUrl:SOURCE_URL,point:validPoint(point)?{...point}:null,
    checkedAt:iso(now),kind:null,estimated:true,seaLevel:null,seaLevelReference:'CD',seaLevelReferenceLabel:references.CD,
    tidePrediction:null,tideTrend3h:null,tideState:null,historicalTrend3h:null,nextHigh:null,nextLow:null,
    observation:null,currentForecast:null,weatherContribution:null,observedAt:null,forecastAt:null,modelIssuedAt:null,
    modelPosition:null,distanceKm:null,fieldSources:{},fieldTimes:{},fieldUnits:{},fieldMetadata:{},
    fieldStatus:{seaLevel:'missing',tidePrediction:'missing',tideTrend3h:'missing'},station:null,tideStation:null,
    serviceMessages:[],caveat:'Vannstand i posisjon er beregnet fra tidevannssoner og stasjonsdata. Astronomisk tidevann inkluderer ikke værets bidrag.'};
}

function normalize(input, point, {now=Date.now(),tableXml=null,stations=[],expectedRef='CD'}={}) {
  now = now instanceof Date ? now.getTime() : now;
  if (!finite(now)) now=Date.now();
  const out = empty(point,now);
  let document;
  try { document=parseDocument(input,point,{expectedRef}); } catch { return {...out,status:'invalid-data'}; }
  const {location,position,reference,series,qualities} = document;
  const stationFor = (code,name) => {
    const station = stations.find(item => item.code===code);
    return {code:code || null,name:name || code || null,lat:station?.lat??null,lon:station?.lon??null,
      distanceKm:station?round(distanceKm(point,station)):null};
  };
  const station = stationFor(location.obscode,location.obsname), tideStation = stationFor(location.code,location.name);
  const factor = number(location.factor), delayMinutes = number(location.delay);
  const direct = station.distanceKm !== null && station.distanceKm <= .02 && tideStation.code === station.code && factor === 1 && delayMinutes === 0;
  const common = {source:SOURCE,sourceUrl:SOURCE_URL,modelPosition:position,distanceKm:round(distanceKm(point,position)),
    reference,referenceLabel:references[reference],ref:reference,issuedAt:null,issuance:'not-provided-by-api',
    station,tideStation,tidalFactor:factor,tidalDelayMinutes:delayMinutes,locationDescription:location.descr || null};
  out.modelPosition=position;out.distanceKm=common.distanceKm;out.station=station;out.tideStation=tideStation;
  out.seaLevelReference=reference;out.seaLevelReferenceLabel=references[reference];out.serviceMessages=document.service;
  function reading(row,kind,quality) {
    return row?{value:row.value,time:iso(row.time),unit:'m',kind,interpolated:Boolean(row.interpolated),quality,...common}:null;
  }
  function put(field,row,kind,quality,extra={}) {
    if (!row) return;
    const unit=field==='tideTrend3h'?'m / 3 t':'m';
    out[field]=row.value;out.fieldSources[field]=SOURCE;out.fieldTimes[field]=iso(row.time);out.fieldUnits[field]=unit;
    out.fieldMetadata[field]={...common,validAt:iso(row.time),unit,kind,quality,interpolated:Boolean(row.interpolated),...extra};out.fieldStatus[field]='ok';
  }
  const observation = series.observation.filter(row => row.time<=now+MINUTE && now-row.time<=MAX_OBSERVATION_AGE).at(-1);
  const forecast = atTime(series.forecast,now), tide = atTime(series.prediction.filter(row=>row.flag==='pre'),now);
  const observationKind = direct?'observation':'estimated-observation';
  out.observation=reading(observation,observationKind,qualities.observation);
  out.currentForecast=reading(forecast,'forecast',qualities.forecast);
  put('seaLevel',observation || forecast,observation?observationKind:'forecast',observation?qualities.observation:qualities.forecast);
  put('tidePrediction',tide,'tidal-prediction',qualities.prediction,{component:'astronomical-tide'});
  const trendSeries=forecast?series.forecast:series.prediction.filter(row=>row.flag==='pre');
  const trendStart=forecast || tide, trendEnd=atTime(trendSeries,now+3*HOUR);
  if (trendStart && trendEnd) {
    put('tideTrend3h',{value:round(trendEnd.value-trendStart.value),time:now,interpolated:trendStart.interpolated||trendEnd.interpolated},
      forecast?'forecast':'tidal-prediction',forecast?qualities.forecast:qualities.prediction,
      {periodStart:iso(now),periodEnd:iso(now+3*HOUR),derivation:'future-3-hour-change',component:forecast?'total-water-level':'astronomical-tide'});
    out.tideState=out.tideTrend3h>.03?'stigende':out.tideTrend3h<-.03?'fallende':'nesten stille';
  }
  if (observation) {
    const previous=atTime(series.observation,observation.time-3*HOUR);
    out.historicalTrend3h=previous?round(observation.value-previous.value):null;
    const effect=series.weathereffect.find(row=>row.time===observation.time);
    out.weatherContribution=reading(effect,'estimated-weather-contribution',qualities.weathereffect);
  }
  if (tableXml) {
    try {
      const table=parseDocument(tableXml,point,{expectedRef});
      // Never combine extrema from another station/zone with the main series.
      if (table.location.code===location.code && number(table.location.factor)===factor && number(table.location.delay)===delayMinutes) {
        for (const row of table.series.prediction) {
          if (row.time<=now || row.time>now+36*HOUR || !['high','low'].includes(row.flag)) continue;
          const key=row.flag==='high'?'nextHigh':'nextLow';
          if (!out[key]) out[key]={...reading(row,'tidal-prediction',table.qualities.prediction),level:row.value,
            component:'astronomical-tide',description:'Astronomisk flo/fjære uten værets bidrag'};
        }
      }
    } catch { out.extremaStatus='unavailable'; }
  }
  out.available=[out.seaLevel,out.tidePrediction,out.tideTrend3h].some(finite);
  out.status=out.available?(finite(out.seaLevel)?'ok':'partial'):'stale-or-empty';
  out.kind=out.fieldMetadata.seaLevel?.kind || null;out.estimated=out.kind!=='observation';
  out.observedAt=out.observation?.time || null;out.forecastAt=out.currentForecast?.time || null;
  return out;
}

function requestUrl(point,{from,to,datatype='all',reference='CD'}={}) {
  const query=new URLSearchParams({tide_request:'locationdata',lat:point.lat.toFixed(4),lon:point.lon.toFixed(4),
    fromtime:iso(from).slice(0,16),totime:iso(to).slice(0,16),datatype,refcode:reference.toLowerCase(),lang:'nb',interval:'10',dst:'0',tzone:'0'});
  // Omit file. Contrary to the PDF's parameter list, the production endpoint
  // responds <error>Unknown file type</error> to file=xml (December 2026).
  if (datatype==='all') query.set('uncertainty','1');
  return API+'?'+query;
}

async function fetchTextBounded(url,headers={},timeoutMs=9000,{fetchImpl=fetch}={}) {
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try {
    const response=await fetchImpl(url,{headers,signal:controller.signal});
    if (!response.ok) throw new Error('Vannstandskilden svarte HTTP '+response.status);
    if (Number(response.headers.get('content-length'))>MAX_BYTES) throw new Error('Vannstandssvaret er for stort.');
    const chunks=[];let size=0;
    for await (const chunk of response.body) {
      size+=chunk.byteLength;
      if(size>MAX_BYTES){controller.abort();throw new Error('Vannstandssvaret er for stort.');}
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks,size).toString('utf8');
  } finally { clearTimeout(timer); }
}

async function collect(point,{fetchText=fetchTextBounded,cached=(_key,_ttl,load)=>load(),userAgent='Fiste/67',now=Date.now(),timeoutMs=9000}={}) {
  now=now instanceof Date?now.getTime():now;
  if (!validPoint(point) || !finite(now)) return empty(point,Date.now(),'invalid-location');
  const quantized={lat:Number(point.lat.toFixed(4)),lon:Number(point.lon.toFixed(4))};
  const slot=Math.floor(now/(10*MINUTE))*(10*MINUTE),day=Math.floor(now/(24*HOUR))*(24*HOUR);
  const key=quantized.lat.toFixed(4)+','+quantized.lon.toFixed(4),headers={'User-Agent':userAgent,Accept:'application/xml'};
  const get=(url)=>fetchText(url,headers,timeoutMs);
  const results=await Promise.allSettled([
    cached('kartverket67:data:'+key+':'+slot,5*MINUTE,()=>get(requestUrl(quantized,{from:slot-4*HOUR,to:slot+30*HOUR}))),
    cached('kartverket67:table:'+key+':'+day,6*HOUR,()=>get(requestUrl(quantized,{from:day,to:day+3*24*HOUR,datatype:'tab'}))),
    cached('kartverket67:stations',24*HOUR,async()=>parseStations(await get(API+'?tide_request=stationlist')))
  ]);
  if(results[0].status!=='fulfilled')return empty(point,now);
  return normalize(results[0].value,point,{now,tableXml:results[1].status==='fulfilled'?results[1].value:null,
    stations:results[2].status==='fulfilled'?results[2].value:[]});
}

module.exports={collect,normalize,parseDocument,parseStations,requestUrl,fetchTextBounded,atTime,distanceKm,SOURCE,SOURCE_URL,MAX_BYTES};

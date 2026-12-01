'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const nibio=require('../lib/nibio-observations');
const now=Date.parse('2026-12-01T12:20:00Z'),point={lat:59.214,lon:10.94};
const source=(id,name,lat,lon,extra={})=>({weatherstation:{weatherstationId:id,name,latitude:lat,longitude:lon,logicallyDeleted:false,showOnWebsite:true,...extra}});
const metadata=[source(118,'Øsaker',59.31936,11.04221),source(52,'Tomb',59.31893,10.81449),source(41,'Rygge',59.39805,10.75427)];
const parameter=[[39,'Q0','Globalstråling','W/m^2']];
const sample=(value,time='2026-12-01T11:00:00Z',extra={})=>({elementMeasurementTypeId:'Q0',logIntervalId:1,timeMeasured:time,value,...extra});
const uncached=async(_key,_ttl,load)=>load();

test('REV66 NIBIO station selection follows map point and rejects inactive, hidden, distant and invalid metadata',()=>{
  const sites=[...metadata,source(9,'Hidden',point.lat,point.lon,{showOnWebsite:false}),source(10,'Deleted',point.lat,point.lon,{logicallyDeleted:true}),source(11,'Inactive',point.lat,point.lon,{isActive:false}),source(12,'Too far',60.2,10.9),source(13,'No coordinate',null,10.94),source(118,'Øsaker',59.31936,11.04221)];
  assert.deepEqual(nibio.nearbyStations(sites,point).map(s=>s.stationId),[118,52,41]);
  const nearRygge=nibio.nearbyStations(sites,{lat:59.398,lon:10.754});
  assert.equal(nearRygge[0].stationId,41);assert.equal(nearRygge[0].distanceKm,0);
  assert.deepEqual(nibio.nearbyStations(sites,{lat:null,lon:10.9}),[]);
  assert.equal(nibio.nearbyStations(sites,point).length,nibio.MAX_STATIONS);
});

test('REV66 NIBIO accepts only the documented Q0 radiation parameter and unit',()=>{
  assert.equal(nibio.hasSolarParameter(parameter),true);
  assert.equal(nibio.hasSolarParameter([[39,'Q0','Globalstråling','W/m²']]),true);
  for(const p of [[[39,'Q0','Globalstråling','MJ/m²']],[[39,'TM','Temperatur','°C']],[[39,'Q0','Jordtemperatur','W/m²']],null])assert.equal(nibio.hasSolarParameter(p),false);
});

test('REV66 NIBIO zero is a measured hourly mean with original time and interval preserved',()=>{
  const station=nibio.nearbyStations(metadata,point)[0];
  const r=nibio.solarReading([sample(null,'2026-12-01T12:00:00Z'),sample(0)],station,now);
  assert.equal(r.value,0);assert.equal(r.unit,'W/m²');assert.equal(r.source,'NIBIO LMT');
  assert.equal(r.time,'2026-12-01T12:00:00.000Z');assert.equal(r.sourceTime,'2026-12-01T11:00:00.000Z');
  assert.equal(r.periodStart,r.sourceTime);assert.equal(r.periodEnd,r.time);assert.equal(r.representativeTime,'2026-12-01T11:30:00.000Z');
  assert.equal(r.aggregation,'hourly_mean');assert.equal(r.measured,true);assert.equal(r.modeled,false);assert.equal(r.valueType,2);
  assert.match(r.sourceUrl,/stationinfo\/118\//);
});

test('REV66 NIBIO rejects null, stale, future, implausible, ambiguous-time and calculated readings',()=>{
  const station=nibio.nearbyStations(metadata,point)[0];
  for(const s of [sample(null),sample(''),sample('0'),sample(-1),sample(1601),sample(3,'2026-12-01T09:00:00Z'),sample(3,'2026-12-01T12:00:00Z'),sample(3,'2026-12-01T11:00:00'),sample(3,undefined,{valueType:3}),sample(3,undefined,{modeled:true}),sample(3,undefined,{calculated:true}),sample(3,undefined,{logIntervalId:2})])assert.equal(nibio.solarReading([s],station,now),null,JSON.stringify(s));
  assert.equal(nibio.solarReading([sample(10)],station,now+2*3600000),null);
});

test('REV66 NIBIO request uses a bounded completed UTC period and controlled values without forecast fallback',()=>{
  const u=new URL(nibio.observationsUrl(41,Date.parse('2026-12-01T00:20:00Z')));
  assert.equal(u.hostname,'lmt.nibio.no');assert.equal(u.pathname,'/services/rest/vips/getdata');
  assert.equal(u.searchParams.get('startDate'),'2026-11-30');assert.equal(u.searchParams.get('startTime'),'21');
  assert.equal(u.searchParams.get('endDate'),'2026-11-30');assert.equal(u.searchParams.get('endTime'),'23');
  assert.equal(u.searchParams.get('timeZone'),'UTC');assert.equal(u.searchParams.get('valueType'),'2');
  assert.deepEqual(u.searchParams.getAll('elementMeasurementTypes[]'),['Q0']);
});

test('REV66 NIBIO falls back to next fresh nearby solar station and bounds upstream work',async()=>{
  const requests=[];
  const fetchJson=async(url,headers,timeout)=>{
    requests.push({url,headers,timeout});const u=new URL(url);
    if(u.pathname.endsWith('/nearby'))return metadata;
    const id=Number(u.searchParams.get('weatherStationId'));
    if(u.pathname.endsWith('/getelementtypes'))return parameter;
    if(id===118)throw Error('source failure');
    if(id===52)return [sample(null),sample(20,'2026-12-01T08:00:00Z')];
    return [sample(0)];
  };
  const r=await nibio.collectSolar(point,{fetchJson,cached:uncached,now,userAgent:'Fiste test'});
  assert.equal(r.code,'ok');assert.equal(r.solar.stationId,41);assert.equal(r.solar.value,0);
  assert.ok(requests.length<=1+2*nibio.MAX_STATIONS);
  assert.ok(requests.every(r=>r.timeout>0&&r.timeout<=6500));
  assert.ok(requests.every(r=>r.headers['User-Agent']==='Fiste test'));
});

test('REV66 NIBIO cached rows are revalidated and a moved map point selects a new station',async()=>{
  const cache=new Map();let fetches=0;
  const cached=async(key,_ttl,load)=>{if(!cache.has(key))cache.set(key,await load());return cache.get(key);};
  const fetchJson=async url=>{fetches++;const u=new URL(url);if(u.pathname.endsWith('/nearby'))return metadata;if(u.pathname.endsWith('/getelementtypes'))return parameter;return [sample(15)];};
  const first=await nibio.collectSolar(point,{fetchJson,cached,now});assert.equal(first.solar.stationId,118);
  const second=await nibio.collectSolar({lat:59.398,lon:10.754},{fetchJson,cached,now});assert.equal(second.solar.stationId,41);
  assert.ok(fetches<=8);
  const stale=await nibio.collectSolar(point,{fetchJson,cached,now:now+2*3600000});assert.equal(stale.solar,null);assert.equal(stale.code,'no-fresh-measurement');
});

test('REV66 NIBIO reports missing coverage and upstream failures without invented measurements',async()=>{
  const failure=await nibio.collectSolar(point,{fetchJson:async()=>{throw Error('offline');},now});assert.equal(failure.solar,null);assert.equal(failure.code,'unavailable');
  const empty=await nibio.collectSolar(point,{fetchJson:async()=>[],now});assert.equal(empty.solar,null);assert.equal(empty.code,'no-coverage');
  const noSolar=await nibio.collectSolar(point,{fetchJson:async url=>url.includes('/nearby?')?metadata:[],now});assert.equal(noSolar.solar,null);assert.equal(noSolar.code,'no-fresh-measurement');
  let called=false;const outside=await nibio.collectSolar({lat:40,lon:11},{fetchJson:async()=>{called=true;},now});assert.equal(called,false);assert.equal(outside.solar,null);
});

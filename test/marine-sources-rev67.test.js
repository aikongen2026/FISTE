'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const hav=require('../lib/havvarsel'),marine=require('../lib/marine-conditions'),coastal=require('../lib/coastal-forecast'),water=require('../lib/kartverket-waterlevel');
const HOUR=3600000,now=Date.parse('2026-12-01T20:15:00Z'),hour=Date.parse('2026-12-01T20:00:00Z'),point={lat:59.1506,lon:10.8275};
const iso=t=>new Date(t).toISOString();
function variable(name,units,standardName,values){return {variableName:name,metadata:[{key:'units',value:units},{key:'standard_name',value:standardName}],data:values.map((value,i)=>({value,rawTime:hour+i*HOUR}))};}
function fixture(){return {queryPoint:point,closestGridPointWithData:{lat:59.146587603163034,lon:10.827662299868043},depthInMeters:0,depthIndex:0,variables:[
  variable('temperature','Celsius','sea_water_potential_temperature',[7.843,7.755,7.725,7.734]),
  variable('salinity','1e-3','sea_water_salinity',[30.683,30.388,30.224,30.257]),
  variable('u_eastward','meter second-1','eastward_sea_water_velocity',[-.189,-.236,-.251,-.247]),
  variable('v_northward','meter second-1','northward_sea_water_velocity',[.449,.394,.352,.34]),
  // Deliberately present the upstream mathematical angle. It must not be
  // mistaken for a compass bearing, despite the CF-style metadata name.
  variable('current_direction','radians','sea_water_to_direction',[1.967,2.108,2.188,2.196])
]};}
function provider(source,values,{kind='forecast',ref=null,position=point}={}){
  const p={available:true,status:'ok',source,sourceUrl:'https://example.org',fieldMetadata:{},fieldTimes:{},fieldUnits:{},fieldSources:{},seaLevelReference:ref};
  const units={seaTemp:'°C',seaTempTrend3h:'°C / 3 t',salinity:'‰',currentVelocity:'km/t',currentDirection:'° mot',waveHeight:'m',waveDirection:'° fra',wavePeriod:'s',seaLevel:'m',tideTrend3h:'m / 3 t',tidePrediction:'m'};
  for(const [field,value] of Object.entries(values)){p[field]=value;p.fieldTimes[field]=iso(hour);p.fieldUnits[field]=units[field];p.fieldSources[field]=source;p.fieldMetadata[field]={source,kind,ref,validAt:iso(hour),issuedAt:iso(hour-HOUR),unit:units[field],modelPosition:{...position},distanceKm:0};}
  return p;
}

test('REV67 Havvarsel reproduces the supplied 8°C surface forecast with actual wet-cell provenance',()=>{
  const out=hav.parseHavvarsel(fixture(),point,{now});
  assert.equal(out.available,true);assert.equal(out.seaTemp,7.843);assert.equal(Math.round(out.seaTemp),8);
  assert.equal(out.salinity,30.683);assert.equal(out.seaTempTrend3h,-.109);
  assert.equal(out.fieldUnits.salinity,'‰');assert.equal(out.fieldTimes.seaTemp,'2026-12-01T20:00:00.000Z');
  assert.equal(out.fieldMetadata.seaTemp.depthM,0);assert.equal(out.fieldMetadata.seaTemp.resolutionM,800);
  assert.equal(out.fieldMetadata.seaTemp.kind,'forecast');assert.equal(out.modelIssuedAt,null);assert.equal(out.distanceKm,.45);
  assert.deepEqual(out.modelPosition,fixture().closestGridPointWithData);
});
test('REV67 Havvarsel current uses geographic vector components, converts m/s to km/h, and points northwest',()=>{
  const out=hav.parseHavvarsel(fixture(),point,{now});
  assert.equal(out.currentVelocity,Number((Math.hypot(-.189,.449)*3.6).toFixed(3)));
  assert.ok(out.currentDirection>337&&out.currentDirection<338);
  assert.notEqual(out.currentDirection,Number((1.967*180/Math.PI).toFixed(3)));
  assert.equal(out.fieldMetadata.currentDirection.derivation,'atan2(eastward,northward)');
  for(const [east,north,expected] of [[0,1,0],[1,0,90],[0,-1,180],[-1,0,270]]){
    const raw=fixture();raw.variables[2].data[0].value=east;raw.variables[3].data[0].value=north;
    assert.equal(hav.parseHavvarsel(raw,point,{now}).currentDirection,expected);
  }
});
test('REV67 zero measurements survive while null, numeric strings, wrong units and mismatched vector times do not become values',()=>{
  const raw=fixture();for(const v of raw.variables)for(const row of v.data)row.value=0;
  const zero=hav.parseHavvarsel(raw,point,{now});assert.equal(zero.seaTemp,0);assert.equal(zero.salinity,0);assert.equal(zero.currentVelocity,0);assert.equal(zero.currentDirection,null,'Calm current has no physical compass direction');
  for(const v of raw.variables)for(const row of v.data)row.value=null;
  assert.equal(hav.parseHavvarsel(raw,point,{now}).available,false);
  const string=fixture();string.variables[0].data.forEach(r=>{r.value='7.8';});assert.equal(hav.parseHavvarsel(string,point,{now}).seaTemp,null);
  const wrong=fixture();wrong.variables[0].metadata[0].value='kelvin';wrong.variables[2].metadata[0].value='km/h';
  assert.equal(hav.parseHavvarsel(wrong,point,{now}).seaTemp,null);assert.equal(hav.parseHavvarsel(wrong,point,{now}).currentVelocity,null);
  const gaps=fixture();gaps.variables[3].data.forEach(r=>{r.rawTime+=5*60000;});assert.equal(hav.parseHavvarsel(gaps,point,{now}).currentVelocity,null);
});
test('REV67 model depth, query position, wet-cell range and time window are validated independently',()=>{
  assert.equal(hav.parseHavvarsel({...fixture(),depthInMeters:10,depthIndex:2},point,{now}).status,'invalid-depth');
  assert.equal(hav.parseHavvarsel({...fixture(),queryPoint:{lat:60,lon:5}},point,{now}).status,'invalid-data');
  assert.equal(hav.parseHavvarsel({...fixture(),closestGridPointWithData:{lat:59.2,lon:10.8275}},point,{now}).status,'outside-local-coverage');
  assert.equal(hav.parseHavvarsel(fixture(),point,{now:now+8*HOUR}).status,'stale');
});
test('REV67 Havvarsel request uses exact coordinate order, UTC bounds, surface depth and limited variables',async()=>{
  const url=new URL(hav.havvarselUrl(point,now));assert.equal(url.hostname,'havvarsel.no');assert.match(url.pathname,/\/10\.8275\/59\.1506$/);
  assert.equal(url.searchParams.get('depth'),'0');assert.equal(url.searchParams.get('after'),'2026-12-01T19:00:00.000Z');assert.equal(url.searchParams.get('before'),'2026-12-02T00:00:00.000Z');
  assert.equal(url.pathname.includes('current_direction'),false);
  let raw,count=0;const cached=async(_key,_ttl,load)=>raw??(raw=await load());
  const fetchJson=async(_url,headers,timeout)=>{count++;assert.match(headers['User-Agent'],/Fiste/);assert.equal(timeout,6500);return fixture();};
  assert.equal((await hav.collect(point,{now,cached,fetchJson})).available,true);
  assert.equal((await hav.collect(point,{now:now+8*HOUR,cached,fetchJson})).available,false);assert.equal(count,1);
  assert.equal((await hav.collect(point,{now,fetchJson:async()=>{throw Error('offline');}})).seaTemp,null);
});
test('REV67 Havvarsel values reach marine composition and their actual local range is retained',()=>{
  const local=hav.parseHavvarsel(fixture(),point,{now}),met=provider(coastal.MET_SOURCE,{seaTemp:7.2,currentVelocity:1.08,currentDirection:315,waveHeight:1.7,waveDirection:216.6});
  const out=marine.compose(point,{havvarsel:local,met},{now});
  assert.equal(out.seaTemp,7.843);assert.equal(out.seaTempTrend3h,-.109);assert.equal(out.salinity,30.683);assert.equal(out.currentVelocity,local.currentVelocity);assert.equal(out.currentDirection,local.currentDirection);
  assert.equal(out.waveHeight,1.7);assert.equal(out.fieldSources.waveHeight,coastal.MET_SOURCE);assert.equal(out.fieldSources.seaTemp,hav.SOURCE);
  const far=marine.revalidateForPoint(out,{lat:point.lat+.04,lon:point.lon},{now});
  assert.equal(far.seaTemp,null);assert.equal(far.seaTempTrend3h,null);assert.equal(far.salinity,null);assert.equal(far.currentVelocity,null);assert.equal(far.currentDirection,null);assert.equal(far.waveHeight,1.7);
  const fallback=marine.compose(point,{havvarsel:{...local,available:false,status:'unavailable'},met},{now});assert.equal(fallback.seaTemp,7.2);assert.equal(fallback.seaTempTrend3h,null);
});
test('REV67 Kartverket total water level keeps CD datum and never becomes astronomical tide or global MSL',()=>{
  const local=provider(water.SOURCE,{seaLevel:.74,tidePrediction:.66,tideTrend3h:.08},{kind:'estimated-observation',ref:'CD'});
  local.fieldMetadata.tidePrediction.kind='tidal-prediction';local.fieldMetadata.tideTrend3h.kind='forecast';local.tideState='stigende';
  local.nextHigh={source:water.SOURCE,kind:'tidal-prediction',time:iso(hour+2*HOUR),level:.77,modelPosition:point,ref:'CD'};
  const global=provider(marine.OM_SOURCE,{seaLevel:.12,tideTrend3h:-.1},{ref:'MSL'});global.tideState='fallende';
  const out=marine.compose(point,{kartverket:local,openMeteo:global},{now});
  assert.equal(out.seaLevel,.74);assert.equal(out.tidePrediction,.66);assert.equal(out.seaLevelReference,'CD');assert.equal(out.tideTrend3h,.08);assert.equal(out.tideState,'stigende');assert.equal(out.nextHigh.kind,'tidal-prediction');
  const kept=marine.revalidateForPoint(out,point,{now});assert.equal(kept.seaLevel,.74);assert.equal(kept.seaLevelReference,'CD');assert.equal(kept.tidePrediction,.66);assert.equal(kept.nextHigh.level,.77);
  const wrongExtremum=structuredClone(out);wrongExtremum.nextHigh.ref='MSL';assert.equal(marine.revalidateForPoint(wrongExtremum,point,{now}).nextHigh,null);
  const far=marine.revalidateForPoint(out,{lat:point.lat+.03,lon:point.lon},{now});assert.equal(far.seaLevel,null);assert.equal(far.tidePrediction,null);assert.equal(far.tideTrend3h,null);assert.equal(far.nextHigh,null);assert.equal(far.seaLevelReference,null);
  local.fieldMetadata.seaLevel.ref='NN2000';local.fieldMetadata.tideTrend3h.ref='NN2000';
  const fallback=marine.compose(point,{kartverket:local,openMeteo:global},{now});assert.equal(fallback.seaLevel,.12);assert.equal(fallback.seaLevelReference,'MSL');assert.equal(fallback.tidePrediction,null);
});

test('REV67 zone refinement crosses a real NorKyst cell boundary without sharing the neighbouring temperature or current',async()=>{
  const met=provider(coastal.MET_SOURCE,{seaTemp:7.2,currentVelocity:1.08,currentDirection:315,waveHeight:1.7,waveDirection:216.6});
  const waterLevel=provider(water.SOURCE,{seaLevel:.739,tidePrediction:.659},{kind:'estimated-observation',ref:'CD'});
  waterLevel.fieldMetadata.tidePrediction.kind='tidal-prediction';
  const base=marine.compose(point,{havvarsel:hav.parseHavvarsel(fixture(),point,{now}),met,kartverket:waterLevel},{now});
  const before=JSON.stringify(base),neighbour={lat:59.151169572726786,lon:10.83194410385292};
  const broad=marine.revalidateForPoint(base,neighbour,{now});
  assert.equal(broad.seaTemp,null,'A 3 km radius must not silently share the wrong wet cell');
  assert.equal(broad.waveHeight,1.7);
  const raw=fixture();raw.queryPoint={lat:59.1512,lon:10.8319};raw.closestGridPointWithData={lat:59.1527294034091,lon:10.834798259767684};
  raw.variables[0].data[0].value=7.196;raw.variables[1].data[0].value=27.542;raw.variables[2].data[0].value=-.221;raw.variables[3].data[0].value=.221;
  let calls=0;
  const refined=await marine.refineForPoint(base,neighbour,{now,fetchJson:async url=>{calls++;assert.match(url,/\/10\.8319\/59\.1512\?/);return raw;}});
  assert.equal(calls,1);assert.equal(refined.seaTemp,7.196);assert.equal(refined.currentDirection,315);assert.equal(refined.salinity,27.542);
  assert.equal(refined.waveHeight,1.7);assert.equal(refined.seaLevel,.739);assert.equal(refined.seaLevelReference,'CD');
  assert.deepEqual(refined.fieldMetadata.seaTemp.modelPosition,raw.closestGridPointWithData);
  assert.ok(refined.fieldMetadata.seaLevel.distanceKm>0);assert.equal(JSON.stringify(base),before,'The regional baseline must remain immutable');
  assert.equal(before.includes('regionalFallback'),false,'The fallback must not inflate the public API payload');
});

test('REV67 failed point refinement falls back to real regional data without retaining a neighbouring HI forecast',async()=>{
  const met=provider(coastal.MET_SOURCE,{seaTemp:7.2,currentVelocity:1.08,currentDirection:315,waveHeight:1.7});
  const base=marine.compose(point,{havvarsel:hav.parseHavvarsel(fixture(),point,{now}),met},{now});
  const neighbour={lat:59.1512,lon:10.8319};let calls=0;
  const out=await marine.refineForPoint(base,neighbour,{now,fetchJson:async()=>{calls++;throw Error('offline');}});
  assert.equal(calls,1);assert.equal(out.seaTemp,7.2);assert.equal(out.fieldSources.seaTemp,coastal.MET_SOURCE);
  assert.equal(out.currentVelocity,1.08);assert.equal(out.currentDirection,315);assert.equal(out.waveHeight,1.7);
  assert.equal(out.salinity,null);assert.equal(out.seaTempTrend3h,null);assert.equal(out.sourceStatus.havvarsel,'unavailable');
  const stale=await marine.refineForPoint(base,neighbour,{now:now+8*HOUR,fetchJson:async()=>{throw Error('offline');}});
  assert.equal(stale.seaTemp,null);assert.equal(stale.currentVelocity,null);assert.equal(stale.waveHeight,null);
});

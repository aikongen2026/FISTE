'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const marine=require('../lib/marine-conditions'),coastal=require('../lib/coastal-forecast');
const now=Date.parse('2026-12-01T12:15:00Z'),point={lat:59.15,lon:10.85};
const HOUR=3600000;
const iso=t=>new Date(t).toISOString();
const omUnits={time:'unixtime',wave_height:'m',wave_direction:'°',wave_period:'s',sea_surface_temperature:'°C',sea_level_height_msl:'m',ocean_current_velocity:'km/h',ocean_current_direction:'°'};
function openMeteo(overrides={}){
  return {latitude:point.lat,longitude:point.lon,utc_offset_seconds:0,timezone:'GMT',
    current:{time:now/1000,wave_height:.5,wave_direction:0,wave_period:4,sea_surface_temperature:9,sea_level_height_msl:0,ocean_current_velocity:.72,ocean_current_direction:0},current_units:{...omUnits},
    hourly:{time:[-1,0,1,2,3,4,5].map(offset=>(Date.parse('2026-12-01T12:00:00Z')+offset*3600000)/1000),sea_level_height_msl:[-.1,0,.2,.4,.5,.4,.2]},hourly_units:{...omUnits},...overrides};
}
function met(overrides={}){
  const payload={type:'Feature',geometry:{type:'Point',coordinates:[point.lon,point.lat,0]},properties:{meta:{updated_at:'2026-12-01T09:00:00Z',units:{sea_water_temperature:'celsius',sea_surface_wave_height:'m',sea_surface_wave_from_direction:'degrees',sea_water_speed:'m/s',sea_water_to_direction:'degrees'}},timeseries:[{time:'2026-12-01T12:00:00Z',data:{instant:{details:{sea_water_temperature:7,sea_surface_wave_height:.8,sea_surface_wave_from_direction:90,sea_water_speed:.5,sea_water_to_direction:0,...overrides}}}}]}};
  return coastal.parseMetMarine(payload,point,{now});
}
function bw({time='2026-12-01T12:00:00Z',position=point,issued='2026-12-01T09:00:00Z',directionConvention='unverified'}={}){
  return {available:true,status:'ok',features:[{type:'Feature',geometry:{type:'Point',coordinates:[position.lon,position.lat]},properties:{waveHeight:1.1,wavePeriod:6,waveDirection:180,waveMaxHeight:1.8,forecastAt:time,modelIssuedAt:issued,waveDirectionConvention:directionConvention,source:coastal.BW_SOURCE}}]};
}

test('REV66 marine requests explicit UTC epoch timestamps, metric lengths and km/h currents',()=>{
  const u=new URL(marine.openMeteoUrl(point));
  assert.equal(u.hostname,'marine-api.open-meteo.com');assert.equal(u.searchParams.get('timezone'),'UTC');assert.equal(u.searchParams.get('timeformat'),'unixtime');
  assert.equal(u.searchParams.get('wind_speed_unit'),'kmh');assert.equal(u.searchParams.get('length_unit'),'metric');assert.equal(u.searchParams.get('forecast_days'),'2');
});

test('REV66 Open-Meteo zero directions and levels remain valid and tides use exact hourly intervals',()=>{
  const out=marine.parseOpenMeteo(openMeteo(),point,{now});
  assert.equal(out.available,true);assert.equal(out.waveDirection,0);assert.equal(out.currentDirection,0);assert.equal(out.currentVelocity,.72);assert.equal(out.seaLevel,0);
  assert.equal(out.observedAt,iso(now));assert.equal(out.tideTrend3h,.5);assert.equal(out.tideState,'stigende');
  assert.equal(out.nextHigh.time,'2026-12-01T15:00:00.000Z');assert.equal(out.nextHigh.level,.5);
  assert.equal(out.fieldMetadata.currentVelocity.unit,'km/t');assert.equal(out.fieldMetadata.seaLevel.kind,'forecast');assert.equal(out.fieldMetadata.seaLevel.issuedAt,null);
});

test('REV66 Open-Meteo timestamps never depend on process timezone or offsetless Oslo parsing',()=>{
  const payload=openMeteo({current:{time:'2026-12-01T12:15',wave_height:1},current_units:{time:'iso8601',wave_height:'m'},hourly:{},hourly_units:{}});
  assert.equal(marine.parseOpenMeteo(payload,point,{now}).observedAt,iso(now));
  assert.equal(marine.parseOpenMeteo({...payload,utc_offset_seconds:3600,timezone:'Europe/Oslo'},point,{now}).available,false);
  assert.equal(marine.parseOpenMeteo({...payload,current:{...payload.current,time:'2026-12-01T13:15:00+01:00'}},point,{now}).observedAt,iso(now));
});

test('REV66 Open-Meteo rejects stale, distant, wrong-unit and missing values instead of inventing zeros',()=>{
  const missing=openMeteo({current:{time:now/1000,wave_height:null,sea_surface_temperature:null,ocean_current_velocity:null,sea_level_height_msl:null},hourly:{}});
  const empty=marine.parseOpenMeteo(missing,point,{now});assert.equal(empty.available,false);
  for(const field of ['seaTemp','waveHeight','waveDirection','wavePeriod','seaLevel','currentVelocity','currentDirection','tideTrend3h'])assert.equal(empty[field],null);
  const wrong=marine.parseOpenMeteo(openMeteo({current_units:{...omUnits,ocean_current_velocity:'m/s',wave_height:'ft',sea_surface_temperature:'°F'},hourly:{}}),point,{now});
  assert.equal(wrong.currentVelocity,null);assert.equal(wrong.currentDirection,null);assert.equal(wrong.waveHeight,null);assert.equal(wrong.wavePeriod,null);assert.equal(wrong.seaTemp,null);
  assert.equal(marine.parseOpenMeteo(openMeteo({latitude:60.5}),point,{now}).available,false);
  assert.equal(marine.parseOpenMeteo(openMeteo(),point,{now:now+3*86400000}).available,false);
});

test('REV66 tide gaps and null values do not become artificial changes or extrema',()=>{
  const raw=openMeteo();raw.hourly.sea_level_height_msl=[null,null,.2,null,null,null,.2];raw.current.sea_level_height_msl=null;
  const out=marine.parseOpenMeteo(raw,point,{now});
  assert.equal(out.tideTrend3h,null);assert.equal(out.nextHigh,null);assert.equal(out.nextLow,null);
  const gaps=openMeteo({hourly:{time:[now/1000,now/1000+14400,now/1000+28800],sea_level_height_msl:[0,1,0]}});
  const result=marine.parseOpenMeteo(gaps,point,{now});assert.equal(result.tideTrend3h,null);assert.equal(result.nextHigh,null);
});

test('REV66 MET supplies local temperature/current and a coherent wave family; Open-Meteo supplies tide',()=>{
  const out=marine.compose(point,{met:met(),openMeteo:marine.parseOpenMeteo(openMeteo(),point,{now})},{now});
  assert.equal(out.seaTemp,7);assert.equal(out.currentVelocity,1.8);assert.equal(out.currentDirection,0);
  assert.equal(out.waveHeight,.8);assert.equal(out.waveDirection,90);assert.equal(out.wavePeriod,null,'Do not attach Open-Meteo period to MET height');
  assert.equal(out.seaLevel,0);assert.equal(out.tideTrend3h,.5);
  assert.equal(out.fieldSources.seaTemp,coastal.MET_SOURCE);assert.equal(out.fieldSources.tideTrend3h,marine.OM_SOURCE);
  assert.equal(out.fieldTimes.seaTemp,'2026-12-01T12:00:00.000Z');assert.deepEqual(out.fieldMetadata.seaTemp.modelPosition,point);
  assert.match(out.fieldMetadata.seaTemp.sourceUrl,/met.no/);assert.equal(out.status,'ok');
});

test('REV66 missing MET fields fall back independently without joining mismatched current direction',()=>{
  const partial=met({sea_water_temperature:null,sea_water_speed:null});
  const out=marine.compose(point,{met:partial,openMeteo:marine.parseOpenMeteo(openMeteo(),point,{now})},{now});
  assert.equal(out.seaTemp,9);assert.equal(out.currentVelocity,.72);assert.equal(out.currentDirection,0);assert.equal(out.waveHeight,.8);
  const mismatched=met();mismatched.fieldTimes.currentDirection='2026-12-01T13:00:00.000Z';mismatched.fieldMetadata.currentDirection.validAt=mismatched.fieldTimes.currentDirection;
  assert.equal(marine.compose(point,{met:mismatched},{now}).currentDirection,null);
});

test('REV66 local current-time BarentsWatch wave family overrides heights but does not invent a direction convention',()=>{
  const out=marine.compose(point,{met:met(),openMeteo:marine.parseOpenMeteo(openMeteo(),point,{now}),barentsWatch:bw()},{now});
  assert.equal(out.waveHeight,1.1);assert.equal(out.wavePeriod,6);assert.equal(out.waveMaxHeight,1.8);assert.equal(out.waveDirection,null);
  assert.equal(out.barentsWatchUsed,true);assert.equal(out.fieldSources.waveHeight,coastal.BW_SOURCE);assert.equal(out.fieldSources.waveDirection,undefined);
  assert.equal(out.seaTemp,7);assert.equal(out.currentVelocity,1.8);
});

test('REV66 future, stale and distant BarentsWatch points remain outside current analysis',()=>{
  for(const collection of [bw({time:'2026-12-01T15:00:00Z'}),bw({time:'2026-12-01T09:00:00Z'}),bw({position:{lat:59.25,lon:10.85}}),bw({issued:'2026-11-30T09:00:00Z'}),bw({issued:'2026-12-01T13:00:00Z'})]){
    const out=marine.compose(point,{met:met(),barentsWatch:collection},{now});assert.equal(out.barentsWatchUsed,false);assert.equal(out.waveHeight,.8);
  }
  const futureOnly=marine.compose(point,{barentsWatch:bw({time:'2026-12-01T15:00:00Z'})},{now});assert.equal(futureOnly.available,false);assert.equal(futureOnly.waveHeight,null);
});

test('REV66 marine composition reevaluates provider age and geography at each map point',()=>{
  const local=met();assert.equal(marine.compose({lat:60,lon:10.85},{met:local},{now}).available,false);
  assert.equal(marine.compose(point,{met:local},{now:now+3*HOUR}).available,false);
});

test('REV66 all source failures return explicit unavailability and no fabricated marine measurements',async()=>{
  const urls=[];
  const out=await marine.collect(point,{now,userAgent:'Fiste test',fetchJson:async(url,_headers,timeout)=>{urls.push({url,timeout});throw Error('offline');}});
  assert.equal(out.available,false);assert.equal(out.status,'unavailable');assert.equal(out.waveHeight,null);assert.equal(out.currentVelocity,null);assert.equal(out.seaTemp,null);
  assert.equal(urls.length,4);assert.ok(urls.some(r=>r.url.includes('havvarsel.no')));assert.ok(urls.every(r=>r.timeout<=6500));
  const wfs=new URL(urls.find(r=>r.url.includes('geoserver')).url);assert.equal(wfs.searchParams.get('maxFeatures'),'200');
});

test('REV66 distant center fallback is cleared at the actual fishing point without new network requests',()=>{
  const center=marine.compose(point,{met:met(),openMeteo:marine.parseOpenMeteo(openMeteo(),point,{now}),barentsWatch:bw()},{now});
  assert.equal(center.available,true);assert.ok(center.nextHigh);
  const far=marine.revalidateForPoint(center,{lat:59.5,lon:10.85},{now});
  assert.equal(far.available,false);assert.equal(far.status,'unavailable');
  for(const field of ['seaTemp','waveHeight','waveDirection','wavePeriod','waveMaxHeight','currentVelocity','currentDirection','seaLevel','tideTrend3h','tideState','nextHigh','nextLow'])assert.equal(far[field],null,field);
  assert.deepEqual(far.fieldMetadata,{});assert.deepEqual(far.fieldSources,{});assert.equal(far.barentsWatchUsed,false);
});

test('REV66 reusing marine values near a sampled point recomputes per-field distances without changing source data',()=>{
  const center=marine.compose(point,{met:met(),openMeteo:marine.parseOpenMeteo(openMeteo(),point,{now})},{now});
  const target={lat:59.16,lon:10.85},near=marine.revalidateForPoint(center,target,{now});
  assert.equal(near.available,true);assert.equal(near.seaTemp,7);assert.equal(near.currentDirection,0);
  assert.deepEqual(near.point,target);assert.ok(near.fieldMetadata.seaTemp.distanceKm>1&&near.fieldMetadata.seaTemp.distanceKm<1.2);
  assert.equal(near.fieldMetadata.seaTemp.distanceKm,near.fieldMetadata.seaLevel.distanceKm);
  assert.equal(center.fieldMetadata.seaTemp.distanceKm,0);assert.equal(center.nextHigh.distanceKm,0);
  assert.ok(near.nextHigh.distanceKm>1);assert.deepEqual(near.fieldMetadata.seaTemp.modelPosition,point);
});

test('REV66 revalidation applies each provider distance limit and removes a whole out-of-range wave family',()=>{
  const center=marine.compose(point,{met:met(),openMeteo:marine.parseOpenMeteo(openMeteo(),point,{now}),barentsWatch:bw()},{now});
  const sixKm=marine.revalidateForPoint(center,{lat:59.21,lon:10.85},{now});
  assert.equal(sixKm.seaTemp,7);assert.equal(sixKm.currentVelocity,1.8);assert.equal(sixKm.waveHeight,null);assert.equal(sixKm.wavePeriod,null);assert.equal(sixKm.waveMaxHeight,null);assert.equal(sixKm.barentsWatchUsed,false);
  const seventeenKm=marine.revalidateForPoint(center,{lat:59.305,lon:10.85},{now});
  assert.equal(seventeenKm.seaTemp,null);assert.equal(seventeenKm.currentVelocity,null);assert.equal(seventeenKm.currentDirection,null);
  assert.equal(seventeenKm.seaLevel,0);assert.equal(seventeenKm.tideTrend3h,.5);assert.equal(seventeenKm.status,'partial');
  assert.ok(seventeenKm.fieldMetadata.seaLevel.distanceKm>15&&seventeenKm.fieldMetadata.seaLevel.distanceKm<20);
});

test('REV66 revalidation drops unknown provenance, stale rows and mismatched family fields',()=>{
  const center=marine.compose(point,{met:met(),openMeteo:marine.parseOpenMeteo(openMeteo(),point,{now})},{now});
  const stale=marine.revalidateForPoint(center,point,{now:now+3*HOUR});assert.equal(stale.available,false);assert.equal(stale.nextHigh,null);
  const bad=structuredClone(center);bad.fieldMetadata.seaTemp.source='Unknown provider';delete bad.fieldMetadata.currentVelocity;
  bad.fieldMetadata.waveDirection.validAt='2026-12-01T13:00:00.000Z';
  const filtered=marine.revalidateForPoint(bad,point,{now});assert.equal(filtered.seaTemp,null);assert.equal(filtered.currentVelocity,null);assert.equal(filtered.currentDirection,null);
  assert.equal(filtered.waveHeight,.8);assert.equal(filtered.waveDirection,null);
  const noMetadata=marine.revalidateForPoint({available:true,seaTemp:7,waveHeight:1,currentVelocity:.3},point,{now});assert.equal(noMetadata.available,false);assert.equal(noMetadata.seaTemp,null);
});

test('REV66 future tide extrema disappear when their source no longer supplies locally valid tide data',()=>{
  const center=marine.compose(point,{met:met(),openMeteo:marine.parseOpenMeteo(openMeteo(),point,{now})},{now});
  assert.ok(center.nextHigh);
  delete center.fieldMetadata.seaLevel;delete center.fieldMetadata.tideTrend3h;
  const filtered=marine.revalidateForPoint(center,point,{now});assert.equal(filtered.available,true);assert.equal(filtered.nextHigh,null);assert.equal(filtered.nextLow,null);
});

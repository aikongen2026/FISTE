'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const coastal=require('../lib/coastal-forecast');
const now=Date.parse('2026-12-01T18:20:00Z'),point={lat:59.1,lon:10.9};
const unit={sea_water_temperature:'celsius',sea_surface_wave_height:'m',sea_surface_wave_from_direction:'degrees',sea_water_speed:'m/s',sea_water_to_direction:'degrees'};
const marine=(details={},extra={})=>({type:'Feature',geometry:{type:'Point',coordinates:[10.9447,59.0939]},properties:{meta:{updated_at:'2026-12-01T18:08:30Z',units:unit},timeseries:[{time:'2026-12-01T18:00:00Z',data:{instant:{details:{sea_water_temperature:7.4,sea_surface_wave_height:0.4,sea_surface_wave_from_direction:174.6,sea_water_speed:0.1,sea_water_to_direction:269.3,...details}}}}]},...extra});
const bounds={west:10.6,south:58.9,east:11.2,north:59.3};
const wave=(p={},geometry={type:'Point',coordinates:[10.73153,58.9959]})=>({type:'Feature',geometry,properties:{id:1,modelname:'ytre_oslofjord2x2v',modelrundatetime:'2026-12-01T11:00:00Z',forcastdatetime:'2026-12-01T21:00:00Z',hslocal:2.6,hmaxlocal:4.9,tplocal:7.3,dirlocal:233,revisiondatetime:'2020-11-18T12:00:00Z',...p}});

test('REV66 MET currents are converted from m/s to the app km/h and actual model position is disclosed',()=>{
  const result=coastal.parseMetMarine(marine(),point,{now});
  assert.equal(result.available,true);assert.equal(result.currentVelocity,0.36);assert.equal(result.currentDirection,269.3);assert.equal(result.seaTemp,7.4);
  assert.equal(result.fieldUnits.currentVelocity,'km/t');assert.equal(result.fieldTimes.currentVelocity,'2026-12-01T18:00:00.000Z');assert.equal(result.fieldMetadata.currentVelocity.kind,'forecast');assert.deepEqual(result.modelPosition,{lat:59.0939,lon:10.9447});assert.ok(result.distanceKm>2&&result.distanceKm<3);
  assert.equal(coastal.parseMetMarine(marine({}, {geometry:{type:'Point',coordinates:[5,62]}}),point,{now}).status,'outside-local-coverage');
});
test('REV66 zero values remain valid while null, strings, incompatible units and old forecasts remain missing',()=>{
  const zero=coastal.parseMetMarine(marine({sea_water_temperature:0,sea_surface_wave_height:0,sea_surface_wave_from_direction:0,sea_water_speed:0,sea_water_to_direction:0}),point,{now});
  for(const field of ['seaTemp','waveHeight','waveDirection','currentVelocity','currentDirection'])assert.equal(zero[field],0);
  const absent=coastal.parseMetMarine(marine({sea_water_temperature:null,sea_surface_wave_height:'',sea_water_speed:'0'}),point,{now});assert.equal(absent.seaTemp,null);assert.equal(absent.waveHeight,null);assert.equal(absent.currentVelocity,null);assert.equal(absent.currentDirection,null);
  const wrong=marine();wrong.properties.meta.units={...unit,sea_water_speed:'km/h'};assert.equal(coastal.parseMetMarine(wrong,point,{now}).currentVelocity,null);
  const old=marine();old.properties.meta.updated_at='2026-11-28T12:00:00Z';assert.equal(coastal.parseMetMarine(old,point,{now}).status,'stale');
  const naive=marine();naive.properties.timeseries[0].time='2026-12-01T18:00:00';assert.equal(coastal.parseMetMarine(naive,point,{now}).status,'stale');
});
test('REV66 variable times remain separate and mismatched current directions are not combined',()=>{
  const payload=marine({sea_water_to_direction:null});payload.properties.timeseries.push({time:'2026-12-01T19:00:00Z',data:{instant:{details:{sea_water_to_direction:0,sea_water_speed:0.2,sea_water_temperature:8}}}});
  const result=coastal.parseMetMarine(payload,point,{now});assert.equal(result.currentVelocity,0.36);assert.equal(result.currentDirection,null);assert.equal(result.fieldStatus.currentDirection,'unpaired');assert.equal(result.seaTemp,7.4);
});
test('REV66 cached marine results are checked against current UTC on every read and upstream errors yield nulls',async()=>{
  let raw,count=0;const cached=async(_key,_ttl,fn)=>raw??(raw=await fn());const fetchJson=async url=>{count++;assert.equal(new URL(url).searchParams.get('lon'),'10.9000');return marine();};
  assert.equal((await coastal.fetchMetMarine(point,{now,cached,fetchJson})).available,true);
  const stale=await coastal.fetchMetMarine(point,{now:now+4*3600000,cached,fetchJson});assert.equal(stale.available,false);assert.equal(stale.waveHeight,null);assert.equal(count,1);
  const failure=await coastal.fetchMetMarine(point,{now,fetchJson:async()=>{throw Error('offline');}});assert.equal(failure.status,'unavailable');assert.equal(failure.currentVelocity,null);
});
test('REV66 BarentsWatch actual point forecasts retain model and forecast timestamps, not geometry revision dates',()=>{
  const result=coastal.parseWaves({type:'FeatureCollection',features:[wave(),wave({id:2,hslocal:0,hmaxlocal:0,tplocal:0,dirlocal:0},{type:'Point',coordinates:[10.8,59.1]})],numberMatched:2},bounds,{now});
  assert.equal(result.status,'ok');assert.equal(result.features.length,2);assert.equal(result.features[0].properties.waveHeight,2.6);assert.equal(result.features[0].properties.forecastAt,'2026-12-01T21:00:00.000Z');assert.equal(result.features[0].properties.modelIssuedAt,'2026-12-01T11:00:00.000Z');assert.equal(result.features[1].properties.waveDirection,0);
});
test('REV66 WFS coverage, staleness, invalid values and truncation are explicit',async()=>{
  const payload={type:'FeatureCollection',numberMatched:99,features:[wave({forcastdatetime:'2026-12-01T12:00:00Z'}),wave({hslocal:null}),wave({}, {type:'Point',coordinates:[5,60]}),wave({modelrundatetime:'2026-11-29T00:00:00Z'})]};
  const result=coastal.parseWaves(payload,bounds,{now});assert.equal(result.features.length,0);assert.equal(result.status,'no-fresh-data');assert.equal(result.truncated,true);
  let called=false;const empty=await coastal.collectWaves(bounds,{now,fetchJson:async url=>{called=true;const q=new URL(url).searchParams;assert.equal(q.get('typeName'),'bw:waveforecast_area_point_current');assert.equal(q.get('version'),'1.0.0');assert.equal(q.get('bbox'),'10.6,58.9,11.2,59.3,EPSG:4326');return {type:'FeatureCollection',features:[],numberMatched:0};}});assert.equal(called,true);assert.equal(empty.available,true);assert.equal(empty.status,'empty');
  assert.equal((await coastal.collectWaves({...bounds,east:20},{now})).status,'invalid-bounds');
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const met=require('../lib/met-alerts');
const now=Date.parse('2026-12-01T18:00:00Z'),point={lat:59.1,lon:10.9};
const polygon={type:'Polygon',coordinates:[[[10.7,59],[11.1,59],[11.1,59.2],[10.7,59.2],[10.7,59]]]};
const feature=(id='warning.1',p={},extra={})=>({type:'Feature',geometry:polygon,properties:{id,status:'Actual',type:'Update',geographicDomain:'marine',severity:'Moderate',riskMatrixColor:'Yellow',title:'Kuling',description:'Sørvestlig 15 m/s',instruction:'Vurder å la båten ligge.',event:'gale',area:'Svenskegrensa – Oksøy',...p},when:{interval:['2026-12-01T12:00:00Z','2026-12-02T09:00:00Z']},...extra});
const feed=features=>({type:'FeatureCollection',features,lastChange:'2026-12-01T17:00:00Z'});

test('REV66 only relevant actual unexpired alerts and the next 48 hours are shown',()=>{
  const data=feed([feature(),feature('test',{status:'Test'}),feature('cancel',{type:'Cancel'}),feature('land',{geographicDomain:'land'}),feature('expired',{}, {when:{interval:['2026-11-30T00:00:00Z','2026-12-01T17:00:00Z']}}),feature('later',{}, {when:{interval:['2026-12-04T00:00:00Z','2026-12-05T00:00:00Z']}}),feature('tomorrow',{severity:'Severe',riskMatrixColor:'Orange'},{when:{interval:['2026-12-02T12:00:00Z','2026-12-03T00:00:00Z']}}),feature('far',{}, {geometry:{type:'Polygon',coordinates:[[[5,60],[6,60],[6,61],[5,61],[5,60]]]}})]);
  const result=met.normalise(data,point,{now});
  assert.equal(result.status,'ok');assert.deepEqual(result.alerts.map(a=>a.id),['tomorrow','warning.1']);
  assert.equal(result.alerts[0].active,false);assert.equal(result.alerts[1].active,true);assert.equal(result.alerts[1].expires,'2026-12-02T09:00:00.000Z');
  assert.deepEqual(met.normalise(data,point,{now,freshwater:true}).alerts.map(a=>a.id),['land']);
});
test('REV66 polygon holes, multipolygons, boundaries and coordinate order are respected',()=>{
  assert.equal(met.pointInGeometry({lat:59,lon:10.7},polygon),true);
  assert.equal(met.pointInGeometry({lat:10.9,lon:59.1},polygon),false);
  const hole=[[10.8,59.05],[11,59.05],[11,59.15],[10.8,59.15],[10.8,59.05]];
  assert.equal(met.pointInGeometry(point,{type:'Polygon',coordinates:[polygon.coordinates[0],hole]}),false);
  assert.equal(met.pointInGeometry(point,{type:'MultiPolygon',coordinates:[polygon.coordinates]}),true);
  assert.equal(met.pointInGeometry(point,{type:'Polygon',coordinates:[[[10,59],[11,59],[11,60],[10,60]]]}),false);
});
test('REV66 provider text stays plain and external payloads cannot inject links',()=>{
  const result=met.normalise(feed([feature('safe.1',{title:'<b>Kuling</b>\u0000',web:'javascript:alert(1)'}),feature('unsafe/id',{web:'https://evil.example/met.no'})]),point,{now});
  assert.equal(result.alerts.length,1);assert.equal(result.alerts[0].headline,'Kuling');assert.equal(new URL(result.alerts[0].sourceUrl).hostname,'api.met.no');
  const bad=met.normalise(feed([feature('safe.2',{web:'https://met.no.evil.example/x'})]),point,{now});
  assert.equal(new URL(bad.alerts[0].sourceUrl).hostname,'api.met.no');
});
test('REV66 coordinate fetch uses bounded requests and re-evaluates expiry in cached data',async()=>{
  let raw,requests=[];
  const cached=async(_key,_ttl,fn)=>raw??(raw=await fn());
  const fetchJson=async(url,headers,timeout)=>{requests.push({url,headers,timeout});return feed([feature()]);};
  const first=await met.collect(point,{now,cached,fetchJson,userAgent:'test',timeoutMs:999999});
  assert.equal(first.alerts.length,1);assert.equal(new URL(requests[0].url).searchParams.get('lat'),'59.1000');assert.equal(new URL(requests[0].url).searchParams.get('geographicDomain'),'marine');assert.equal(requests[0].timeout,10000);
  const expired=await met.collect(point,{now:now+16*3600000,cached,fetchJson});assert.equal(expired.status,'empty');assert.equal(expired.alerts.length,0);assert.equal(requests.length,1);
  const failed=await met.collect(point,{now,fetchJson:async()=>{throw Error('provider failed');}});assert.equal(failed.available,false);assert.equal(failed.status,'unavailable');
  assert.equal(met.normalise(feed([feature('naive',{}, {when:{interval:['2026-12-01T12:00:00','2026-12-02T09:00:00']}})]),point,{now}).alerts.length,0);
  assert.equal((await met.collect({lat:NaN,lon:10},{now,fetchJson})).status,'invalid-location');
});

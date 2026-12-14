'use strict';
// Fiskeforbudsområder i Oslofjorden (FOR-2025-12-19-2889 § 7), gjeldende fra 1.1.2026.
const test=require('node:test');
const assert=require('node:assert/strict');
const zones=require('../lib/oslofjord-no-fishing');
const app=require('../server');
const spots=require('../public/data/kirkoy-seatrout-spots.json');

const noCache={};const cached=async(key,ttl,producer)=>producer();
// Official-style ArcGIS response: Hvaler drawn with an extra coastal vertex east of the
// § 7 straight closure, as the coast-following official boundary would be.
function officialFixture(){
  const ring=area=>zones.DATA.areas.find(a=>a.id===area).points.map(p=>[p.lon,p.lat]);
  const hv=ring('hvaler');hv.push([11.10,59.10]);hv.push(hv[0]);
  const fa=ring('faerder');fa.push(fa[0]);
  const inner=[[10.4977,59.4156],[10.5904,59.4188],[10.80,59.90],[10.55,59.90],[10.4977,59.4156]];
  return {features:[
    {attributes:{navn:'Hvaler'},geometry:{rings:[hv]}},
    {attributes:{navn:'Færder'},geometry:{rings:[fa]}},
    {attributes:{navn:'Indre Oslofjord'},geometry:{rings:[inner]}}
  ]};
}

test('§ 7 coordinates are stored as decimal WGS84 within the Oslofjord',()=>{
  const hv=zones.DATA.areas.find(a=>a.id==='hvaler'),fa=zones.DATA.areas.find(a=>a.id==='faerder');
  assert.equal(hv.points.length,29);assert.equal(fa.points.length,15);
  // 58° 59,690'N 011° 04,853'Ø and 59° 07,332'N 010° 51,945'Ø
  assert.deepEqual(hv.points[0],{lat:58.994833,lon:11.080883});
  assert.deepEqual(hv.points[28],{lat:59.1222,lon:10.86575});
  assert.equal(zones.DATA.regulation.id,'FOR-2025-12-19-2889');
});

test('reserve geometry blocks points clearly inside Hvaler and Færder and flags the rest as uncertain',()=>{
  zones._setStateForTest(null);
  // Outer Hvaler, west of Vesterøy, inside the straight-line polygon.
  assert.equal(zones.statusAt(59.05,10.75).inside,true);
  assert.equal(app.isNearOfficialNoFishingZone(59.05,10.75),true);
  const legal=app.legalStatusForPoint(59.05,10.75);
  assert.equal(legal.blocked,true);assert.equal(legal.regulationId,'FOR-2025-12-19-2889');
  // Færder, open water south of Tjøme.
  assert.equal(zones.statusAt(59.03,10.40).inside,true);
  // East of the straight closure, inside the extent: unknown until the official map answers.
  const east=zones.statusAt(59.07,11.07);
  assert.equal(east.inside,false);assert.equal(east.uncertain,true);
  assert.equal(app.legalStatusForPoint(59.07,11.07).uncertain,true);
  assert.equal(app.isNearOfficialNoFishingZone(59.07,11.07),false);
  // Inner Oslofjord with only the reserve: uncertain, not silently clear.
  assert.equal(zones.statusAt(59.80,10.65).uncertain,true);
  // Strømtangen and Fiste reference points stay outside.
  for(const [lat,lon] of [[59.151169572726786,10.83194410385292],[59.1514,10.9188]]){
    const s=zones.statusAt(lat,lon);assert.equal(s.inside||s.uncertain,false);
  }
});

test('Kirkøy reference spots on the open west and south side are inside Hvaler',()=>{
  zones._setStateForTest(null);
  const inside=spots.spots.filter(s=>zones.statusAt(s.lat,s.lon).inside).map(s=>s.name).sort();
  assert.deepEqual(inside,['Døvika og Homlungen','Lille Rødshue','Rørvik','Storesand og Ørekroken']);
});

test('official layer replaces the reserve, removes uncertainty and is cached by the caller',async()=>{
  zones._setStateForTest(null);
  let url=null;
  const status=await zones.refresh({cached,fetchJson:async u=>{url=u;return officialFixture();},userAgent:'test'});
  assert.equal(status.official,true);assert.equal(status.areas,3);
  assert.match(url,/FiskeridirWFS_vern\/MapServer\/37\/query\?/);assert.match(url,/outSR=4326/);
  assert.equal(zones.statusAt(59.07,11.07).inside,true,'coast-following part now hard-filtered');
  assert.equal(zones.statusAt(59.80,10.65).inside,true);
  assert.equal(zones.statusAt(59.65,10.30).uncertain,false,'no uncertainty once official');
  assert.equal(zones.geoJson().source,'official');assert.equal(zones.geoJson().uncertain.length,0);
  // A later failure keeps the last official geometry.
  await zones.refresh({cached,fetchJson:async()=>{throw Error('timeout');},userAgent:'test'});
  assert.equal(zones.status().official,true);
  zones._setStateForTest(null);
});

test('wrong layer, projection or empty answer never replaces the legal reserve',async()=>{
  for(const bad of [
    {features:[]},
    {error:{message:'Invalid layer'}},
    {features:[{attributes:{navn:'Hvaler'},geometry:{rings:[[[265000,6560000],[266000,6560000],[266000,6561000],[265000,6560000]]]}}]},
    {features:[{attributes:{navn:'Hvaler'},geometry:{rings:[[[5,60],[5.1,60],[5.1,60.1],[5,60]]]}}]}
  ]){
    zones._setStateForTest(null);
    const status=await zones.refresh({cached,fetchJson:async()=>bad,userAgent:'test'});
    assert.equal(status.official,false);assert.ok(status.error);
    assert.equal(zones.statusAt(59.05,10.75).inside,true);
  }
  zones._setStateForTest(null);
});

test('GeoJSON for the map carries regulation, polygons and uncertain extents',()=>{
  zones._setStateForTest(null);
  const g=zones.geoJson();
  assert.equal(g.type,'FeatureCollection');assert.equal(g.source,'fallback');
  assert.deepEqual(g.features.map(f=>f.properties.id).sort(),['faerder','hvaler']);
  assert.deepEqual(g.uncertain.map(a=>a.id).sort(),['faerder','hvaler','indre-oslofjord']);
  const [lon,lat]=g.features.find(f=>f.properties.id==='hvaler').geometry.coordinates[0][0];
  assert.ok(lon>11&&lat<59,'GeoJSON order is [lon,lat]');
  assert.match(g.regulation.rule,/Alt fiske/);
});

test('health reports a load attempt instead of staying silently lazy',async()=>{
  zones._setStateForTest(null);
  assert.equal(zones.status().attemptedAt,null);
  const realFetch=globalThis.fetch;
  globalThis.fetch=async()=>{throw Error('network blocked in test');};
  const server=app.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));
  try{
    await realFetch('http://127.0.0.1:'+server.address().port+'/api/health');
    for(let i=0;i<50&&!zones.status().error;i++)await new Promise(r=>setTimeout(r,20));
    const status=zones.status();
    assert.ok(status.attemptedAt,'health starts the first load');
    assert.equal(status.official,false);
    assert.match(status.error,/network blocked/);
  }finally{globalThis.fetch=realFetch;server.close();zones._setStateForTest(null);}
});

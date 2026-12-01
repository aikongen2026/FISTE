const {test}=require('node:test');
const assert=require('node:assert/strict');
const context=require('../lib/coastal-context');
const {environmentalScoreAdjustments,createServer,nearestSolar,marineForZones}=require('../server');
const {fetchJson}=require('../lib/condition-fetch');
const bounds={west:10.7,south:59,east:11,north:59.3},point={lat:59.1,lon:10.9};
const now=Date.parse('2026-12-01T18:00:00Z');
const providers={alertProvider:async()=>({available:true,alerts:[]}),activityProvider:async()=>({available:true,current:{count:0,features:[]},history:{count:0,features:[]}}),waveProvider:async()=>({available:true,features:[]}),marineProvider:async()=>({available:true,seaTemp:7})};

test('REV66 independent coastal sources keep a failed alert source distinct from verified empty activity',async()=>{
  const data=await context.collect(bounds,point,{...providers,now,alertProvider:async()=>{throw Error('upstream failure')}});
  assert.equal(data.alerts.available,false);
  assert.equal(data.alerts.status,'unavailable');
  assert.equal(data.activity.current.count,0);
  assert.equal(data.marine.seaTemp,7);
  assert.deepEqual(data.point,point);
});
test('REV66 freshwater queries ask for land alerts and skip all marine sources',async()=>{
  let received;
  const forbidden=async()=>{assert.fail('Marine request made for freshwater')};
  const data=await context.collect(bounds,point,{now,freshwater:true,alertProvider:async(p,o)=>{received={p,o};return {available:true,alerts:[]}},activityProvider:forbidden,waveProvider:forbidden,marineProvider:forbidden});
  assert.equal(received.o.freshwater,true);
  assert.deepEqual(received.p,point);
  assert.equal(data.activity.status,'not-applicable');
  assert.equal(data.marine,null);
});
test('REV66 wide views keep location alerts but avoid unbounded map and marine queries',async()=>{
  let alerts=0,heavy=0;
  const data=await context.collect({...bounds,east:11.4},point,{...providers,now,alertProvider:async()=>{alerts++;return {available:true,alerts:[]}},activityProvider:async()=>heavy++,waveProvider:async()=>heavy++,marineProvider:async()=>heavy++});
  assert.equal(alerts,1);assert.equal(heavy,0);assert.equal(data.detailed,false);assert.equal(data.waves.status,'zoom-required');
});
test('REV66 geographic mismatch is rejected before upstream calls',async()=>{
  await assert.rejects(()=>context.collect(bounds,{lat:68,lon:14},providers),/innenfor/);
  await assert.rejects(()=>context.collect({...bounds,west:0},point,providers),/Norge/);
});
test('REV66 missing marine readings do not act as zero in fishing score',()=>{
  assert.deepEqual(environmentalScoreAdjustments('sjoorret',{seaTemp:null,waveHeight:null,currentVelocity:null,tideTrend3h:null,pressureTrend:null,moonIllumination:null}),{});
  const zero=environmentalScoreAdjustments('sjoorret',{seaTemp:0,waveHeight:0,currentVelocity:0,tideTrend3h:0});
  assert.equal(zero.sjoetemperatur,-3);assert.equal(zero.boelger,-1);assert.equal(zero.havstroem,0);
  const favorable=environmentalScoreAdjustments('sjoorret',{seaTemp:8,waveHeight:.5,currentVelocity:1,tideTrend3h:.1});
  assert.equal(favorable.sjoetemperatur,4);assert.equal(favorable.boelger,3);assert.equal(favorable.havstroem,2);
});
test('REV66 condition download budget is enforced for both declared and streaming bodies',async()=>{
  await assert.rejects(()=>fetchJson('https://example.test',{},500,{maxBytes:10,fetchImpl:async()=>new Response('123',{headers:{'content-length':'100'}})}),/for mye data/);
  await assert.rejects(()=>fetchJson('https://example.test',{},500,{maxBytes:10,fetchImpl:async()=>new Response('12345678901')}),/for mye data/);
  assert.deepEqual(await fetchJson('https://example.test',{},500,{maxBytes:100,fetchImpl:async()=>new Response('{"value":0}')}),{value:0});
});
test('REV66 public coastal endpoint validates requests and exposes source capabilities',async()=>{
  const server=createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    const base='http://127.0.0.1:'+server.address().port;
    for(const query of ['bbox=garbage','bbox=10.7,59,11,59.3&lat=68&lon=14','bbox=10.7,59,11,59.3&lat=no&lon=10.9']){
      const response=await fetch(base+'/api/coastal-context?'+query);
      assert.equal(response.status,400,query);
    }
    const health=await(await fetch(base+'/api/health')).json();
    assert.equal(health.barentsWatchV66,true);assert.equal(health.metAlertsV66,true);assert.equal(health.nibioSolarV66,true);
  } finally {await new Promise(resolve=>server.close(resolve));}
});

test('REV66 a closer expired solar reading cannot hide a fresh NIBIO reading',()=>{
  const recent={source:'NIBIO LMT',lat:59.11,lon:10.9,value:0,time:new Date(now-10*60000).toISOString()};
  const old={source:'SMHI',lat:59.1001,lon:10.9,value:500,time:new Date(now-80*60000).toISOString()};
  const future={...old,time:new Date(now+5*60000).toISOString()};
  assert.equal(nearestSolar([old,recent,future],point,now).source,'NIBIO LMT');
  assert.equal(nearestSolar([old,future],point,now),null);
});

test('REV66 zone fallback is revalidated instead of applying center data across a large map',async()=>{
  const time=new Date().toISOString(),source='MET Norway Oceanforecast modell';
  const fallback={available:true,seaTemp:7,fieldSources:{seaTemp:source},fieldTimes:{seaTemp:time},fieldMetadata:{seaTemp:{source,kind:'forecast',unit:'°C',validAt:time,issuedAt:time,modelPosition:point,distanceKm:0}}};
  const zones=[point,{lat:59.11,lon:10.9},{lat:59.12,lon:10.9},{lat:59.9,lon:10.9}].map(marker=>({marker}));
  let calls=0;const at=await marineForZones(zones,fallback,async()=>{calls++;return null});
  assert.equal(calls,3);
  assert.equal(at(zones[0]).seaTemp,7);
  assert.ok(at(zones[1]).fieldMetadata.seaTemp.distanceKm>1);
  assert.equal(at(zones[3]),null);
});

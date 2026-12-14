'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const bw=require('../lib/barentswatch-point'),marine=require('../lib/marine-conditions'),coastal=require('../lib/coastal-forecast');
const point={lat:59.1512,lon:10.8319},now=Date.parse('2026-12-01T20:15:00Z'),time='2026-12-01T20:00:00Z';
// Schema fixture, not an authenticated live API response. Numbers correspond
// to the user's screenshot; live access is separately reported as unverified.
const fixture=()=>[{totalSignificantWaveHeight:.4,expectedMaximumWaveHeight:.8,totalPeakPeriod:6,totalMeanWaveDirection:220,source:'nor',longitude:10.832,latitude:59.1513,forecastTime:time}];
const json=(data,options)=>new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'},...options});
const token=()=>json({access_token:'TEST_TOKEN_NOT_A_REAL_CREDENTIAL',token_type:'Bearer',expires_in:3600});
const credentials={clientId:'fixture@example.invalid:fixture',clientSecret:'fixture secret & value'};

test('REV67 optional BarentsWatch adapter makes no token, API or cache calls without both configured credentials',async()=>{
  for(const config of [{},{clientId:'fixture'},{clientSecret:'fixture'}]){
    const client=bw.createClient({...config,fetchImpl:async()=>{assert.fail('No network without both credentials');}});
    const out=await bw.collect(point,{barentsWatchClient:client,now,cached:()=>{assert.fail('No cache lookup before configuration');}});
    assert.equal(out.status,'credentials-required');assert.equal(out.waveHeight,null);
  }
});
test('REV67 BarentsWatch point schema preserves fresh local wave height, period and maximum without inventing direction or issue time',()=>{
  const out=bw.parsePointWaves(fixture(),point,{now});
  assert.equal(out.waveHeight,.4);assert.equal(out.wavePeriod,6);assert.equal(out.waveMaxHeight,.8);assert.equal(out.waveDirection,null);
  assert.equal(out.waveDirectionStatus,'convention-not-documented');assert.equal(out.waveDirectionRaw,220,'Raw angle is kept apart from waveDirection');assert.equal(out.modelIssuedAt,null);
  assert.equal(out.fieldMetadata.waveHeight.kind,'forecast');assert.equal(out.fieldMetadata.wavePeriod.unit,'s');
  assert.equal(out.fieldMetadata.waveHeight.validAt,'2026-12-01T20:00:00.000Z');assert.deepEqual(out.modelPosition,{lat:59.1513,lon:10.832});
  assert.deepEqual(out.fieldMetadata.waveHeight.queryPosition,point);assert.equal(out.fieldMetadata.waveHeight.resolutionM,null,'The API may return several source models');
});
test('REV67 BarentsWatch point rejects stale, remote, missing and string values; true calm waves remain zero',()=>{
  assert.equal(bw.parsePointWaves(fixture(),point,{now:now+4*3600000}).available,false);
  assert.equal(bw.parsePointWaves([{...fixture()[0],longitude:10.9}],point,{now}).available,false);
  for(const bad of [null,undefined,'0.4',-1,31])assert.equal(bw.parsePointWaves([{...fixture()[0],totalSignificantWaveHeight:bad}],point,{now}).waveHeight,null);
  const out=bw.parsePointWaves([{...fixture()[0],totalSignificantWaveHeight:0,expectedMaximumWaveHeight:0,totalPeakPeriod:0}],point,{now});
  assert.equal(out.waveHeight,0);assert.equal(out.waveMaxHeight,0);assert.equal(out.wavePeriod,0);
  assert.equal(bw.parsePointWaves([{...fixture()[0],expectedMaximumWaveHeight:.2}],point,{now}).waveMaxHeight,null);
});
test('REV67 official OAuth request uses form POST and cached bearer token, with no credential in URL or returned payload',async()=>{
  const calls=[];const client=bw.createClient({...credentials,userAgent:'Fiste fixture',fetchImpl:async(url,options)=>{
    calls.push({url,options});assert.equal(options.redirect,'error');assert.ok(options.signal instanceof AbortSignal);
    if(url==='https://id.barentswatch.no/connect/token'){
      assert.equal(options.method,'POST');assert.equal(options.headers['Content-Type'],'application/x-www-form-urlencoded');
      const body=new URLSearchParams(options.body);assert.equal(body.get('client_id'),credentials.clientId);assert.equal(body.get('client_secret'),credentials.clientSecret);assert.equal(body.get('scope'),'api');assert.equal(body.get('grant_type'),'client_credentials');
      assert.equal(options.headers.Authorization,undefined);return token();
    }
    assert.equal(url,'https://www.barentswatch.no/bwapi/v1/waveforecastpoint/nearest/all?x=10.8319&y=59.1512');assert.equal(options.headers.Authorization,'Bearer TEST_TOKEN_NOT_A_REAL_CREDENTIAL');assert.equal(options.body,undefined);return json(fixture());
  }});
  const out=await Promise.all([bw.collect(point,{barentsWatchClient:client,now}),bw.collect(point,{barentsWatchClient:client,now})]);
  assert.equal(calls.filter(c=>c.options.method==='POST').length,1);assert.equal(calls.length,3);assert.ok(out.every(o=>o.waveHeight===.4));
  const exposed=JSON.stringify({client,out});assert.equal(exposed.includes(credentials.clientSecret),false);assert.equal(exposed.includes('TEST_TOKEN'),false);assert.equal(exposed.includes(credentials.clientId),false);
});
test('REV67 token expiry refreshes once and rejected credentials enter a bounded cooldown without automatic retry',async()=>{
  let clock=100000,posts=0;
  const client=bw.createClient({...credentials,clock:()=>clock,fetchImpl:async(url)=>{if(url.endsWith('/connect/token')){posts++;return token();}return json(fixture());}});
  await bw.collect(point,{barentsWatchClient:client,now});clock+=3500*1000;await bw.collect(point,{barentsWatchClient:client,now});assert.equal(posts,1);
  clock+=100*1000;await bw.collect(point,{barentsWatchClient:client,now});assert.equal(posts,2);
  let rejected=0;const bad=bw.createClient({...credentials,clock:()=>clock,fetchImpl:async()=>{rejected++;return json({error_description:credentials.clientSecret},{status:400});}});
  for(let i=0;i<3;i++){
    const out=await bw.collect(point,{barentsWatchClient:bad,now});assert.equal(out.status,'authentication-failed');assert.equal(JSON.stringify(out).includes(credentials.clientSecret),false);
  }
  assert.equal(rejected,1,'Do not repeat rejected authentication per fishing zone');
});
test('REV67 BarentsWatch responses are size bounded and cached forecasts are revalidated against time and query point',async()=>{
  const large=bw.createClient({...credentials,fetchImpl:async url=>url.endsWith('/connect/token')?token():new Response('{}',{headers:{'content-length':'9999999'}})});
  assert.equal((await bw.collect(point,{barentsWatchClient:large,now})).status,'response-too-large');
  let value,calls=0;const cached=async(key,ttl,load)=>{assert.match(key,/^bw-point67:10\.8319,59\.1512$/);assert.equal(ttl,600000);return value??(value=await load());};
  const client={configured:true,forecast:async()=>{calls++;return fixture();}};
  assert.equal((await bw.collect(point,{barentsWatchClient:client,cached,now})).waveHeight,.4);
  assert.equal((await bw.collect(point,{barentsWatchClient:client,cached,now:now+5*3600000})).waveHeight,null);assert.equal(calls,1);
});
test('REV67 exact point waves override MET coherently and failed neighbour lookup restores regional wave fallback',async()=>{
  const met={available:true,status:'ok',waveHeight:1.7,waveDirection:216.6,fieldMetadata:{},fieldTimes:{}};
  for(const [field,unit] of [['waveHeight','m'],['waveDirection','° fra']]){
    met.fieldTimes[field]=time;met.fieldMetadata[field]={source:coastal.MET_SOURCE,kind:'forecast',validAt:time,issuedAt:'2026-12-01T18:00:00Z',unit,modelPosition:point};
  }
  const base=marine.compose(point,{met,barentsWatchPoint:bw.parsePointWaves(fixture(),point,{now})},{now});
  assert.equal(base.waveHeight,.4);assert.equal(base.wavePeriod,6);assert.equal(base.waveMaxHeight,.8);assert.equal(base.barentsWatchUsed,true);
  assert.equal(base.waveDirection,216.6);assert.equal(base.fieldSources.waveDirection,coastal.MET_SOURCE,'Direction is labelled with its own source');assert.equal(base.fieldMetadata.waveDirection.directionFallback,true);
  assert.equal(marine.revalidateForPoint(base,{lat:59.1506,lon:10.8275},{now}).waveHeight,null,'A 100 m coastal product cannot be copied to a neighbouring request point');
  const fallback=await marine.refineForPoint(base,{lat:59.1506,lon:10.8275},{now,fetchJson:async()=>{throw Error('offline');}});
  assert.equal(fallback.waveHeight,1.7);assert.equal(fallback.waveDirection,216.6);assert.equal(fallback.wavePeriod,null);assert.equal(fallback.waveMaxHeight,null);assert.equal(fallback.fieldSources.waveHeight,coastal.MET_SOURCE);assert.equal(fallback.sourceStatus.barentsWatchPoint,'credentials-required');
});

// Regression: Strømtangen 59.1512, 10.8319 showed 0,27 m / 5,1 s from NORCE
// but "Bølger fra" was unknown because BarentsWatch's undocumented direction
// was (correctly) dropped and no documented FROM source filled the gap.
const metProvider=({direction=216.6,heightTime=time,directionTime=time,position=point}={})=>{
  const out={available:true,status:'ok',waveHeight:1.7,waveDirection:direction,fieldMetadata:{},fieldTimes:{},fieldSources:{}};
  for(const [field,unit,t] of [['waveHeight','m',heightTime],['waveDirection','° fra',directionTime]]){
    out.fieldTimes[field]=t;out.fieldSources[field]=coastal.MET_SOURCE;out.fieldMetadata[field]={source:coastal.MET_SOURCE,kind:'forecast',validAt:t,issuedAt:'2026-12-01T18:00:00Z',unit,modelPosition:position};
  }
  return out;
};
test('REV68 BarentsWatch point waves get a labelled FROM direction from MET while height stays BarentsWatch',()=>{
  const out=marine.compose(point,{met:metProvider(),barentsWatchPoint:bw.parsePointWaves(fixture(),point,{now})},{now});
  assert.equal(out.waveHeight,.4);assert.equal(out.fieldSources.waveHeight,bw.SOURCE);assert.equal(out.wavePeriod,6);
  assert.equal(out.waveDirection,216.6);assert.equal(out.fieldSources.waveDirection,coastal.MET_SOURCE);assert.equal(out.fieldUnits.waveDirection,'° fra');
  assert.equal(out.fieldMetadata.waveDirection.pairedHeightSource,bw.SOURCE);assert.match(out.fieldMetadata.waveDirection.note,/annen modell/);
  assert.deepEqual({raw:out.waveDirectionCheck.barentsWatchRaw,diff:out.waveDirectionCheck.differenceDeg,verdict:out.waveDirectionCheck.verdict},{raw:220,diff:3.4,verdict:'consistent-with-from'});
  const same=marine.revalidateForPoint(out,point,{now});
  assert.equal(same.waveDirection,216.6,'Revalidation at the same point keeps the labelled fallback');assert.equal(same.waveDirectionCheck.verdict,'consistent-with-from');
  assert.equal(marine.revalidateForPoint(out,{lat:59.1506,lon:10.8275},{now}).waveDirection,null,'No direction without the paired BarentsWatch height');
});
test('REV68 direction fallback keeps 0° as north, never uses the raw BarentsWatch angle and rejects mismatched time',()=>{
  const north=marine.compose(point,{met:metProvider({direction:0}),barentsWatchPoint:bw.parsePointWaves(fixture(),point,{now})},{now});
  assert.equal(north.waveDirection,0);assert.equal(north.fieldStatus.waveDirection,'ok');assert.equal(north.waveDirectionCheck.differenceDeg,140);
  const opposite=marine.compose(point,{met:metProvider({direction:40}),barentsWatchPoint:bw.parsePointWaves(fixture(),point,{now})},{now});
  assert.equal(opposite.waveDirection,40);assert.equal(opposite.waveDirectionCheck.verdict,'consistent-with-to');
  const unclear=marine.compose(point,{met:metProvider({direction:100}),barentsWatchPoint:bw.parsePointWaves(fixture(),point,{now})},{now});
  assert.equal(unclear.waveDirection,100);assert.equal(unclear.waveDirectionCheck.verdict,'inconclusive');
  const alone=marine.compose(point,{barentsWatchPoint:bw.parsePointWaves(fixture(),point,{now})},{now});
  assert.equal(alone.waveHeight,.4);assert.equal(alone.waveDirection,null,'The undocumented raw angle is never shown as a bearing');assert.equal(alone.fieldStatus.waveDirection,'missing');
  const late='2026-12-01T22:00:00Z',stale=marine.compose(point,{met:metProvider({heightTime:late,directionTime:late}),barentsWatchPoint:bw.parsePointWaves(fixture(),point,{now})},{now});
  assert.equal(stale.waveDirection,null,'A direction outside the forecast window is not paired with the BarentsWatch height');
  const far=marine.compose(point,{met:metProvider({position:{lat:59.4,lon:10.8319}}),barentsWatchPoint:bw.parsePointWaves(fixture(),point,{now})},{now});
  assert.equal(far.waveDirection,null,'MET cell beyond 15 km is not used');
});
test('REV68 refined fishing point fills BarentsWatch direction from the regional MET fallback',async()=>{
  const base=marine.compose(point,{met:metProvider(),barentsWatchPoint:bw.parsePointWaves(fixture(),point,{now})},{now});
  const client={configured:true,forecast:async()=>[{...fixture()[0],totalSignificantWaveHeight:.27,totalPeakPeriod:5.1,expectedMaximumWaveHeight:.5,totalMeanWaveDirection:null}]};
  const out=await marine.refineForPoint(base,point,{now,barentsWatchClient:client,fetchJson:async()=>{throw Error('offline');}});
  assert.equal(out.waveHeight,.27);assert.equal(out.wavePeriod,5.1);assert.equal(out.fieldSources.waveHeight,bw.SOURCE);
  assert.equal(out.waveDirection,216.6);assert.equal(out.fieldSources.waveDirection,coastal.MET_SOURCE);assert.equal(out.waveDirectionCheck,null,'No comparison without a raw BarentsWatch angle');
});
test('REV68 BarentsWatch 0 m without a peak period is kept as 0 but qualified; 0 m with a period stays a plain calm value',()=>{
  const none=bw.parsePointWaves([{...fixture()[0],totalSignificantWaveHeight:0,expectedMaximumWaveHeight:0,totalPeakPeriod:null}],point,{now});
  assert.equal(none.waveHeight,0);assert.equal(none.wavePeriod,null);assert.equal(none.fieldMetadata.waveHeight.qualifier,'zero-without-period');
  const zeroPeriod=bw.parsePointWaves([{...fixture()[0],totalSignificantWaveHeight:0,expectedMaximumWaveHeight:0,totalPeakPeriod:0}],point,{now});
  assert.equal(zeroPeriod.fieldMetadata.waveHeight.qualifier,'zero-without-period');
  const calm=bw.parsePointWaves([{...fixture()[0],totalSignificantWaveHeight:0,expectedMaximumWaveHeight:0,totalPeakPeriod:2.1}],point,{now});
  assert.equal(calm.waveHeight,0);assert.equal(calm.fieldMetadata.waveHeight.qualifier,null);
  const composed=marine.compose(point,{barentsWatchPoint:none},{now});
  assert.equal(composed.waveHeight,0);assert.equal(composed.fieldMetadata.waveHeight.qualifier,'zero-without-period','The qualifier survives composition');
  assert.equal(marine.revalidateForPoint(composed,point,{now}).fieldMetadata.waveHeight.qualifier,'zero-without-period');
});

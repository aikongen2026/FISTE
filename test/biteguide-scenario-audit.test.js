'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const app=require('../server');

// Offline deterministic sensitivity audit. Synthetic inputs are NOT field observations.
// The first two cases reproduce the displayed values from two user screenshots.
// No remote APIs, browser, network requests, random rotation, or live fishing claims.
const base={fishType:'sjoorret',goal:'numbers',now:'2026-11-30T19:16:00Z',hour:20,lat:59.2,lon:10.9,cloud:100,wind:9.4,windDirection:190,windGust:17.3,waveHeight:1.5,waveDirection:193,currentVelocity:.7,currentDirection:0,tideTrend3h:.01,seaTemp:6.7,waterTempSource:'Open-Meteo Marine modell (synthetic fixture)',depthMeters:5.4,structureLabel:'Bratt marbakke / kant',coastQuality:.82,exposure:.8,localConditions:{shallowBearing:0,orientationBasis:'synthetic fixture'}};
const cases=[
 ['A screenshot',{}],
 ['B screenshot',{now:'2026-11-30T19:17:00Z',lon:11.17,wind:8.8,windDirection:188,windGust:14.9,waveHeight:1.1,waveDirection:207,currentVelocity:.6,currentDirection:18,tideTrend3h:.02,seaTemp:7.6,depthMeters:3.8}],
 ['depth 0.6m',{depthMeters:.6}],['depth 1.5m',{depthMeters:1.5}],['depth 3.8m',{depthMeters:3.8}],['depth 14m',{depthMeters:14}],['depth unknown',{depthMeters:null}],
 ['water 2C',{seaTemp:2}],['water 7.6C',{seaTemp:7.6}],['water 16C',{seaTemp:16}],['water unknown',{seaTemp:null}],
 ['wind 1m/s',{wind:1}],['wind 5m/s',{wind:5}],['wind 13m/s',{wind:13}],['wind reversed',{windDirection:10}],
 ['wave calm',{waveHeight:.1}],['wave reversed',{waveDirection:13}],['current none',{currentVelocity:0}],['current fast',{currentVelocity:1.8}],['current reversed',{currentDirection:180}],
 ['edge south',{localConditions:{shallowBearing:180,orientationBasis:'synthetic fixture'}}],['edge unknown',{localConditions:{shallowBearing:null}}],
 ['cloud 10%',{cloud:10}],['daylight',{now:'2026-11-30T11:16:00Z',hour:12}],['big fish',{goal:'big'}],
 ['weather missing',{wind:null,cloud:null,windDirection:null,waveHeight:null,waveDirection:null}],
 ['perch freshwater',{fishType:'abbor',waterTemp:6,seaTemp:null,structureLabel:'Vegetasjon / kant'}],
 ['pike freshwater',{fishType:'gjedde',waterTemp:6,seaTemp:null,structureLabel:'Vegetasjon / kant'}]
];
test('BiteGuide deterministic offline sensitivity audit',()=>{
 const rows=cases.map(([name,patch])=>{
  const input={...base,...patch},lure=app.recommendLure(input),p=lure.idealProfile;
  const guide=app.buildZoneBiteGuide({zone:{lure},fishType:input.fishType});
  assert.ok(lure.id&&p&&guide.recommended);
  assert.equal(guide.recommended.inputSummary.depthMeters,input.depthMeters);
  assert.equal(guide.recommended.inputSummary.wind,input.wind);
  assert.equal(guide.recommended.inputSummary.cloud,input.cloud);
  assert.equal(guide.recommended.inputSummary.windDirection,input.windDirection);
  assert.ok(lure.candidates.every(c=>app.lureCatalog.some(item=>item.id===c.id&&item.image===c.image)));
  const sea=p.seaPlan||{};
  const round=x=>Number.isFinite(x)?Number(x.toFixed(3)):null;
  return {name,fish:input.fishType,depth:input.depthMeters,temp:p.waterTemp,wind:input.wind,light:p.lightMode,color:sea.colorMode||p.color,rough:sea.rough,edge:sea.flow?.shallowBearing??null,exposure:sea.flow?.windExposure??null,weights:sea.weightRange||null,band:sea.depthBand||p.targetDepthText,targets:[p.targetDepth,p.targetSize,p.targetPause,p.targetCast,p.targetVibration].map(round),owned:lure.id,score:lure.matchScore,alternatives:lure.candidates.slice(0,4).map(c=>[c.id,c.matchScore]),refs:guide.references.map(x=>[x.profileId,x.color,x.size]),method:guide.recommended.method};
 });
 const signature=r=>JSON.stringify([r.color,r.weights,r.band,r.targets,r.owned,r.score,r.alternatives,r.refs,r.method]);
 const first=rows[0];
 for(const r of rows) console.log('FISTE_SCENARIO '+JSON.stringify({...r,changedFromA:signature(r)!==signature(first)}));
 console.log('FISTE_AUDIT '+JSON.stringify({scenarios:rows.length,distinctProfiles:new Set(rows.map(signature)).size,sameWinner:rows.filter(r=>r.owned===first.owned).map(r=>r.name),unchanged:rows.filter(r=>signature(r)===signature(first)).map(r=>r.name)}));
 // Identical input must produce identical tactical outputs. Variation is not a test goal.
 const repeat=app.recommendLure(base);
 assert.equal(repeat.id,first.owned);
 assert.equal(repeat.matchScore,first.score);
 const row=n=>rows.find(r=>r.name===n);
 assert.ok(row('water 2C').targets[2]>row('water 16C').targets[2]);
 assert.ok(row('wind 13m/s').targets[3]>row('wind 1m/s').targets[3]);
 assert.ok(row('depth 14m').targets[0]>row('depth 0.6m').targets[0]);
 assert.ok(row('depth unknown').score<first.score);
 assert.ok(row('water unknown').score<first.score);
 assert.notEqual(row('A screenshot').targets.join(','),row('B screenshot').targets.join(','));
 const shallow=rows.find(r=>r.name==='depth 0.6m');
 assert.ok(shallow.band.maxM<=.6);
 assert.equal(rows.find(r=>r.name==='depth unknown').depth,null);
 assert.notEqual(rows.find(r=>r.name==='daylight').light,first.light);
});

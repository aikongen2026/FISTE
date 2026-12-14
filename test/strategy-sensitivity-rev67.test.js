'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const app=require('../server');
const reference=require('../lib/sea-trout-reference');

// Controlled sensitivity fixtures, not claims about an observed fish population.
// Marine units match the public recommendation contract: °C, m, m/s wind, km/h current.
const base={fishType:'sjoorret',goal:'numbers',fishingMode:'boat',now:'2026-12-01T20:00:00Z',lat:59.151169572726786,lon:10.83194410385292,cloud:100,wind:7,windDirection:194,waveHeight:.4,waveDirection:226,currentVelocity:1.08,currentDirection:315,seaTemp:7.1,depthMeters:8,structureLabel:'Bratt marbakke / kant',coastQuality:.8,exposure:.65,localConditions:{shallowBearing:0,orientationBasis:'synthetic depth gradient'},waterTempSource:'Synthetic marine fixture'};
const rec=patch=>app.recommendLure({...base,...patch});
const signature=x=>x.candidates.map(r=>`${r.id}:${r.matchScore}`).join(',');

test('REV67 missing cloud cannot erase known wind, and missing wind cannot become 4 m/s',()=>{
  const full=rec({wind:11}),noCloud=rec({wind:11,cloud:null}),noWind=rec({wind:null});
  assert.equal(noCloud.idealProfile.seaPlan.flow.contactWind,full.idealProfile.seaPlan.flow.contactWind);
  assert.equal(noCloud.idealProfile.seaPlan.contactLoad,full.idealProfile.seaPlan.contactLoad);
  assert.equal(noCloud.idealProfile.seaPlan.windKnown,true);
  assert.equal(noCloud.idealProfile.seaPlan.cloudKnown,false);
  assert.equal(noCloud.idealProfile.seaPlan.light.cloud,null);
  assert.equal(noWind.idealProfile.seaPlan.flow.contactWind,null);
  assert.equal(noWind.idealProfile.inputSummary.wind,null);
  assert.equal(noWind.idealProfile.seaPlan.windKnown,false);
  assert.equal(noWind.dropperFly.recommended,false);
  assert.match(noWind.dropperFly.reason,/Vinddata mangler/);
});

test('REV67 real zero temperature, current, wind and north direction remain valid',()=>{
  const zero=rec({seaTemp:0,wind:0,cloud:0,currentVelocity:0,currentDirection:0,windDirection:0,depthMeters:0});
  const unknown=rec({seaTemp:null,wind:null,cloud:null,currentVelocity:null,currentDirection:null,windDirection:null,depthMeters:null});
  assert.equal(zero.idealProfile.waterTemp,0);
  assert.equal(zero.idealProfile.seaPlan.waterTempKnown,true);
  assert.equal(zero.idealProfile.seaPlan.flow.contactWind,0);
  assert.equal(zero.idealProfile.seaPlan.flow.currentKmh,0);
  assert.equal(zero.idealProfile.seaPlan.flow.currentDirection,0);
  assert.equal(zero.idealProfile.inputSummary.depthMeters,0);
  assert.equal(unknown.idealProfile.waterTemp,null);
  assert.equal(unknown.idealProfile.seaPlan.flow.currentKmh,null);
  assert.equal(unknown.idealProfile.inputSummary.depthMeters,null);
});

test('REV67 normalized marine provenance survives through the recommendation unchanged',()=>{
  const fieldMetadata={
    seaTemp:{source:'Havvarsel synthetic',kind:'forecast',unit:'°C',validAt:'2026-12-01T20:00:00Z',modelPosition:{lat:59.151,lon:10.832},distanceKm:.03,depthM:0},
    waveHeight:{source:'MET synthetic',kind:'forecast',unit:'m',validAt:'2026-12-01T20:00:00Z',modelPosition:{lat:59.15,lon:10.83},distanceKm:.16},
    currentVelocity:{source:'Havvarsel synthetic',kind:'forecast',unit:'km/h',validAt:'2026-12-01T20:00:00Z',modelPosition:{lat:59.151,lon:10.832},distanceKm:.03},
    seaLevel:{source:'Kartverket synthetic',kind:'observation',unit:'m',ref:'CD',validAt:'2026-12-01T20:00:00Z',distanceKm:3.2}
  };
  const fieldSources=Object.fromEntries(Object.entries(fieldMetadata).map(([key,value])=>[key,value.source]));
  const fieldTimes=Object.fromEntries(Object.entries(fieldMetadata).map(([key,value])=>[key,value.validAt]));
  const fieldUnits=Object.fromEntries(Object.entries(fieldMetadata).map(([key,value])=>[key,value.unit]));
  const x=rec({seaTemp:0,seaTempTrend3h:0,salinity:0,seaLevel:0,seaLevelReference:'CD',tidePrediction:0,tideTrend3h:0,waveHeight:0,currentVelocity:0,fieldMetadata,fieldSources,fieldTimes,fieldUnits}).idealProfile.inputSummary;
  assert.deepEqual(x.fieldMetadata,fieldMetadata);
  assert.deepEqual(x.fieldSources,fieldSources);
  assert.deepEqual(x.fieldTimes,fieldTimes);
  assert.deepEqual(x.fieldUnits,fieldUnits);
  for(const key of ['seaTemp','seaTempTrend3h','salinity','seaLevel','tidePrediction','tideTrend3h','waveHeight','currentVelocity'])assert.equal(x[key],0,key);
  assert.equal(x.seaLevelReference,'CD');
  assert.equal(x.waterTempSource,'Synthetic marine fixture');
  assert.deepEqual(x.point,{lat:base.lat,lon:base.lon});
  assert.equal(rec({waterTempSource:null,fieldSources}).idealProfile.inputSummary.waterTempSource,'Havvarsel synthetic');
  assert.match(rec({}).presentation.basis,/REV67/);
});

test('REV67 one factor at a time reaches the tactical profile during darkness',()=>{
  const cold=rec({seaTemp:2}),warm=rec({seaTemp:16});
  assert.equal(cold.idealProfile.lightMode,'night');assert.equal(warm.idealProfile.lightMode,'night');
  assert.ok(cold.idealProfile.targetPause>warm.idealProfile.targetPause);
  assert.ok(cold.idealProfile.targetSize<warm.idealProfile.targetSize);
  const calm=rec({wind:1}),windy=rec({wind:13});
  assert.ok(windy.idealProfile.targetCast>calm.idealProfile.targetCast);
  assert.ok(windy.idealProfile.seaPlan.weightRange[0]>calm.idealProfile.seaPlan.weightRange[0]);
  const shallow=rec({depthMeters:.6}),deep=rec({depthMeters:18});
  assert.ok(deep.idealProfile.targetDepth>shallow.idealProfile.targetDepth);
  assert.ok(shallow.idealProfile.seaPlan.depthBand.maxM<=.6);
  assert.ok(deep.idealProfile.seaPlan.depthBand.maxM>shallow.idealProfile.seaPlan.depthBand.maxM);
  const day=rec({now:'2026-07-01T11:00:00Z'}),night=rec({});
  assert.notEqual(day.idealProfile.lightMode,night.idealProfile.lightMode);
  assert.notEqual(day.idealProfile.seaPlan.colorMode,night.idealProfile.seaPlan.colorMode);
});

test('REV67 known and estimated visibility retain their origin and affect presentation',()=>{
  const clear=rec({waterClarity:{id:'clear',kind:'manual',source:'Scenario observer'}});
  const stained=rec({waterClarity:{id:'stained',kind:'manual',source:'Scenario observer'}});
  const inferred=rec({precipitation:5}),unknown=rec({precipitation:null});
  assert.equal(stained.idealProfile.clarity.source,'Scenario observer');
  assert.equal(stained.idealProfile.clarity.kind,'manual');
  assert.ok(stained.idealProfile.targetVibration>clear.idealProfile.targetVibration);
  assert.ok(stained.idealProfile.targetPause>clear.idealProfile.targetPause);
  assert.ok(stained.idealProfile.seaPlan.clarityStrength>inferred.idealProfile.seaPlan.clarityStrength);
  assert.equal(inferred.idealProfile.clarity.kind,'estimated');
  assert.equal(unknown.idealProfile.clarity.kind,'unknown');
  const opaque=rec({measuredSecchiM:0}),transparent=rec({measuredSecchiM:5});
  assert.equal(opaque.idealProfile.clarity.secchiM,0);
  assert.equal(opaque.idealProfile.clarity.id,'stained');
  assert.equal(transparent.idealProfile.clarity.id,'clear');
  assert.equal(rec({measuredSecchiM:-1}).idealProfile.clarity.kind,'unknown');
});

test('REV67 known lure mass affects control and working depth beyond the photo shape',()=>{
  const original=app.lureCatalog.find(x=>x.id==='L023');assert.ok(original);
  const clone=weightG=>({...original,weightG,lengthCm:7});
  const shallow=rec({depthMeters:.7,wind:1,waveHeight:.1,currentVelocity:0}).idealProfile;
  const exposed=rec({depthMeters:14,wind:12,waveHeight:.8,currentVelocity:1.6}).idealProfile;
  const a=app.absoluteLureMatch(clone(6),shallow,'sjoorret'),b=app.absoluteLureMatch(clone(18),shallow,'sjoorret');
  const c=app.absoluteLureMatch(clone(6),exposed,'sjoorret'),d=app.absoluteLureMatch(clone(18),exposed,'sjoorret');
  assert.ok(a.components.weight>b.components.weight,'lighter mass fits very shallow calm water');
  assert.ok(d.components.weight>c.components.weight,'more mass fits the higher control load');
  assert.ok(d.traits.sink>c.traits.sink);
  assert.ok(d.traits.castability>c.traits.castability);
  const unknown=app.absoluteLureMatch(clone(null),shallow,'sjoorret');
  assert.equal(unknown.traits.weightG,null);
  // Unknown catalogue mass is reported as a data gap and scored neutrally; it is no
  // longer a lure-specific penalty that reorders the box independent of conditions.
  assert.deepEqual(unknown.lureDataGaps,['weight']);
  assert.deepEqual(a.lureDataGaps,[]);
  assert.equal(unknown.uncertaintyPenalty,a.uncertaintyPenalty);
});

test('REV67 darkness does not make an overweight shallow-water lure win by colour alone',()=>{
  const item=app.lureCatalog.find(x=>x.id==='L023'),profile=rec({depthMeters:.7,wind:1,waveHeight:.1,currentVelocity:0}).idealProfile;
  const darkHeavy={...item,weightG:40,lengthCm:7,color:'sort',photoReview:{...item.photoReview,bodyTone:'dark'}};
  const lightSuitable={...item,weightG:7,lengthCm:7,color:'sølv',photoReview:{...item.photoReview,bodyTone:'light-reflective'}};
  const a=app.absoluteLureMatch(darkHeavy,profile,'sjoorret'),b=app.absoluteLureMatch(lightSuitable,profile,'sjoorret');
  assert.ok(a.components.color>b.components.color);
  assert.ok(b.components.weight>a.components.weight);
  assert.ok(b.score>a.score,'correct working depth/control outweigh colour preference');
});

test('REV67 fishing method reaches casting guidance without inventing a new bottom depth',()=>{
  const boat=rec({fishingMode:'boat',wind:10}),shore=rec({fishingMode:'shore',wind:10});
  assert.equal(boat.idealProfile.fishingMode,'boat');assert.equal(shore.idealProfile.fishingMode,'shore');
  assert.ok(shore.idealProfile.targetCast>boat.idealProfile.targetCast);
  assert.deepEqual(shore.idealProfile.seaPlan.depthBand,boat.idealProfile.seaPlan.depthBand);
  assert.match(shore.idealProfile.presentation,/Fra land/);
});

test('REV67 night surface advice does not exclude every control-oriented alternative at deep moving water',()=>{
  const shallow=rec({depthMeters:1,wind:12,currentVelocity:2.8}).idealProfile;
  const deep=rec({depthMeters:18,wind:12,currentVelocity:2.8}).idealProfile;
  assert.equal(shallow.seaPlan.nearSurface,true);
  assert.equal(deep.seaPlan.depthFlexible,true);
  assert.equal(deep.seaPlan.upperWaterSearch,true);
  assert.ok(reference.rankReferences(deep).some(r=>r.feasible&&r.sink>.55));
  assert.ok(reference.rankReferences(shallow).every(r=>!r.feasible||r.sink<=.49));
  assert.ok(deep.seaPlan.depthBand.maxM<=1.5,'initial night search remains near the surface');
});

test('REV67 displayed score and explanation can be reconstructed from actual factor contributions',()=>{
  const x=rec({});
  for(const row of x.candidates){
    assert.equal(row.scoreBreakdown.reduce((s,r)=>s+r.weight,0),100);
    const raw=Math.round(row.scoreBreakdown.reduce((s,r)=>s+r.contribution,0));
    assert.equal(raw,row.rawMatchScore);
    assert.equal(Math.max(0,raw-row.uncertaintyPenalty),row.matchScore);
    const ranked=[...row.scoreBreakdown].sort((a,b)=>b.contribution-a.contribution||b.weight-a.weight);
    assert.equal(row.matchReasons[0],`${ranked[0].label} ${ranked[0].score}/100`);
    assert.equal(row.scoreBreakdown.find(r=>r.key==='color').weight,12);
    assert.equal(row.scoreBreakdown.find(r=>r.key==='weight').weight,10);
  }
});

test('REV67 deterministic location/species scenarios document intermediate effects, not forced changes',()=>{
  const cases=[['reference',{}],['cold',{seaTemp:2}],['warm',{seaTemp:16}],['very shallow',{depthMeters:.6}],['deep',{depthMeters:18}],['calm',{wind:1}],['windy',{wind:13}],['clear',{waterClarity:{id:'clear',kind:'manual'}}],['stained',{waterClarity:{id:'stained',kind:'manual'}}],['shore',{fishingMode:'shore'}],['day',{now:'2026-07-01T11:00:00Z'}],['nearby same inputs',{lat:59.17,lon:10.90}],['perch',{fishType:'abbor',waterTemp:7.1,seaTemp:null}],['pike',{fishType:'gjedde',waterTemp:7.1,seaTemp:null}]];
  const records=cases.map(([name,input])=>{const r=rec(input),p=r.idealProfile;return {name,winner:r.id,score:r.matchScore,temperature:p.waterTemp,light:p.lightMode,targetDepth:p.targetDepth,targetPause:p.targetPause,targetCast:p.targetCast,targetVibration:p.targetVibration,weightRange:p.seaPlan?.weightRange||null,clarity:p.clarity.id,top3:r.candidates.slice(0,3).map(x=>[x.id,x.matchScore])};});
  for(const row of records)console.log('FISTE_REV67_STRATEGY '+JSON.stringify(row));
  assert.equal(signature(rec({})),signature(rec({})));
  assert.equal(signature(rec({})),signature(rec({lat:59.17,lon:10.90})),'identical night conditions must not acquire location-hash variation');
  assert.notDeepEqual(records.find(x=>x.name==='perch').top3,records.find(x=>x.name==='pike').top3);
});

'use strict';
// Regression: owned-lure choice must follow real conditions (light, water temperature,
// depth, wind, structure) and must not be decided by which catalogue entries happen to
// have a known weight. No randomness or location hashing is used or tested for.
const test=require('node:test'),assert=require('node:assert/strict');
const app=require('../server');

const NIGHT='2026-12-14T20:00:00Z',DAY='2026-12-14T11:00:00Z';
const base={fishType:'sjoorret',goal:'numbers',fishingMode:'boat',now:NIGHT,lat:59.1512,lon:10.8319,cloud:80,wind:6,seaTemp:6,depthMeters:5,waveHeight:.4,currentVelocity:.5,structureLabel:'Bratt marbakke / kant',coastQuality:.7,exposure:.5};
const rec=patch=>app.recommendLure({...base,...patch});
const eligible=app.eligiblePhotographedLures('sjoorret');
const knownMass=eligible.filter(x=>Number.isFinite(x.weightG)&&x.weightG>0).map(x=>x.id);

test('unknown catalogue mass is a neutral data gap, not a lure-specific ranking penalty',()=>{
  const r=rec({});
  const penalties=new Set(r.candidates.map(c=>c.uncertaintyPenalty));
  assert.equal(penalties.size,1,'condition uncertainty is the same for every candidate');
  const profile=r.idealProfile,item=eligible.find(x=>x.id==='L129');
  const known=app.absoluteLureMatch(item,profile,'sjoorret'),unknown=app.absoluteLureMatch({...item,weightG:null},profile,'sjoorret');
  assert.deepEqual(unknown.lureDataGaps,['weight']);
  assert.match(unknown.scoreBreakdown.find(x=>x.key==='weight').label,/ukjent/);
  // A perfectly fitting known mass can lift the score by at most its 10 % share of the
  // distance to 100 - previously the gap was ~6.5 points in every condition.
  assert.ok(Math.abs(known.exactScore-unknown.exactScore)<=1.5,`${known.exactScore} vs ${unknown.exactScore}`);
});

test('the few lures with a known weight are no longer universal winners',()=>{
  const scenarios=[];
  for(const now of [NIGHT,DAY,'2026-12-14T14:45:00Z'])for(const seaTemp of [3,6,10,15])for(const depthMeters of [1,3,8])for(const wind of [2,10])scenarios.push({now,seaTemp,depthMeters,wind,waveHeight:wind/10});
  const winners=scenarios.map(s=>rec(s).id);
  const knownWins=winners.filter(id=>knownMass.includes(id)).length;
  const counts=winners.reduce((m,id)=>(m[id]=(m[id]||0)+1,m),{});
  console.log('FISTE_LURE_VARIATION '+JSON.stringify({scenarios:scenarios.length,knownMass,knownWins,counts}));
  assert.ok(knownWins<scenarios.length*.25,`known-mass lures won ${knownWins}/${scenarios.length}`);
  const top=Math.max(...Object.values(counts));
  assert.ok(top<scenarios.length*.4,`one lure won ${top}/${scenarios.length}`);
});

test('light changes the primary lure: dark silhouette at night, not by day',()=>{
  const night=rec({now:NIGHT}),day=rec({now:DAY});
  assert.notEqual(night.id,day.id);
  const tone=id=>eligible.find(x=>x.id===id).photoReview?.bodyTone;
  assert.equal(night.idealProfile.seaPlan.colorMode,'silhouette');
  assert.notEqual(tone(night.id),'light-reflective');
  assert.notEqual(day.idealProfile.seaPlan.colorMode,'silhouette');
  assert.notEqual(tone(day.id),'dark');
});

test('water temperature changes the primary lure toward a slower presentation when cold',()=>{
  const cold=rec({seaTemp:3}),warm=rec({seaTemp:15});
  assert.notEqual(cold.id,warm.id);
  assert.ok(cold.idealProfile.targetPause>warm.idealProfile.targetPause);
  assert.ok(cold.candidates[0].physicalProfile.typeClass!==warm.candidates[0].physicalProfile.typeClass||cold.idealProfile.targetPause-warm.idealProfile.targetPause>.2);
});

test('daytime targets are continuous in temperature and depth instead of fixed steps',()=>{
  const d=patch=>rec({now:DAY,...patch}).idealProfile;
  assert.notEqual(d({seaTemp:3}).targetPause,d({seaTemp:6}).targetPause,'3 and 6 °C were identical before');
  assert.notEqual(d({seaTemp:10}).targetPause,d({seaTemp:14}).targetPause,'10 and 14 °C were identical before');
  assert.ok(d({seaTemp:3}).targetPause>d({seaTemp:6}).targetPause);
  assert.ok(d({seaTemp:6}).targetPause>d({seaTemp:10}).targetPause);
  assert.ok(d({depthMeters:1}).targetDepth<d({depthMeters:3}).targetDepth,'1 m and 3 m were identical before');
});

test('very shallow water selects a lure that sinks less than in deeper water',()=>{
  const shallow=rec({depthMeters:1}),deeper=rec({depthMeters:8});
  assert.notEqual(shallow.id,deeper.id);
  assert.ok(shallow.candidates[0].physicalProfile.sink<=deeper.candidates[0].physicalProfile.sink);
});

test('zone structure now reaches the habitat score',()=>{
  const item=eligible.find(x=>x.photoReview?.bodyShape==='slender-metal');assert.ok(item);
  const profile=structureLabel=>rec({now:DAY,structureLabel,shorelineShape:/Bukt/.test(structureLabel)?'bukt':''}).idealProfile;
  const edge=app.absoluteLureMatch(item,profile('Bratt marbakke / kant'),'sjoorret'),bay=app.absoluteLureMatch(item,profile('Bukt'),'sjoorret');
  assert.equal(profile('Bukt').habitatClass,'bay');
  assert.ok(edge.components.habitat>bay.components.habitat,'a casting metal suits a drop-off better than a calm bay');
});

test('weak drift current no longer hides the wind in daytime strategy',()=>{
  const calm=rec({now:DAY,wind:1,waveHeight:.1,currentVelocity:.5}),windy=rec({now:DAY,wind:12,waveHeight:1.2,currentVelocity:.5});
  assert.equal(calm.idealProfile.seaPlan.strongCurrent,false);
  assert.equal(calm.idealProfile.seaPlan.rough,false);
  assert.equal(windy.idealProfile.seaPlan.rough,true);
  assert.ok(windy.idealProfile.targetCast>calm.idealProfile.targetCast+.2);
  assert.equal(rec({now:DAY,currentVelocity:1.08}).idealProfile.seaPlan.strongCurrent,true);
});

test('ranking is deterministic and uses unrounded scores before the catalogue id',()=>{
  const a=rec({}),b=rec({});
  assert.deepEqual(a.candidates.map(c=>c.id),b.candidates.map(c=>c.id));
  const ranked=app.rankPhotographedLures(eligible,a.idealProfile,'sjoorret');
  for(let i=1;i<ranked.length;i++)assert.ok(ranked[i-1].exactScore>=ranked[i].exactScore);
});

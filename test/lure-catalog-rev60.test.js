'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),app=require('../server');
const base={fishType:'sjoorret',goal:'numbers',now:'2026-11-30T11:15:00Z',lat:59.2,lon:10.9,wind:5,windDirection:190,cloud:60,precipitation:0,seaTemp:8,depthMeters:5,waveHeight:.4,currentVelocity:.4,localConditions:{shallowBearing:0},structureLabel:'Bratt marbakke / kant'};
test('REV60 every eligible photographed lure is scored before display filtering',()=>{
 const eligible=app.eligiblePhotographedLures('sjoorret');
 assert.equal(eligible.length,119);
 assert.equal(new Set(eligible.map(x=>x.id)).size,119);
 assert.equal(eligible.filter(x=>x.originalWaterClassification?.allowSaltwaterAuto===false).length,70);
 assert.ok(!eligible.some(x=>['L097','L098','L110','L111','L117'].includes(x.id)));
 const rec=app.recommendLure(base);
 const rank=app.rankPhotographedLures(eligible,rec.idealProfile,'sjoorret','numbers');
 assert.equal(rank.length,119);
 assert.deepEqual(rec.rankingAudit,{inventory:129,evaluated:119,notEligible:10,shown:rec.candidates.length,photoReviewed:119});
 assert.equal(rec.id,rank[0].item.id);
 for(const row of rank){
  assert.ok(Number.isFinite(row.score)&&row.score>=0&&row.score<=100);
  assert.equal(row.score,app.absoluteLureMatch(row.item,rec.idealProfile,'sjoorret','numbers').score);
 }
});
test('REV60 a photographed body tone affects night colour fit without inventing weight',()=>{
 const item=app.lureCatalog.find(x=>x.id==='L066');
 const night=app.recommendLure({...base,now:'2026-11-30T21:15:00Z'}).idealProfile;
 const dark={...item,photoReview:{...item.photoReview,bodyTone:'dark'}};
 const light={...item,photoReview:{...item.photoReview,bodyTone:'light-reflective'}};
 assert.ok(app.lurePhysicalProfile(dark).dark>app.lurePhysicalProfile(light).dark);
 assert.ok(app.absoluteLureMatch(dark,night,'sjoorret').components.color>app.absoluteLureMatch(light,night,'sjoorret').components.color);
 assert.equal(app.lurePhysicalProfile(dark).weightG,app.lurePhysicalProfile(item).weightG);
});
test('REV60 broad offline ranking audit across 216 realistic combinations',()=>{
 const eligible=app.eligiblePhotographedLures('sjoorret'),wins=new Map(),shown=new Set(),scores=new Map(),groups={};
 let count=0;
 for(const day of ['2026-01-20T22:00:00Z','2026-07-01T11:00:00Z','2026-10-01T17:00:00Z'])
 for(const depth of [.8,3.5,9,18])
 for(const temp of [3,9,17])
 for(const wind of [1,6,12])
 for(const goal of ['numbers','big']){
  const input={...base,now:day,depthMeters:depth,seaTemp:temp,wind,goal,waveHeight:wind===1?.1:wind===6?.5:1.2,precipitation:wind===12?4:0};
  const rec=app.recommendLure(input),rank=app.rankPhotographedLures(eligible,rec.idealProfile,'sjoorret',goal);
  assert.equal(rank.length,119);assert.equal(rec.rankingAudit.evaluated,119);assert.equal(rank[0].item.id,rec.id);
  assert.ok(rec.candidates.every(x=>eligible.some(y=>y.id===x.id)));
  assert.ok(rec.idealProfile.seaPlan.depthBand.maxM<=depth);
  wins.set(rec.id,(wins.get(rec.id)||0)+1);for(const c of rec.candidates)shown.add(c.id);
  for(const row of rank){const a=scores.get(row.item.id)||[100,0];a[0]=Math.min(a[0],row.score);a[1]=Math.max(a[1],row.score);scores.set(row.item.id,a);}
  const mode=rec.idealProfile.lightMode;groups[mode]=(groups[mode]||0)+1;count++;
 }
 assert.equal(count,216);
 assert.equal(scores.size,119);
 assert.ok([...scores.values()].some(([lo,hi])=>hi>lo));
 console.log('FISTE_REV60_AUDIT '+JSON.stringify({scenarios:count,evaluatedPerScenario:eligible.length,distinctWinners:wins.size,distinctDisplayed:shown.size,formerFreshwaterWinners:[...wins.keys()].filter(id=>eligible.find(x=>x.id===id).originalWaterClassification),winners:Object.fromEntries([...wins].sort((a,b)=>b[1]-a[1])),lightGroups:groups}));
 // Variation is diagnostic, not a requirement to randomly choose more winners.
});

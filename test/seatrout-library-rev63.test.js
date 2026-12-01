'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),app=require('../server'),ref=require('../lib/sea-trout-reference');
const catalog=require('../public/data/user-lures.json');
const base={fishType:'sjoorret',lat:59.2,lon:10.9,goal:'numbers',wind:4,cloud:60,precipitation:0,seaTemp:8,depthMeters:5,structureLabel:'Bratt marbakke / kant',now:'2026-12-01T11:30:00Z'};
test('REV63 84 distinct, documented reference profiles are real rankable choices, not duplicate cards',()=>{
 assert.equal(ref.profiles.length,84);
 assert.equal(new Set(ref.profiles.map(x=>x.id)).size,84);
 assert.equal(new Set(ref.profiles.map(x=>x.family)).size,14);
 assert.equal(new Set(ref.profiles.map(x=>x.colorId)).size,6);
 assert.equal(new Set(ref.profiles.map(x=>ref.illustration(x))).size,84);
 for(const x of ref.profiles){
  assert.ok(ref.sources[x.source]?.url.startsWith('https://'));
  assert.ok(ref.sources[x.colorSource]?.url.startsWith('https://'));
  assert.ok(x.range[0]>0&&x.range[1]>=x.range[0]&&x.method&&x.color);
  assert.ok(x.palette.every(c=>/^#[0-9a-f]{6}$/i.test(c)));
 }
});
test('REV63 inventory excludes exactly the marked newer IDs and never recommends marked legacy files',()=>{
 const excluded=['L022','L080','L081','L082','L083'],ids=app.eligiblePhotographedLures('sjoorret').map(x=>x.id);
 assert.equal(ids.length,119);
 for(const id of excluded){assert.ok(!ids.includes(id));assert.equal(catalog.lures.find(x=>x.id===id).userExcludedSeaTrout,true);}
 for(const id of ['L023','L025','L026','L053','L061','L062','L067','L069','L074','L084','L085','L087','L088','L089','L096','L122','L129'])assert.ok(ids.includes(id),id);
 for(const x of catalog.lures){assert.ok(fs.existsSync(path.join(__dirname,'../public',x.image)));assert.ok(!catalog.photoReconciliation.excludedLegacyFiles.some(id=>x.image.endsWith('/'+id+'.jpg')));}
});
test('REV63 fixed conditions deterministic; 216 scenarios test actual reference and owned diversification',()=>{
 const eligible=app.eligiblePhotographedLures('sjoorret'),byId=new Map(eligible.map(x=>[x.id,x]));
 const ownedWinners=new Map(),refWinners=new Set(),refShown=new Set(),ownedShown=new Set(),families=new Set(),colours=new Set();let count=0,diverse=0,minAlternatives=9;
 for(const now of ['2026-01-20T22:00:00Z','2026-07-01T11:00:00Z','2026-10-01T17:00:00Z'])
 for(const depthMeters of [.8,3.5,9,18])
 for(const seaTemp of [3,9,17])
 for(const wind of [1,6,12])
 for(const goal of ['numbers','big']){
  const input={...base,now,depthMeters,seaTemp,wind,goal,cloud:wind===1?10:90,precipitation:wind===12?4:0,waveHeight:wind===1?.1:wind===6?.5:1.2};
  const rec=app.recommendLure(input),p=rec.idealProfile,guide=app.buildZoneBiteGuide({zone:{lure:rec},fishType:'sjoorret'}),rank=ref.rankReferences(p),own=app.rankPhotographedLures(eligible,p,'sjoorret',goal);
  assert.equal(rank.length,84);assert.equal(guide.referenceAudit.evaluated,84);assert.equal(rec.rankingAudit.evaluated,119);
  assert.equal(guide.references[0].profileId,rank.find(x=>x.feasible).id);
  assert.equal(rec.id,own[0].item.id);
  assert.equal(new Set(guide.references.map(x=>x.profileId)).size,guide.references.length);
  assert.ok(guide.references.every(x=>x.referenceOnly&&x.image.startsWith('data:image/svg+xml,')&&x.color&&x.size&&x.sourceUrl&&rank.find(y=>y.id===x.profileId).feasible));
  const shown=[rec,...rec.alternatives],groups=shown.map(x=>byId.get(x.id).visualGroup||x.id);
  assert.equal(new Set(groups).size,groups.length);
  assert.equal(shown.length,10,'REV64 must return ten distinct owned photos');
  assert.deepEqual(rec.candidates.map(x=>x.rank),[1,2,3,4,5,6,7,8,9,10]);
  assert.deepEqual(rec.candidates.map(x=>x.id),shown.map(x=>x.id));
  assert.ok(shown.every((row,i)=>i===0||shown[i-1].matchScore>=row.matchScore),'rank must be descending absolute match');
  for(const row of shown){assert.ok(byId.has(row.id));assert.equal(row.matchScore,own.find(x=>x.item.id===row.id).score);ownedShown.add(row.id);}
  const shapes=new Set(shown.map(x=>byId.get(x.id).photoReview?.bodyShape));
  if(shapes.size>=3)diverse++;
  minAlternatives=Math.min(minAlternatives,rec.alternatives.length);
  ownedWinners.set(rec.id,(ownedWinners.get(rec.id)||0)+1);
  refWinners.add(guide.references[0].profileId);
  for(const x of guide.references){refShown.add(x.profileId);families.add(x.family);colours.add(x.colorMode);}
  count++;
 }
 assert.equal(count,216);assert.ok(ownedWinners.size>=10);assert.ok(refWinners.size>=6);assert.ok(refShown.size>=25);assert.ok(families.size>=8);assert.ok(colours.size>=4);assert.ok(diverse>=180);
 const repeat=app.recommendLure(base),again=app.recommendLure(base);
 assert.deepEqual(repeat,again);
 console.log('FISTE_REV63_AUDIT '+JSON.stringify({scenarios:count,ownedWinners:ownedWinners.size,ownedDisplayed:ownedShown.size,referenceWinners:refWinners.size,referenceDisplayed:refShown.size,referenceFamilies:families.size,referenceColours:colours.size,threeOrMoreOwnedShapes:diverse,minAlternatives,ownedCounts:Object.fromEntries(ownedWinners)}));
});
test('REV63 null weather, depth and temperature preserve uncertainty; references still have safe shallow profiles',()=>{
 const rec=app.recommendLure({...base,wind:null,cloud:null,depthMeters:null,seaTemp:null,precipitation:null});
 const g=app.buildZoneBiteGuide({zone:{lure:rec},fishType:'sjoorret'}),p=rec.idealProfile;
 assert.equal(p.waterTemp,null);assert.equal(p.inputSummary.depthMeters,null);assert.equal(p.inputSummary.wind,null);assert.equal(p.seaPlan.weatherObserved,false);
 assert.ok(g.references.every(x=>ref.profiles.find(y=>y.id===x.profileId).sink<=.49));
});


test('REV64 ten-slot ranking responds deterministically to local condition inputs, not random rotation',()=>{
 const input={...base,now:'2026-07-01T11:00:00Z',depthMeters:4,seaTemp:11,wind:2,cloud:10,precipitation:0,waveHeight:.1,structureLabel:'Grunne / undervannsrygg'};
 const baseline=app.recommendLure(input),signature=r=>r.candidates.map(c=>c.id+':'+c.matchScore).join(',');
 const rain=app.recommendLure({...input,precipitation:5});
 assert.equal(baseline.idealProfile.clarity.id,'clear');assert.equal(rain.idealProfile.clarity.id,'stained');
 for(const variant of [
  rain,
  app.recommendLure({...input,wind:12}),
  app.recommendLure({...input,seaTemp:3}),
  app.recommendLure({...input,now:'2026-07-01T23:00:00Z'}),
  app.recommendLure({...input,depthMeters:15,structureLabel:'Bratt marbakke / kant',lat:59.1,lon:10.8})
 ]){
  assert.equal(variant.candidates.length,10);
  assert.notEqual(signature(variant),signature(baseline));
  assert.ok(variant.candidates.every(c=>c.ownedPhoto&&c.matchReasons.length&&c.image));
 }
 assert.equal(signature(app.recommendLure(input)),signature(baseline));
});

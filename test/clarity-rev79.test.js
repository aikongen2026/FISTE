const test=require('node:test'),assert=require('node:assert/strict');
const app=require('../server');
const rec=p=>app.recommendLure({fishType:'sjoorret',now:'2026-12-14T11:00:00Z',lat:59.15,lon:10.83,cloud:60,wind:6,seaTemp:8,depthMeters:5,waveHeight:.2,precipitation:0,structureLabel:'Grunt / tang',coastQuality:.6,...p});
test('bølger på grunt saltvann gir antatt redusert sikt, rolig hav gir ikke det',()=>{
  assert.equal(rec({}).idealProfile.clarity.id,'normal');
  assert.equal(rec({waveHeight:.9,depthMeters:4}).idealProfile.clarity.id,'stained');
  assert.equal(rec({waveHeight:.9,depthMeters:12}).idealProfile.clarity.id,'normal');
});
test('målt/oppgitt sikt går foran bølgeestimatet',()=>{
  assert.equal(rec({waveHeight:1.2,depthMeters:3,waterClarity:{id:'clear',kind:'manual'}}).idealProfile.clarity.id,'clear');
});
test('redusert sikt gir mer vibrasjon og tydeligere agn enn klart vann',()=>{
  const calm=rec({}).idealProfile,rough=rec({waveHeight:.9,depthMeters:4}).idealProfile;
  assert.ok(rough.targetVibration>calm.targetVibration);
});
test('skydekke virker glidende på fargevalget',()=>{
  const sc=c=>app.recommendLure({fishType:'sjoorret',now:'2026-12-14T11:00:00Z',lat:59.15,lon:10.83,cloud:c,wind:3,seaTemp:10,depthMeters:5,waveHeight:.2,structureLabel:'Grunt / tang',coastQuality:.6}).candidates.slice(0,5).map(x=>x.id).join();
  assert.ok(new Set([sc(0),sc(50),sc(100)]).size>=2);
});

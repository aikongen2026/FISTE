'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {gridPlan,analyseCells}=require('../lib/marine-structure');
const app=require('../server');
const angle=(a,b)=>Math.abs(((a-b+540)%360)-180);
function surface(deeperBearing,slope=.025){
 const p={rows:5,cols:5,dx:60,dy:80,spacingM:80},rad=deeperBearing*Math.PI/180,cells=[];
 for(let row=0;row<5;row++)for(let col=0;col<5;col++)cells.push({row,col,lat:59.15-row*.00072,lon:10.83+col*.00105,isSea:true,isLand:false,depth:8+((col-2)*p.dx*Math.sin(rad)-(row-2)*p.dy*Math.cos(rad))*slope});
 return {p,cells};
}
test('REV67 local depth gradient uses east/north metres and continuous compass bearings',()=>{
 for(const direction of [0,37,90,143,180,270,359]){
  const {p,cells}=surface(direction);const center=analyseCells(p,cells).find(c=>c.row===2&&c.col===2);
  assert.ok(angle(center.structure.edgeBearing,direction)<1e-7,JSON.stringify({direction,structure:center.structure}));
  assert.ok(angle(center.structure.shallowBearing,(direction+180)%360)<1e-7);
  assert.equal(center.structure.gradient.sampleCount,8);assert.equal(center.structure.gradient.fit,1);
 }
});
test('REV67 flat and symmetric seabed cannot invent a north direction',()=>{
 for(const ridge of [false,true]){
  const {p,cells}=surface(0,0);if(ridge)for(const c of cells)c.depth=c.row===2&&c.col===2?3:9;
  const center=analyseCells(p,cells).find(c=>c.row===2&&c.col===2);
  assert.equal(center.structure.edgeBearing,null);assert.equal(center.structure.shallowBearing,null);
 }
 const {p,cells}=surface(180);const center=analyseCells(p,cells).find(c=>c.row===2&&c.col===2);
 assert.equal(center.structure.shallowBearing,0,'real north stays zero');
});
test('REV67 grid stays in geographic bounds and sampling is independent of source resolution',()=>{
 const bounds={west:10.82,south:59.14,east:10.84,north:59.16};const p=gridPlan(bounds);
 assert.ok(p.points.length<=169);assert.ok(p.dx>0&&p.dy>0);
 assert.ok(p.points.every(q=>q.lat>=bounds.south&&q.lat<=bounds.north&&q.lon>=bounds.west&&q.lon<=bounds.east));
 assert.ok(p.points[0].lat>p.points.at(-1).lat);assert.ok(p.points[0].lon<p.points.at(-1).lon);
});
test('REV67 missing depth-profile direction is rejected before any external request',async t=>{
 for(const direction of [null,undefined,'',NaN])await assert.rejects(app.depthProfileAtPoint(59.15,10.83,direction),/kystnormal/);
 const server=app.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
 const url='http://127.0.0.1:'+server.address().port+'/api/depth-profile?lat=59.15&lon=10.83';
 for(const suffix of ['', '&coastNormal=', '&coastNormal=null']){const r=await fetch(url+suffix);assert.equal(r.status,400);assert.match((await r.json()).error,/kystnormal/);}
});
test('REV67 zone refinement queries each close point separately with bounded concurrency',async()=>{
 const zones=Array.from({length:12},(_,i)=>({marker:{lat:59.151,lon:10.827+i*.0004}}));
 let active=0,peak=0,calls=0;const requested=[];
 const at=await app.marineForZones(zones,null,async()=>null,async(_base,point)=>{
  calls++;active++;peak=Math.max(peak,active);requested.push(point.lon);
  await new Promise(r=>setTimeout(r,3));active--;
  return {available:true,seaTemp:point.lon<10.83?7.843:7.196,point};
 });
 assert.equal(calls,12);assert.equal(new Set(requested).size,12);assert.ok(peak<=4);
 assert.equal(at(zones[0]).seaTemp,7.843);assert.equal(at(zones.at(-1)).seaTemp,7.196);
});
test('REV67 hotfix: slow per-point marine refinement is bounded by a total budget',async()=>{
 const zones=Array.from({length:12},(_,i)=>({marker:{lat:59.151,lon:10.827+i*.0004}}));
 let calls=0;const started=Date.now();
 const at=await app.marineForZones(zones,null,async()=>null,async(_base,point)=>{calls++;await new Promise(r=>setTimeout(r,point.lon<10.828?5:2000));return {available:true,seaTemp:8,point};},{budgetMs:150});
 const elapsed=Date.now()-started;
 assert.ok(elapsed<1000,`marineForZones waited ${elapsed} ms`);
 assert.ok(calls<12,'no new point requests start after the budget');
 assert.equal(at(zones[0]).seaTemp,8);
 assert.equal(at(zones.at(-1)),null,'unrefined point falls back to regional data (none here) instead of waiting');
});
test('REV67 hotfix: a failed Kartverket grid lookup is not retried on every request',async()=>{
 const bounds={west:10.701,south:59.281,east:10.741,north:59.301};let calls=0,t=1e12;
 const fetchBatch=async()=>{calls++;throw Error('timeout');};
 await assert.rejects(app.marineSearchCells(bounds,{fetchBatch,now:()=>t}),/timeout|For få/);
 const first=calls;assert.ok(first>0);
 await assert.rejects(app.marineSearchCells(bounds,{fetchBatch,now:()=>t+60000}));
 assert.equal(calls,first,'second request within 10 min uses the remembered failure');
 await assert.rejects(app.marineSearchCells(bounds,{fetchBatch,now:()=>t+11*60000}));
 assert.ok(calls>first,'retries after the failure window');
});

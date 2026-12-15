'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(require('node:path').join(__dirname,'../public/app.js'),'utf8');
const relief=require('../lib/relief-layers');
function fn(name){const start=src.indexOf('function '+name+'(');assert.ok(start>=0,name);const end=src.indexOf('\n}',start);return src.slice(start,end+2);}
const c=vm.createContext({bathyClamp:(x,a,b)=>Math.max(a,Math.min(b,x)),bathyMix:(a,b,t)=>Math.round(a+(b-a)*Math.max(0,Math.min(1,t)))});
for(const n of ['bathySeaColor','bathyVertexSlopeDeg','bathyDepthModeColor','bathyOverlayColor','bathyClipTriangle'])vm.runInContext(fn(n),c);
test('REV62 depth, relief and unavailable current render distinctly without external data',()=>{
 const t={sea:true,v:[{row:1,col:1}],depth:3,shade:.9},scene={grid:{width:3,height:3}};
 const base=c.bathySeaColor(3,20,.9);
 const values=['none','relief','current'].map(mode=>c.bathyOverlayColor({...scene,mode},t,base));
 assert.equal(new Set(values).size,3);assert.equal(values[0],base);
 assert.notEqual(c.bathySeaColor(1,20),c.bathySeaColor(3,20));
 assert.equal(c.bathySeaColor(3,20),c.bathySeaColor(3,100));
 assert.notEqual(c.bathyOverlayColor({...scene,mode:'relief'},{...t,shade:.5},base),values[1]);
});
test('REV62 current layer uses only provider colours for covered pixels',()=>{
 const p=new Uint8ClampedArray(128*128*4),i=(64*128+64)*4;p.set([200,50,30,255],i);
 const scene={mode:'current',grid:{width:3,height:3},overlay:{kind:'current',pixels:p}};
 const t={sea:true,v:[{row:1,col:1}],depth:3,shade:1};
 assert.equal(c.bathyOverlayColor(scene,t,'rgb(0,0,0)'),'rgb(200,50,30)');
 assert.equal(c.bathyOverlayColor(scene,{...t,v:[{row:0,col:0}]},'rgb(0,0,0)'),'rgb(66,79,83)');
});
test('REV62 zero shoreline separates land and sea and preserves original samples',()=>{
 const a={x:0,y:0,z:2,depth:null,sea:false,row:0,col:0},b={x:10,y:0,z:-2,depth:2,sea:true,row:0,col:1},d={x:0,y:10,z:-8,depth:8,sea:true,row:1,col:0};
 const tri=[a,b,d],original=JSON.stringify(tri),water=c.bathyClipTriangle(tri,true),land=c.bathyClipTriangle(tri,false);
 assert.equal(water.length,2);assert.equal(land.length,1);assert.equal(JSON.stringify(tri),original);
 assert.ok(water.flat().every(v=>v.sea&&v.depth>=0&&v.z<=0));assert.ok(land.flat().every(v=>!v.sea&&v.depth===null&&v.z>=0));
 const area=ts=>ts.reduce((n,[a,b,c])=>n+Math.abs((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x))/2,0);
 assert.ok(Math.abs(area(water)+area(land)-50)<1e-8);
 assert.equal(c.bathyClipTriangle([a,b,null],true).length,0);
});
test('REV62 current uses exact HI dataset identifier and fixed host',()=>{
 const id='marinegrunnkart_oseanografi:Norfjords_160_surf_wspd_mean_UTM33';
 assert.equal(relief.CURRENT_LAYER.name,id);
 const u=new URL(relief.mapURL('current',id,{west:10.8,south:59.1,east:10.81,north:59.11}));
 assert.equal(u.hostname,'kart.hi.no');assert.equal(u.searchParams.get('layers'),id);
});

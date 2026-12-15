const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const m=require('../lib/relief-layers');
const root=path.join(__dirname,'..');
const xml=(name,title)=>'<Layer><Name>'+name+'</Name><Title>'+title+'</Title></Layer>';
test('WMS accepts identified leaf layers only',()=>{
 assert.equal(m.selectLayer(xml('shade50','Skyggerelieff 50 m'),'relief').name,'shade50');
 assert.equal(m.selectLayer(xml('other','Other'),'relief'),null);
 assert.equal(m.selectLayer(xml('mean_surface','Gjennomsnittlig overflatestrøm'),'current').name,'mean_surface');
 assert.equal(m.selectLayer(xml('max_surface','Maks overflatestrøm'),'current'),null);
 assert.equal(m.selectLayer(xml('mean_surface','Mean surface current')+xml('mean_surface2','Mean surface current'),'current'),null);
});
test('WMS bbox and fixed upstream URL',()=>{
 const u=new URL(m.mapURL('relief','shade50',{west:10.8,south:59.2,east:10.9,north:59.3}));
 assert.equal(u.hostname,'wms.geonorge.no');assert.equal(u.searchParams.get('bbox'),'10.8,59.2,10.9,59.3');
 assert.throws(()=>m.mapURL('relief','../bad',{west:10.8,south:59.2,east:10.9,north:59.3}));
 assert.throws(()=>m.mapURL('relief','x',{west:10,south:59,east:12,north:60}));
});
test('transparent and flat empty rasters cannot advertise coverage',()=>{
 const data=new Uint8Array(128*128*4),png={width:128,height:128,data};
 assert.equal(m.rasterHasCoverage(png),false);data.fill(255);assert.equal(m.rasterHasCoverage(png),false);
 data[0]=42;assert.equal(m.rasterHasCoverage(png),true);
});
test('both client 3D views use ground normals and identical overlay mapping',()=>{
 const app=fs.readFileSync(path.join(root,'public/app.js'),'utf8');
 const start=app.indexOf('function bathyTriangleShade('),end=app.indexOf('\nfunction bathyOverlayColor(',start);
 const shade=vm.runInNewContext('('+app.slice(start,end)+')',{bathyClamp:(x,a,b)=>Math.max(a,Math.min(b,x))});
 const flat=[{x:0,y:0,z:0},{x:10,y:0,z:0},{x:0,y:10,z:0}],slope=[flat[0],{x:10,y:0,z:10},flat[2]];
 assert.equal(shade(flat),m.triangleShade(flat));
 assert.equal(shade(slope,2),m.triangleShade(slope,2));
 assert.equal(shade(slope,2),shade([...slope].reverse(),2));
 assert.notEqual(shade(flat),shade(slope,2));
 assert.equal((app.match(/bathyPaintSurface\(ctx,scene,w,h,(?:nativeThreeDView|bathyView)\)/g)||[]).length,2);
});
test('overlay HTTP endpoint rejects invalid kind before network access',async t=>{
 const server=require('../server').createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
 const url='http://127.0.0.1:'+server.address().port+'/api/bathymetry-overlay?bbox=10.8,59.2,10.9,59.3&zoom=13&kind=bad';
 assert.equal((await fetch(url)).status,400);
});

test('REV57 both views paint depth contours, depth scale and no contrasting mesh edges',()=>{
 const app=fs.readFileSync(path.join(root,'public/app.js'),'utf8');
 for(const fn of ['bathyPaintContours','bathyPaintScale'])for(const view of ['nativeThreeDView','bathyView'])assert.ok(app.includes(fn+'(ctx,scene,w,h,'+view+')'));
 assert.ok(app.includes('ctx.strokeStyle=fill;'));assert.ok(app.includes('bathySurfaceNormals(vertices,verticalExaggeration)'));
});

test('REV58 radius bounds retain base and fit sampling budget',()=>{
 const app=fs.readFileSync(path.join(root,'public/app.js'),'utf8');
 const start=app.indexOf('function focusedBathyBounds('),end=app.indexOf('\nfunction bathyBounds(',start);
 const bounds=vm.runInNewContext('('+app.slice(start,end)+')');
 const base={lat:59.15,lon:10.9};
 for(const radius of [250,500,1000,2000]){
   const b=bounds(base,radius);
   assert.ok(b.west<base.lon&&b.east>base.lon&&b.south<base.lat&&b.north>base.lat);
   const plan=require('../server').bathymetryGridPlan({...b,zoom:16,quality:'standard'});
   assert.ok(plan.totalPoints<=2400);
   if(radius===500)assert.ok(plan.spacingM<=30, 'spacing: '+plan.spacingM);
 }
 assert.equal(bounds(null,500),null);
 assert.equal(bounds(base,0),null);
});

test('NGU bunntype (REV70): fast kilde og fast lagnavn, gyldig GetMap-URL',()=>{
 assert.equal(m.SOURCES.bottom.endpoint,'https://geo.ngu.no/mapserver/MarinBunnsedimenterWMS2');
 assert.equal(m.BOTTOM_LAYER.name,'Kornstorrelse_Det');
 const u=new URL(m.mapURL('bottom',m.BOTTOM_LAYER.name,{west:10.98,south:59,east:11.06,north:59.05}));
 assert.equal(u.hostname,'geo.ngu.no');assert.equal(u.searchParams.get('layers'),'Kornstorrelse_Det');assert.equal(u.searchParams.get('width'),'128');
});

test('REV71: estimert bunntype fra helning og dybde',()=>{
 const app=fs.readFileSync(path.join(root,'public/app.js'),'utf8');
 const start=app.indexOf('function bathyBottomEstimate'),end=app.indexOf('function bathyTriangleShade(');
 assert.ok(start>0&&end>start);
 const est=vm.runInNewContext('('+app.slice(start,end).trim().replace(/;\s*$/,'')+')',{});
 const mk=(fn,W=9,H=9)=>{const elevations=Array.from({length:H},(_,r)=>Array.from({length:W},(_,c)=>fn(r,c)));return {grid:{width:W,height:H,elevations},widthM:(W-1)*10,heightM:(H-1)*10};};
 const flatDeep=mk(()=>-30),steep=mk((r,c)=>-5-c*8),gentle=mk((r,c)=>-6-c*1.2);
 const v={row:4,col:4};
 assert.deepEqual(Array.from(est(flatDeep,v)),[112,176,196],'flat og dypt = slam');
 assert.deepEqual(Array.from(est(steep,v)),[176,130,130],'bratt = fjell/blokk');
 assert.deepEqual(Array.from(est(gentle,v)),[205,196,120],'slak skråning = sand');
});

test('REV72: relax glatter bare interpolerte sjøceller og holder grunner innen ±1,5 m',()=>{
 const app=fs.readFileSync(path.join(root,'public/app.js'),'utf8');
 const start=app.indexOf('function bathyRelaxInterpolated'),end=app.indexOf('// REV71: NGUs sedimentkart');
 assert.ok(start>0&&end>start);
 const relax=vm.runInNewContext('('+app.slice(start,end).trim()+')',{});
 // trapp: venstre halvdel -5 m, høyre -10 m. Kolonne 0 og 9 er målt (fast).
 const W=10,H=5,el=Array.from({length:H},()=>Array.from({length:W},(_,c)=>c<5?-5:-10)),dp=el.map(r=>r.map(z=>-z));
 const out=relax(el,dp,(r,c)=>c>0&&c<W-1);
 const row=Array.from(out.elevations[2]);
 assert.equal(row[0],-5);assert.equal(row[9],-10,'målte celler ligger fast');
 assert.ok(row[4]<-5&&row[4]>=-6.5,'trappekant blir skråning, maks 1,5 m');
 assert.ok(row[5]>-10&&row[5]<=-8.5);
 assert.ok(row.every(z=>z<0),'sjø forblir sjø');
 assert.equal(out.maxDepth>=10,true);
 assert.equal(el[2][4],-5,'inndata muteres ikke');
});

test('REV76: helningstint og blek farge for interpolerte celler, målte celler urørt',()=>{
 const app=fs.readFileSync(path.join(root,'public/app.js'),'utf8');
 const get=n=>{const a=app.indexOf('function '+n+'(');return app.slice(a,app.indexOf('\n}',a)+2);};
 const ctx=vm.createContext({bathyClamp:(x,a,b)=>Math.max(a,Math.min(b,x))});
 vm.runInContext(get('bathyVertexSlopeDeg')+get('bathyDepthModeColor'),ctx);
 const flat=Array.from({length:5},()=>Array(5).fill(-10)),steep=Array.from({length:5},(_,r)=>Array.from({length:5},(_,c)=>-5-c*10));
 const mk=el=>({grid:{width:5,height:5,elevations:el},widthM:40,heightM:40});
 const base='rgb(40,120,200)',v={row:2,col:2};
 assert.equal(ctx.bathyDepthModeColor(mk(flat),v,base),base,'flat og målt = uendret');
 assert.notEqual(ctx.bathyDepthModeColor(mk(steep),v,base),base,'bratt kant får varm tone');
 const pale=ctx.bathyDepthModeColor(mk(flat),{...v,interp:true},base);
 assert.notEqual(pale,base);
 const [r1,g1,b1]=pale.match(/\d+/g).map(Number);assert.ok(r1>40&&g1>120,'beregnet flate er blekere');
});

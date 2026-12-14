'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const app=require('../server');const shore=require('../lib/shore-access');
test('Overpass XML/HTML error pages and runtime remarks are treated as source failures',()=>{
 assert.throws(()=>app.parseOverpassJson('<?xml version="1.0" encoding="UTF-8"?><osm><remark>runtime error</remark></osm>'),/feilside/);
 assert.throws(()=>app.parseOverpassJson('<html><body>502 Bad Gateway</body></html>'),/feilside/);
 assert.throws(()=>app.parseOverpassJson('{"elements":[],"remark":"runtime error: Query timed out"}'),/tidsavbrudd/);
 assert.throws(()=>app.parseOverpassJson('{"elements":['),/ufullstendige/);
 assert.deepEqual(app.parseOverpassJson('{"elements":[]}').elements,[]);
});
test('water-mask shore fallback gives castable points within 60 m when Kartverket and Overpass are down',async()=>{
 // Synthetic coast: land west of lon 10.9100, water east of it (Hvaler area, outside protected zones check not assumed).
 const coastLon=10.9100;const checkWater=async(lat,lon)=>lon>coastLon;
 const bounds={west:10.9060,south:59.1530,east:10.9140,north:59.1565};
 const points=await app.maskShoreCandidates(bounds,{checkWater,zoom:15});
 assert.ok(points.length>0,'expected shore candidates from the water mask');
 for(const p of points){
  assert.ok(p.lon>coastLon,'point is on water');
  assert.ok(p.shore.origin.lon<=coastLon,'cast origin is on land');
  assert.ok(shore.validShore(p));assert.ok(p.shore.distanceM<=shore.MAX_CAST_M&&p.shore.distanceM<=51);
  assert.equal(p.shore.method,'water-mask');
  assert.match(shore.landCast(p).basis,/vannmaske/);
 }
 const confirmed=[];for(const p of points)if(await app.shorePointConfirmed(p,{zoom:15,checkWater}))confirmed.push(p);
 assert.ok(confirmed.length>0,'at least one candidate passes the full corridor water check');
});
test('water-mask fallback returns nothing over open water or land only',async()=>{
 const bounds={west:10.9060,south:59.1530,east:10.9140,north:59.1565};
 assert.equal((await app.maskShoreCandidates(bounds,{checkWater:async()=>true})).length,0);
 assert.equal((await app.maskShoreCandidates(bounds,{checkWater:async()=>false})).length,0);
});

'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const app=require('../server');
const qs='bbox=10.70012,59.28004,10.84,59.34&zoom=13&limit=10&fish=sjoorret&goal=numbers&fishingMode=boat&baseLat=59.30661&baseLon=10.76512';
test('zone response key ignores sub-100 m bbox jitter but keeps every analysis parameter',()=>{
 const k=s=>app.zoneResponseKey(new URLSearchParams(s));
 assert.equal(k(qs),k(qs.replace('10.70012','10.70031')));
 assert.notEqual(k(qs),k(qs.replace('fishingMode=boat','fishingMode=shore')));
 assert.notEqual(k(qs),k(qs.replace('fish=sjoorret','fish=sei')));
 assert.notEqual(k(qs),k(qs+'&radiusM=250'));
 assert.notEqual(k(qs),k(qs.replace('goal=numbers','goal=big')));
});
test('a recent identical zone analysis is served from the response cache',async t=>{
 const server=app.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
 const body=JSON.stringify({zones:[{id:'z1',score:80}],stats:{fishingMode:'boat'}});
 app.zoneResponses.set(app.zoneResponseKey(new URLSearchParams(qs)),body,60000);
 const started=Date.now();
 const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/zones?'+qs.replace('10.70012','10.70031'));
 assert.equal(r.status,200);assert.equal(r.headers.get('x-fiste-cache'),'hit');
 assert.equal((await r.json()).zones[0].id,'z1');assert.ok(Date.now()-started<500);
});

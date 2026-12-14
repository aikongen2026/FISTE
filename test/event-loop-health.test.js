'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const app=require('../server');
test('health check answers quickly while a long analysis is busy with cache hits',async t=>{
 const server=app.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
 const url='http://127.0.0.1:'+server.address().port+'/api/health';
 await fetch(url).then(r=>r.json());
 await app.cached('loop-test-key',60000,async()=>1);
 let running=true;
 // Simulates the zone analysis: a long chain of awaited cache hits plus some CPU work.
 const busy=(async()=>{const end=Date.now()+2500;let x=0;while(Date.now()<end){await app.cached('loop-test-key',60000,async()=>1);for(let i=0;i<2000;i++)x+=Math.sqrt(i);}running=false;return x;})();
 await new Promise(r=>setTimeout(r,200));
 const started=Date.now();const response=await fetch(url);const elapsed=Date.now()-started;
 assert.equal(response.status,200);assert.ok(running,'health answered while the analysis was still running');
 assert.ok(elapsed<1000,`health took ${elapsed} ms during analysis`);
 await busy;
});

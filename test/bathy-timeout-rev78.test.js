const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('fs'),path=require('path');
const app=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
const srv=fs.readFileSync(path.join(__dirname,'../server.js'),'utf8');
test('3D-henting prøver på nytt ved tidsavbrudd før feilmelding',()=>{
  const m=app.match(/async function fetchBathymetryGrid[\s\S]*?const grid=await response\.json/);
  assert.ok(m);
  assert.match(m[0],/for\(let attempt=0;attempt<2;attempt\+\+\)/);
  assert.match(m[0],/if\(attempt===0\)continue/);
});
test('serverens rutenetthenting har begrenset worst-case-tid',()=>{
  assert.match(srv,/kartverketPointBatch\(batches\[index\],\{attempts:2,timeoutMs:9000\}\)/);
});
test('info-ark kan dras og begrenses til kartområdet; toppbaren er fast',()=>{
  assert.match(app,/handle\.addEventListener\('pointermove'/);
  assert.match(app,/Math\.min\(drag\.max/);
  const css=fs.readFileSync(path.join(__dirname,'../public/style.css'),'utf8');
  assert.match(css,/\.app header\{[^}]*position:sticky/);
  assert.match(css,/#results\{max-height:calc\(100% - \.4rem\)\}/);
});

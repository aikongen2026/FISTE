const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('fs'),path=require('path');
const src=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
const m=src.match(/function serverLooksAsleep[^\n]*/);assert.ok(m);
const serverLooksAsleep=new Function(m[0]+';return serverLooksAsleep;')();
test('enkeltfeil og to feil på rad viser ikke «Serveren starter»',()=>{
  assert.equal(serverLooksAsleep(0),false);assert.equal(serverLooksAsleep(1),false);assert.equal(serverLooksAsleep(2),false);
});
test('tre sammenhengende feil viser banneret',()=>{assert.equal(serverLooksAsleep(3),true);assert.equal(serverLooksAsleep(5),true);});
test('proben nullstiller teller ved vellykket svar og bruker 8 s tidsgrense',()=>{
  assert.match(src,/healthFailures=awake\?0:healthFailures\+1/);
  assert.match(src,/AbortSignal\.timeout\(8000\)/);
  assert.ok(!/AbortSignal\.timeout\(3500\)/.test(src));
});

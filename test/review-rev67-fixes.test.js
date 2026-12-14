'use strict';
// Regressions from the REV67 code review: legal hard filter coverage,
// parallel water-mask lookups and fresh regulation data in the service worker.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PNG}=require('pngjs');
const app=require('../server');
const restrictions=require('../public/data/fishing-restrictions-2024.json');

test('every loaded regulation zone is hard-filtered, also when its line is not drawn',()=>{
  const hidden=restrictions.zones.filter(zone=>!zone.renderBoundary);
  assert.ok(hidden.length>=1,'fixture expects at least one undrawn zone (Langekilsbekken)');
  for(const zone of restrictions.zones){
    const [a,b]=zone.outerBoundary;
    const mid={lat:(a.lat+b.lat)/2,lon:(a.lon+b.lon)/2};
    assert.equal(app.isNearOfficialNoFishingZone(mid.lat,mid.lon),true,zone.name);
    const legal=app.legalStatusForPoint(mid.lat,mid.lon);
    assert.equal(legal.blocked,true,zone.name);
  }
  // A point far from every zone stays unblocked.
  assert.equal(app.isNearOfficialNoFishingZone(59.9,10.7),false);
  assert.equal(app.legalStatusForPoint(59.9,10.7).blocked,false);
});

function waterTile(){
  const png=new PNG({width:256,height:256});
  for(let i=0;i<png.data.length;i+=4){png.data[i]=170;png.data[i+1]=211;png.data[i+2]=223;png.data[i+3]=255;}
  return PNG.sync.write(png);
}

test('coast and polygon water checks fetch cold tiles in parallel, with unchanged result',async()=>{
  const realFetch=globalThis.fetch,body=waterTile();
  let active=0,peak=0,calls=0;
  globalThis.fetch=async url=>{
    assert.match(String(url),/tile\.openstreetmap\.org/);
    calls++;active++;peak=Math.max(peak,active);
    await new Promise(r=>setTimeout(r,40));
    active--;
    return new Response(body,{status:200,headers:{'Content-Type':'image/png'}});
  };
  try{
    // Just inside a z15 tile corner: the eight neighbour probes span four cold tiles.
    const lat=64.66151739623562-.0001,lon=5.6689453125+.0001;
    const started=performance.now();
    const coast=await app.nearCoastInfo(lat,lon,1,1,15);
    const elapsed=performance.now()-started;
    assert.equal(coast,null,'all water around the point: no coast');
    assert.ok(calls>=2,'expected several tile lookups');
    assert.ok(peak>=2,'tile lookups after the centre check should overlap');
    assert.ok(elapsed<calls*40,'lookups should not run one by one ('+Math.round(elapsed)+' ms for '+calls+' tiles)');
    const poly=Array.from({length:20},(_,i)=>[62.3+i*.02,6.1+i*.03]);
    peak=0;
    assert.equal(await app.polygonMostlyWater(poly,15),true);
    assert.ok(peak>=2,'polygon samples should overlap');
  }finally{globalThis.fetch=realFetch;}
});

test('service worker fetches regulation and catalogue data network-first',()=>{
  const sw=fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8');
  assert.match(sw,/networkFirst=[^;]*u\.pathname\.startsWith\('\/data\/'\)/);
});

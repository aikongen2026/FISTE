'use strict';
// Explicit live acceptance check, separate from deterministic CI fixtures.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const app=require('../server');
const args=process.argv.slice(2);
const baseArgument=args.find(a=>a.startsWith('--base='));
const outputArgument=args.find(a=>a.startsWith('--output='));
const includeZones=args.includes('--zones');
(async()=>{
 let server=null;
 let base=baseArgument?.slice(7);
 if(base){const u=new URL(base);assert.ok(['http:','https:'].includes(u.protocol)&&!u.username&&!u.password,'Use an app origin without credentials');base=u.origin;}
 else{server=app.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;}
 const report={checkedAt:new Date().toISOString(),target:base,sourceMode:'Live external providers; no fixtures',checks:[]};
 async function get(path){const start=performance.now(),r=await fetch(base+path,{signal:AbortSignal.timeout(115000)});assert.equal(r.status,200,path);return {elapsedSeconds:+((performance.now()-start)/1000).toFixed(3),data:await r.json()};}
 try{
  report.health=(await get('/api/health')).data;
  for(const [label,lat,lon] of [['Strømtangen / BarentsWatch-lenke',59.151169572726786,10.83194410385292],['Strømtangen / Havvarsel-lenke',59.15059276431384,10.827525670536899],['Punkt i Fiste-skjermbildet',59.1514,10.9188]]){
   const p=new URLSearchParams({bbox:[lon-.012,lat-.01,lon+.012,lat+.01].join(','),lat:String(lat),lon:String(lon),waterType:'saltwater'});
   const result=await get('/api/coastal-context?'+p),marine=result.data.marine;
   assert.ok(marine?.available,'Marine data unavailable at '+label);
   for(const field of ['seaTemp','currentVelocity','seaLevel']){
    assert.ok(Number.isFinite(marine[field]),field+' unavailable at '+label);
    assert.ok(Math.abs(Date.parse(marine.fieldTimes?.[field])-Date.now())<=90*60000,'Out-of-date '+field);
    assert.ok(marine.fieldMetadata?.[field]?.source&&marine.fieldMetadata[field].unit,'Missing provenance '+field);
   }
   report.checks.push({label,point:{lat,lon},elapsedSeconds:result.elapsedSeconds,marine,alerts:result.data.alerts?.status,waveLayer:result.data.waves?.status});
  }
  if(includeZones)for(const fishingMode of ['boat','shore']){
   const p=new URLSearchParams({bbox:'10.817,59.141,10.847,59.161',zoom:'16',fish:'sjoorret',goal:'big',fishingMode,baseLat:'59.151169572726786',baseLon:'10.83194410385292',radiusM:'250'});
   const result=await get('/api/zones?'+p);assert.ok(result.data.zones?.length,'No verified zones for '+fishingMode);
   const zones=result.data.zones.map(z=>{
    const input=z.lure.idealProfile.inputSummary;
    assert.equal(z.lure.idealProfile.fishingMode,fishingMode);
    assert.equal(input.seaTemp,z.conditions.marine?.seaTemp??null);
    assert.equal(input.currentVelocity,z.conditions.marine?.currentVelocity??null);
    assert.ok(z.lure.scoreBreakdown?.length,'Missing ranking evidence');
    assert.ok(z.distanceM<=250,'Zone outside search radius');
    if(fishingMode==='shore')assert.ok(z.shore?.distanceM<=60,'Shore cast outside 60 m');
    return {point:z.marker,depth:z.depth,cast:z.cast,lure:z.lure.id,match:z.lure.matchScore,input,scoreBreakdown:z.lure.scoreBreakdown};
   });
   report.checks.push({label:'zones-'+fishingMode,elapsedSeconds:result.elapsedSeconds,stats:result.data.stats,zones});
  }
  report.passed=true;
 }catch(error){report.passed=false;report.error=error.message;process.exitCode=1;}
 finally{
  if(outputArgument)fs.writeFileSync(outputArgument.slice(9),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({passed:report.passed,checkedAt:report.checkedAt,target:base,revision:report.health?.revision,commit:report.health?.buildCommit,checks:report.checks.map(c=>({label:c.label,elapsedSeconds:c.elapsedSeconds,zones:c.zones?.length,seaTemp:c.marine?.seaTemp,seaLevel:c.marine?.seaLevel,barentsWatchPoint:c.marine?.sourceStatus?.barentsWatchPoint})),error:report.error},null,2));
  if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}
 }
})();

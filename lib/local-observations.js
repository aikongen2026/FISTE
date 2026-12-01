'use strict';
const kartverket=require('./kartverket-waterlevel');
// Public observations remain separate from local forecasts. Never treat a distant
// exposed buoy or lighthouse as a measurement inside a sheltered bay.
const finite=Number.isFinite,clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const num=x=>typeof x==='number'&&finite(x)?x:typeof x==='string'&&x.trim()&&finite(Number(x))?Number(x):null;
const date=x=>typeof x==='number'?x:typeof x==='string'?Date.parse(x):NaN;
const SMHI='https://opendata-download-metobs.smhi.se/api/version/latest';
const OCEAN='https://opendata-download-ocobs.smhi.se/api/version/latest';
const stations=[
 {id:'81540',name:'Nordkoster',lat:58.892,lon:11.004},
 {id:'81350',name:'Väderöarna',lat:58.576,lon:11.066}];
const solar={id:'81525',name:'Nordkoster Sol',lat:58.892,lon:11.0038};
const buoy={id:'33015',name:'Väderöarna 3 Vågboj',lat:58.4833,lon:10.9333};
function km(a,b){const r=Math.PI/180,h=Math.sin((b.lat-a.lat)*r/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((b.lon-a.lon)*r/2)**2;return 12742*Math.asin(Math.min(1,Math.sqrt(h)));}
function fresh(t,now,minutes){return finite(t)&&t<=now+60000&&now-t<=minutes*60000;}
function parseReading(json,station,kind,now=Date.now()){
 const bounds={wind:[0,65],direction:[0,360],solar:[-15,1600],wave:[0,25],airTemp:[-60,55],waterTemp:[-3,40]};
 const [lo,hi]=bounds[kind]||[-Infinity,Infinity];
 if(String(json?.station?.key??json?.station?.id??'')!==String(station.id))return null;
 const title=String(json?.parameter?.name||json?.parameter?.title||'');
 if(kind==='solar'&&!/global|irradians|irradiance/i.test(title))return null;
 const unit=String(json?.parameter?.unit||'').toLowerCase().replace(/\s/g,'');
 if(kind==='solar'&&unit&&!/w\/?m[²2]|watt/.test(unit))return null;
 if(kind==='wave'&&!/våg|wave/i.test(title))return null;
 if(kind==='wave'&&unit&&!/^(m|meter|metre)$/.test(unit))return null;
 if(['airTemp','waterTemp'].includes(kind)&&unit&&!/^(°c|celsius|degc)$/.test(unit))return null;
 const rows=(Array.isArray(json?.value)?json.value:[]).map(r=>({v:num(r.value),t:date(r.date??r.time),quality:String(r.quality||'')})).filter(r=>r.v!==null&&r.v>=lo&&r.v<=hi&&['G','Y'].includes(r.quality)&&fresh(r.t,now,90)).sort((a,b)=>b.t-a.t);
 if(!rows.length)return null;const r=rows[0];return {...station,kind,value:kind==='solar'?Math.max(0,r.v):r.v,time:new Date(r.t).toISOString(),quality:r.quality,source:'SMHI'};
}
function nearest(readings,point,maxKm){return readings.filter(Boolean).map(r=>({...r,distanceKm:+km(point,r).toFixed(1)})).filter(r=>r.distanceKm<=maxKm).sort((a,b)=>a.distanceKm-b.distanceKm)[0]||null;}
function pairWind(speed,direction){if(!speed||!direction||speed.id!==direction.id||Math.abs(Date.parse(speed.time)-Date.parse(direction.time))>10*60000)return null;return {...speed,wind:speed.value,direction:direction.value};}
function attrs(tag){return Object.fromEntries([...tag.matchAll(/([A-Za-z][\w]*)="([^"]*)"/g)].map(m=>[m[1],m[2]]));}
function tideRows(xml,point,now=Date.now(),expectedStation=null){
 if(Buffer.isBuffer(xml))xml=xml.toString('utf8');
 if(typeof xml!=='string'||Buffer.byteLength(xml)>kartverket.MAX_BYTES||/<error\b|<!DOCTYPE|<!ENTITY/i.test(xml))return null;
 const out=[],globalReference=(xml.match(/<reflevelcode\b[^>]*>\s*([^<]+)\s*<\/reflevelcode>/i)?.[1]||'').trim().toUpperCase();
 let locations=[...xml.matchAll(/<location\b([^>]*[^/])>([\s\S]*?)<\/location>/g)].map(m=>({a:attrs(m[1]),body:m[2]}));
 // Older station replies used one self-closing location followed by data.
 // Accept that shape only with a verified, matching station, never by replacing
 // the returned coordinates with an expected location.
 if(!locations.length&&expectedStation){
  const single=[...xml.matchAll(/<location\b([^>]*)\/>/g)].map(m=>attrs(m[1]));
  if(single.length===1)locations=[{a:single[0],body:xml}];
 }
 for(const {a,body} of locations){
  const lat=num(a.latitude),lon=num(a.longitude);
  if(lat===null||lon===null||lat<57||lat>81||lon<3||lon>35||!/^[A-Z]{3}$/.test(a.code||''))continue;
  if((a.obscode&&a.obscode!==a.code)||(a.factor!==undefined&&num(a.factor)!==1)||(a.delay!==undefined&&num(a.delay)!==0))continue;
  if(expectedStation&&(!finite(expectedStation.lat)||!finite(expectedStation.lon)||a.code!==expectedStation.id||km({lat,lon},expectedStation)>.25))continue;
  if(!expectedStation&&!/<stationdata\b/.test(xml))continue;
  const station={id:a.code,name:expectedStation?.name||a.name,lat,lon,source:'Kartverket',sourceUrl:kartverket.SOURCE_URL,kind:'waterLevel',observationKind:'observation'};
  for(const block of body.matchAll(/<data\b([^>]*)>([\s\S]*?)<\/data>/g)){
   const h=attrs(block[1]),reference=String(h.reflevelcode||globalReference).toUpperCase();
   // The observation panel promises mean sea level. CD/NN2000 may differ by
   // many decimetres; missing or conflicting datum cannot be labeled MSL.
   if(!['observation','observations'].includes(h.type)||h.unit!=='cm'||reference!=='MSL')continue;
   const rows=[...block[2].matchAll(/<waterlevel\b([^>]*)\/>/g)].map(x=>attrs(x[1])).filter(x=>x.flag==='obs'&&/(?:Z|[+-]\d{2}:\d{2})$/i.test(x.time||''))
    .map(x=>({value:num(x.value),t:Date.parse(x.time)})).filter(x=>x.value!==null&&x.value>=-1500&&x.value<=1500&&finite(x.t)&&x.t<=now+60000&&now-x.t<5*3600000).sort((x,y)=>y.t-x.t);
   const latest=rows[0];if(!latest||!fresh(latest.t,now,90))continue;
   const previous=kartverket.atTime(rows.map(r=>({value:r.value/100,time:r.t})).reverse(),latest.t-3*3600000);
   out.push({...station,value:latest.value/100,unit:'m',time:new Date(latest.t).toISOString(),trend3h:previous?+((latest.value/100)-previous.value).toFixed(3):null,
    trendKind:'historical-observed-change',ref:'Middelvann',reference:'MSL',quality:'obs'});
  }
 }
 return nearest(out,point,50);
}
function nearbyStations(payload,point,maxKm){
 return (Array.isArray(payload?.station)?payload.station:[]).filter(s=>s.active===true&&!s.mobile).map(s=>({id:String(s.key??s.id??''),name:s.name,lat:num(s.latitude),lon:num(s.longitude)})).filter(s=>/^\d+$/.test(s.id)&&finite(s.lat)&&finite(s.lon)&&km(point,s)<=maxKm).sort((a,b)=>km(point,a)-km(point,b));
}
async function collect(point,{cached,fetchJson,fetchText,userAgent,frostHeaders=null,now=Date.now(),freshwater=false}){
 const headers={'User-Agent':userAgent,'Accept':'application/json'},observations={wind:null,solar:null,wave:null,waterLevel:null,airTemp:null,waterTemp:null,frostConfigured:Boolean(frostHeaders),status:{frost:frostHeaders?'oppslag pågår':'FROST_CLIENT_ID mangler'},point:{lat:point.lat,lon:point.lon}};
 const get=(base,parameter,station,kind)=>cached('obs65:'+base+':'+parameter+':'+station.id,10*60000,async()=>parseReading(await fetchJson(base+'/parameter/'+parameter+'/station/'+station.id+'/period/latest-day/data.json',headers,6500),station,kind,now));
 const discover=async(base,parameter,maxKm)=>nearbyStations(await cached('obs65-meta:'+base+':'+parameter,12*3600000,()=>fetchJson(base+'/parameter/'+parameter+'.json',headers,6500)),point,maxKm);
 const readNearest=async(base,parameter,kind,maxKm,fallback=[])=>{
  let sites,metadataFailed=false;
  try{sites=await discover(base,parameter,maxKm);}catch{sites=fallback.filter(s=>km(point,s)<=maxKm);metadataFailed=true;}
  const candidates=sites.slice(0,3);
  if(!candidates.length){observations.status[kind]=metadataFailed?'stasjonsliste utilgjengelig':'ingen aktiv stasjon innen '+maxKm+' km';return null;}
  const results=await Promise.allSettled(candidates.map(s=>get(base,parameter,s,kind)));
  const result=nearest(results.map(r=>r.status==='fulfilled'?r.value:null),point,maxKm);
  observations.status[kind]=result?'fersk stasjonsmåling':results.every(r=>r.status==='rejected')?'målekilde utilgjengelig':'ingen fersk godkjent måling';
  return result;
 };
 let smhiWind=null,frostWind=null;
 const jobs=[];
 jobs.push((async()=>{
  let candidates,metadataFailed=false;
  try{const [speed,dir]=await Promise.all([discover(SMHI,4,45),discover(SMHI,3,45)]);const ids=new Set(dir.map(s=>s.id));candidates=speed.filter(s=>ids.has(s.id)).slice(0,3);}catch{metadataFailed=true;candidates=stations.filter(s=>km(point,s)<=45).slice(0,2);}
  if(!candidates.length){observations.status.wind=metadataFailed?'stasjonsliste utilgjengelig':'ingen aktiv vindstasjon innen 45 km';return;}
  const rows=await Promise.allSettled(candidates.map(async s=>pairWind(...await Promise.all([get(SMHI,4,s,'wind'),get(SMHI,3,s,'direction')]))));
  smhiWind=nearest(rows.map(r=>r.status==='fulfilled'?r.value:null),point,45);
  observations.status.wind=smhiWind?'fersk SMHI-vindmåling':rows.every(r=>r.status==='rejected')?'vindkilde utilgjengelig':'ingen fersk sammenfallende vindmåling';
 })());
 jobs.push(readNearest(SMHI,11,'solar',65,[solar]).then(r=>{observations.solar=r;}));
 jobs.push(readNearest(SMHI,1,'airTemp',45).then(r=>{observations.airTemp=r;}));
 if(!freshwater){
  jobs.push(readNearest(OCEAN,1,'wave',100,[buoy]).then(r=>{observations.wave=r;}));
  jobs.push(readNearest(OCEAN,5,'waterTemp',65).then(r=>{observations.waterTemp=r;}));
  jobs.push((async()=>{try{
   const metadata=await cached('kartverket67:stations',24*3600000,async()=>kartverket.parseStations(await fetchText('https://vannstand.kartverket.no/tideapi.php?tide_request=stationlist',{'User-Agent':userAgent},9000)));
   const list=metadata.map(s=>({...s,id:s.code}));
   const candidates=list.filter(s=>km(point,s)<=50).sort((a,b)=>km(point,a)-km(point,b)).slice(0,2);
   if(!candidates.length){observations.status.waterLevel='ingen fast målestasjon innen 50 km';return;}
   const utc=t=>new Date(t).toISOString().slice(0,16);
   const rows=await Promise.allSettled(candidates.map(async station=>{
    const data=await cached('tide67:'+station.id+':'+Math.floor(now/600000),10*60000,()=>{const q=new URLSearchParams({tide_request:'stationdata',stationcode:station.id,fromtime:utc(now-5*3600000),totime:utc(now),datatype:'obs',refcode:'msl',lang:'nb',interval:'10',dst:'0',tzone:'0'});return fetchText('https://vannstand.kartverket.no/tideapi.php?'+q,{'User-Agent':userAgent},9000);});
    return tideRows(data,point,now,station);
   }));
   observations.waterLevel=nearest(rows.map(r=>r.status==='fulfilled'?r.value:null),point,50);
   observations.status.waterLevel=observations.waterLevel?'fersk måling fra fast vannstandsstasjon':rows.every(r=>r.status==='rejected')?'vannstandskilde utilgjengelig':'ingen fersk godkjent vannstandsmåling';
  }catch{observations.status.waterLevel='stasjonsliste eller vannstandskilde utilgjengelig';}})());
 }
 if(frostHeaders)jobs.push((async()=>{try{
 const meta=await cached('frost54-meta:'+point.lat.toFixed(1)+','+point.lon.toFixed(1),6*3600000,()=>{const p=new URLSearchParams({geometry:'nearest(POINT('+point.lon.toFixed(3)+' '+point.lat.toFixed(3)+'))',nearestmaxcount:'6',types:'SensorSystem',elements:'wind_speed,wind_from_direction',validtime:'now'});return fetchJson('https://frost.met.no/sources/v0.jsonld?'+p,frostHeaders,4500);});
 const sites=(meta.data||[]).filter(s=>/^SN\d+$/.test(s.id||'')&&s.geometry?.coordinates?.length===2).map(s=>({id:s.id,name:s.name,lon:num(s.geometry.coordinates[0]),lat:num(s.geometry.coordinates[1])})).filter(s=>finite(s.lat)&&finite(s.lon)&&km(point,s)<=35).sort((a,b)=>km(point,a)-km(point,b)).slice(0,3);
 if(!sites.length){observations.status.frost='ingen nærliggende vindstasjon';return;}const data=await cached('frost54-wind:'+sites.map(s=>s.id).join(','),10*60000,()=>{const q=new URLSearchParams({sources:sites.map(s=>s.id).join(','),referencetime:'latest',elements:'wind_speed,wind_from_direction',levels:'default',timeoffsets:'default',qualities:'0,1,2,3,4'});return fetchJson('https://frost.met.no/observations/v0.jsonld?'+q,frostHeaders,4500);});
 const rows=[];for(const s of sites){const records=(data.data||[]).filter(r=>String(r.sourceId||'').split(':')[0]===s.id&&fresh(Date.parse(r.referenceTime),now,90)).sort((a,b)=>Date.parse(b.referenceTime)-Date.parse(a.referenceTime));for(const r of records){const speed=r.observations?.find(x=>x.elementId==='wind_speed'&&x.unit==='m/s'),dir=r.observations?.find(x=>x.elementId==='wind_from_direction'&&x.unit==='degrees');if(!speed||!dir||!finite(speed.value)||speed.value<0||speed.value>65||!finite(dir.value)||dir.value<0||dir.value>360)continue;rows.push({...s,kind:'wind',wind:speed.value,value:speed.value,direction:dir.value,time:r.referenceTime,quality:'0–4',source:'MET Norway Frost'});break;}}
 frostWind=nearest(rows,point,35);observations.status.frost=frostWind?'fersk vindmåling':'ingen fersk vindmåling';
 }catch{observations.status.frost='Frost-oppslag feilet';}})());

 await Promise.allSettled(jobs);
 observations.wind=nearest([smhiWind,frostWind],point,45);
 if(frostWind&&observations.wind?.source===frostWind.source)observations.status.wind='fersk Frost-vindmåling';
 for(const k of ['wind','solar','wave','waterLevel','airTemp','waterTemp'])if(observations[k]&&!fresh(Date.parse(observations[k].time),now,90)){observations[k]=null;observations.status[k]='målingen er for gammel';}
 return observations;
}
function effectiveWeather(model,obs,point,now=Date.now()){
 const w=obs?.wind;if(!model||!w||!fresh(Date.parse(w.time),now,90)||!finite(model.wind)||!finite(model.windDirection)||!finite(w.wind)||!finite(w.direction))return model;
 const d=km(point,w);if(d>12)return model;
 const weight=.45*(1-d/12);if(weight<=0)return model;
 const r=Math.PI/180,a=model.windDirection*r,b=w.direction*r,x=(1-weight)*model.wind*Math.sin(a)+weight*w.wind*Math.sin(b),y=(1-weight)*model.wind*Math.cos(a)+weight*w.wind*Math.cos(b);
 return {...model,wind:+Math.hypot(x,y).toFixed(2),windDirection:(Math.atan2(x,y)/r+360)%360,windSource:(model.windSource||'MET Norway værmodell')+' + '+w.source+' stasjonsobservasjon (vektet)',windObservationWeight:+weight.toFixed(3),modelWind:model.wind,modelWindDirection:model.windDirection};
}
function solarAdjustment(profile,observation,point,stationElevation,now=Date.now()){
 if(!observation||!fresh(Date.parse(observation.time),now,75)||!finite(observation.value)||!finite(stationElevation)||stationElevation<5||!finite(profile?.elevation)||profile.elevation<3)return null;
 const d=km(point,observation);if(d>35)return null;const clear=Math.max(60,900*Math.sin(stationElevation*Math.PI/180)),ratio=clamp(observation.value/clear,0,1);
 const weight=.40*(1-d/35);if(weight<=0)return null;
 return {transmission:ratio,weight,station:observation.name,source:observation.source,time:observation.time,distanceKm:+d.toFixed(1),irradiance:observation.value};
}
function modelSolarAdjustment(profile,model,now=Date.now()){
 if(!finite(model?.solarRadiation)||model.solarRadiation<0||!fresh(Date.parse(model.solarTime),now,90)||!finite(profile?.elevation)||profile.elevation<3)return null;
 const clear=Math.max(60,900*Math.sin(profile.elevation*Math.PI/180));
 return {transmission:clamp(model.solarRadiation/clear,0,1),weight:.25,station:'lokalt modellpunkt',source:'Open-Meteo solstrålingsmodell',time:model.solarTime,distanceKm:model.windSampleDistanceKm??null,irradiance:model.solarRadiation,modeled:true};
}
module.exports={collect,parseReading,pairWind,nearest,tideRows,effectiveWeather,solarAdjustment,modelSolarAdjustment,nearbyStations,km};

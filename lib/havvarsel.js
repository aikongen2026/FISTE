'use strict';

// This is the public projection endpoint used by havvarsel.no itself. The
// projection response includes units and the actual wet model cell. Do not use
// the legacy dataprojection response, which omits variable metadata.
const API='https://havvarsel.no/apis/duapi/havvarsel/v4/projection';
const SOURCE='Havvarsel / HI og MET modell';
const SOURCE_URL='https://havvarsel.no/';
const DOCUMENTATION_URL='https://api.havvarsel.no/apis/duapi/havvarsel/v2/swagger-ui.html';
const VARIABLES='temperature,salinity,u_eastward,v_northward';
const HOUR=3600000,MAX_TIME_OFFSET=90*60000,MAX_DISTANCE_KM=3;
const finite=Number.isFinite;
const validPoint=p=>p&&finite(p.lat)&&finite(p.lon)&&p.lat>=-90&&p.lat<=90&&p.lon>=-180&&p.lon<=180;
const nowValue=v=>v instanceof Date?v.getTime():finite(v)?v:Date.now();
const iso=t=>new Date(t).toISOString();
const round=(n,d=3)=>Number(n.toFixed(d));
function distanceKm(a,b){const r=Math.PI/180,h=Math.sin((b.lat-a.lat)*r/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((b.lon-a.lon)*r/2)**2;return 12742*Math.asin(Math.min(1,Math.sqrt(h)));}
const inRange=(v,lo,hi)=>finite(v)&&v>=lo&&v<=hi?v:null;
function empty(now,status='unavailable'){
  return {available:false,status,seaTemp:null,seaTempTrend3h:null,salinity:null,currentVelocity:null,currentDirection:null,
    source:SOURCE,sourceUrl:SOURCE_URL,kind:'forecast',estimated:true,checkedAt:iso(now),observedAt:null,forecastAt:null,modelIssuedAt:null,
    modelPosition:null,distanceKm:null,depthM:null,fieldSources:{},fieldTimes:{},fieldUnits:{},fieldMetadata:{},fieldStatus:{},
    caveat:'Havvarsel er en havmodell. Nærmeste sjøcelle og modelldybde oppgis; dette er ikke en temperaturmåler på fiskeplassen.'};
}
function havvarselUrl(point,now=Date.now()){
  const hour=Math.floor(nowValue(now)/HOUR)*HOUR;
  const query=new URLSearchParams({after:iso(hour-HOUR),before:iso(hour+4*HOUR),depth:'0'});
  return API+'/'+VARIABLES+'/'+point.lon.toFixed(4)+'/'+point.lat.toFixed(4)+'?'+query;
}
function parseHavvarsel(payload,point,{now=Date.now()}={}){
  now=nowValue(now);const out=empty(now,'invalid-data');
  if(!validPoint(point))return {...out,status:'invalid-location'};
  const position=payload?.closestGridPointWithData;
  if(!validPoint(position)||!validPoint(payload?.queryPoint)||distanceKm(point,payload.queryPoint)>.05)return out;
  const distance=distanceKm(point,position);
  out.modelPosition={lat:position.lat,lon:position.lon};out.distanceKm=round(distance,2);
  if(distance>MAX_DISTANCE_KM)return {...out,status:'outside-local-coverage'};
  // A surface forecast must not silently be replaced by a different depth.
  if(payload.depthInMeters!==0||payload.depthIndex!==0)return {...out,status:'invalid-depth'};
  out.depthM=0;
  if(!Array.isArray(payload.variables))return out;
  const vars=new Map(payload.variables.slice(0,20).filter(v=>v&&typeof v.variableName==='string').map(v=>[v.variableName,v]));
  function rows(name,units,standardName,lo,hi){
    const v=vars.get(name),metadata=new Map((Array.isArray(v?.metadata)?v.metadata:[]).slice(0,40).map(x=>[x.key,x.value]));
    if(metadata.get('units')!==units||metadata.get('standard_name')!==standardName)return [];
    return (Array.isArray(v?.data)?v.data:[]).slice(0,48).filter(x=>finite(x?.rawTime)&&x.rawTime>=Date.UTC(2000,0,1)&&x.rawTime<Date.UTC(2100,0,1)&&inRange(x.value,lo,hi)!==null).map(x=>({time:x.rawTime,value:x.value}));
  }
  const temperature=rows('temperature','Celsius','sea_water_potential_temperature',-3,40);
  const salinity=rows('salinity','1e-3','sea_water_salinity',0,45);
  const east=rows('u_eastward','meter second-1','eastward_sea_water_velocity',-15,15);
  const north=rows('v_northward','meter second-1','northward_sea_water_velocity',-15,15);
  const nearby=rows=>rows.filter(r=>Math.abs(r.time-now)<=MAX_TIME_OFFSET).sort((a,b)=>Math.abs(a.time-now)-Math.abs(b.time-now)||a.time-b.time);
  function put(field,value,time,unit,extra={}){
    out[field]=round(value);out.fieldSources[field]=SOURCE;out.fieldTimes[field]=iso(time);out.fieldUnits[field]=unit;out.fieldStatus[field]='ok';
    out.fieldMetadata[field]={source:SOURCE,sourceUrl:SOURCE_URL,kind:'forecast',validAt:iso(time),issuedAt:null,issuance:'not-provided-by-api',unit,
      modelPosition:{...out.modelPosition},queryPosition:{lat:payload.queryPoint.lat,lon:payload.queryPoint.lon},distanceKm:out.distanceKm,depthM:0,model:'NorKyst800',resolutionM:800,...extra};
  }
  const temp=nearby(temperature)[0];
  if(temp){
    put('seaTemp',temp.value,temp.time,'°C');
    const future=temperature.find(r=>r.time===temp.time+3*HOUR);
    if(future)put('seaTempTrend3h',future.value-temp.value,temp.time,'°C / 3 t',{periodEnd:iso(future.time),derivation:'future-3-hour-change'});
  }
  const salt=nearby(salinity)[0];if(salt)put('salinity',salt.value,salt.time,'‰');
  const vector=nearby(east).map(e=>({e,n:north.find(n=>n.time===e.time)})).find(v=>v.n);
  if(vector){
    const speed=Math.hypot(vector.e.value,vector.n.value);
    if(speed<=15){
      put('currentVelocity',speed*3.6,vector.e.time,'km/t',{derivation:'geographical-east-north-components',inputUnit:'m/s'});
      // The API's current_direction is a mathematical angle in radians; using
      // it as a compass bearing rotates the current. Geographic u/v are explicit.
      if(speed>1e-8)put('currentDirection',(Math.atan2(vector.e.value,vector.n.value)*180/Math.PI+360)%360,vector.e.time,'° mot',{derivation:'atan2(eastward,northward)',convention:'to'});
    }
  }
  const validTimes=Object.values(out.fieldTimes).map(Date.parse).sort((a,b)=>Math.abs(a-now)-Math.abs(b-now));
  out.available=['seaTemp','currentVelocity','salinity'].some(k=>finite(out[k]));out.status=out.available?'ok':temperature.length||salinity.length||east.length||north.length?'stale':'empty';
  out.observedAt=validTimes.length?iso(validTimes[0]):null;out.forecastAt=out.observedAt;
  return out;
}
async function collect(point,options={}){
  const now=nowValue(options.now);
  if(!validPoint(point))return empty(now,'invalid-location');
  if(typeof options.fetchJson!=='function')return empty(now);
  const cached=typeof options.cached==='function'?options.cached:(_key,_ttl,load)=>load();
  const timeout=Math.max(1000,Math.min(10000,finite(options.timeoutMs)?options.timeoutMs:6500));
  try{
    const url=havvarselUrl(point,now);
    const payload=await cached('havvarsel67:'+url,10*60000,()=>options.fetchJson(url,{'User-Agent':options.userAgent||'Fiste/67 (+https://fiste.onrender.com)','Accept':'application/json'},timeout));
    return parseHavvarsel(payload,point,{now});
  }catch{return empty(now);}
}
module.exports={collect,parseHavvarsel,havvarselUrl,SOURCE,SOURCE_URL,DOCUMENTATION_URL,MAX_DISTANCE_KM};

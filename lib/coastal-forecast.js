'use strict';

const MET_API='https://api.met.no/weatherapi/oceanforecast/2.0/complete';
const MET_SOURCE='MET Norway Oceanforecast modell';
const MET_URL='https://api.met.no/weatherapi/oceanforecast/2.0/documentation';
const BW_API='https://geo.barentswatch.no/geoserver/bw/ows';
const BW_SOURCE='BarentsWatch / NORCE bølgevarsel';
const BW_URL='https://www.barentswatch.no/bolgevarsel/';
const HOUR=3600000,MAX_MET_TIME_OFFSET=90*60000,MAX_MODEL_AGE=36*HOUR;
const finite=Number.isFinite;
const pointValid=p=>p&&finite(p.lat)&&finite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;
const utcTime=v=>typeof v==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/i.test(v)?Date.parse(v):NaN;
const nowValue=v=>v instanceof Date&&finite(v.getTime())?v.getTime():finite(v)?v:Date.now();
const round=(v,n=3)=>Number(v.toFixed(n));
const valueIn=(v,lo,hi)=>finite(v)&&v>=lo&&v<=hi?v:null;
const text=(v,max=120)=>typeof v==='string'?v.replace(/<[^>]*>/g,'').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,max):'';
const FIELDS={
  seaTemp:{key:'sea_water_temperature',unit:'celsius',outUnit:'°C',min:-3,max:40},
  waveHeight:{key:'sea_surface_wave_height',unit:'m',outUnit:'m',min:0,max:30},
  waveDirection:{key:'sea_surface_wave_from_direction',unit:'degrees',outUnit:'° fra',min:0,max:360,direction:true},
  currentVelocity:{key:'sea_water_speed',unit:'m/s',outUnit:'km/t',min:0,max:15,multiplier:3.6},
  currentDirection:{key:'sea_water_to_direction',unit:'degrees',outUnit:'° mot',min:0,max:360,direction:true}
};
function distanceKm(a,b){const r=Math.PI/180,h=Math.sin((b.lat-a.lat)*r/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((b.lon-a.lon)*r/2)**2;return 12742*Math.asin(Math.min(1,Math.sqrt(h)));}
function baseMarine(now,status='unavailable'){
  return {available:false,status,seaTemp:null,waveHeight:null,waveDirection:null,wavePeriod:null,currentVelocity:null,currentDirection:null,seaLevel:null,tideTrend3h:null,tideState:null,nextHigh:null,nextLow:null,observedAt:null,forecastAt:null,modelIssuedAt:null,source:MET_SOURCE,sourceUrl:MET_URL,kind:'forecast',estimated:true,checkedAt:new Date(now).toISOString(),fieldSources:{},fieldTimes:{},fieldUnits:{},fieldStatus:{},fieldMetadata:{},modelPosition:null,distanceKm:null,caveat:'Modellvarsel ved oppgitt sjøpunkt. Lokale viker og sund kan avvike; dette er ikke en måling på fiskeplassen.'};
}
function parseMetMarine(payload,point,{now=Date.now(),maxDistanceKm=15}={}){
  now=nowValue(now);const out=baseMarine(now,'invalid-data');
  if(!pointValid(point))return {...out,status:'invalid-location'};
  const coords=payload?.geometry?.type==='Point'?payload.geometry.coordinates:null;
  const modelPosition=Array.isArray(coords)?{lat:coords[1],lon:coords[0]}:null;
  if(!pointValid(modelPosition))return out;
  const distance=distanceKm(point,modelPosition),limit=Math.max(0,Math.min(25,finite(maxDistanceKm)?maxDistanceKm:15));
  out.modelPosition=modelPosition;out.distanceKm=round(distance,2);
  if(distance>limit)return {...out,status:'outside-local-coverage'};
  const meta=payload.properties?.meta,issued=utcTime(meta?.updated_at);
  if(!finite(issued)||issued>now+10*60000||now-issued>MAX_MODEL_AGE)return {...out,status:'stale'};
  out.modelIssuedAt=new Date(issued).toISOString();
  const rawRows=payload.properties?.timeseries;
  if(!Array.isArray(rawRows))return out;
  const rows=rawRows.slice(0,300).map(row=>({time:utcTime(row?.time),details:row?.data?.instant?.details})).filter(row=>finite(row.time)&&Math.abs(row.time-now)<=MAX_MET_TIME_OFFSET&&row.details&&typeof row.details==='object').sort((a,b)=>Math.abs(a.time-now)-Math.abs(b.time-now)||a.time-b.time);
  if(!rows.length)return {...out,status:'stale'};
  for(const [field,spec] of Object.entries(FIELDS)){
    out.fieldUnits[field]=spec.outUnit;
    if(meta.units?.[spec.key]!==spec.unit){out.fieldStatus[field]='invalid-unit';continue;}
    const row=rows.find(r=>valueIn(r.details[spec.key],spec.min,spec.max)!==null);
    if(!row){out.fieldStatus[field]='missing';continue;}
    const raw=row.details[spec.key];
    out[field]=spec.direction?raw%360:round(raw*(spec.multiplier||1));
    const validAt=new Date(row.time).toISOString();
    out.fieldSources[field]=MET_SOURCE;out.fieldTimes[field]=validAt;out.fieldStatus[field]='ok';
    out.fieldMetadata[field]={source:MET_SOURCE,kind:'forecast',validAt,issuedAt:out.modelIssuedAt,unit:spec.outUnit,modelPosition,distanceKm:out.distanceKm};
  }
  // A direction and its magnitude must refer to the same forecast instant.
  for(const [magnitude,direction] of [['waveHeight','waveDirection'],['currentVelocity','currentDirection']]){
    if(out[direction]!==null&&(out[magnitude]===null||out.fieldTimes[magnitude]!==out.fieldTimes[direction])){
      out[direction]=null;delete out.fieldSources[direction];delete out.fieldTimes[direction];delete out.fieldMetadata[direction];out.fieldStatus[direction]='unpaired';
    }
  }
  const times=Object.values(out.fieldTimes).map(utcTime).filter(finite).sort((a,b)=>Math.abs(a-now)-Math.abs(b-now));
  out.available=['seaTemp','waveHeight','currentVelocity'].some(key=>out[key]!==null);
  out.status=out.available?'ok':'empty';out.observedAt=times.length?new Date(times[0]).toISOString():null;out.forecastAt=out.observedAt;
  return out;
}
async function fetchMetMarine(point,options={}){
  const now=nowValue(options.now);
  if(!pointValid(point))return baseMarine(now,'invalid-location');
  if(typeof options.fetchJson!=='function')return baseMarine(now);
  const query=new URLSearchParams({lat:point.lat.toFixed(4),lon:point.lon.toFixed(4)});
  const cached=typeof options.cached==='function'?options.cached:(_key,_ttl,fn)=>fn();
  const timeout=Math.max(1000,Math.min(10000,finite(options.timeoutMs)?options.timeoutMs:6500));
  try{
    const payload=await cached('met-marine66:'+query,10*60000,()=>options.fetchJson(MET_API+'?'+query,{'User-Agent':options.userAgent||'Fiste/66','Accept':'application/json'},timeout));
    return parseMetMarine(payload,point,{...options,now});
  }catch{return baseMarine(now);}
}
function validBounds(b){return b&&['west','south','east','north'].every(k=>finite(b[k]))&&b.west<b.east&&b.south<b.north&&b.west>=-180&&b.east<=180&&b.south>=-90&&b.north<=90&&b.east-b.west<=2&&b.north-b.south<=2;}
function parseWaves(payload,bounds,{now=Date.now(),maxFeatures=200}={}){
  now=nowValue(now);
  const out={available:false,status:'invalid-data',type:'FeatureCollection',features:[],checkedAt:new Date(now).toISOString(),source:BW_SOURCE,sourceUrl:BW_URL,truncated:false};
  if(!validBounds(bounds))return {...out,status:'invalid-bounds'};
  if(payload?.type!=='FeatureCollection'||!Array.isArray(payload.features))return out;
  const limit=Math.max(1,Math.min(300,Math.floor(finite(maxFeatures)?maxFeatures:200)));
  const seen=new Set();
  for(const feature of payload.features.slice(0,limit)){
    const p=feature?.properties,c=feature?.geometry?.type==='Point'?feature.geometry.coordinates:null;
    if(!p||!Array.isArray(c)||c.length<2||!pointValid({lon:c[0],lat:c[1]})||c[0]<bounds.west||c[0]>bounds.east||c[1]<bounds.south||c[1]>bounds.north)continue;
    // The published WFS field is intentionally misspelled "forcastdatetime".
    const time=utcTime(p.forcastdatetime??p.forecastdatetime),issued=utcTime(p.modelrundatetime);
    if(!finite(time)||!finite(issued)||time<now-3*HOUR||time>now+4*HOUR||issued>now+10*60000||now-issued>18*HOUR||time<issued)continue;
    const height=valueIn(p.hslocal,0,30);if(height===null)continue;
    const key=c[0]+','+c[1]+','+time;if(seen.has(key))continue;seen.add(key);
    const direction=valueIn(p.dirlocal,0,360),maximum=valueIn(p.hmaxlocal,0,60);
    // The published schema specifies degrees but not a from/to convention.
    // Keep the raw angle for source inspection; never silently treat it as FROM.
    out.features.push({type:'Feature',id:'bw-wave-'+String(p.id??out.features.length).replace(/[^A-Za-z0-9_-]/g,'').slice(0,80),geometry:{type:'Point',coordinates:[c[0],c[1]]},properties:{waveHeight:height,waveMaxHeight:maximum!==null&&maximum>=height?maximum:null,wavePeriod:valueIn(p.tplocal,0,60),waveDirection:direction===null?null:direction%360,waveDirectionConvention:'unverified',forecastAt:new Date(time).toISOString(),modelIssuedAt:new Date(issued).toISOString(),modelName:text(p.modelname),source:BW_SOURCE,sourceUrl:BW_URL,kind:'forecast',units:{waveHeight:'m',waveMaxHeight:'m',wavePeriod:'s',waveDirection:'°'},attribution:'NORCE / Kystverket / BarentsWatch'}});
  }
  const total=finite(payload.numberMatched)?payload.numberMatched:finite(payload.totalFeatures)?payload.totalFeatures:null;
  out.truncated=total!==null?total>payload.features.length:payload.features.length>=limit;
  out.available=true;out.status=out.features.length?'ok':payload.features.length?'no-fresh-data':'empty';
  return out;
}
async function collectWaves(bounds,options={}){
  const now=nowValue(options.now),empty={available:false,status:'unavailable',type:'FeatureCollection',features:[],checkedAt:new Date(now).toISOString(),source:BW_SOURCE,sourceUrl:BW_URL,truncated:false};
  if(!validBounds(bounds))return {...empty,status:'invalid-bounds'};
  if(typeof options.fetchJson!=='function')return empty;
  const limit=Math.max(1,Math.min(300,Math.floor(finite(options.maxFeatures)?options.maxFeatures:200)));
  const query=new URLSearchParams({service:'WFS',version:'1.0.0',request:'GetFeature',typeName:'bw:waveforecast_area_point_current',outputFormat:'application/json',srsName:'EPSG:4326',bbox:[bounds.west,bounds.south,bounds.east,bounds.north,'EPSG:4326'].join(','),maxFeatures:String(limit)});
  const cached=typeof options.cached==='function'?options.cached:(_key,_ttl,fn)=>fn();
  const timeout=Math.max(1000,Math.min(10000,finite(options.timeoutMs)?options.timeoutMs:6500));
  try{
    const payload=await cached('bw-waves66:'+query,10*60000,()=>options.fetchJson(BW_API+'?'+query,{'User-Agent':options.userAgent||'Fiste/66','Accept':'application/json'},timeout));
    return parseWaves(payload,bounds,{...options,now,maxFeatures:limit});
  }catch{return empty;}
}

module.exports={fetchMetMarine,parseMetMarine,collectWaves,parseWaves,distanceKm,MET_SOURCE,MET_URL,BW_SOURCE,BW_URL};

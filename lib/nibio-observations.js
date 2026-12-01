'use strict';

// NIBIO LMT: controlled station observations, never the calculated/forecast
// fallback dataset. Q0 is hourly global radiation, not lux or underwater light.
// API: https://lmt.nibio.no/services/openapi
// Hour timestamps mark the START of the averaging period:
// https://lmt.nibio.no/loaddata/41/
const BASE='https://lmt.nibio.no/services/rest';
const SOURCE='NIBIO LMT';
const MAX_DISTANCE_KM=35,MAX_STATIONS=3,MAX_AGE_MS=75*60000;
const REQUEST_TIMEOUT_MS=6500,HOUR_MS=3600000;
const finite=Number.isFinite;

function validPoint(point){
  return point&&finite(point.lat)&&finite(point.lon)&&point.lat>=57&&point.lat<=72&&point.lon>=3&&point.lon<=32;
}

function distanceKm(a,b){
  const r=Math.PI/180,h=Math.sin((b.lat-a.lat)*r/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((b.lon-a.lon)*r/2)**2;
  return 12742*Math.asin(Math.min(1,Math.sqrt(h)));
}

function nearbyStations(payload,point){
  if(!validPoint(point)||!Array.isArray(payload))return [];
  const unique=new Map();
  for(const row of payload){
    const s=row?.weatherstation;
    if(!s||!Number.isInteger(s.weatherstationId)||s.weatherstationId<=0||s.logicallyDeleted!==false||s.showOnWebsite!==true||s.isActive===false)continue;
    const name=typeof s.name==='string'?s.name.trim():'';
    const station={id:'NIBIO:'+s.weatherstationId,stationId:s.weatherstationId,name,lat:s.latitude,lon:s.longitude};
    if(!name||name.length>160||!validPoint(station))continue;
    const distance=distanceKm(point,station);
    if(distance>MAX_DISTANCE_KM)continue;
    unique.set(station.id,{...station,distanceKm:+distance.toFixed(1)});
  }
  return [...unique.values()].sort((a,b)=>distanceKm(point,a)-distanceKm(point,b)||a.stationId-b.stationId).slice(0,MAX_STATIONS);
}

function hasSolarParameter(payload){
  return Array.isArray(payload)&&payload.some(row=>Array.isArray(row)&&row[1]==='Q0'&&/globalstråling|global radiation/i.test(String(row[2]))&&/^w\/(?:m\^?2|m²)$/i.test(String(row[3]).replace(/\s/g,'')));
}

function solarReading(payload,station,now=Date.now()){
  if(!Array.isArray(payload)||!validPoint(station)||!finite(now))return null;
  const samples=[];
  for(const row of payload){
    if(!row||row.elementMeasurementTypeId!=='Q0'||row.logIntervalId!==1||!finite(row.value)||row.value<0||row.value>1600)continue;
    if((row.valueType!=null&&row.valueType!==2)||row.modeled===true||row.calculated===true)continue;
    if(typeof row.timeMeasured!=='string'||!/(?:Z|[+-]\d{2}:\d{2})$/.test(row.timeMeasured))continue;
    const start=Date.parse(row.timeMeasured),end=start+HOUR_MS;
    if(!finite(start)||end>now+60000||now-end>MAX_AGE_MS)continue;
    samples.push({value:row.value,start,end});
  }
  samples.sort((a,b)=>b.end-a.end);
  if(!samples.length)return null;
  const sample=samples[0];
  return {
    ...station,kind:'solar',value:sample.value,unit:'W/m²',source:SOURCE,
    sourceUrl:'https://lmt.nibio.no/stationinfo/'+station.stationId+'/',
    measured:true,modeled:false,dataKind:'measured',valueType:2,quality:'kontrollert måling',
    // time is the interval end, used for freshness. Preserve the original
    // timestamp and midpoint so callers can label and interpret the average.
    time:new Date(sample.end).toISOString(),sourceTime:new Date(sample.start).toISOString(),
    periodStart:new Date(sample.start).toISOString(),periodEnd:new Date(sample.end).toISOString(),
    representativeTime:new Date(sample.start+HOUR_MS/2).toISOString(),aggregation:'hourly_mean'
  };
}

function observationsUrl(stationId,now){
  const lastStart=Math.floor(now/HOUR_MS)*HOUR_MS-HOUR_MS;
  const start=new Date(lastStart-2*HOUR_MS),end=new Date(lastStart);
  const p=new URLSearchParams({weatherStationId:String(stationId),startDate:start.toISOString().slice(0,10),startTime:String(start.getUTCHours()),endDate:end.toISOString().slice(0,10),endTime:String(end.getUTCHours()),timeZone:'UTC',logIntervalId:'1',valueType:'2','elementMeasurementTypes[]':'Q0'});
  return BASE+'/vips/getdata?'+p;
}

async function collectSolar(point,{fetchJson,cached=(_key,_ttl,load)=>load(),userAgent,now=Date.now()}={}){
  const result=(solar,status,code)=>({solar,status,code,source:SOURCE});
  if(!validPoint(point)||!finite(now))return result(null,'NIBIO: utenfor norsk dekningsområde','no-coverage');
  if(typeof fetchJson!=='function')return result(null,'NIBIO: datakilde utilgjengelig','unavailable');
  const headers={Accept:'application/json',...(userAgent?{'User-Agent':userAgent}:{})};
  let sites;
  try{
    const q=new URLSearchParams({latitude:point.lat.toFixed(4),longitude:point.lon.toFixed(4)});
    const payload=await cached('nibio66-stations:'+point.lat.toFixed(2)+','+point.lon.toFixed(2),12*HOUR_MS,()=>fetchJson(BASE+'/weatherstation/nearby?'+q,headers,REQUEST_TIMEOUT_MS));
    sites=nearbyStations(payload,point);
  }catch{return result(null,'NIBIO: stasjonslisten er utilgjengelig','unavailable');}
  if(!sites.length)return result(null,'NIBIO: ingen aktuell målestasjon innen 35 km','no-coverage');
  const results=await Promise.allSettled(sites.map(async station=>{
    const [elements,rows]=await Promise.all([
      cached('nibio66-elements:'+station.stationId,24*HOUR_MS,()=>fetchJson(BASE+'/weatherstation/getelementtypes?weatherStationId='+station.stationId,headers,REQUEST_TIMEOUT_MS)),
      // Cache raw rows, not the parsed measurement: recheck age on every use.
      cached('nibio66-solar:'+station.stationId+':'+Math.floor(now/HOUR_MS),10*60000,()=>fetchJson(observationsUrl(station.stationId,now),headers,REQUEST_TIMEOUT_MS))
    ]);
    if(!hasSolarParameter(elements))return null;
    return solarReading(rows,station,now);
  }));
  const readings=results.filter(r=>r.status==='fulfilled'&&r.value).map(r=>r.value).sort((a,b)=>distanceKm(point,a)-distanceKm(point,b));
  if(readings.length)return result(readings[0],'fersk NIBIO-måling (timesmiddel)','ok');
  if(results.every(r=>r.status==='rejected'))return result(null,'NIBIO: solstrålingskilden er utilgjengelig','unavailable');
  return result(null,'NIBIO: ingen fersk kontrollert solstrålingsmåling','no-fresh-measurement');
}

module.exports={collectSolar,nearbyStations,hasSolarParameter,solarReading,observationsUrl,MAX_DISTANCE_KM,MAX_STATIONS,MAX_AGE_MS};

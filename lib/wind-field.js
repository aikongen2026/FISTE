'use strict';
// Bulk sampling pattern from Regatta-app-rev-04/server/route-api.mjs.
// Regional model, not an observation at the fishing position.
const finite=Number.isFinite,MAX_POINTS=4,MAX_AGE_MS=90*60000,MAX_DISTANCE_KM=1.5;
const SOURCE='Open-Meteo vindmodell (flere geografiske punkter)';
const key=p=>p.lat.toFixed(2)+','+p.lon.toFixed(2);
function distanceKm(a,b){const r=Math.PI/180,h=Math.sin((b.lat-a.lat)*r/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((b.lon-a.lon)*r/2)**2;return 12742*Math.asin(Math.min(1,Math.sqrt(h)));}
function selectPoints(points,max=MAX_POINTS){
 const unique=new Map();for(const p of points||[])if(p&&finite(p.lat)&&finite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180&&!unique.has(key(p)))unique.set(key(p),{lat:p.lat,lon:p.lon});
 const rows=[...unique.values()].sort((a,b)=>a.lat-b.lat||a.lon-b.lon);if(rows.length<=max)return rows;
 const picked=[rows.shift()];while(picked.length<max&&rows.length){let best=0,dist=-1;for(let i=0;i<rows.length;i++){const d=Math.min(...picked.map(p=>distanceKm(p,rows[i])));if(d>dist){best=i;dist=d;}}picked.push(rows.splice(best,1)[0]);}return picked;
}
function windUrl(points){
 const vars='wind_speed_10m,wind_direction_10m,wind_gusts_10m,shortwave_radiation,temperature_2m,cloud_cover';
 const query={latitude:points.map(p=>p.lat.toFixed(4)).join(','),longitude:points.map(p=>p.lon.toFixed(4)).join(','),current:vars,hourly:vars,wind_speed_unit:'ms',timeformat:'unixtime',timezone:'UTC',forecast_days:'1',cell_selection:'nearest'};
 return 'https://api.open-meteo.com/v1/forecast?'+Object.entries(query).map(([k,v])=>k+'='+encodeURIComponent(v)).join('&');
}
function parseRow(payload,point,now){
 if(!payload||payload.error||!point)return null;const coords={lat:payload.latitude,lon:payload.longitude};
 if(!finite(coords.lat)||!finite(coords.lon)||distanceKm(point,coords)>30)return null;
 function read(row,units,time){
  if(!row||!finite(time)||Math.abs(time*1000-now)>MAX_AGE_MS||units?.wind_speed_10m!=='m/s'||units?.wind_direction_10m!=='°')return null;
  const speed=row.wind_speed_10m,dir=row.wind_direction_10m,gust=row.wind_gusts_10m;if(!finite(speed)||speed<0||speed>65||!finite(dir)||dir<0||dir>360)return null;
  return {lat:point.lat,lon:point.lon,modelLat:coords.lat,modelLon:coords.lon,wind:speed,windDirection:dir%360,windGust:finite(gust)&&gust>=0&&gust<=90&&units.wind_gusts_10m==='m/s'?gust:null,windTime:new Date(time*1000).toISOString(),windSource:SOURCE,solarRadiation:finite(row.shortwave_radiation)&&row.shortwave_radiation>=0&&row.shortwave_radiation<=1600&&units.shortwave_radiation==='W/m²'?row.shortwave_radiation:null,solarTime:new Date(time*1000).toISOString(),modelTemp:finite(row.temperature_2m)&&units.temperature_2m==='°C'?row.temperature_2m:null,modelCloud:finite(row.cloud_cover)&&units.cloud_cover==='%'?row.cloud_cover:null};
 }
 const current=read(payload.current,payload.current_units,payload.current?.time);if(current)return current;
 const h=payload.hourly||{},times=Array.isArray(h.time)?h.time:[];const order=times.map((t,i)=>({t,i})).filter(x=>finite(x.t)).sort((a,b)=>Math.abs(a.t*1000-now)-Math.abs(b.t*1000-now));
 for(const {t,i} of order){if(Math.abs(t*1000-now)>MAX_AGE_MS)break;const row=read({wind_speed_10m:h.wind_speed_10m?.[i],wind_direction_10m:h.wind_direction_10m?.[i],wind_gusts_10m:h.wind_gusts_10m?.[i],shortwave_radiation:h.shortwave_radiation?.[i],temperature_2m:h.temperature_2m?.[i],cloud_cover:h.cloud_cover?.[i]},payload.hourly_units,t);if(row)return row;}return null;
}
function parseField(payload,points,now=Date.now()){const rows=Array.isArray(payload)?payload:points.length===1?[payload]:[];if(rows.length!==points.length)return [];return rows.map((row,i)=>parseRow(row,points[i],now)).filter(Boolean);}
async function fetchField(points,{cached,fetchJson,userAgent,now=Date.now(),fetchWeather=null}){
 const selected=selectPoints(points);if(!selected.length)return [];
 const cacheKey='wind65:'+selected.map(p=>p.lat.toFixed(4)+','+p.lon.toFixed(4)).join('|');
 const rows=await cached(cacheKey,10*60000,async()=>{try{return parseField(await fetchJson(windUrl(selected),{'User-Agent':userAgent},5000),selected,now);}catch{return [];}});
 const valid=rows.filter(row=>finite(Date.parse(row.windTime))&&Math.abs(Date.parse(row.windTime)-now)<=MAX_AGE_MS);
 if(typeof fetchWeather!=='function')return valid;
 const missing=selected.filter(p=>!valid.some(r=>key(r)===key(p)));
 const fallback=await Promise.all(missing.map(async point=>{try{
  const w=await fetchWeather(point.lat,point.lon);
  if(!finite(w?.wind)||!finite(w.windDirection)||!finite(Date.parse(w.observedAt))||Math.abs(Date.parse(w.observedAt)-now)>MAX_AGE_MS)return null;
  return {...point,modelLat:point.lat,modelLon:point.lon,wind:w.wind,windDirection:w.windDirection,windGust:w.windGust??null,windTime:w.observedAt,windSource:'MET Norway værmodell (lokalt oppslag)',modelTemp:w.temp,modelCloud:w.cloud,solarRadiation:null,solarTime:null};
 }catch{return null;}}));
 return [...valid,...fallback.filter(Boolean)];
}
function atPoint(rows,point,fallback,now=Date.now()){
 let best=null,d=Infinity;for(const row of rows||[]){if(!finite(Date.parse(row.windTime))||Math.abs(Date.parse(row.windTime)-now)>MAX_AGE_MS)continue;const dist=distanceKm(row,point);if(dist<d){best=row;d=dist;}}
 if(!best||d>MAX_DISTANCE_KM){if(!fallback)return null;const valid=finite(fallback.wind)&&finite(fallback.windDirection)&&finite(Date.parse(fallback.observedAt))&&Math.abs(Date.parse(fallback.observedAt)-now)<=MAX_AGE_MS;return {...fallback,wind:valid?fallback.wind:null,windDirection:valid?fallback.windDirection:null,windGust:valid?fallback.windGust??null:null,windSource:valid?'MET Norway værmodell (søkeområdets referansepunkt)':'Vinddata mangler',windTime:valid?fallback.observedAt:null,windSampleDistanceKm:null};}
 return {...(fallback||{}),wind:best.wind,windDirection:best.windDirection,windGust:best.windGust,windTime:best.windTime,windSource:best.windSource,windModelLat:best.modelLat,windModelLon:best.modelLon,windSampleDistanceKm:+d.toFixed(2),solarRadiation:best.solarRadiation??null,solarTime:best.solarTime??null,temp:best.modelTemp??fallback?.temp??null,cloud:best.modelCloud??fallback?.cloud??null};
}
module.exports={selectPoints,parseField,fetchField,atPoint,windUrl,distanceKm,MAX_POINTS};

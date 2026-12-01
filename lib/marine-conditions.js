'use strict';

const coastal=require('./coastal-forecast');
const HOUR=3600000,MAX_TIME_OFFSET=90*60000,MAX_OPENMETEO_DISTANCE=20;
const OM_SOURCE='Open-Meteo Marine modell',OM_URL='https://open-meteo.com/en/docs/marine-weather-api';
const VARIABLES='wave_height,wave_direction,wave_period,sea_surface_temperature,sea_level_height_msl,ocean_current_velocity,ocean_current_direction';
const finite=Number.isFinite;
const validPoint=p=>p&&finite(p.lat)&&finite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;
const iso=t=>new Date(t).toISOString();
const round=(n,places=3)=>Number(n.toFixed(places));
const inRange=(n,lo,hi)=>finite(n)&&n>=lo&&n<=hi?n:null;
const nowValue=n=>n instanceof Date?n.getTime():finite(n)?n:Date.now();
const explicitTime=value=>typeof value==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)?Date.parse(value):NaN;
const FIELDS={
  seaTemp:{key:'sea_surface_temperature',inputUnit:'°C',unit:'°C',min:-3,max:40},
  waveHeight:{key:'wave_height',inputUnit:'m',unit:'m',min:0,max:30},
  waveDirection:{key:'wave_direction',inputUnit:'°',unit:'° fra',min:0,max:360,direction:true},
  wavePeriod:{key:'wave_period',inputUnit:'s',unit:'s',min:0,max:60},
  waveMaxHeight:{unit:'m',min:0,max:60},
  currentVelocity:{key:'ocean_current_velocity',inputUnit:'km/h',unit:'km/t',min:0,max:54},
  currentDirection:{key:'ocean_current_direction',inputUnit:'°',unit:'° mot',min:0,max:360,direction:true},
  seaLevel:{key:'sea_level_height_msl',inputUnit:'m',unit:'m',min:-15,max:15},
  tideTrend3h:{unit:'m / 3 t',min:-30,max:30}
};

function empty(now,status='unavailable',source=null){
  return {available:false,status,...Object.fromEntries(Object.keys(FIELDS).map(k=>[k,null])),tideState:null,nextHigh:null,nextLow:null,
    observedAt:null,forecastAt:null,modelIssuedAt:null,source,sourceUrl:null,kind:'forecast',estimated:true,checkedAt:iso(now),
    modelPosition:null,distanceKm:null,fieldSources:{},fieldTimes:{},fieldUnits:{},fieldMetadata:{},fieldStatus:Object.fromEntries(Object.keys(FIELDS).map(k=>[k,'missing']))};
}

function openMeteoTime(value,timeUnit,payload){
  if(finite(value)&&timeUnit==='unixtime')return value*1000;
  const explicit=explicitTime(value);if(finite(explicit))return explicit;
  // Offsetless API strings are safe only when the response confirms UTC.
  if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)&&payload.utc_offset_seconds===0)return Date.parse(value+'Z');
  return NaN;
}

function put(out,field,value,time,metadata){
  if(value===null)return;
  out[field]=FIELDS[field]?.direction?value%360:round(value);
  const meta={...metadata,validAt:iso(time),unit:FIELDS[field].unit};
  out.fieldSources[field]=meta.source;out.fieldTimes[field]=meta.validAt;out.fieldUnits[field]=meta.unit;out.fieldMetadata[field]=meta;out.fieldStatus[field]='ok';
}

function parseOpenMeteo(payload,point,{now=Date.now()}={}){
  now=nowValue(now);const out=empty(now,'invalid-data',OM_SOURCE);out.sourceUrl=OM_URL;
  if(!validPoint(point)||!payload||payload.error)return out;
  const position={lat:payload.latitude,lon:payload.longitude};if(!validPoint(position))return out;
  const distance=coastal.distanceKm(point,position);out.modelPosition=position;out.distanceKm=round(distance,2);
  if(distance>MAX_OPENMETEO_DISTANCE)return {...out,status:'outside-local-coverage'};
  const metadata={source:OM_SOURCE,sourceUrl:OM_URL,kind:'forecast',modelPosition:position,distanceKm:out.distanceKm,issuedAt:null,issuance:'not-provided-by-api'};
  const current=payload.current||{},hourly=payload.hourly||{},rows=[];
  const currentTime=openMeteoTime(current.time,payload.current_units?.time,payload);
  if(finite(currentTime))rows.push({time:currentTime,values:current,units:payload.current_units||{},current:true});
  const times=Array.isArray(hourly.time)?hourly.time:[];
  const hourlyRows=times.slice(0,72).map((value,index)=>({time:openMeteoTime(value,payload.hourly_units?.time,payload),values:Object.fromEntries(Object.values(FIELDS).filter(s=>s.key).map(s=>[s.key,hourly[s.key]?.[index]])),units:payload.hourly_units||{},current:false})).filter(r=>finite(r.time));
  rows.push(...hourlyRows);
  const near=rows.filter(r=>Math.abs(r.time-now)<=MAX_TIME_OFFSET).sort((a,b)=>Math.abs(a.time-now)-Math.abs(b.time-now)||Number(b.current)-Number(a.current)||a.time-b.time);
  const value=(row,field)=>{const s=FIELDS[field];return row.units[s.key]===s.inputUnit?inRange(row.values[s.key],s.min,s.max):null;};
  const readField=field=>{
    const row=near.find(r=>value(r,field)!==null);if(row)put(out,field,value(row,field),row.time,metadata);
  };
  for(const field of ['seaTemp','seaLevel'])readField(field);
  for(const family of [['waveHeight','waveDirection','wavePeriod'],['currentVelocity','currentDirection']]){
    const row=near.find(r=>value(r,family[0])!==null);if(!row)continue;
    for(const field of family)put(out,field,value(row,field),row.time,metadata);
  }
  const levelRows=hourlyRows.filter(r=>value(r,'seaLevel')!==null).sort((a,b)=>a.time-b.time);
  const base=levelRows.filter(r=>Math.abs(r.time-now)<=MAX_TIME_OFFSET).sort((a,b)=>Math.abs(a.time-now)-Math.abs(b.time-now)||a.time-b.time)[0];
  if(base){
    const future=levelRows.find(r=>r.time===base.time+3*HOUR);
    if(future){
      put(out,'tideTrend3h',value(future,'seaLevel')-value(base,'seaLevel'),base.time,{...metadata,periodEnd:iso(future.time),derivation:'future-3-hour-change'});
      out.tideState=out.tideTrend3h>0.03?'stigende':out.tideTrend3h<-0.03?'fallende':'nesten stille';
    }
  }
  // Require contiguous hourly points; gaps are not artificial high/low water.
  for(let i=1;i<levelRows.length-1;i++){
    const before=levelRows[i-1],row=levelRows[i],after=levelRows[i+1];
    if(row.time<=now||row.time>now+30*HOUR||row.time-before.time!==HOUR||after.time-row.time!==HOUR)continue;
    const a=value(before,'seaLevel'),b=value(row,'seaLevel'),c=value(after,'seaLevel');
    const extremum={time:iso(row.time),level:round(b,2),source:OM_SOURCE,kind:'forecast',modelPosition:position,distanceKm:out.distanceKm};
    if(!out.nextHigh&&b>=a&&b>c)out.nextHigh=extremum;
    if(!out.nextLow&&b<=a&&b<c)out.nextLow=extremum;
    if(out.nextHigh&&out.nextLow)break;
  }
  out.available=['seaTemp','waveHeight','currentVelocity','seaLevel'].some(k=>finite(out[k]));
  out.status=out.available?'ok':near.length?'empty':'stale';
  const validTimes=Object.values(out.fieldTimes).map(explicitTime).filter(finite).sort((a,b)=>Math.abs(a-now)-Math.abs(b-now));
  out.observedAt=validTimes.length?iso(validTimes[0]):null;out.forecastAt=out.observedAt;
  return out;
}

function usable(provider,field,point,now,maxDistance){
  const spec=FIELDS[field],meta=provider?.fieldMetadata?.[field];
  if(!provider?.available||!spec||inRange(provider[field],spec.min,spec.max)===null||!meta||meta.unit!==spec.unit)return false;
  const time=explicitTime(meta.validAt),position=meta.modelPosition;
  if(!finite(time)||Math.abs(time-now)>MAX_TIME_OFFSET||!validPoint(position)||coastal.distanceKm(point,position)>maxDistance)return false;
  if(meta.issuedAt){const issued=explicitTime(meta.issuedAt);if(!finite(issued)||issued>now+10*60000||now-issued>36*HOUR)return false;}
  return true;
}

function barentsWaveProvider(collection,point,now){
  const candidates=[];
  for(const feature of (Array.isArray(collection?.features)?collection.features:[]).slice(0,300)){
    const p=feature?.properties,c=feature?.geometry?.type==='Point'?feature.geometry.coordinates:null;
    const position=Array.isArray(c)?{lat:c[1],lon:c[0]}:null;
    const time=explicitTime(p?.forecastAt),issued=explicitTime(p?.modelIssuedAt);
    if(!validPoint(position)||!finite(time)||Math.abs(time-now)>MAX_TIME_OFFSET||!finite(issued)||issued>now+10*60000||now-issued>18*HOUR||time<issued||inRange(p?.waveHeight,0,30)===null)continue;
    const distance=coastal.distanceKm(point,position);if(distance>5)continue;
    candidates.push({p,position,time,issued,distance});
  }
  candidates.sort((a,b)=>a.distance-b.distance||Math.abs(a.time-now)-Math.abs(b.time-now));
  if(!candidates.length)return null;
  const {p,position,time,issued,distance}=candidates[0],out=empty(now,'ok',coastal.BW_SOURCE);
  out.available=true;out.modelPosition=position;out.distanceKm=round(distance,2);out.sourceUrl=coastal.BW_URL;
  const meta={source:coastal.BW_SOURCE,sourceUrl:coastal.BW_URL,kind:'forecast',issuedAt:iso(issued),modelPosition:position,distanceKm:out.distanceKm,modelName:p.modelName||null};
  for(const field of ['waveHeight','wavePeriod','waveMaxHeight']){
    if(field==='waveMaxHeight'&&p[field]<p.waveHeight)continue;
    put(out,field,inRange(p[field],FIELDS[field].min,FIELDS[field].max),time,meta);
  }
  // Do not invent whether the provider's bearing is FROM or TO. The adapter
  // can enable this field once its documented convention has been confirmed.
  if(p.waveDirectionConvention==='from')put(out,'waveDirection',inRange(p.waveDirection,0,360),time,meta);
  return out;
}

function compose(point,{met=null,openMeteo=null,barentsWatch=null}={}, {now=Date.now()}={}){
  now=nowValue(now);const out=empty(now);out.point=validPoint(point)?{...point}:null;
  out.sourceStatus={met:met?.status||'unavailable',openMeteo:openMeteo?.status||'unavailable',barentsWatch:barentsWatch?.status||'unavailable'};
  out.caveat='Marine verdier er modellvarsler, ikke målinger ved fiskepunktet. Kilde, tid og modellpunkt kan variere mellom feltene. Vannstand har globalt middelvann som referanse; dataene skal ikke brukes til navigasjon.';
  if(!validPoint(point))return {...out,status:'invalid-location'};
  function copy(provider,field,limit){
    if(!usable(provider,field,point,now,limit))return false;
    put(out,field,provider[field],explicitTime(provider.fieldMetadata[field].validAt),{...provider.fieldMetadata[field],sourceUrl:provider.fieldMetadata[field].sourceUrl||provider.sourceUrl||null});return true;
  }
  for(const provider of [met,openMeteo])if(copy(provider,'seaTemp',provider===met?15:MAX_OPENMETEO_DISTANCE))break;
  for(const provider of [met,openMeteo]){
    const limit=provider===met?15:MAX_OPENMETEO_DISTANCE;
    if(!copy(provider,'currentVelocity',limit))continue;
    if(provider.fieldTimes?.currentDirection===provider.fieldTimes?.currentVelocity)copy(provider,'currentDirection',limit);
    break;
  }
  const bw=barentsWaveProvider(barentsWatch,point,now);
  out.barentsWatchUsed=false;
  for(const provider of [bw,met,openMeteo]){
    const limit=provider===bw?5:provider===met?15:MAX_OPENMETEO_DISTANCE;
    if(!copy(provider,'waveHeight',limit))continue;
    const heightTime=provider.fieldMetadata.waveHeight.validAt;
    for(const field of ['waveDirection','wavePeriod','waveMaxHeight'])if(provider.fieldMetadata?.[field]?.validAt===heightTime)copy(provider,field,limit);
    out.barentsWatchUsed=provider===bw;break;
  }
  if(barentsWatch?.available)out.sourceStatus.barentsWatch=out.barentsWatchUsed?'used-for-current-analysis':'no-local-forecast-within-current-time-window';
  copy(openMeteo,'seaLevel',MAX_OPENMETEO_DISTANCE);
  if(copy(openMeteo,'tideTrend3h',MAX_OPENMETEO_DISTANCE))out.tideState=openMeteo.tideState;
  if(out.seaLevel!==null||out.tideTrend3h!==null){out.nextHigh=openMeteo?.nextHigh||null;out.nextLow=openMeteo?.nextLow||null;}
  const core=['seaTemp','waveHeight','currentVelocity','seaLevel'];
  out.available=core.some(k=>finite(out[k]));out.status=out.available?core.every(k=>finite(out[k]))?'ok':'partial':'unavailable';
  out.sources=[...new Set(Object.values(out.fieldSources))];out.source=out.sources.join(' + ')||'Marine kilder utilgjengelige';
  const metadata=Object.values(out.fieldMetadata).sort((a,b)=>Math.abs(explicitTime(a.validAt)-now)-Math.abs(explicitTime(b.validAt)-now));
  if(metadata.length){out.observedAt=metadata[0].validAt;out.forecastAt=out.observedAt;out.modelPosition=metadata[0].modelPosition;out.distanceKm=metadata[0].distanceKm;out.modelIssuedAt=metadata[0].issuedAt||null;out.sourceUrl=out.sources.length===1?metadata[0].sourceUrl||null:null;}
  return out;
}

function revalidateForPoint(marine,point,{now=Date.now()}={}){
  now=nowValue(now);const out=empty(now);out.point=validPoint(point)?{...point}:null;
  out.sourceStatus={...(marine?.sourceStatus||{})};out.barentsWatchUsed=false;
  out.caveat=marine?.caveat||'Marine modellverdier gjelder oppgitte modellpunkter, ikke målinger ved fiskepunktet.';
  const limits=new Map([[coastal.MET_SOURCE,15],[OM_SOURCE,MAX_OPENMETEO_DISTANCE],[coastal.BW_SOURCE,5]]);
  function copy(field){
    const meta=marine?.fieldMetadata?.[field],limit=limits.get(meta?.source);
    if(!validPoint(point)||!finite(limit)||meta?.kind!=='forecast'||!usable(marine,field,point,now,limit))return false;
    if(meta.source===coastal.BW_SOURCE){
      const issued=explicitTime(meta.issuedAt);if(!finite(issued)||now-issued>18*HOUR)return false;
    }
    put(out,field,marine[field],explicitTime(meta.validAt),{...meta,modelPosition:{...meta.modelPosition},distanceKm:round(coastal.distanceKm(point,meta.modelPosition),2)});
    return true;
  }
  function sameFamily(magnitude,field){
    const a=marine?.fieldMetadata?.[magnitude],b=marine?.fieldMetadata?.[field];
    return a&&b&&a.source===b.source&&a.validAt===b.validAt&&validPoint(a.modelPosition)&&validPoint(b.modelPosition)&&coastal.distanceKm(a.modelPosition,b.modelPosition)<.001;
  }
  if(!validPoint(point))return {...out,status:'invalid-location',sources:[],source:'Marine kilder utilgjengelige'};
  copy('seaTemp');
  if(copy('currentVelocity')&&sameFamily('currentVelocity','currentDirection'))copy('currentDirection');
  if(copy('waveHeight')){
    for(const field of ['waveDirection','wavePeriod','waveMaxHeight']){
      if(field==='waveMaxHeight'&&marine[field]<marine.waveHeight)continue;
      if(sameFamily('waveHeight',field))copy(field);
    }
    out.barentsWatchUsed=out.fieldSources.waveHeight===coastal.BW_SOURCE;
  }
  if(marine?.barentsWatchUsed&&!out.barentsWatchUsed)out.sourceStatus.barentsWatch='not-valid-at-fishing-point';
  for(const field of ['seaLevel','tideTrend3h'])if(marine?.fieldMetadata?.[field]?.source===OM_SOURCE)copy(field);
  if(out.tideTrend3h!==null)out.tideState=out.tideTrend3h>0.03?'stigende':out.tideTrend3h<-0.03?'fallende':'nesten stille';
  if(out.seaLevel!==null||out.tideTrend3h!==null){
    for(const field of ['nextHigh','nextLow']){
      const value=marine?.[field],time=explicitTime(value?.time);
      if(value?.source!==OM_SOURCE||value?.kind!=='forecast'||!validPoint(value?.modelPosition)||inRange(value?.level,-15,15)===null||!finite(time)||time<=now||time>now+30*HOUR)continue;
      const distance=coastal.distanceKm(point,value.modelPosition);if(distance>MAX_OPENMETEO_DISTANCE)continue;
      out[field]={...value,time:iso(time),modelPosition:{...value.modelPosition},distanceKm:round(distance,2)};
    }
  }
  const core=['seaTemp','waveHeight','currentVelocity','seaLevel'];
  out.available=core.some(k=>finite(out[k]));out.status=out.available?core.every(k=>finite(out[k]))?'ok':'partial':'unavailable';
  out.sources=[...new Set(Object.values(out.fieldSources))];out.source=out.sources.join(' + ')||'Marine kilder utilgjengelige';
  const metadata=Object.values(out.fieldMetadata).sort((a,b)=>Math.abs(explicitTime(a.validAt)-now)-Math.abs(explicitTime(b.validAt)-now));
  if(metadata.length){out.observedAt=metadata[0].validAt;out.forecastAt=out.observedAt;out.modelPosition=metadata[0].modelPosition;out.distanceKm=metadata[0].distanceKm;out.modelIssuedAt=metadata[0].issuedAt||null;out.sourceUrl=out.sources.length===1?metadata[0].sourceUrl||null:null;}
  return out;
}

function openMeteoUrl(point){
  const p=new URLSearchParams({latitude:point.lat.toFixed(4),longitude:point.lon.toFixed(4),timezone:'UTC',timeformat:'unixtime',wind_speed_unit:'kmh',length_unit:'metric',forecast_days:'2',cell_selection:'sea',current:VARIABLES,hourly:VARIABLES});
  return 'https://marine-api.open-meteo.com/v1/marine?'+p;
}

async function collect(point,{fetchJson,cached=(_key,_ttl,load)=>load(),userAgent,now=Date.now()}={}){
  now=nowValue(now);if(!validPoint(point)||typeof fetchJson!=='function')return compose(point,{}, {now});
  const options={fetchJson,cached,userAgent,now,timeoutMs:6500};
  const latitudeSpan=5/111.2,longitudeSpan=latitudeSpan/Math.max(.2,Math.cos(point.lat*Math.PI/180));
  const bounds={west:Math.max(-180,point.lon-longitudeSpan),east:Math.min(180,point.lon+longitudeSpan),south:Math.max(-90,point.lat-latitudeSpan),north:Math.min(90,point.lat+latitudeSpan)};
  const [met,barentsWatch,openMeteo]=await Promise.all([
    coastal.fetchMetMarine(point,options),
    coastal.collectWaves(bounds,{...options,maxFeatures:200}),
    (async()=>{try{const url=openMeteoUrl(point),payload=await cached('om-marine66:'+url,10*60000,()=>fetchJson(url,{'User-Agent':userAgent||'Fiste/66',Accept:'application/json'},6500));return parseOpenMeteo(payload,point,{now});}catch{return empty(now,'unavailable',OM_SOURCE);}})()
  ]);
  return compose(point,{met,barentsWatch,openMeteo},{now});
}

module.exports={collect,compose,revalidateForPoint,parseOpenMeteo,openMeteoUrl,openMeteoTime,barentsWaveProvider,OM_SOURCE,OM_URL};

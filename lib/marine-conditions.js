'use strict';

const coastal=require('./coastal-forecast');
const havvarsel=require('./havvarsel');
const kartverket=require('./kartverket-waterlevel');
const barentsPoint=require('./barentswatch-point');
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
const pointKey=p=>validPoint(p)?p.lat.toFixed(4)+','+p.lon.toFixed(4):null;
// Regional fallback stays server-side; it is not duplicated in API responses.
const regionalFallbacks=new WeakMap();
const FIELDS={
  seaTemp:{key:'sea_surface_temperature',inputUnit:'°C',unit:'°C',min:-3,max:40},
  seaTempTrend3h:{unit:'°C / 3 t',min:-15,max:15},
  salinity:{unit:'‰',min:0,max:45},
  waveHeight:{key:'wave_height',inputUnit:'m',unit:'m',min:0,max:30},
  waveDirection:{key:'wave_direction',inputUnit:'°',unit:'° fra',min:0,max:360,direction:true},
  wavePeriod:{key:'wave_period',inputUnit:'s',unit:'s',min:0,max:60},
  waveMaxHeight:{unit:'m',min:0,max:60},
  currentVelocity:{key:'ocean_current_velocity',inputUnit:'km/h',unit:'km/t',min:0,max:54},
  currentDirection:{key:'ocean_current_direction',inputUnit:'°',unit:'° mot',min:0,max:360,direction:true},
  seaLevel:{key:'sea_level_height_msl',inputUnit:'m',unit:'m',min:-15,max:15},
  tidePrediction:{unit:'m',min:-15,max:15},
  tideTrend3h:{unit:'m / 3 t',min:-30,max:30}
};

function empty(now,status='unavailable',source=null){
  return {available:false,status,...Object.fromEntries(Object.keys(FIELDS).map(k=>[k,null])),tideState:null,nextHigh:null,nextLow:null,
    waveDirectionCheck:null,observedAt:null,forecastAt:null,modelIssuedAt:null,source,sourceUrl:null,kind:'forecast',estimated:true,checkedAt:iso(now),
    modelPosition:null,distanceKm:null,seaLevelReference:null,fieldSources:{},fieldTimes:{},fieldUnits:{},fieldMetadata:{},fieldStatus:Object.fromEntries(Object.keys(FIELDS).map(k=>[k,'missing']))};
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
  if(out.seaLevel!==null){out.seaLevelReference='MSL';out.fieldMetadata.seaLevel.reference='Middelvann (global modell)';out.fieldMetadata.seaLevel.ref='MSL';}
  for(const family of [['waveHeight','waveDirection','wavePeriod'],['currentVelocity','currentDirection']]){
    const row=near.find(r=>value(r,family[0])!==null);if(!row)continue;
    for(const field of family)put(out,field,value(row,field),row.time,metadata);
  }
  const levelRows=hourlyRows.filter(r=>value(r,'seaLevel')!==null).sort((a,b)=>a.time-b.time);
  const base=levelRows.filter(r=>Math.abs(r.time-now)<=MAX_TIME_OFFSET).sort((a,b)=>Math.abs(a.time-now)-Math.abs(b.time-now)||a.time-b.time)[0];
  if(base){
    const future=levelRows.find(r=>r.time===base.time+3*HOUR);
    if(future){
      put(out,'tideTrend3h',value(future,'seaLevel')-value(base,'seaLevel'),base.time,{...metadata,periodEnd:iso(future.time),derivation:'future-3-hour-change',ref:'MSL',reference:'Middelvann (global modell)'});
      out.tideState=out.tideTrend3h>0.03?'stigende':out.tideTrend3h<-0.03?'fallende':'nesten stille';
    }
  }
  // Require contiguous hourly points; gaps are not artificial high/low water.
  for(let i=1;i<levelRows.length-1;i++){
    const before=levelRows[i-1],row=levelRows[i],after=levelRows[i+1];
    if(row.time<=now||row.time>now+30*HOUR||row.time-before.time!==HOUR||after.time-row.time!==HOUR)continue;
    const a=value(before,'seaLevel'),b=value(row,'seaLevel'),c=value(after,'seaLevel');
    const extremum={time:iso(row.time),level:round(b,2),source:OM_SOURCE,kind:'forecast',modelPosition:position,distanceKm:out.distanceKm,ref:'MSL',reference:'Middelvann (global modell)'};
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
  // A distance threshold alone cannot identify the nearest wet model cell:
  // points only 260 m apart at Strømtangen fall on different NorKyst cells.
  if([havvarsel.SOURCE,barentsPoint.SOURCE].includes(meta.source)&&pointKey(meta.queryPosition)!==pointKey(point))return false;
  if(['observation','estimated-observation'].includes(meta.kind)&&time>now+5*60000)return false;
  if(meta.source===kartverket.SOURCE&&['seaLevel','tidePrediction','tideTrend3h'].includes(field)&&meta.ref!=='CD')return false;
  if(meta.issuedAt){const issued=explicitTime(meta.issuedAt);if(!finite(issued)||issued>now+10*60000||now-issued>36*HOUR)return false;}
  return true;
}

// BarentsWatch point waves have no documented FROM/TO convention for
// totalMeanWaveDirection. Fill only the bearing from a model that documents
// FROM, valid within the same time window, and label it as another source.
// Height, period and maximum stay with BarentsWatch.
const DIRECTION_FALLBACK_LIMITS={[coastal.MET_SOURCE]:15,[OM_SOURCE]:MAX_OPENMETEO_DISTANCE};
const DIRECTION_FALLBACK_NOTE='Retning FRA fra annen modell enn bølgehøyden; BarentsWatch-punktet dokumenterer ikke FRA/MOT.';
const angleDiff=(a,b)=>{const d=Math.abs(a-b)%360;return d>180?360-d:d;};
function fillWaveDirection(out,providers,point,now){
  if(finite(out.waveDirection)||out.fieldSources.waveHeight!==barentsPoint.SOURCE)return false;
  const heightTime=explicitTime(out.fieldMetadata.waveHeight?.validAt);if(!finite(heightTime))return false;
  for(const provider of providers){
    const meta=provider?.fieldMetadata?.waveDirection,limit=DIRECTION_FALLBACK_LIMITS[meta?.source];
    if(!finite(limit)||!usable(provider,'waveDirection',point,now,limit))continue;
    const time=explicitTime(meta.validAt);if(Math.abs(time-heightTime)>MAX_TIME_OFFSET)continue;
    put(out,'waveDirection',provider.waveDirection,time,{...meta,modelPosition:{...meta.modelPosition},distanceKm:round(coastal.distanceKm(point,meta.modelPosition),2),sourceUrl:meta.sourceUrl||provider.sourceUrl||null,directionFallback:true,pairedHeightSource:barentsPoint.SOURCE,note:DIRECTION_FALLBACK_NOTE});
    return true;
  }
  return false;
}
// Evidence for settling the BarentsWatch convention later: compare its raw
// angle with the documented FROM reference. It never changes waveDirection.
function waveDirectionCheck(out,raw){
  const meta=out.fieldMetadata.waveDirection;
  if(out.fieldSources.waveHeight!==barentsPoint.SOURCE||inRange(raw,0,360)===null||!meta?.directionFallback||!finite(out.waveDirection))return null;
  const differenceDeg=round(angleDiff(raw,out.waveDirection),1);
  return {barentsWatchRaw:raw,reference:out.waveDirection,referenceSource:meta.source,referenceConvention:'from',differenceDeg,
    verdict:differenceDeg<=45?'consistent-with-from':differenceDeg>=135?'consistent-with-to':'inconclusive',validAt:out.fieldMetadata.waveHeight.validAt};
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

function compose(point,{met=null,openMeteo=null,barentsWatch=null,havvarsel:hav=null,kartverket:waterLevel=null,barentsWatchPoint:bwPoint=null}={}, {now=Date.now()}={}){
  now=nowValue(now);const out=empty(now);out.point=validPoint(point)?{...point}:null;
  out.sourceStatus={met:met?.status||'unavailable',openMeteo:openMeteo?.status||'unavailable',barentsWatch:barentsWatch?.status||'unavailable',barentsWatchPoint:bwPoint?.status||'credentials-required',havvarsel:hav?.status||'unavailable',kartverket:waterLevel?.status||'unavailable'};
  out.caveat='Sjøtemperatur, strøm og bølger er modellvarsler ved oppgitte sjøceller. Vannstand viser egen kilde, måle-/beregningstype og høydereferanse. Kildene er ikke navigasjonsgrunnlag.';
  if(!validPoint(point))return {...out,status:'invalid-location'};
  function copy(provider,field,limit){
    if(!usable(provider,field,point,now,limit))return false;
    put(out,field,provider[field],explicitTime(provider.fieldMetadata[field].validAt),{...provider.fieldMetadata[field],distanceKm:round(coastal.distanceKm(point,provider.fieldMetadata[field].modelPosition),2),sourceUrl:provider.fieldMetadata[field].sourceUrl||provider.sourceUrl||null});return true;
  }
  const providerLimit=provider=>provider===hav?havvarsel.MAX_DISTANCE_KM:provider===met?15:MAX_OPENMETEO_DISTANCE;
  for(const provider of [hav,met,openMeteo])if(copy(provider,'seaTemp',providerLimit(provider))){
    if(provider===hav)copy(hav,'seaTempTrend3h',havvarsel.MAX_DISTANCE_KM);
    break;
  }
  copy(hav,'salinity',havvarsel.MAX_DISTANCE_KM);
  for(const provider of [hav,met,openMeteo]){
    const limit=providerLimit(provider);
    if(!copy(provider,'currentVelocity',limit))continue;
    if(provider.fieldTimes?.currentDirection===provider.fieldTimes?.currentVelocity)copy(provider,'currentDirection',limit);
    break;
  }
  const bw=barentsWaveProvider(barentsWatch,point,now);
  out.barentsWatchUsed=false;
  for(const provider of [bwPoint,bw,met,openMeteo]){
    const limit=provider===bwPoint?barentsPoint.MAX_DISTANCE_KM:provider===bw?5:provider===met?15:MAX_OPENMETEO_DISTANCE;
    if(!copy(provider,'waveHeight',limit))continue;
    const heightTime=provider.fieldMetadata.waveHeight.validAt;
    for(const field of ['waveDirection','wavePeriod','waveMaxHeight'])if(provider.fieldMetadata?.[field]?.validAt===heightTime)copy(provider,field,limit);
    out.barentsWatchUsed=provider===bw||provider===bwPoint;break;
  }
  if(fillWaveDirection(out,[met,openMeteo],point,now))out.waveDirectionCheck=waveDirectionCheck(out,bwPoint?.waveDirectionRaw);
  if(barentsWatch?.available)out.sourceStatus.barentsWatch=out.fieldSources.waveHeight===coastal.BW_SOURCE?'used-for-current-analysis':bw?.available?'available-not-selected':'no-local-forecast-within-current-time-window';
  // Keep total water level separate from astronomical tide and preserve datum.
  // Never combine a local chart-datum level with extrema from global MSL.
  const waterProvider=usable(waterLevel,'seaLevel',point,now,2)||usable(waterLevel,'tideTrend3h',point,now,2)?waterLevel:openMeteo;
  const waterLimit=waterProvider===waterLevel?2:MAX_OPENMETEO_DISTANCE;
  copy(waterProvider,'seaLevel',waterLimit);
  if(copy(waterProvider,'tideTrend3h',waterLimit))out.tideState=waterProvider.tideState;
  if(waterProvider===waterLevel)copy(waterLevel,'tidePrediction',waterLimit);
  if(out.seaLevel!==null||out.tideTrend3h!==null){out.nextHigh=waterProvider?.nextHigh||null;out.nextLow=waterProvider?.nextLow||null;out.seaLevelReference=waterProvider?.seaLevelReference||out.fieldMetadata.seaLevel?.ref||null;}
  const core=['seaTemp','waveHeight','currentVelocity','seaLevel'];
  out.available=core.some(k=>finite(out[k]));out.status=out.available?core.every(k=>finite(out[k]))?'ok':'partial':'unavailable';
  out.sources=[...new Set(Object.values(out.fieldSources))];out.source=out.sources.join(' + ')||'Marine kilder utilgjengelige';
  const metadata=Object.values(out.fieldMetadata).sort((a,b)=>Math.abs(explicitTime(a.validAt)-now)-Math.abs(explicitTime(b.validAt)-now));
  if(metadata.length){out.observedAt=metadata[0].validAt;out.forecastAt=out.observedAt;out.modelPosition=metadata[0].modelPosition;out.distanceKm=metadata[0].distanceKm;out.modelIssuedAt=metadata[0].issuedAt||null;out.sourceUrl=out.sources.length===1?metadata[0].sourceUrl||null:null;}
  if(hav?.available||bwPoint?.available)regionalFallbacks.set(out,compose(point,{met,openMeteo,barentsWatch,kartverket:waterLevel},{now}));
  return out;
}

function revalidateForPoint(marine,point,{now=Date.now()}={}){
  now=nowValue(now);const out=empty(now);out.point=validPoint(point)?{...point}:null;
  out.sourceStatus={...(marine?.sourceStatus||{})};out.barentsWatchUsed=false;
  out.caveat=marine?.caveat||'Marine modellverdier gjelder oppgitte modellpunkter, ikke målinger ved fiskepunktet.';
  const limits=new Map([[coastal.MET_SOURCE,15],[OM_SOURCE,MAX_OPENMETEO_DISTANCE],[coastal.BW_SOURCE,5],[barentsPoint.SOURCE,barentsPoint.MAX_DISTANCE_KM],[havvarsel.SOURCE,havvarsel.MAX_DISTANCE_KM],[kartverket.SOURCE,2]]);
  function copy(field){
    const meta=marine?.fieldMetadata?.[field],limit=limits.get(meta?.source);
    const allowedKinds=meta?.source===kartverket.SOURCE?['forecast','observation','estimated-observation','tidal-prediction']:['forecast'];
    if(!validPoint(point)||!finite(limit)||!allowedKinds.includes(meta?.kind)||!usable(marine,field,point,now,limit))return false;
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
  if(copy('seaTemp')&&sameFamily('seaTemp','seaTempTrend3h'))copy('seaTempTrend3h');
  copy('salinity');
  if(copy('currentVelocity')&&sameFamily('currentVelocity','currentDirection'))copy('currentDirection');
  if(copy('waveHeight')){
    for(const field of ['waveDirection','wavePeriod','waveMaxHeight']){
      if(field==='waveMaxHeight'&&marine[field]<marine.waveHeight)continue;
      if(sameFamily('waveHeight',field))copy(field);
      else if(field==='waveDirection'&&marine?.fieldMetadata?.waveDirection?.directionFallback&&out.fieldSources.waveHeight===barentsPoint.SOURCE&&Math.abs(explicitTime(marine.fieldMetadata.waveDirection.validAt)-explicitTime(out.fieldMetadata.waveHeight.validAt))<=MAX_TIME_OFFSET)copy(field);
    }
    out.barentsWatchUsed=[coastal.BW_SOURCE,barentsPoint.SOURCE].includes(out.fieldSources.waveHeight);
    const check=marine?.waveDirectionCheck;
    if(check&&out.fieldMetadata.waveDirection?.directionFallback&&check.validAt===out.fieldMetadata.waveHeight?.validAt&&check.reference===out.waveDirection)out.waveDirectionCheck={...check};
  }
  if(marine?.barentsWatchUsed&&!out.barentsWatchUsed)out.sourceStatus[marine.fieldSources?.waveHeight===barentsPoint.SOURCE?'barentsWatchPoint':'barentsWatch']='not-valid-at-fishing-point';
  if(Object.values(marine?.fieldSources||{}).includes(havvarsel.SOURCE)&&!Object.values(out.fieldSources).includes(havvarsel.SOURCE))out.sourceStatus.havvarsel='not-valid-at-fishing-point';
  for(const field of ['seaLevel','tideTrend3h','tidePrediction'])if([OM_SOURCE,kartverket.SOURCE].includes(marine?.fieldMetadata?.[field]?.source))copy(field);
  if(out.tideTrend3h!==null)out.tideState=out.tideTrend3h>0.03?'stigende':out.tideTrend3h<-0.03?'fallende':'nesten stille';
  if(out.seaLevel!==null||out.tideTrend3h!==null){
    const reference=out.fieldMetadata.seaLevel?.ref||out.fieldMetadata.tideTrend3h?.ref||null;
    for(const field of ['nextHigh','nextLow']){
      const value=marine?.[field],time=explicitTime(value?.time);
      const source=out.fieldSources.seaLevel||out.fieldSources.tideTrend3h;
      if(![OM_SOURCE,kartverket.SOURCE].includes(value?.source)||value.source!==source||!['forecast','tidal-prediction'].includes(value?.kind)||!validPoint(value?.modelPosition)||inRange(value?.level,-15,15)===null||!finite(time)||time<=now||time>now+30*HOUR)continue;
      if(reference&&value.ref!==reference)continue;
      const distance=coastal.distanceKm(point,value.modelPosition);if(distance>(value.source===kartverket.SOURCE?2:MAX_OPENMETEO_DISTANCE))continue;
      out[field]={...value,time:iso(time),modelPosition:{...value.modelPosition},distanceKm:round(distance,2)};
    }
    out.seaLevelReference=reference;
  }
  const core=['seaTemp','waveHeight','currentVelocity','seaLevel'];
  out.available=core.some(k=>finite(out[k]));out.status=out.available?core.every(k=>finite(out[k]))?'ok':'partial':'unavailable';
  out.sources=[...new Set(Object.values(out.fieldSources))];out.source=out.sources.join(' + ')||'Marine kilder utilgjengelige';
  const metadata=Object.values(out.fieldMetadata).sort((a,b)=>Math.abs(explicitTime(a.validAt)-now)-Math.abs(explicitTime(b.validAt)-now));
  if(metadata.length){out.observedAt=metadata[0].validAt;out.forecastAt=out.observedAt;out.modelPosition=metadata[0].modelPosition;out.distanceKm=metadata[0].distanceKm;out.modelIssuedAt=metadata[0].issuedAt||null;out.sourceUrl=out.sources.length===1?metadata[0].sourceUrl||null:null;}
  if(regionalFallbacks.has(marine))regionalFallbacks.set(out,regionalFallbacks.get(marine));
  return out;
}

async function refineForPoint(base,point,options={}){
  const now=nowValue(options.now),out=revalidateForPoint(base,point,{now});
  if(!validPoint(point))return out;
  const fallback=revalidateForPoint(regionalFallbacks.get(base),point,{now});
  const [local,localWaves]=await Promise.all([havvarsel.collect(point,{...options,now}),barentsPoint.collect(point,{...options,now})]);
  const localFields=['seaTemp','seaTempTrend3h','salinity','currentVelocity','currentDirection'];
  function clear(field){
    out[field]=null;delete out.fieldMetadata[field];delete out.fieldSources[field];delete out.fieldTimes[field];delete out.fieldUnits[field];out.fieldStatus[field]='missing';
  }
  function copy(provider,field){
    if(!finite(provider?.[field])||!provider.fieldMetadata?.[field])return;
    out[field]=provider[field];out.fieldMetadata[field]={...provider.fieldMetadata[field]};out.fieldSources[field]=provider.fieldSources[field];out.fieldTimes[field]=provider.fieldTimes[field];out.fieldUnits[field]=provider.fieldUnits[field];out.fieldStatus[field]='ok';
  }
  // Failure at a new point must not reuse another point's Havvarsel cell.
  // Reuse only independently validated regional MET/Open-Meteo fallbacks.
  for(const field of localFields){
    if(out.fieldSources[field]===havvarsel.SOURCE)clear(field);
    if(!finite(out[field]))copy(fallback,field);
  }
  for(const family of [['seaTemp','seaTempTrend3h'],['currentVelocity','currentDirection'],['salinity']]){
    if(!finite(local[family[0]]))continue;
    for(const field of family){clear(field);copy(local,field);}
  }
  out.sourceStatus.havvarsel=local.status;
  const waveFields=['waveHeight','wavePeriod','waveMaxHeight','waveDirection'];
  if(out.fieldSources.waveHeight===barentsPoint.SOURCE||finite(localWaves.waveHeight))for(const field of waveFields)clear(field);
  if(!finite(out.waveHeight))for(const field of waveFields)copy(fallback,field);
  if(finite(localWaves.waveHeight))for(const field of waveFields){clear(field);copy(localWaves,field);}
  delete out.waveDirectionCheck;
  if(fillWaveDirection(out,[fallback],point,now))out.waveDirectionCheck=waveDirectionCheck(out,finite(localWaves.waveHeight)?localWaves.waveDirectionRaw:base?.waveDirectionCheck?.barentsWatchRaw);
  out.sourceStatus.barentsWatchPoint=localWaves.status;
  out.available=Object.keys(FIELDS).some(field=>finite(out[field]));
  const validated=revalidateForPoint(out,point,{now});
  if(fallback.available)regionalFallbacks.set(validated,fallback);
  return validated;
}

function openMeteoUrl(point){
  const p=new URLSearchParams({latitude:point.lat.toFixed(4),longitude:point.lon.toFixed(4),timezone:'UTC',timeformat:'unixtime',wind_speed_unit:'kmh',length_unit:'metric',forecast_days:'2',cell_selection:'sea',current:VARIABLES,hourly:VARIABLES});
  return 'https://marine-api.open-meteo.com/v1/marine?'+p;
}

async function collect(point,{fetchJson,fetchText,cached=(_key,_ttl,load)=>load(),userAgent,barentsWatchClient,now=Date.now()}={}){
  now=nowValue(now);if(!validPoint(point)||typeof fetchJson!=='function')return compose(point,{}, {now});
  const options={fetchJson,fetchText,cached,userAgent,barentsWatchClient,now,timeoutMs:6500};
  const latitudeSpan=5/111.2,longitudeSpan=latitudeSpan/Math.max(.2,Math.cos(point.lat*Math.PI/180));
  const bounds={west:Math.max(-180,point.lon-longitudeSpan),east:Math.min(180,point.lon+longitudeSpan),south:Math.max(-90,point.lat-latitudeSpan),north:Math.min(90,point.lat+latitudeSpan)};
  const [met,barentsWatch,openMeteo,hav,waterLevel,bwPoint]=await Promise.all([
    coastal.fetchMetMarine(point,options),
    coastal.collectWaves(bounds,{...options,maxFeatures:200}),
    (async()=>{try{const url=openMeteoUrl(point),payload=await cached('om-marine66:'+url,10*60000,()=>fetchJson(url,{'User-Agent':userAgent||'Fiste/66',Accept:'application/json'},6500));return parseOpenMeteo(payload,point,{now});}catch{return empty(now,'unavailable',OM_SOURCE);}})(),
    havvarsel.collect(point,options),
    typeof fetchText==='function'?kartverket.collect(point,{...options,timeoutMs:9000}):Promise.resolve(empty(now,'unavailable',kartverket.SOURCE)),
    barentsPoint.collect(point,options)
  ]);
  return compose(point,{met,barentsWatch,openMeteo,havvarsel:hav,kartverket:waterLevel,barentsWatchPoint:bwPoint},{now});
}

module.exports={collect,compose,revalidateForPoint,refineForPoint,parseOpenMeteo,openMeteoUrl,openMeteoTime,barentsWaveProvider,OM_SOURCE,OM_URL};

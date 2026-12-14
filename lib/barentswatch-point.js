'use strict';

const coastal=require('./coastal-forecast');
const TOKEN_URL='https://id.barentswatch.no/connect/token';
const API='https://www.barentswatch.no/bwapi/v1/waveforecastpoint/nearest/all';
const SOURCE='BarentsWatch punktbølgevarsel';
const SOURCE_URL='https://www.barentswatch.no/bolgevarsel/';
const DOCUMENTATION_URL='https://developer.barentswatch.no/docs/waveforecast/';
const MAX_DISTANCE_KM=1,MAX_TIME_OFFSET=90*60000;
const finite=Number.isFinite,iso=t=>new Date(t).toISOString();
const validPoint=p=>p&&finite(p.lat)&&finite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;
const nowValue=v=>v instanceof Date?v.getTime():finite(v)?v:Date.now();
const inRange=(v,lo,hi)=>finite(v)&&v>=lo&&v<=hi?v:null;
const explicitTime=t=>typeof t==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/i.test(t)?Date.parse(t):NaN;
const pointKey=p=>p.lon.toFixed(4)+','+p.lat.toFixed(4);
function empty(now,status='unavailable'){
  return {available:false,status,source:SOURCE,sourceUrl:SOURCE_URL,kind:'forecast',estimated:true,checkedAt:iso(now),
    waveHeight:null,wavePeriod:null,waveMaxHeight:null,waveDirection:null,waveDirectionRaw:null,waveDirectionStatus:null,forecastAt:null,observedAt:null,modelIssuedAt:null,
    modelPosition:null,distanceKm:null,fieldSources:{},fieldTimes:{},fieldUnits:{},fieldStatus:{},fieldMetadata:{}};
}
function forecastUrl(point){return API+'?'+new URLSearchParams({x:point.lon.toFixed(4),y:point.lat.toFixed(4)});}
function parsePointWaves(payload,point,{now=Date.now()}={}){
  now=nowValue(now);const out=empty(now,'invalid-data');
  if(!validPoint(point))return {...out,status:'invalid-location'};
  if(!Array.isArray(payload))return out;
  const candidates=payload.slice(0,120).map(row=>({row,time:explicitTime(row?.forecastTime),position:{lat:row?.latitude,lon:row?.longitude}}))
    .filter(({row,time,position})=>finite(time)&&Math.abs(time-now)<=MAX_TIME_OFFSET&&validPoint(position)&&coastal.distanceKm(point,position)<=MAX_DISTANCE_KM&&inRange(row.totalSignificantWaveHeight,0,30)!==null)
    .sort((a,b)=>Math.abs(a.time-now)-Math.abs(b.time-now)||a.time-b.time);
  if(!candidates.length)return {...out,status:payload.length?'no-valid-local-forecast':'empty'};
  const {row,time,position}=candidates[0];
  out.modelPosition=position;out.distanceKm=Number(coastal.distanceKm(point,position).toFixed(2));out.forecastAt=iso(time);out.observedAt=out.forecastAt;
  const fields={waveHeight:[row.totalSignificantWaveHeight,'m',0,30],wavePeriod:[row.totalPeakPeriod,'s',0,60],waveMaxHeight:[row.expectedMaximumWaveHeight,'m',0,60]};
  // A wave model cell that returns exactly 0 m without any peak period carries
  // no wave information (sheltered/enclosed or not wave-active in the model).
  // Keep the 0, but mark it so the UI never presents it as a plain measurement.
  const zeroWithoutPeriod=row.totalSignificantWaveHeight===0&&!(inRange(row.totalPeakPeriod,0,60)>0);
  for(const [field,[raw,unit,lo,hi]] of Object.entries(fields)){
    const value=inRange(raw,lo,hi);if(value===null||field==='waveMaxHeight'&&value<row.totalSignificantWaveHeight)continue;
    out[field]=Number(value.toFixed(3));out.fieldSources[field]=SOURCE;out.fieldTimes[field]=iso(time);out.fieldUnits[field]=unit;out.fieldStatus[field]='ok';
    out.fieldMetadata[field]={source:SOURCE,sourceUrl:SOURCE_URL,kind:'forecast',validAt:iso(time),issuedAt:null,issuance:'not-provided-by-api',unit,modelPosition:{...position},
      queryPosition:{lat:Number(point.lat.toFixed(4)),lon:Number(point.lon.toFixed(4))},distanceKm:out.distanceKm,product:'waveforecastpoint/nearest/all',resolutionM:null,
      upstreamSource:typeof row.source==='string'?row.source.replace(/[^A-Za-z0-9 _-]/g,'').slice(0,50):null,
      qualifier:field==='waveHeight'&&zeroWithoutPeriod?'zero-without-period':null};
  }
  // OpenAPI calls totalMeanWaveDirection "degrees" without a FROM/TO
  // convention. Do not rotate it or present it as a verified compass bearing.
  // The raw angle is kept apart from waveDirection so it can be compared with
  // a documented FROM source (see marine-conditions waveDirectionCheck).
  const rawDirection=inRange(row.totalMeanWaveDirection,0,360);
  out.waveDirectionRaw=rawDirection===null?null:Number((rawDirection%360).toFixed(1));
  out.waveDirectionStatus=rawDirection===null?'not-provided':'convention-not-documented';out.available=true;out.status='ok';
  return out;
}

// Credentials and bearer tokens live only in this closure. Neither is placed
// in the shared forecast cache, request URL, returned data or diagnostic text.
function createClient({clientId,clientSecret,userAgent='Fiste/67',fetchImpl=fetch,clock=Date.now}={}){
  const configured=typeof clientId==='string'&&clientId.trim().length>0&&typeof clientSecret==='string'&&clientSecret.length>0;
  let token=null,expiresAt=0,pending=null,authFailedUntil=0;
  const failure=status=>Object.assign(new Error(status),{sourceStatus:status});
  async function request(url,init,timeout,maxBytes){
    if(timeout<=0)throw failure('timeout');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
    try{
      const response=await fetchImpl(url,{...init,redirect:'error',signal:controller.signal});
      if(!response.ok){
        controller.abort();
        if(response.status===401||response.status===403||url===TOKEN_URL&&response.status===400)throw failure('authentication-failed');
        throw failure(response.status===429?'rate-limited':'unavailable');
      }
      if(response.status===204)return [];
      const declared=Number(response.headers.get('content-length'));if(finite(declared)&&declared>maxBytes){controller.abort();throw failure('response-too-large');}
      const chunks=[];let size=0;
      for await(const chunk of response.body){size+=chunk.byteLength;if(size>maxBytes){controller.abort();throw failure('response-too-large');}chunks.push(Buffer.from(chunk));}
      return JSON.parse(Buffer.concat(chunks,size).toString('utf8'));
    }finally{clearTimeout(timer);}
  }
  async function accessToken(timeout){
    if(clock()<authFailedUntil)throw failure('authentication-failed');
    if(token&&clock()<expiresAt)return token;
    if(pending)return pending;
    pending=(async()=>{
      const body=new URLSearchParams({grant_type:'client_credentials',client_id:clientId,client_secret:clientSecret,scope:'api'}).toString();
      const response=await request(TOKEN_URL,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json','User-Agent':userAgent},body},timeout,64*1024);
      if(typeof response?.access_token!=='string'||!response.access_token.length||response.access_token.length>16384||/[\s\x00-\x1f\x7f]/.test(response.access_token)||String(response.token_type).toLowerCase()!=='bearer'||inRange(response.expires_in,1,86400)===null)throw failure('invalid-token-response');
      token=response.access_token;expiresAt=clock()+Math.max(.5,response.expires_in-Math.min(30,response.expires_in/10))*1000;return token;
    })().catch(error=>{token=null;expiresAt=0;if(error.sourceStatus==='authentication-failed')authFailedUntil=clock()+60000;throw error;}).finally(()=>{pending=null;});
    return pending;
  }
  async function forecast(point,{timeoutMs=6500}={}){
    if(!configured)throw failure('credentials-required');
    if(!validPoint(point))throw failure('invalid-location');
    const budget=Math.max(1000,Math.min(10000,finite(timeoutMs)?timeoutMs:6500)),deadline=clock()+budget;
    try{
      const bearer=await accessToken(budget);
      return await request(forecastUrl(point),{headers:{Authorization:'Bearer '+bearer,Accept:'application/json','User-Agent':userAgent}},deadline-clock(),512*1024);
    }catch(error){if(error.sourceStatus==='authentication-failed'){token=null;expiresAt=0;authFailedUntil=clock()+60000;}throw error;}
  }
  return Object.freeze({configured,forecast});
}

async function collect(point,{barentsWatchClient,cached=(_key,_ttl,load)=>load(),now=Date.now(),timeoutMs=6500}={}){
  now=nowValue(now);
  if(!validPoint(point))return empty(now,'invalid-location');
  if(!barentsWatchClient?.configured||typeof barentsWatchClient.forecast!=='function')return empty(now,'credentials-required');
  try{
    const payload=await cached('bw-point67:'+pointKey(point),10*60000,()=>barentsWatchClient.forecast(point,{timeoutMs}));
    return parsePointWaves(payload,point,{now});
  }catch(error){return empty(now,['authentication-failed','rate-limited','timeout','response-too-large','invalid-token-response'].includes(error?.sourceStatus)?error.sourceStatus:'unavailable');}
}
module.exports={createClient,collect,parsePointWaves,forecastUrl,SOURCE,SOURCE_URL,DOCUMENTATION_URL,MAX_DISTANCE_KM};

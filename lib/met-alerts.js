'use strict';

// The BarentsWatch weather link identifies a MET CAP message. Ask MET for the
// selected position and current messages; CAP identifiers must never be pinned.
const API='https://api.met.no/weatherapi/metalerts/2.0/current.json';
const SOURCE='MET Norway / MetAlerts';
const SOURCE_URL='https://api.met.no/weatherapi/metalerts/2.0/documentation';
const HOUR=3600000, MAX_FEATURES=500, MAX_VERTICES=20000;
const finite=Number.isFinite;
const validPoint=p=>p&&finite(p.lat)&&finite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;
const utcTime=value=>typeof value==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)?Date.parse(value):NaN;
const plain=(value,max=1600)=>typeof value==='string'?value.replace(/<[^>]*>/g,'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'').trim().slice(0,max):'';
const nowValue=value=>value instanceof Date&&finite(value.getTime())?value.getTime():finite(value)?value:Date.now();

function checkedGeometry(geometry) {
  if(!geometry||!['Polygon','MultiPolygon'].includes(geometry.type))return null;
  const polygons=geometry.type==='Polygon'?[geometry.coordinates]:geometry.coordinates;
  if(!Array.isArray(polygons)||!polygons.length||polygons.length>100)return null;
  let count=0;
  for(const polygon of polygons){
    if(!Array.isArray(polygon)||!polygon.length)return null;
    for(const ring of polygon){
      if(!Array.isArray(ring)||ring.length<4)return null;
      count+=ring.length;if(count>MAX_VERTICES)return null;
      if(!ring.every(c=>Array.isArray(c)&&c.length>=2&&finite(c[0])&&finite(c[1])&&Math.abs(c[0])<=180&&Math.abs(c[1])<=90))return null;
      const a=ring[0],b=ring[ring.length-1];if(a[0]!==b[0]||a[1]!==b[1])return null;
    }
  }
  const clean=polygons.map(polygon=>polygon.map(ring=>ring.map(c=>[c[0],c[1]])));
  return {type:geometry.type,coordinates:geometry.type==='Polygon'?clean[0]:clean};
}

// GeoJSON uses longitude,latitude. CAP's raw XML polygons use the reverse order.
// Boundary points count as covered; holes do not count as warning coverage.
function ringContains(ring,point) {
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [ax,ay]=ring[j],[bx,by]=ring[i],px=point.lon,py=point.lat;
    const cross=(px-ax)*(by-ay)-(py-ay)*(bx-ax);
    if(Math.abs(cross)<=1e-10&&px>=Math.min(ax,bx)-1e-10&&px<=Math.max(ax,bx)+1e-10&&py>=Math.min(ay,by)-1e-10&&py<=Math.max(ay,by)+1e-10)return true;
    if((ay>py)!==(by>py)&&px<(bx-ax)*(py-ay)/(by-ay)+ax)inside=!inside;
  }
  return inside;
}
function pointInGeometry(point,geometry) {
  if(!validPoint(point))return false;
  const valid=checkedGeometry(geometry);if(!valid)return false;
  const polygons=valid.type==='Polygon'?[valid.coordinates]:valid.coordinates;
  return polygons.some(p=>ringContains(p[0],point)&&!p.slice(1).some(r=>ringContains(r,point)));
}
function safeWeb(value,fallback) {
  if(typeof value!=='string'||value.length>1600)return fallback;
  try{const url=new URL(value);if(url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&['met.no','www.met.no','yr.no','www.yr.no','api.met.no'].includes(url.hostname))return url.href;}catch{}
  return fallback;
}
function normaliseAlert(feature,point,now,domain,horizonMs) {
  const p=feature?.properties;
  if(!p||p.status!=='Actual'||!['Alert','Update'].includes(p.type||p.msgType)||!['marine','land'].includes(p.geographicDomain))return null;
  if(domain&&p.geographicDomain!==domain)return null;
  const geometry=checkedGeometry(feature.geometry);
  if(!geometry||!pointInGeometry(point,geometry))return null;
  const onset=utcTime(feature.when?.interval?.[0]??p.onset),expires=utcTime(feature.when?.interval?.[1]??p.expires??p.eventEndingTime);
  if(!finite(onset)||!finite(expires)||expires<=now||expires<=onset||onset>now+horizonMs)return null;
  const id=String(p.id??feature.id??'');if(!/^[A-Za-z0-9._-]{1,200}$/.test(id))return null;
  const capUrl='https://api.met.no/weatherapi/metalerts/2.0/current?cap='+encodeURIComponent(id);
  const headline=plain(p.title||p.headline||p.eventAwarenessName||p.event,500).replace(/,\s*\d{4}-\d{2}-\d{2}T[\d:.+Z-]+\s*,\s*\d{4}-\d{2}-\d{2}T[\d:.+Z-]+\s*$/i,'');
  const severity=['Minor','Moderate','Severe','Extreme'].includes(p.severity)?p.severity:'Unknown';
  const rawColor=String(p.riskMatrixColor||'').toLowerCase();
  const color=['yellow','orange','red'].includes(rawColor)?rawColor:severity==='Extreme'?'red':severity==='Severe'?'orange':severity==='Moderate'?'yellow':'unknown';
  return {id,headline,description:plain(p.description),instruction:plain(p.instruction),consequences:plain(p.consequences),severity,color,event:plain(p.event,100),area:plain(p.area,300),onset:new Date(onset).toISOString(),expires:new Date(expires).toISOString(),active:onset<=now,certainty:plain(p.certainty,60),geographicDomain:p.geographicDomain,source:SOURCE,sourceUrl:safeWeb(p.web,capUrl),capUrl,viewUrl:p.geographicDomain==='marine'?'https://www.barentswatch.no/bolgevarsel/weather/'+encodeURIComponent(id):safeWeb(p.web,capUrl),geometry};
}
function normalise(payload,point,{now=Date.now(),freshwater=false,geographicDomain,horizonHours=48}={}) {
  now=nowValue(now);
  const result={available:false,status:'invalid-data',alerts:[],checkedAt:new Date(now).toISOString(),source:SOURCE,sourceUrl:SOURCE_URL};
  if(!validPoint(point))return {...result,status:'invalid-location'};
  if(payload?.type!=='FeatureCollection'||!Array.isArray(payload.features))return result;
  const domain=geographicDomain==='all'?null:geographicDomain==='land'||geographicDomain==='marine'?geographicDomain:freshwater?'land':'marine';
  const horizonMs=Math.max(0,Math.min(48,finite(horizonHours)?horizonHours:48))*HOUR;
  const unique=new Map();
  for(const feature of payload.features.slice(0,MAX_FEATURES)){
    const alert=normaliseAlert(feature,point,now,domain,horizonMs);
    if(alert&&!unique.has(alert.id))unique.set(alert.id,alert);
  }
  const rank={red:3,orange:2,yellow:1,unknown:0};
  const alerts=[...unique.values()].sort((a,b)=>rank[b.color]-rank[a.color]||Date.parse(a.onset)-Date.parse(b.onset));
  return {...result,available:true,status:alerts.length?'ok':'empty',alerts,truncated:payload.features.length>MAX_FEATURES,lastChange:finite(utcTime(payload.lastChange))?new Date(utcTime(payload.lastChange)).toISOString():null};
}
async function collect(point,options={}) {
  const now=nowValue(options.now);
  const empty={available:false,status:'unavailable',alerts:[],checkedAt:new Date(now).toISOString(),source:SOURCE,sourceUrl:SOURCE_URL};
  if(!validPoint(point))return {...empty,status:'invalid-location'};
  if(typeof options.fetchJson!=='function')return empty;
  const domain=options.geographicDomain==='all'?null:options.geographicDomain==='land'||options.geographicDomain==='marine'?options.geographicDomain:options.freshwater?'land':'marine';
  const query=new URLSearchParams({lat:point.lat.toFixed(4),lon:point.lon.toFixed(4),lang:'no'});
  if(domain)query.set('geographicDomain',domain);
  const cache=typeof options.cached==='function'?options.cached:(_key,_ttl,producer)=>producer();
  const timeout=Math.max(1000,Math.min(10000,finite(options.timeoutMs)?options.timeoutMs:6500));
  try{
    // Cache the feed, not its filtered result: expiry is re-evaluated on every use.
    const payload=await cache('met-alerts66:'+query,5*60000,()=>options.fetchJson(API+'?'+query,{'User-Agent':options.userAgent||'Fiste/66','Accept':'application/geo+json,application/json'},timeout));
    return normalise(payload,point,{...options,now});
  }catch{return empty;}
}

module.exports={collect,normalise,pointInGeometry,SOURCE,SOURCE_URL};

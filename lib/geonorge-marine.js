'use strict';
// Public Geonorge/NGU services. Provider names and formats discovered from
// capabilities; unsupported/empty responses never become invented geography.
const WFS='https://wfs.geonorge.no/skwms1/wfs.dybdedata';
const RELIEF='https://wms.geonorge.no/skwms1/wms.havbunnraster3';
const SEDIMENT=['https://geo.ngu.no/api/features/bunnsedimentkornstorrelsedetaljert','https://geo.ngu.no/api/features/bunnsedimentkornstorrelseregionalt'];
const COVERAGE='https://hybasapi.atgcp1-prod.kartverket.cloud';
const finite=Number.isFinite;
const clean=x=>String(x||'').replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').trim().slice(0,180);
const query=(url,q)=>url+'?'+Object.entries(q).map(([k,v])=>encodeURIComponent(k)+'='+encodeURIComponent(v)).join('&');
const validName=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,100}$/.test(x);
const bboxKey=b=>[b.west,b.south,b.east,b.north].map(n=>n.toFixed(5)).join(',');
const limited=b=>b&&[b.west,b.south,b.east,b.north].every(finite)&&b.east>b.west&&b.north>b.south&&b.east-b.west<=.18&&b.north-b.south<=.18;
const inBox=(p,b,pad=.002)=>p.lon>=b.west-pad&&p.lon<=b.east+pad&&p.lat>=b.south-pad&&p.lat<=b.north+pad;
function parseWfs(xml){
 if(typeof xml!=='string'||!/<(?:\w+:)?WFS_Capabilities\b/i.test(xml))return null;
 const types=[...xml.matchAll(/<(?:\w+:)?FeatureType\b[^>]*>([\s\S]*?)<\/(?:\w+:)?FeatureType>/gi)].map(m=>clean(m[1].match(/<(?:\w+:)?Name\b[^>]*>([^<]+)<\//i)?.[1])).filter(validName);
 const find=n=>types.find(t=>t.split(':').pop().toLowerCase()===n.toLowerCase())||null;
 const json=[...xml.matchAll(/<(?:\w+:)?Value\b[^>]*>([^<]+)<\//gi)].map(m=>clean(m[1])).find(v=>/^(application\/(geo\+json|json)|json)$/i.test(v))||null;
 return {shore:find('Kystkontur'),contours:find('Dybdekurve'),shoals:find('Grunne'),json};
}
function parseRelief(xml){
 if(typeof xml!=='string'||!/<(?:WMS_Capabilities|WMT_MS_Capabilities)\b/i.test(xml))return null;
 // Named layer only. Select parent/group if its title indicates seabed relief.
 const rows=[...xml.matchAll(/<Layer\b[^>]*>\s*(?:<Name>([^<]+)<\/Name>\s*)?<Title>([^<]+)<\/Title>/gi)].map(m=>({name:clean(m[1]),title:clean(m[2])})).filter(x=>validName(x.name));
 const best=rows.find(x=>/havbunn|skygge|relieff|hillshade|bathymetr/i.test(x.name+' '+x.title)&&!/5m|25m|5 meter|25 meter/i.test(x.name+' '+x.title))||rows.find(x=>/havbunn|skygge|relieff|hillshade|bathymetr/i.test(x.name+' '+x.title));
 if(!best||!/EPSG:3857|EPSG:900913/i.test(xml)||!/image\/png/i.test(xml))return null;
 return {url:RELIEF,layers:best.name,title:best.title,attribution:'Kartverket · CC BY 4.0',version:'1.3.0',note:'Åpent skyggerelieff; typisk 50 m i norsk kystfarvann. Visning, ikke numerisk dybde.'};
}
function coord(pair){if(!Array.isArray(pair)||pair.length<2||!finite(pair[0])||!finite(pair[1])||Math.abs(pair[0])>180||Math.abs(pair[1])>90)return null;return {lon:pair[0],lat:pair[1]};}
function lineCoords(geometry,b){
 const lines=geometry?.type==='LineString'?[geometry.coordinates]:geometry?.type==='MultiLineString'?geometry.coordinates:[];
 return lines.map(line=>Array.isArray(line)?line.map(coord):[]).filter(line=>line.length>=2&&line.length<=20000&&line.every(Boolean)&&line.some(p=>inBox(p,b)));
}
function gmlLines(xml,b){
 if(typeof xml!=='string'||!/<(?:\w+:)?FeatureCollection\b/i.test(xml)||/ExceptionReport|ServiceException/i.test(xml))return [];
 const out=[];
 // Explicit CRS84 requested; if provider reverses axes, only accept the
 // uniquely local interpretation. Ambiguous/unsupported coordinates rejected.
 for(const m of xml.matchAll(/<(?:\w+:)?posList\b([^>]*)>([^<]+)<\/(?:\w+:)?posList>/gi)){
  if(/srsDimension\s*=\s*["'](?!2["'])/i.test(m[1]))continue;
  const nums=m[2].trim().split(/\s+/).map(Number);if(nums.length<4||nums.length%2||nums.length>40000||!nums.every(finite))continue;
  const a=[],c=[];for(let i=0;i<nums.length;i+=2){a.push(coord([nums[i],nums[i+1]]));c.push(coord([nums[i+1],nums[i]]));}
  const ok=x=>x.every(Boolean)&&x.some(p=>inBox(p,b));
  if(ok(a)!==ok(c))out.push(ok(a)?a:c);
  if(out.length>=300)break;
 }
 return out;
}
function polygonFeature(f,b){
 const g=f?.geometry,rings=g?.type==='Polygon'?[g.coordinates]:g?.type==='MultiPolygon'?g.coordinates:[];
 if(!Array.isArray(rings)||!rings.length)return null;
 const polys=[];for(const poly of rings){if(!Array.isArray(poly)||!poly.length)continue;const r=poly.map(ring=>Array.isArray(ring)?ring.map(coord):[]);if(r.every(ring=>ring.length>=4&&ring.every(Boolean))&&r.flat().length<=20000)polys.push(r);}
 if(!polys.length)return null;
 // Bbox intersection also allows polygons enclosing the whole viewport.
 const ps=polys.flat(2),min=(k)=>ps.reduce((v,p)=>Math.min(v,p[k]),Infinity),max=(k)=>ps.reduce((v,p)=>Math.max(v,p[k]),-Infinity);
 if(max('lon')<b.west||min('lon')>b.east||max('lat')<b.south||min('lat')>b.north)return null;
 return {polys,properties:f.properties||{}};
}
function sedimentLabel(props){
 const preferred=Object.entries(props||{}).filter(([k,v])=>typeof v==='string'&&/kornst|sediment|bunntype|jordart/i.test(k)&&!/kode|code|id$|url|link|kilde|source/i.test(k)).map(([,v])=>clean(v)).filter(v=>/[a-zæøå]/i.test(v)&&v.length<=100);
 return preferred[0]||null;
}
function sedimentKind(label){
 if(!label)return null;const s=label.toLowerCase();
 if(/sand|grus|stein|berg|blok|rock|gravel|cobble|stone/.test(s)&&/mudder|leir|silt|slam|mud|clay/.test(s))return 'mixed';
 if(/berg|stein|blok|rock|cobble|stone/.test(s))return 'hard';
 if(/sand|grus|gravel/.test(s))return 'sand';
 if(/mudder|leir|silt|slam|mud|clay/.test(s))return 'soft';
 return null;
}
function ringContains(p,r){let hit=false;for(let i=0,j=r.length-1;i<r.length;j=i++){const a=r[i],b=r[j];if((a.lat>p.lat)!==(b.lat>p.lat)&&p.lon<(b.lon-a.lon)*(p.lat-a.lat)/(b.lat-a.lat)+a.lon)hit=!hit;}return hit;}
function featureContains(p,f){return f.polys.some(poly=>ringContains(p,poly[0])&&!poly.slice(1).some(r=>ringContains(p,r)));}
function substrateAt(features,point){const matches=(features||[]).filter(f=>featureContains(point,f)).map(f=>f.label).filter(Boolean);const unique=[...new Set(matches)];return unique.length===1?{label:unique[0],kind:sedimentKind(unique[0]),source:'NGU bunnsedimenter'}:null;}
function collectionId(json,re){return (json?.collections||[]).find(c=>validName(c.id)&&re.test(c.id+' '+String(c.title||'')))?.id||null;}
function makeProviders({cached,fetchText,fetchJson,userAgent}){
 const headers={'User-Agent':userAgent,'Accept':'application/json'};
 const textHeaders={'User-Agent':userAgent,'Accept':'application/xml,text/xml,*/*'};
 const caps=()=>cached('geo56-wfs-caps',24*3600000,async()=>{const c=parseWfs(await fetchText(query(WFS,{service:'WFS',version:'2.0.0',request:'GetCapabilities'}),textHeaders,5000));if(!c)throw Error('WFS capabilities ugyldig');return c;});
 async function shore(b){
  if(!limited(b))return [];
  return cached('geo56-shore:'+bboxKey(b),6*3600000,async()=>{
   const c=await caps();if(!c.shore)return [];
   const pad=.0015,padLon=pad/Math.max(.25,Math.cos((b.north+b.south)*Math.PI/360));
   const q={service:'WFS',version:'2.0.0',request:'GetFeature',typeNames:c.shore,srsName:'urn:ogc:def:crs:OGC::CRS84',bbox:[b.west-padLon,b.south-pad,b.east+padLon,b.north+pad,'urn:ogc:def:crs:OGC::CRS84'].join(','),count:300};
   if(c.json)q.outputFormat=c.json;
   const raw=await fetchText(query(WFS,q),{'User-Agent':userAgent},6500);
   if(raw.length>6000000)throw Error('WFS svar for stort');
   if(c.json){const j=JSON.parse(raw);if(j.type!=='FeatureCollection'||!Array.isArray(j.features))return [];return j.features.flatMap(f=>lineCoords(f.geometry,b)).slice(0,300);}
   return gmlLines(raw,b);
  });
 }
 async function relief(){return cached('geo56-relief-caps',24*3600000,async()=>{const m=parseRelief(await fetchText(query(RELIEF,{service:'WMS',request:'GetCapabilities',version:'1.3.0'}),textHeaders,5000));if(!m)throw Error('Ingen kompatibel skyggerelieff-tjeneste');return m;});}
 async function sediment(b){
  if(!limited(b))return {available:false,features:[],source:null};
  return cached('geo56-sediment:'+bboxKey(b),20*60000,async()=>{
   let answered=false;
   for(const root of SEDIMENT){try{
    const id=await cached('geo56-collection:'+root,24*3600000,async()=>{const id=collectionId(await fetchJson(root+'/collections?f=json',headers,3500),/sediment|kornst/i);if(!id)throw Error('Ingen sedimentkolleksjon');return id;});
    const j=await fetchJson(query(root+'/collections/'+encodeURIComponent(id)+'/items',{bbox:[b.west,b.south,b.east,b.north].join(','),limit:150,f:'json'}),headers,4500);
    if(j.type!=='FeatureCollection'||!Array.isArray(j.features))continue;answered=true;
    const features=j.features.slice(0,150).map(f=>polygonFeature(f,b)).filter(Boolean).map(f=>({...f,label:sedimentLabel(f.properties)})).filter(f=>f.label).map(({polys,label})=>({polys,label}));
    if(features.length)return {available:true,features,source:root===SEDIMENT[0]?'NGU detaljert':'NGU regionalt',partial:Boolean(j.links?.some(l=>l.rel==='next'))};
   }catch{}}
   return {available:answered,features:[],source:null};
  });
 }
 async function coverage(b){
  if(!limited(b))return {available:false,count:0};
  return cached('geo56-survey:'+bboxKey(b),6*3600000,async()=>{try{
   const id=await cached('geo56-survey-collection',24*3600000,async()=>{const id=collectionId(await fetchJson(COVERAGE+'/collections?f=json',headers,3500),/dekning|coverage|survey|sjømål|sjomaal|dybdedata/i);if(!id)throw Error('Dekningskolleksjon mangler');return id;});
   const j=await fetchJson(query(COVERAGE+'/collections/'+encodeURIComponent(id)+'/items',{bbox:[b.west,b.south,b.east,b.north].join(','),limit:50,f:'json'}),headers,4500);
   if(j.type!=='FeatureCollection'||!Array.isArray(j.features))return {available:false,count:0};return {available:true,count:j.features.length,partial:Boolean(j.links?.some(l=>l.rel==='next')),source:'Kartverket dybdedekning; ikke dybdeverdier'};
  }catch{return {available:false,count:0};}});
 }
 return {shore,relief,sediment,coverage};
}
module.exports={parseWfs,parseRelief,lineCoords,gmlLines,polygonFeature,sedimentLabel,sedimentKind,substrateAt,makeProviders};

'use strict';
// WMS is visualization, not bathymetric measurements. Only fixed public
// endpoints are permitted; no arbitrary user-controlled URL or layer.
const SOURCES={
 relief:{url:'https://wms.geonorge.no/skwms1/wms.havbunnraster3',source:'Kartverket skyggerelieff',period:null},
 current:{url:'https://kart.hi.no/mareano/marinegrunnkart_oseanografi/ows',source:'HI Norfjords160 – overflatestrøm (historisk modell)',period:'2018–2020'},
 temperature:{url:'https://kart.hi.no/mareano/marinegrunnkart_oseanografi/ows',source:'HI Norfjords160 – overflatetemperatur (historisk modell)',period:'2018–2020'}
};
const finite=Number.isFinite,query=(url,q)=>url+'?'+Object.entries(q).map(([k,v])=>encodeURIComponent(k)+'='+encodeURIComponent(v)).join('&');
const xmlText=s=>String(s||'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').trim();
const validName=n=>/^[A-Za-z0-9_.:-]{1,160}$/.test(n||'');
function parseCapabilities(xml){
 if(typeof xml!=='string'||!/<(?:\w+:)?(?:WMS_Capabilities|WMT_MS_Capabilities)\b/.test(xml)||!/image\/png/i.test(xml))return null;
 const crs=/(?:CRS:84|CRS84)/i.test(xml)?'CRS:84':/EPSG:4326/i.test(xml)?'EPSG:4326':null;
 if(!crs)return null;
 // Parse only direct layer Name/Title, not nested child's metadata.
 const layers=[];const stack=[];
 for(const token of xml.matchAll(/<(?:\w+:)?Layer(?:\s[^>]*)?>|<\/(?:\w+:)?Layer\s*>|<(?:\w+:)?(Name|Title)\b[^>]*>([^<]*)<\/(?:\w+:)?(?:Name|Title)>/gi)){
   if(/^<\//.test(token[0])){const node=stack.pop();if(node&&validName(node.name))layers.push(node);}
   else if(token[1]){if(stack.length&&!stack.at(-1)[token[1].toLowerCase()])stack.at(-1)[token[1].toLowerCase()]=xmlText(token[2]);}
   else stack.push({});
 }
 return {crs,layers};
}
function selectLayer(caps,kind){
 if(!caps||!SOURCES[kind])return null;
 const normalized=x=>(x.name+' '+(x.title||'')).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
 let choices=caps.layers.map(x=>({...x,text:normalized(x)}));
 if(kind==='relief'){
  choices=choices.filter(x=>/skygge|relieff|relief|hillshade|havbunnraster/.test(x.text));
  const general=choices.filter(x=>!/(?:^|[^0-9])(?:5|25)\s*[_-]?\s*m(?:eter)?\b/.test(x.text));
  choices=general.length?general:[];
  choices.sort((a,b)=>Number(/50\s*[_-]?\s*m|havbunnraster/.test(b.text))-Number(/50\s*[_-]?\s*m|havbunnraster/.test(a.text)));
 }else{
  const metric=kind==='current'?/str[oø]m|current|velocity|speed/:/temperatur|temperature|temp/;
  choices=choices.filter(x=>metric.test(x.text)&&/overflat|surface|surf|(?:^|[_:-])0m(?:[_:-]|$)/.test(x.text)&&/gjennomsnitt|mean|average|middel|avg/.test(x.text)&&!/retning|direction|maks|max|minimum|percentil|median|bunn|bottom/.test(x.text));
 }
 const layer=choices[0];
 return layer?{...SOURCES[kind],name:layer.name,title:layer.title||layer.name,crs:caps.crs,kind}:null;
}
function mapUrl(meta,b,size=256){
 if(!meta||!SOURCES[meta.kind]||meta.url!==SOURCES[meta.kind].url||!validName(meta.name)||!['EPSG:4326','CRS:84'].includes(meta.crs))throw Error('Ugyldig offentlig kartlag');
 if(!b||![b.west,b.south,b.east,b.north].every(finite)||b.west<3||b.east>32||b.south<57||b.north>72||b.west>=b.east||b.south>=b.north||b.east-b.west>.18||b.north-b.south>.18)throw Error('Zoom nærmere for kartlag');
 const box=meta.crs==='EPSG:4326'?[b.south,b.west,b.north,b.east]:[b.west,b.south,b.east,b.north];
 return query(meta.url,{service:'WMS',version:'1.3.0',request:'GetMap',layers:meta.name,styles:'',crs:meta.crs,bbox:box.join(','),width:size,height:size,format:'image/png',transparent:'TRUE'});
}
function legendUrl(meta){
 if(!meta||!SOURCES[meta.kind]||meta.url!==SOURCES[meta.kind].url||!validName(meta.name))throw Error('Ugyldig lag');
 return query(meta.url,{service:'WMS',version:'1.3.0',request:'GetLegendGraphic',layer:meta.name,format:'image/png',style:''});
}
function imageStats(png){
 let visible=0;const colors=new Set();
 for(let i=0;i<png.data.length;i+=4){const a=png.data[i+3];if(a<16)continue;visible++;if(colors.size<128)colors.add(png.data[i]+','+png.data[i+1]+','+png.data[i+2]);}
 return {visiblePixels:visible,visibleFraction:visible/(png.width*png.height),colorCount:colors.size};
}
function makeProvider({cached,fetchText,fetchBuffer,decodePng,userAgent}){
 const headers={'User-Agent':userAgent,'Accept':'image/png'};
 async function metadata(kind){
  const source=SOURCES[kind];if(!source)throw Error('Ukjent kartlag');
  const caps=await cached('marine56-wms-caps:'+source.url,24*3600000,async()=>{
    const xml=await fetchText(query(source.url,{service:'WMS',version:'1.3.0',request:'GetCapabilities'}),{'User-Agent':userAgent},6500);
    const c=parseCapabilities(xml);if(!c)throw Error('WMS-katalog mangler egnet koordinatsystem eller PNG');return c;
  });
  const meta=selectLayer(caps,kind);if(!meta)throw Error('Fant ikke et entydig offentlig lag i WMS-katalogen');return meta;
 }
 async function raster(kind,b){
  const meta=await metadata(kind);const url=mapUrl(meta,b);const key='marine56-raster:'+url;
  return cached(key,6*3600000,async()=>{
    const buffer=await fetchBuffer(url,headers,8000);
    if(!buffer||buffer.length>1024*1024||buffer.length<32)throw Error('Ugyldig kartbilde');
    const png=decodePng(buffer);if(png.width!==256||png.height!==256)throw Error('Uventet kartbildestørrelse');
    const stats=imageStats(png);if(!stats.visiblePixels)throw Error('Ingen synlige kartdata i utsnittet');
    // A blank single-color response is not proof of geographic coverage.
    if(stats.colorCount===1&&stats.visibleFraction>.99)throw Error('Ensartet kartbilde; lokal dekning ikke bekreftet');
    return {buffer,meta,stats};
  });
 }
 async function legend(kind){
  const meta=await metadata(kind);return cached('marine56-legend:'+kind+':'+meta.name,24*3600000,async()=>{
    const buffer=await fetchBuffer(legendUrl(meta),headers,5000);if(!buffer||buffer.length>512*1024||buffer.length<32)throw Error('Tegnforklaring utilgjengelig');
    const png=decodePng(buffer);if(!png.width||!png.height||png.width>1600||png.height>1600)throw Error('Ugyldig tegnforklaring');return buffer;
  });
 }
 return {metadata,raster,legend};
}
module.exports={SOURCES,parseCapabilities,selectLayer,mapUrl,legendUrl,imageStats,makeProvider};

'use strict';
// The source list is fixed: no user-controlled host, style, layer name, or raster size.
const SOURCES=Object.freeze({
  relief:{endpoint:'https://wms.geonorge.no/skwms1/wms.havbunnraster3',label:'Kartverket – skyggerelieff'},
  current:{endpoint:'https://kart.hi.no/mareano/marinegrunnkart_oseanografi/ows',label:'Havforskningsinstituttet – Norfjords160 historisk strøm (2018–2020)'}
});
function words(value){return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/ø/g,'o').replace(/æ/g,'ae').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();}
function textValue(xml,tag){const m=xml.match(new RegExp('<'+tag+'(?:\\s[^>]*)?>([^<]+)</'+tag+'>','i'));return m?m[1].trim().replace(/&amp;/g,'&'):'';}
function selectLayer(xml,kind){
  if(!SOURCES[kind]||typeof xml!=='string'||xml.length>4000000)return null;
  // Read named leaf layers only; do not accidentally choose a parent group.
  const leaf=/<Layer\b[^>]*>(?:(?!<Layer\b)[\s\S])*?<\/Layer>/gi;
  const layers=[...xml.matchAll(leaf)].map(m=>({name:textValue(m[0],'Name'),title:textValue(m[0],'Title')})).filter(v=>/^[A-Za-z0-9_.:-]{1,180}$/.test(v.name));
  if(kind==='relief'){
    const relevant=layers.filter(v=>/skygge|hillshade|relief|havbunnraster/i.test(words(v.name+' '+v.title)));
    return relevant.find(v=>/50\s*m|50m/i.test(words(v.title+' '+v.name)))||relevant[0]||(layers.length===1?layers[0]:null);
  }
  // Require mean surface current speed, never infer a temperature or live current.
  const candidates=layers.filter(v=>{
    const w=words(v.name+' '+v.title);
    return /strom|current/.test(w)&&/overflat|surface/.test(w)&&/gjennomsnitt|middel|mean|average/.test(w)&&!/bunn|bottom|maks|maximum|minimum|median|percentil|persentil|percentile|retning|direction/.test(w);
  });
  return candidates.length===1?candidates[0]:null;
}
function capabilitiesURL(kind){if(!SOURCES[kind])throw Error('Ukjent kartkilde');const u=new URL(SOURCES[kind].endpoint);u.search=new URLSearchParams({service:'WMS',request:'GetCapabilities',version:'1.1.1'});return u.toString();}
function mapURL(kind,layer,bounds){
  if(!SOURCES[kind]||!/^[A-Za-z0-9_.:-]{1,180}$/.test(layer||''))throw Error('Ugyldig kartlag');
  const {west,south,east,north}=bounds;
  if(![west,south,east,north].every(Number.isFinite)||west<3||east>32||south<57||north>72||east<=west||north<=south||east-west>.18||north-south>.18)throw Error('Ugyldig 3D-kartutsnitt');
  const u=new URL(SOURCES[kind].endpoint);u.search=new URLSearchParams({service:'WMS',version:'1.1.1',request:'GetMap',layers:layer,styles:'',format:'image/png',transparent:'true',srs:'EPSG:4326',bbox:[west,south,east,north].join(','),width:'128',height:'128'});return u.toString();
}
function rasterHasCoverage(png){
  if(!png||png.width!==128||png.height!==128||!png.data||png.data.length!==128*128*4)return false;
  let count=0,first=null,varies=false;
  for(let i=0;i<png.data.length;i+=4){
    if(png.data[i+3]<32)continue;
    const rgb=png.data[i]*65536+png.data[i+1]*256+png.data[i+2];
    if(first===null)first=rgb;else if(rgb!==first)varies=true;
    count++;
  }
  // A uniform opaque image could be a server-generated no-data background.
  return count>=4&&(varies||count<128*128);
}
module.exports={SOURCES,selectLayer,capabilitiesURL,mapURL,rasterHasCoverage};

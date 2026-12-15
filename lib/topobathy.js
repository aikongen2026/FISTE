'use strict';
// Kartverket Topobathy (land + sjø, opptil 1 m) via WCS, EPSG:25832. Ingen eksterne pakker: minimal GeoTIFF-leser (float32, ukomprimert).
const WCS_URL='https://wms.geonorge.no/skwms1/wcs.hoyde-dtm-nhm-topobathy-25832';
const COVERAGE='nhm_dtm_topobathy_25832';

function lonLatToUtm32(lon,lat) {
  const a=6378137,f=1/298.257222101,k0=.9996,e2=f*(2-f),ep2=e2/(1-e2);
  const phi=lat*Math.PI/180,lambda=lon*Math.PI/180,lambda0=9*Math.PI/180;
  const sin=Math.sin(phi),cos=Math.cos(phi),tan=Math.tan(phi),N=a/Math.sqrt(1-e2*sin*sin);
  const T=tan*tan,C=ep2*cos*cos,A=cos*(lambda-lambda0);
  const M=a*((1-e2/4-3*e2**2/64-5*e2**3/256)*phi-(3*e2/8+3*e2**2/32+45*e2**3/1024)*Math.sin(2*phi)+(15*e2**2/256+45*e2**3/1024)*Math.sin(4*phi)-(35*e2**3/3072)*Math.sin(6*phi));
  return [500000+k0*N*(A+(1-T+C)*A**3/6+(5-18*T+T*T+72*C-58*ep2)*A**5/120),
    k0*(M+N*tan*(A*A/2+(5-T+9*C+4*C*C)*A**4/24+(61-58*T+T*T+600*C-330*ep2)*A**6/720))];
}

// Returnerer {width,height,data:Float32Array} fra en ukomprimert float32-GeoTIFF (stripet eller flislagt).
function parseFloatGeoTiff(buf) {
  if(!buf||buf.length<16) throw new Error('Tom TIFF');
  const le=buf.toString('latin1',0,2)==='II';
  if(!le&&buf.toString('latin1',0,2)!=='MM') throw new Error('Ikke en TIFF');
  const u16=o=>le?buf.readUInt16LE(o):buf.readUInt16BE(o),u32=o=>le?buf.readUInt32LE(o):buf.readUInt32BE(o);
  if(u16(2)!==42) throw new Error('Ikke en klassisk TIFF');
  const ifd=u32(4),n=u16(ifd),tags={};
  const typeSize={1:1,3:2,4:4};
  for(let i=0;i<n;i++){
    const o=ifd+2+i*12,tag=u16(o),type=u16(o+2),count=u32(o+4),size=(typeSize[type]||1)*count;
    const at=size<=4?o+8:u32(o+8);
    if(!typeSize[type]){tags[tag]=null;continue;}
    const vals=[];for(let k=0;k<count;k++)vals.push(type===3?u16(at+k*2):type===4?u32(at+k*4):buf[at+k]);
    tags[tag]=vals;
  }
  const width=tags[256][0],height=tags[257][0],bits=tags[258]?.[0],comp=tags[259]?.[0]??1,fmt=tags[339]?.[0];
  if(comp!==1||bits!==32||fmt!==3) throw new Error(`Uventet TIFF-format (komp ${comp}, bits ${bits}, fmt ${fmt})`);
  const out=new Float32Array(width*height);
  const readF=o=>le?buf.readFloatLE(o):buf.readFloatBE(o);
  if(tags[322]){
    const tw=tags[322][0],th=tags[323][0],offs=tags[324],across=Math.ceil(width/tw);
    offs.forEach((off,idx)=>{
      if(!off) return; // GDAL-sparse flis (alt nodata): blir 0 = ingen data
      const tx=(idx%across)*tw,ty=Math.floor(idx/across)*th;
      for(let y=0;y<th&&ty+y<height;y++)for(let x=0;x<tw&&tx+x<width;x++)out[(ty+y)*width+tx+x]=readF(off+(y*tw+x)*4);
    });
  }else{
    const rps=tags[278]?.[0]??height,offs=tags[273];
    offs.forEach((off,idx)=>{if(!off)return;const y0=idx*rps;for(let y=0;y<rps&&y0+y<height;y++)for(let x=0;x<width;x++)out[(y0+y)*width+x]=readF(off+(y*width+x)*4);});
  }
  return {width,height,data:out};
}

// Hent rutenett (width x height) for lon/lat-boks. Returnerer {elevations,depths} i samme format som dagens grid.
// Rasteret hentes i UTM32 og samples bilineært i hvert lon/lat-punkt.
async function fetchTopobathyGrid({west,south,east,north,width,height},fetchBuffer,{timeoutMs=15000}={}) {
  const corners=[[west,south],[east,south],[west,north],[east,north]].map(([lo,la])=>lonLatToUtm32(lo,la));
  const xs=corners.map(c=>c[0]),ys=corners.map(c=>c[1]);
  const pad=3,minX=Math.min(...xs)-pad,maxX=Math.max(...xs)+pad,minY=Math.min(...ys)-pad,maxY=Math.max(...ys)+pad;
  const ww=Math.max(2,Math.min(512,Math.ceil(width*1.15))),hh=Math.max(2,Math.min(512,Math.ceil(height*1.15)));
  const params=new URLSearchParams({service:'WCS',version:'1.0.0',request:'GetCoverage',coverage:COVERAGE,crs:'EPSG:25832',bbox:`${minX},${minY},${maxX},${maxY}`,width:String(ww),height:String(hh),format:'GeoTIFF'});
  const buf=await fetchBuffer(`${WCS_URL}?${params}`,{'User-Agent':'FisteGuide/1.0'},timeoutMs);
  const ras=parseFloatGeoTiff(buf);
  const sx=ras.width/(maxX-minX),sy=ras.height/(maxY-minY);
  const at=(px,py)=>{const v=ras.data[py*ras.width+px];return Number.isFinite(v)&&v>-1000&&v<5000?v:NaN;};
  const elevations=[],depths=[];let validSea=0,validLand=0,maxDepth=0,maxLand=0,valid=0;
  for(let r=0;r<height;r++){
    const lat=north-(north-south)*r/Math.max(1,height-1),erow=[],drow=[];
    for(let c=0;c<width;c++){
      const lon=west+(east-west)*c/Math.max(1,width-1);
      const [x,y]=lonLatToUtm32(lon,lat);
      const fx=(x-minX)*sx-.5,fy=(maxY-y)*sy-.5;
      const x0=Math.max(0,Math.min(ras.width-1,Math.floor(fx))),y0=Math.max(0,Math.min(ras.height-1,Math.floor(fy)));
      const x1=Math.min(ras.width-1,x0+1),y1=Math.min(ras.height-1,y0+1),tx=Math.max(0,Math.min(1,fx-x0)),ty=Math.max(0,Math.min(1,fy-y0));
      const a=at(x0,y0),b=at(x1,y0),d=at(x0,y1),e=at(x1,y1);
      let z=NaN;
      if([a,b,d,e].every(Number.isFinite)) z=(a*(1-tx)+b*tx)*(1-ty)+(d*(1-tx)+e*tx)*ty; else z=[a,b,d,e].find(Number.isFinite)??NaN;
      if(!Number.isFinite(z)){erow.push(null);drow.push(null);continue;}
      z=Math.round(z*10)/10;valid++;
      if(z<-.02){erow.push(z);drow.push(-z);validSea++;maxDepth=Math.max(maxDepth,-z);}
      else{erow.push(Math.max(0,z));drow.push(null);validLand++;maxLand=Math.max(maxLand,z);}
    }
    elevations.push(erow);depths.push(drow);
  }
  return {elevations,depths,validSea,validLand,valid,maxDepth,maxLand};
}

module.exports={WCS_URL,COVERAGE,lonLatToUtm32,parseFloatGeoTiff,fetchTopobathyGrid};

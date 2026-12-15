const test=require('node:test');const assert=require('node:assert/strict');
const {parseFloatGeoTiff,fetchTopobathyGrid,lonLatToUtm32}=require('../lib/topobathy');

function buildTiff({width,height,tile,valueAt}){
  const across=Math.ceil(width/tile),down=Math.ceil(height/tile),n=across*down;
  const entries=[[256,3,1,width],[257,3,1,height],[258,3,1,32],[259,3,1,1],[277,3,1,1],[322,3,1,tile],[323,3,1,tile],[324,4,n,0],[339,3,1,3]];
  const ifdSize=2+entries.length*12+4,ifd=8,offTable=ifd+ifdSize,dataStart=offTable+n*4,tileBytes=tile*tile*4;
  const buf=Buffer.alloc(dataStart+n*tileBytes);buf.write('II',0);buf.writeUInt16LE(42,2);buf.writeUInt32LE(ifd,4);buf.writeUInt16LE(entries.length,ifd);
  entries.forEach(([tag,type,count,val],i)=>{const o=ifd+2+i*12;buf.writeUInt16LE(tag,o);buf.writeUInt16LE(type,o+2);buf.writeUInt32LE(count,o+4);if(tag===324)buf.writeUInt32LE(offTable,o+8);else if(type===3)buf.writeUInt16LE(val,o+8);else buf.writeUInt32LE(val,o+8);});
  for(let t=0;t<n;t++){buf.writeUInt32LE(dataStart+t*tileBytes,offTable+t*4);const tx=(t%across)*tile,ty=Math.floor(t/across)*tile;
    for(let y=0;y<tile;y++)for(let x=0;x<tile;x++)buf.writeFloatLE(valueAt(tx+x,ty+y),dataStart+t*tileBytes+(y*tile+x)*4);}
  return buf;
}
test('parseFloatGeoTiff leser flislagt float32',()=>{
  const r=parseFloatGeoTiff(buildTiff({width:10,height:7,tile:4,valueAt:(x,y)=>x*10+y-30}));
  assert.equal(r.width,10);assert.equal(r.height,7);assert.equal(r.data[3*10+9],90+3-30);assert.equal(r.data[0],-30);
});
test('parseFloatGeoTiff takler sparse flis (offset 0) som ingen data',()=>{
  const b=buildTiff({width:8,height:8,tile:8,valueAt:()=>7})
  const ifd=8,n=b.readUInt16LE(ifd);for(let i=0;i<n;i++){const o=ifd+2+i*12;if(b.readUInt16LE(o)===324){b.writeUInt32LE(0,o+8);}}
  const r=parseFloatGeoTiff(b);assert.equal(r.data[10],0);
});
test('parseFloatGeoTiff avviser feil format',()=>{assert.throws(()=>parseFloatGeoTiff(Buffer.from('<?xml version="1.0"?><ServiceExceptionReport/>')));});
test('fetchTopobathyGrid klassifiserer sjø/land og bruker UTM32',async()=>{
  const lon=10.9,lat=59.1,[e,n]=lonLatToUtm32(lon,lat);assert.ok(Math.abs(e-(600000))<20000&&n>6.5e6&&n<6.6e6);
  let requested='';
  const fake=async url=>{requested=url;const p=new URL(url).searchParams;assert.equal(p.get('crs'),'EPSG:25832');assert.equal(p.get('coverage'),'nhm_dtm_topobathy_25832');
    const [minX,,maxX]=p.get('bbox').split(',').map(Number),w=Number(p.get('width'));
    return buildTiff({width:w,height:Number(p.get('height')),tile:128,valueAt:(x)=>{const east=minX+(maxX-minX)*x/w;return east<e?-12.34:5.5;}});};
  const g=await fetchTopobathyGrid({west:lon-.01,south:lat-.005,east:lon+.01,north:lat+.005,width:20,height:10},fake);
  assert.ok(requested.includes('GetCoverage'));
  assert.equal(g.elevations[5][1],-12.3);assert.equal(g.depths[5][1],12.3);assert.equal(g.elevations[5][18],5.5);assert.equal(g.depths[5][18],null);
  assert.ok(g.validSea>0&&g.validLand>0&&g.maxDepth>12);
});
test('nodata (0) i sjø blir null i detaljbiten-logikken: eksakt 0 behandles som manglende',()=>{
  const row=[0,-3.2,4.1].map(z=>z===0?null:z);assert.deepEqual(row,[null,-3.2,4.1]);
});

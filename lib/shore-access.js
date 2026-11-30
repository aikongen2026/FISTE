'use strict';
const R=6371000,rad=Math.PI/180,deg=1/rad,finite=Number.isFinite,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const MAX_CAST_M=60;
function normalizeMode(v){if(v===undefined||v===null||v===''||v==='boat')return 'boat';if(v==='shore')return v;throw new Error('Ugyldig fiskemåte. Velg båt eller land.');}
function distance(a,b){const d=(b.lat-a.lat)*rad,e=(b.lon-a.lon)*rad,h=Math.sin(d/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin(e/2)**2;return 2*R*Math.asin(Math.min(1,Math.sqrt(h)));}
function bearing(a,b){const dl=(b.lon-a.lon)*rad,x=Math.sin(dl)*Math.cos(b.lat*rad),y=Math.cos(a.lat*rad)*Math.sin(b.lat*rad)-Math.sin(a.lat*rad)*Math.cos(b.lat*rad)*Math.cos(dl);return (Math.atan2(x,y)*deg+360)%360;}
function destination(p,b,m){const a=p.lat*rad,o=p.lon*rad,t=b*rad,d=m/R;const y=Math.asin(Math.sin(a)*Math.cos(d)+Math.cos(a)*Math.sin(d)*Math.cos(t)),x=o+Math.atan2(Math.sin(t)*Math.sin(d)*Math.cos(a),Math.cos(d)-Math.sin(a)*Math.sin(y));return {lat:y*deg,lon:x*deg};}
function inside(p,b){return p.lat>=b.south&&p.lat<=b.north&&p.lon>=b.west&&p.lon<=b.east;}
// Clip long coastline segments to a padded viewport before sampling. This also
// bounds work when a provider returns the entire way outside the query bbox.
function clip(a,b,box){
 let lo=0,hi=1;const dx=b.lon-a.lon,dy=b.lat-a.lat;
 for(const [v,d,min,max] of [[a.lon,dx,box.west,box.east],[a.lat,dy,box.south,box.north]]){if(Math.abs(d)<1e-12){if(v<min||v>max)return null;continue;}let x=(min-v)/d,y=(max-v)/d;if(x>y)[x,y]=[y,x];lo=Math.max(lo,x);hi=Math.min(hi,y);if(lo>hi)return null;}
 return [{lat:a.lat+lo*dy,lon:a.lon+lo*dx},{lat:a.lat+hi*dy,lon:a.lon+hi*dx}];
}
function shorelineSamples(lines,bounds,{bothSides=false,maxPoints=120,spacing=45}={}){
 const center=(bounds.south+bounds.north)/2,pad=80/111000,padLon=pad/Math.max(.25,Math.cos(center*rad));
 const box={west:bounds.west-padLon,east:bounds.east+padLon,south:bounds.south-pad,north:bounds.north+pad};
 const segments=[];let total=0;
 for(const line of lines||[]){if(!Array.isArray(line))continue;for(let i=1;i<line.length;i++){
  const a=line[i-1],b=line[i];if(!a||!b||![a.lat,a.lon,b.lat,b.lon].every(finite))continue;const pair=clip(a,b,box);if(!pair)continue;
  const len=distance(...pair);if(len<.2)continue;segments.push({a:pair[0],b:pair[1],len,start:total});total+=len;if(segments.length>=12000)break;
 }if(segments.length>=12000)break;}
 if(!segments.length)return [];
 const stations=Math.min(Math.max(1,Math.ceil(total/spacing)),Math.max(1,Math.floor(maxPoints/(bothSides?4:2))));
 const out=[],seen=new Set();let j=0;
 for(let i=0;i<stations;i++){const at=total*(i+.5)/stations;while(j<segments.length-1&&segments[j].start+segments[j].len<at)j++;const q=segments[j],f=clamp((at-q.start)/q.len,0,1),origin={lat:q.a.lat+(q.b.lat-q.a.lat)*f,lon:q.a.lon+(q.b.lon-q.a.lon)*f},normal=(bearing(q.a,q.b)+90)%360;
  // OSM natural=coastline runs with land to its left, water to its right.
  // Lake polygon ring orientation is not assumed, so verify both sides.
  for(const dir of bothSides?[normal,(normal+180)%360]:[normal])for(const m of [20,45]){
   const p=destination(origin,dir,m);if(!inside(p,bounds))continue;const d=distance(origin,p);if(d>MAX_CAST_M)continue;
   const key=p.lat.toFixed(5)+','+p.lon.toFixed(5);if(seen.has(key))continue;seen.add(key);
   out.push({...p,shore:{origin,distanceM:d,bearing:bearing(origin,p),source:bothSides?'NVE/OSM vanngeometri':'OpenStreetMap kystlinje'},group:i});
  }
 }
 return out;
}
function validShore(point){
 const s=point?.shore;if(!s||!s.origin||![point.lat,point.lon,s.origin.lat,s.origin.lon,s.distanceM,s.bearing].every(finite))return false;
 const actual=distance(point,s.origin);return actual>0&&actual<=MAX_CAST_M&&s.distanceM>0&&s.distanceM<=MAX_CAST_M&&Math.abs(actual-s.distanceM)<1;
}
function landCast(point){if(!validShore(point))return null;return {start:point.shore.origin,end:{lat:point.lat,lon:point.lon},bearing:Math.round(bearing(point.shore.origin,point))%360,lengthM:Math.ceil(distance(point.shore.origin,point)),basis:'Fra kartlagt strandlinje til vannpunkt. Kontroller adkomst, privat grunn, terreng og lokale regler.'};}
module.exports={normalizeMode,shorelineSamples,validShore,landCast,distance,bearing,destination,MAX_CAST_M};
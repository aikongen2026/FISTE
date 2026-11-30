'use strict';
const {destination}=require('./shore-access');
const finite=Number.isFinite,clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),rad=Math.PI/180;
const directions=Array.from({length:12},(_,i)=>i*30);
const dist=[15,30,45,60];
const angle=(a,b)=>Math.abs(((a-b+540)%360)-180);
function plan(point,primary){
 const bearings=[...new Set([...directions,...(finite(primary)?[Math.round((primary+360)%360),Math.round((primary+180)%360)]:[])])];
 return bearings.map(bearing=>({bearing,points:dist.map(distanceM=>({...destination(point,bearing,distanceM),distanceM}))}));
}
function rank(paths,{originDepth,band,goal='numbers',wind,windDirection,currentVelocity,currentDirection,habitatAt=()=>({})}={}){
 if(!finite(originDepth)||originDepth<=0)return [];
 const low=finite(band?.minM)?Math.max(0,band.minM):.2,high=finite(band?.maxM)?Math.max(low,band.maxM):2;
 const out=[];
 for(const path of paths){
  const samples=[{distanceM:0,depth:originDepth,habitat:path.originHabitat||{}}];
  for(const p of path.points){
   if(p.blocked||!p.isSea||!finite(p.depth)||p.depth<=0)break;
   samples.push({...p,habitat:habitatAt(p.lat,p.lon)||{}});
   if(p.distanceM<30)continue;
   const row=samples.slice(),depths=row.map(x=>x.depth),min=Math.min(...depths),max=Math.max(...depths),range=max-min;
   const fits=depths.filter(d=>d>=Math.max(.25,low+.15)).length/depths.length;
   if(fits<1)continue;
   const safeBand=Math.min(high,Math.max(low,min-.15));
   const bandFit=clamp((safeBand-low)/Math.max(.1,high-low),0,1);
   const veg=row.map(x=>Boolean(x.habitat.eelgrass||x.habitat.kelp));
   const edge=veg.some(Boolean)&&veg.some(x=>!x),vegetation=veg.some(Boolean);
   const substrates=[...new Set(row.map(x=>x.habitat.substrate?.kind).filter(Boolean))];
   const bottomEdge=substrates.length>1;
   // A modest shallow/deep transition is useful; a very large change need
   // not mean better fishing. All values are heuristics, not catch odds.
   const structure=clamp(range/3,0,1)*(max>10?.8:1);
   const access=clamp(depths.filter(d=>d<=8).length/depths.length,0,1);
   const windFit=finite(wind)&&finite(windDirection)?1-clamp(wind/12,0,1)*(.5+.5*Math.cos(angle(path.bearing,windDirection)*rad)):null;
   const cross=finite(currentVelocity)&&finite(currentDirection)?clamp(currentVelocity/1.5,0,1)*Math.abs(Math.sin(angle(path.bearing,currentDirection)*rad)):null;
   const factors=[{label:'Slukens søkebånd over bunnen',value:bandFit,weight:30},{label:'Grunnere jaktvann',value:access,weight:goal==='big'?12:20},{label:'Dybdeovergang langs kastet',value:structure,weight:goal==='big'?24:16},{label:'Kastelengde',value:p.distanceM/60,weight:12}];
   if(vegetation)factors.push({label:edge?'Registrert vegetasjonskant':'Registrert vegetasjon',value:edge?1:.55,weight:goal==='big'?22:16});
   if(bottomEdge)factors.push({label:'Overgang mellom kartlagte bunntyper',value:1,weight:9});
   if(windFit!==null)factors.push({label:'Kastbarhet mot modellvind',value:windFit,weight:9});
   if(cross!==null)factors.push({label:'Kast på tvers av modellstrøm',value:cross,weight:7});
   const score=Math.round(factors.reduce((s,f)=>s+f.value*f.weight,0)/factors.reduce((s,f)=>s+f.weight,0)*100);
   out.push({bearing:path.bearing,lengthM:p.distanceM,end:{lat:p.lat,lon:p.lon},score,minDepth:+min.toFixed(1),maxDepth:+max.toFixed(1),profile:row.map(x=>({distanceM:x.distanceM,depth:+x.depth.toFixed(1)})),workingDepth:{minM:low,maxM:+safeBand.toFixed(2)},factors:factors.map(f=>({label:f.label,score:Math.round(f.value*100)})),basis:'Rangert kast fra offentlige dybdeprøver, slukens søkebånd og tilgjengelige lokale forhold. Intervall 15 m, ikke kildeoppløsning.'});
  }
 }
 return out.sort((a,b)=>b.score-a.score||b.lengthM-a.lengthM||a.bearing-b.bearing);
}
module.exports={plan,rank,directions};
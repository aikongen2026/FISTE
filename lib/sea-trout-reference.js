'use strict';
const data=require('../public/data/sea-trout-reference-profiles.json');
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x)),near=(x,y)=>1-clamp(Math.abs(x-y));
const forms={spoon:'M27 50Q65 29 135 33Q190 43 178 53Q139 72 70 65Q35 63 27 50Z',wide:'M28 50Q65 13 144 25Q190 41 173 59Q110 85 57 66Z',herring:'M24 50Q55 32 117 35L181 50Q139 63 65 61Z',tobis:'M24 49Q68 40 158 44L183 49Q140 56 38 55Z',metal:'M43 39L164 39L182 49L164 60L43 60L26 49Z',longspoon:'M26 50Q65 22 160 37Q184 48 171 57Q80 76 26 50Z',inline:'M25 50Q63 27 145 36L183 50Q136 65 60 64Z','inline-long':'M24 50Q65 37 165 43L184 50Q124 59 36 56Z',minnow:'M25 49Q38 23 102 30Q162 35 183 49Q155 65 92 65Q43 62 25 49Z',pencil:'M24 50Q46 35 106 35Q156 39 183 50Q140 62 55 62Z',sinking:'M28 49Q42 20 111 29Q158 31 182 49Q149 72 91 66Q39 63 28 49Z',spinner:'M72 44Q93 20 124 29Q143 48 110 58Q86 61 72 44Z','spinner-heavy':'M65 44Q93 16 129 29Q149 48 109 60Q82 62 65 44Z',flutter:'M26 51Q59 18 130 24Q170 25 185 48Q133 68 68 61Z'};
function illustration(row){
 const [body,back,shine]=row.palette,shape=row.shape;
 const extra=shape.startsWith('spinner')?'<path d="M25 50H180" stroke="#676f75" stroke-width="2"/><ellipse cx="48" cy="50" rx="18" ry="'+(shape==='spinner-heavy'?11:7)+'" fill="#747a80"/>':shape==='minnow'||shape==='sinking'?'<path d="M36 56L21 68L49 62" fill="#9da9b3" stroke="#68747c"/>':shape.startsWith('inline')?'<circle cx="81" cy="50" r="3" fill="#eee" stroke="#444"/>':'';
 const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 100"><rect width="220" height="100" rx="8" fill="#dce3e2"/><path d="M13 50h15m155 0h12q10 0 7 10m-7-10v18m0-4q-8 12-14 1m14-1q8 12 14 1" stroke="#535c61" fill="none" stroke-width="1.8"/><path d="'+forms[shape]+'" fill="'+body+'" stroke="'+back+'" stroke-width="2.4"/><path d="M36 47Q94 36 170 48" fill="none" stroke="'+back+'" stroke-width="4" stroke-linecap="round"/><path d="M43 54Q100 60 160 53" fill="none" stroke="'+shine+'" stroke-width="2.5" opacity=".8"/><circle cx="39" cy="47" r="2.8" fill="#20252a"/>'+extra+'</svg>';
 return 'data:image/svg+xml,'+encodeURIComponent(svg);
}
function rankReferences(p){
 const plan=p.seaPlan||{},w=plan.weightRange||[7,15],target=p.visibility||{},depth=p.targetDepth??.3;
 return data.profiles.map(row=>{
   const overlap=Math.max(0,Math.min(w[1],row.range[1])-Math.max(w[0],row.range[0])+1);
   const weight=clamp(overlap/Math.max(1,w[1]-w[0]+1));
   const vis=Object.entries({natural:1.1,contrast:1,flash:1,warm:1,dark:plan.colorMode==='silhouette'?2.6:1}).reduce((a,[k,v])=>[a[0]+near(row.traits[k],target[k]??.5)*v,a[1]+v],[0,0]);
   let fit=100*(.19*(p.targetTypes?.[row.type]??.25)+.19*near(row.sink,depth)+.13*near(row.pause,p.targetPause??.5)+.08*near(row.castability,p.targetCast??.5)+.08*near(row.vibration,p.targetVibration??.5)+.06*near(row.size,p.targetSize??.5)+.19*vis[0]/vis[1]+.08*weight);
   // Natural colours remain viable in cold clear water; bright attractors are real alternatives.
   if(plan.coldStrength!=null&&plan.colorMode!=='silhouette')fit+=3*plan.coldStrength*(row.traits.contrast-.5);
   const feasible=!(plan.nearSurface&&row.sink>(plan.depthBand?.maxM<=.6?.32:.49))&&!(plan.depthKnown===false&&row.sink>.49);
   return {...row,fit:Math.round(clamp(fit,0,100)),feasible,weight};
 }).sort((a,b)=>b.fit-a.fit||a.id.localeCompare(b.id));
}
function selectReferences(p){
 const ranked=rankReferences(p),eligible=ranked.filter(r=>r.feasible);
 const pool=eligible.length?eligible:ranked,best=pool[0],picked=[best];
 const used=new Set([best.id]);
 while(picked.length<6){
   const available=pool.filter(r=>!used.has(r.id)&&r.fit>=best.fit-19);
   if(!available.length)break;
   const merit=r=>r.fit+(!picked.some(x=>x.type===r.type)?9:0)+(!picked.some(x=>x.family===r.family)?7:0)+(!picked.some(x=>x.colorId===r.colorId)?6:0)-picked.filter(x=>x.family===r.family).length*5;
   available.sort((a,b)=>merit(b)-merit(a)||b.fit-a.fit||a.id.localeCompare(b.id));const row=available[0];picked.push(row);used.add(row.id);
 }
 const cards=picked.map((r,i)=>{
   const s=data.sources[r.source],cs=data.sources[r.colorSource],lo=Math.max(p.seaPlan.weightRange[0],r.range[0]),hi=Math.min(p.seaPlan.weightRange[1],r.range[1]);
   const mode=i===0?'Beste nå':r.type!==best.type?'Annen agntype':r.colorId!==best.colorId?'Annen farge':r.sink<best.sink-.13?'Fisk grunnere':r.sink>best.sink+.13?'Fisk dypere':'Alternativ presentasjon';
   return {mode,title:r.title,type:r.type,color:r.color,size:(lo<=hi?(lo===hi?lo:lo+'–'+hi):r.range.join('–'))+' g (veiledende)',image:illustration(r),why:r.method+' Typeeksempel: '+r.example+'. Skjematisk illustrasjon, ikke produktfoto.',sourceLabel:s.label,sourceUrl:s.url,colorSourceLabel:cs.label,colorSourceUrl:cs.url,referenceOnly:true,fit:r.fit,profileId:r.id,colorMode:r.colorId,family:r.family,model:null};
 });
 cards.audit={database:ranked.length,evaluated:ranked.length,feasible:eligible.length,shown:cards.length};
 return cards;
}
module.exports={profiles:data.profiles,sources:data.sources,rankReferences,selectReferences,illustration};

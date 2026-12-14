'use strict';
const data=require('../public/data/sea-trout-reference-profiles.json');
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x)),near=(x,y)=>1-clamp(Math.abs(x-y));
const forms={spoon:'M27 50Q65 29 135 33Q190 43 178 53Q139 72 70 65Q35 63 27 50Z',wide:'M28 50Q65 13 144 25Q190 41 173 59Q110 85 57 66Z',herring:'M24 50Q55 32 117 35L181 50Q139 63 65 61Z',tobis:'M24 49Q68 40 158 44L183 49Q140 56 38 55Z',metal:'M43 39L164 39L182 49L164 60L43 60L26 49Z',longspoon:'M26 50Q65 22 160 37Q184 48 171 57Q80 76 26 50Z',inline:'M25 50Q63 27 145 36L183 50Q136 65 60 64Z','inline-long':'M24 50Q65 37 165 43L184 50Q124 59 36 56Z',minnow:'M25 49Q38 23 102 30Q162 35 183 49Q155 65 92 65Q43 62 25 49Z',pencil:'M24 50Q46 35 106 35Q156 39 183 50Q140 62 55 62Z',sinking:'M28 49Q42 20 111 29Q158 31 182 49Q149 72 91 66Q39 63 28 49Z',spinner:'M72 44Q93 20 124 29Q143 48 110 58Q86 61 72 44Z','spinner-heavy':'M65 44Q93 16 129 29Q149 48 109 60Q82 62 65 44Z',flutter:'M26 51Q59 18 130 24Q170 25 185 48Q133 68 68 61Z'};
// Colour pattern per documented colour profile. The body is drawn as back colour over
// flank/belly with the profile's own marks, so a card visibly shows the colour that the
// card text recommends (not one generic sprite). Schematic drawings, not product photos.
const patterns={
 'blue-silver':{belly:'#f4f7fa',marks:(c,b)=>scales(c,'#ffffff',.55)+lateral(b,'#9fb9cc',1.4)},
 'olive-silver':{belly:'#eef0e2',marks:(c,b)=>scales(c,'#f6f7ea',.45)+lateral(b,'#2f4a2f',1.2)},
 'copper-red':{belly:'#e9be86',marks:(c,b)=>stripe(b,'#a32228',5)+dots(c,'#7d1418',4,2.6)},
 'black':{belly:'#3c4047',marks:(c,b)=>scales(c,'#8d96a3',.35)+lateral(b,'#6c7480',1.6)},
 'white-pink':{belly:'#ffffff',marks:(c,b)=>stripe(b,'#e27b9d',3.5)+dots(c,'#d65f88',5,2.4)},
 'yellow-orange':{belly:'#f6e27a',marks:(c,b)=>dots(c,'#2f2b28',6,3)+dots({...c,y:c.y+6,x0:c.x0+8},'#2f2b28',5,2.2)}
};
function scales({x0,x1,y},fill,opacity){let out='';for(let x=x0;x<=x1;x+=9)for(const dy of [-4,2])out+=`<circle cx="${x+(dy>0?4:0)}" cy="${y+dy}" r="1.6" fill="${fill}" opacity="${opacity}"/>`;return out;}
function dots({x0,x1,y},fill,n,r){let out='';for(let i=0;i<n;i++){const x=x0+(x1-x0)*(i+.5)/n;out+=`<circle cx="${x.toFixed(1)}" cy="${(y-3+(i%2)*5).toFixed(1)}" r="${r}" fill="${fill}"/>`;}return out;}
function stripe({x0,x1,y},stroke,w){return `<path d="M${x0} ${y}Q${(x0+x1)/2} ${y-4} ${x1} ${y}" stroke="${stroke}" stroke-width="${w}" fill="none" stroke-linecap="round"/>`;}
function lateral({x0,x1,y},stroke,w){return `<path d="M${x0} ${y}Q${(x0+x1)/2} ${y-2} ${x1} ${y}" stroke="${stroke}" stroke-width="${w}" fill="none" opacity=".85"/>`;}
function illustration(row){
 const [body,back,shine]=row.palette,shape=row.shape,pattern=patterns[row.colorId]||{belly:shine,marks:()=>''};
 const spinner=shape.startsWith('spinner'),fishLike=['minnow','pencil','sinking','herring','tobis'].includes(shape);
 const area=spinner?{x0:80,x1:132,y:42}:{x0:44,x1:160,y:49};
 const fill=`<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${back}"/><stop offset=".38" stop-color="${body}"/><stop offset=".72" stop-color="${body}"/><stop offset="1" stop-color="${pattern.belly}"/></linearGradient><clipPath id="c"><path d="${forms[shape]}"/></clipPath></defs>`;
 const hook='<path d="M13 50h15m155 0h12q10 0 7 10m-7-10v18m0-4q-8 12-14 1m14-1q8 12 14 1" stroke="#535c61" fill="none" stroke-width="1.8"/>';
 const lip=shape==='minnow'||shape==='sinking'?`<path d="M36 56L19 70L49 62Z" fill="#c9d3da" stroke="#68747c" opacity=".9"/>`:'';
 const wire=spinner?`<path d="M25 50H180" stroke="#676f75" stroke-width="2"/><path d="M140 44Q160 46 176 50Q160 55 140 56Z" fill="${back}" stroke="#444"/><circle cx="72" cy="50" r="3" fill="#9aa1a7"/>${shape==='spinner-heavy'?'<ellipse cx="56" cy="50" rx="12" ry="6" fill="#7b8288" stroke="#555"/>':''}`:'';
 const bodyPath=`<path d="${forms[shape]}" fill="url(#g)"/>`;
 const marks=`<g clip-path="url(#c)">${pattern.marks(area,{x0:area.x0-8,x1:area.x1+8,y:area.y+(spinner?2:1)})}<path d="M30 ${spinner?38:44}Q100 ${spinner?30:38} 180 ${spinner?40:46}" stroke="#ffffff" stroke-width="2" opacity=".35" fill="none"/></g>`;
 const outline=`<path d="${forms[shape]}" fill="none" stroke="${back}" stroke-width="2"/>`;
 const eye=fishLike?`<circle cx="38" cy="47" r="4.2" fill="#f5f2d0" stroke="#222"/><circle cx="38" cy="47" r="2.2" fill="#111"/>`:spinner?'':`<circle cx="31" cy="50" r="3.2" fill="none" stroke="#535c61" stroke-width="1.6"/>`;
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 100"><rect width="220" height="100" rx="8" fill="#dce3e2"/>${fill}${hook}${wire}${lip}${bodyPath}${marks}${outline}${eye}</svg>`;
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

'use strict';
// Evidence-based tactical rules, not a catch probability model. No location/date hashing
// or random rotation. Fish-depth bands describe a starting presentation, not fish sightings.
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
function seaTroutStrategy({goal='numbers',lightMode='day',actualWaterTemp,wind,cloud,depthMeters,conservativeShallow,habitatClass,vegetation,exposed,waveHeight,currentVelocity,clarity,waterTempSource,weatherObserved,habitat={}}){
  const night=lightMode==='night',twilight=lightMode==='twilight';
  const cold=Number.isFinite(actualWaterTemp)&&actualWaterTemp<=7,warm=Number.isFinite(actualWaterTemp)&&actualWaterTemp>=15;
  const depthKnown=Number.isFinite(depthMeters),deep=depthKnown&&depthMeters>=8;
  const edge=habitatClass==='edge',shallowSite=depthKnown?depthMeters<=3.5:Boolean(conservativeShallow||['point','bay','vegetation','shallow'].includes(habitatClass));
  const rough=Boolean(exposed)||wind>=7||(Number.isFinite(waveHeight)&&waveHeight>=.7);
  const strongCurrent=Number.isFinite(currentVelocity)&&currentVelocity>=.35;
  const nearSurface=night||shallowSite||vegetation&&!deep;
  const colorMode=night||twilight?'silhouette':clarity?.id==='stained'?'contrast':lightMode==='overcast'?(cold?'cold-light':'overcast'):cold&&cloud>=35?'cold-light':'natural';
  let targetTypes,targetDepth,targetSize,targetVibration,targetPause,targetCast;
  if(night){
    targetTypes=rough?{spoon:1,minnow:.95,'casting-metal':.72,spinner:.72}:{minnow:1,spoon:.91,spinner:.76,'casting-metal':.42};
    targetDepth=rough?.25:.12;targetSize=goal==='big'?.60:.43;
    targetVibration=.27;targetPause=.68;targetCast=rough?.76:.46;
  }else if(shallowSite||vegetation&&!deep){
    targetTypes=rough?{spoon:1,minnow:.87,'casting-metal':.77,spinner:.71}:cold?{spoon:1,minnow:.90,spinner:.68,'casting-metal':.44}:{minnow:1,spoon:.93,spinner:.79,'casting-metal':.47};
    targetDepth=rough?.27:.16;targetSize=goal==='big'?.54:cold?.31:.42;
    targetVibration=rough?.46:cold?.25:.37;targetPause=cold?.87:.56;targetCast=rough?.75:.40;
  }else if(deep&&(!cold||rough||strongCurrent)){
    targetTypes=rough||strongCurrent?{'casting-metal':1,spoon:.83,minnow:.65,spinner:.56}:{'casting-metal':1,minnow:.88,spoon:.83,spinner:.61};
    targetDepth=warm?.72:.62;targetSize=goal==='big'?.68:.56;
    targetVibration=rough?.54:.40;targetPause=cold?.79:.43;targetCast=rough?.92:.73;
  }else if(rough||strongCurrent){
    targetTypes={'casting-metal':1,spoon:.88,minnow:.72,spinner:.70};targetDepth=deep?.64:.46;
    targetSize=goal==='big'?.65:cold?.43:.55;targetVibration=.50;targetPause=cold?.76:.48;targetCast=.90;
  }else if(edge){
    targetTypes=cold?{spoon:1,minnow:.94,'casting-metal':.62,spinner:.63}:{minnow:1,spoon:.87,'casting-metal':.80,spinner:.72};
    targetDepth=warm?.57:cold?.32:.46;targetSize=goal==='big'?.60:cold?.34:.48;
    targetVibration=cold?.26:.40;targetPause=cold?.85:.54;targetCast=.55;
  }else{
    targetTypes=cold?{spoon:1,minnow:.90,spinner:.75,'casting-metal':.54}:{minnow:1,spoon:.92,spinner:.85,'casting-metal':.64};
    targetDepth=warm?.48:.28;targetSize=goal==='big'?.60:cold?.34:.48;
    targetVibration=cold?.28:.43;targetPause=cold?.82:.51;targetCast=.52;
  }
  let upper=night?(rough?1.5:.8):nearSurface?(rough?1.5:1.1):targetDepth>=.60?5:targetDepth>=.45?3:2;
  if(depthKnown&&depthMeters>0)upper=Math.max(.05,Math.min(upper,depthMeters*.78));
  const lower=Math.min(upper*.45,night?.2:nearSurface?.3:targetDepth>=.6?1.5:.7);
  const depthBand={minM:Number(lower.toFixed(1)),maxM:Number(upper.toFixed(1))};
  const weightRange=night?(rough?[12,20]:[7,12]):nearSurface?(rough?[12,20]:cold?[6,12]:[7,15]):targetDepth>=.6?(rough?[20,28]:[15,22]):rough?[15,25]:cold?[7,14]:[10,18];
  const presentation=night?'Fisk høyt i vannet med tydelig silhuett; rolig, kontrollert innsveiving.':cold?'Fisk sakte med kontrollert synk og pauser; begynn over grunna eller øvre del av kanten.':rough?'Hold kontakt i vind/strøm; fisk på tvers av strømmen med kontrollerte stopp.':'Varier tempo og korte stopp; start høyt og søk gradvis dypere ved manglende respons.';
  const seaPlan={lightMode,colorMode,cold,warm,rough,strongCurrent,nearSurface,shallowSite,depthBand,weightRange,presentation,depthKnown,waterTempSource,habitatSignals:habitat.signals||[],weatherObserved};
  return {seaPlan,targetTypes,targetDepth,targetSize,targetVibration,targetPause,targetCast};
}
const colors={
  natural:'Naturtro sølv/blå eller grønn rygg',
  silhouette:'Sort / mørk silhuett, lite flash',
  contrast:'Kobber/gull/oransje med tydelig kontrast',
  'cold-light':'Lys hvit/perlemor eller dempet naturfarge',
  overcast:'Dempet sølv, kobber eller gull med moderat kontrast'
};
function seaTroutColorFit(item,t,strategy,colorTagsFromText){
  const ct=new Set(colorTagsFromText(item.color||''));
  const natural=.30*(ct.has('natural')?1:0)+.34*(ct.has('silver')?1:0)+.22*(ct.has('blue')||ct.has('green')?1:0)+.14*(ct.has('bright')?1:0);
  const mode=strategy.seaPlan.colorMode;
  let value;
  if(mode==='silhouette')value=24+75*t.dark+13*t.contrast-18*t.flash;
  else if(mode==='contrast')value=24+54*t.warm+31*t.contrast+9*t.flash;
  else if(mode==='cold-light')value=35+49*natural+20*t.flash+14*(/hvit|perlemor/i.test(item.color||'')?1:0)-25*t.dark;
  else if(mode==='overcast')value=30+35*natural+32*t.warm+20*t.contrast+12*t.flash-18*t.dark;
  else value=35+65*natural+12*t.flash-25*t.dark-20*t.warm;
  return clamp(Math.round(value),5,100);
}
function seaTroutVisibility(mode){
  return {silhouette:{natural:.30,contrast:.88,flash:.18,warm:.25,dark:.95},'cold-light':{natural:.73,contrast:.63,flash:.55,warm:.40,dark:.20},natural:{natural:.94,contrast:.30,flash:.72,warm:.19,dark:.13},overcast:{natural:.73,contrast:.64,flash:.61,warm:.58,dark:.24},contrast:{natural:.35,contrast:.90,flash:.62,warm:.78,dark:.30}}[mode];
}
// Reference graphics are generic, fixed illustrations; they are never advertised as photos
// of the named model. They reflect the recommendation's form and palette.
function referenceLureIllustration(shape,mode){
  const palettes={natural:['#c4dae3','#376e84','#f1f7f7'],silhouette:['#25272e','#101217','#5b6067'],contrast:['#d69639','#843a22','#efc65d'],'cold-light':['#e9edf2','#b9bfc9','#e38d9c'],overcast:['#cfbb85','#766447','#e7d6a5']};
  const [body,back,shine]=palettes[mode]||palettes.natural;
  const forms={'casting-metal':'M30 46 Q38 35 151 43 L182 49 Q158 58 38 57 Z',spoon:'M28 50 Q65 20 148 33 Q182 42 179 50 Q164 72 75 68 Q36 64 28 50Z',minnow:'M25 49 Q36 23 102 30 Q159 35 183 48 Q155 65 92 65 Q43 62 25 49Z',spinner:'M72 44 Q93 20 124 29 Q143 48 110 58 Q86 61 72 44Z','inline':'M26 48 Q47 34 110 39 L178 48 Q148 61 55 61Z'};
  const extra=shape==='spinner'?'<path d="M28 50H170" stroke="#8b969d" stroke-width="2"/><ellipse cx="49" cy="50" rx="16" ry="7" fill="#777f83"/>':shape==='minnow'?'<path d="M36 56L21 68L49 62" fill="#9da9b3" stroke="#68747c"/>':'';
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 100"><rect width="220" height="100" rx="8" fill="#dce3e2"/><path d="M13 50h15m155 0h12q10 0 7 10m-7-10v18m0-4q-8 12-14 1m14-1q8 12 14 1" stroke="#535c61" fill="none" stroke-width="1.8"/><path d="'+(forms[shape]||forms.spoon)+'" fill="'+body+'" stroke="'+back+'" stroke-width="2.4"/><path d="M36 47Q94 31 170 48" fill="none" stroke="'+back+'" stroke-width="5" stroke-linecap="round"/><path d="M43 54Q100 64 160 53" fill="none" stroke="'+shine+'" stroke-width="3" opacity=".8"/><circle cx="39" cy="47" r="3" fill="#20252a"/>'+extra+'</svg>';
  return 'data:image/svg+xml,'+encodeURIComponent(svg);
}
function seaTroutReferenceCards(profile,models){
  const p=profile,plan=p.seaPlan,types=p.targetTypes||{},depth=p.targetDepth,weight=plan.weightRange;
  const options=[
    ['light-spoon','spoon','Lett skjesluk, saktesynkende',.15,.82,.28,'abu-toby',[6,15],'spoon'],
    ['shore-minnow','minnow','Gruntgående kystwobbler / minnow',.16,.80,.25,null,[7,18],'minnow'],
    ['shore-spinner','spinner','Lett inline-spinner',.28,.32,.78,null,[7,15],'spinner'],
    ['inline-coast','casting-metal','Slank inlinesluk / kystsluk',.44,.70,.42,'solvkroken-morild-inline',[15,22],'inline'],
    ['deep-metal','casting-metal','Kompakt kastsluk / metallsluk',.82,.42,.50,'solvkroken-stingsilda',[18,28],'casting-metal'],
    ['deep-spoon','spoon','Middels synkende skjesluk',.56,.65,.40,'abu-toby',[12,25],'spoon'],
    ['mid-minnow','minnow','Synkende kystwobbler',.53,.72,.32,null,[10,22],'minnow']
  ];
  const mode=plan.colorMode;
  const ranked=options.filter(x=>!plan.nearSurface||x[3]<=.45).map(([id,cls,title,sink,pause,vibe,modelId,range,shape])=>{
    const colorFit=mode==='silhouette'?(cls==='minnow'?1:cls==='spoon'?.94:cls==='casting-metal'?.62:.78):mode==='contrast'?(cls==='spoon'||cls==='spinner'?1:.91):1;
    const fit=Math.round(100*(.44*(types[cls]??.2)+.26*(1-Math.abs(sink-depth))+.12*(1-Math.abs(pause-p.targetPause))+.07*(1-Math.abs(vibe-p.targetVibration))+.11*colorFit));
    return {id,cls,title,sink,modelId,range,shape,fit};
  }).sort((a,b)=>b.fit-a.fit||a.id.localeCompare(b.id));
  const selected=[ranked[0]],classes=new Set([ranked[0].cls]);
  for(const row of ranked){if(classes.has(row.cls)||row.fit<selected[0].fit-25)continue;selected.push(row);classes.add(row.cls);if(selected.length===3)break;}
  return selected.map((row,i)=>{
    const colorMode=i===0?mode:mode==='silhouette'?(i===1?'silhouette':'contrast'):mode==='contrast'?(i===1?'contrast':'natural'):mode==='cold-light'?(i===1?'natural':'contrast'):mode==='overcast'?(i===1?'natural':'contrast'):(i===1?'natural':'contrast');
    const low=Math.max(weight[0],row.range[0]),high=Math.min(weight[1],row.range[1]),intersects=low<=high;
    const size=intersects?low===high?low+' g':low+'–'+high+' g':row.range.join('–')+' g (alternativ presentasjon)';
    const model=intersects?models.find(x=>x.id===row.modelId&&x.species.includes('sjoorret')):null;
    const modelOk=model&&(model.id==='abu-toby'||model.id==='solvkroken-morild-inline'&&[15,22].some(n=>n>=low&&n<=high)||model.id==='solvkroken-stingsilda'&&high>=18);
    const example=modelOk?{id:model.id,name:model.name,maker:model.maker,family:model.family,variant:model.documentedRange,sourceLabel:model.sourceLabel,sourceUrl:model.sourceUrl}:null;
    return {mode:i===0?'Beste nå':i===1?'Alternativ – annen presentasjon':'Alternativ – annen farge/presentasjon',title:row.title,type:row.cls,color:colors[colorMode],size,image:referenceLureIllustration(row.shape,colorMode),why:(row.sink<.3?'Fisk høyt, unngå at agnet synker ned i bunn eller tang.':row.sink>.6?'Tell ned kontrollert; søk trinnvis uten å gå under fisken.':'Fisk gjennom øvre og midtre vannlag med kontrollert synk.')+(example?' Modellreferanse: '+example.maker+' '+example.name+'.':'')+' Skjematisk illustrasjon, ikke produktfoto.',sourceLabel:example?.sourceLabel||'Fiste · erfaringsbasert profil',sourceUrl:example?.sourceUrl,model:example,referenceOnly:true,fit:row.fit,profileId:row.id,colorMode};
  });
}
function seaTroutSources(plan){
  return [{label:'NJFF – Sjøørret om våren',url:'https://www.njff.no/fiske/slik-fisker-du-sjoorret-om-varen',kind:'Erfaringsbaserte temperatur- og habitatregler'},{label:plan.lightMode==='night'||plan.warm?'Seatrout Fyn – natt og sommer':'Bergen Aktiv – sjøørret med haspel',url:plan.lightMode==='night'||plan.warm?'https://en.seatrout.dk/travel-planner/gear/tips-tricks/summer/':'https://www.bergenaktiv.no/fiskemetode-nr-1-haspel-etter-sjoorret',kind:'Erfaringsbasert presentasjon og farge'},{label:'Raet nasjonalpark – sjøørret',url:'https://raetnasjonalpark.no/sjoorretfiske-i-nasjonalparken/',kind:'Kaldt vann, små agn, lokal struktur'}];
}
module.exports={seaTroutStrategy,seaTroutColorFit,seaTroutVisibility,seaTroutReferenceCards,seaTroutSources,colors};

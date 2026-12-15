'use strict';
// Evidence-based tactical rules, not a catch probability model. No location/date hashing
// or random rotation. Fish-depth bands describe a starting presentation, not fish sightings.
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
const finite=Number.isFinite,lerp=(a,b,t)=>a+(b-a)*clamp(t,0,1),cosDeg=x=>Math.cos(x*Math.PI/180);
const rounded=(x,n=2)=>finite(x)?Number(x.toFixed(n)):null;
// Relative light/contrast model. Not a lux measurement or a fish-vision model.
function lightConditions({elevation,cloud,mode='day',solarEvidence=null}={}){
  const cover=finite(cloud)?clamp(cloud/100,0,1):null;
  let fade=finite(elevation)?clamp((7+2*(cover??.5)-elevation)/15,0,1):mode==='night'?1:mode==='twilight'?.85:0;
  let relative=finite(elevation)?clamp((Math.max(0,elevation+6)/36)* (1-.72*(cover??.5)),0,1):null;
  const usable=solarEvidence&&finite(solarEvidence.transmission)&&finite(solarEvidence.weight)&&finite(elevation)&&elevation>=3;
  if(usable){const w=clamp(solarEvidence.weight,0,.4),trans=clamp(solarEvidence.transmission,0,1),modeledTransmission=1-.72*(cover??.5);relative=lerp(relative,clamp((Math.max(0,elevation+6)/36)*trans,0,1),w);fade=clamp(fade+(modeledTransmission-trans)*w*.6,0,1);}
  return {solarEvidence:usable?solarEvidence:null,elevation:finite(elevation)?elevation:null,cloud:finite(cloud)?cloud:null,fade:rounded(fade,4),relativeLight:rounded(relative,4),label:mode==='night'?'Mørke':mode==='twilight'?'Skumring / grålysning':fade>=.45?'Svakt dagslys / lav sol':mode==='overcast'?'Overskyet dagslys':'Dagslys',basis:usable?(solarEvidence.modeled?'Beregnet lysprofil med lokal modellert solstråling; ikke målt undervannslys':'Beregnet lysprofil med vektet regional solstråling; ikke målt undervannslys'):'Beregnet relativ lysprofil fra solhøyde og skydekke, ikke målt lys'};
}
// Shallow bearing points towards land or the shallower side of a measured depth gradient.
// Wind/wave direction is FROM; current direction is TO (Open-Meteo documentation).
function localSeaConditions({shallowBearing=null,orientationBasis=null,wind,windDirection,waveHeight,waveDirection,currentVelocity,currentDirection,tideTrend3h,depthMeters}={}){
  const axis=finite(shallowBearing)?(shallowBearing+360)%360:null;
  const signed=(dir,from=false)=>axis===null||!finite(dir)?null:cosDeg(dir+(from?180:0)-axis);
  const windAcross=signed(windDirection,true),waveAcross=signed(waveDirection,true),currentAcross=signed(currentDirection);
  const windExposure=windAcross===null?null:(1+windAcross)/2,waveExposure=waveAcross===null?null:(1+waveAcross)/2;
  // A geometric proxy only: no claim to resolve local shelter or currents.
  const contactWind=finite(wind)?wind*(windExposure===null?1:lerp(.65,1.15,windExposure)):null;
  const contactWave=finite(waveHeight)?waveHeight*(waveExposure===null?1:lerp(.60,1.12,waveExposure)):null;
  const currentCrossKmh=finite(currentVelocity)&&currentAcross!==null?currentVelocity*currentAcross:null;
  const currentAlongKmh=finite(currentVelocity)&&currentAcross!==null?currentVelocity*Math.sqrt(Math.max(0,1-currentAcross*currentAcross)):null;
  const tide=finite(tideTrend3h)?clamp(tideTrend3h/.20,-1,1):0;
  const tidalShallow=finite(depthMeters)?clamp((6-depthMeters)/4,0,1):0;
  return {shallowBearing:axis,orientationBasis:axis===null?null:orientationBasis||'lokal dybdegradient',windDirection:finite(windDirection)?windDirection:null,waveDirection:finite(waveDirection)?waveDirection:null,currentDirection:finite(currentDirection)?currentDirection:null,windExposure:rounded(windExposure),waveExposure:rounded(waveExposure),contactWind:rounded(contactWind),contactWave:rounded(contactWave),currentKmh:finite(currentVelocity)?currentVelocity:null,currentCrossKmh:rounded(currentCrossKmh),currentAlongKmh:rounded(currentAlongKmh),tideTrend3h:finite(tideTrend3h)?tideTrend3h:null,tideInfluence:rounded(tide*tidalShallow,4),basis:'Regional vær-/havmodell kombinert med lokal kantretning. Ikke lokalt målt vind, bølger eller strøm.'};
}
function seaTroutStrategy({goal='numbers',lightMode='day',actualWaterTemp,wind,cloud,windKnown=finite(wind),cloudKnown=finite(cloud),fishingMode='boat',depthMeters,conservativeShallow,habitatClass,vegetation,exposed,waveHeight,currentVelocity,clarity,waterTempSource,weatherObserved,habitat={},lightProfile={},localConditions={},windDirection,waveDirection,currentDirection,tideTrend3h}){
  const night=lightMode==='night',twilight=lightMode==='twilight';
  const cold=Number.isFinite(actualWaterTemp)&&actualWaterTemp<=7,warm=Number.isFinite(actualWaterTemp)&&actualWaterTemp>=15;
  const depthKnown=Number.isFinite(depthMeters),deep=depthKnown&&depthMeters>=8;
  const edge=habitatClass==='edge',shallowSite=depthKnown?depthMeters<=3.5:Boolean(conservativeShallow||['point','bay','vegetation','shallow'].includes(habitatClass));
  // Availability belongs to each field. A missing cloud value must never erase a
  // valid wind observation/model value, and a default must not become evidence.
  windKnown=Boolean(windKnown&&finite(wind));cloudKnown=Boolean(cloudKnown&&finite(cloud));
  const light=lightConditions({...lightProfile,mode:lightMode,cloud:cloudKnown?cloud:null});
  const flow=localSeaConditions({...localConditions,wind:windKnown?wind:null,windDirection,waveHeight,waveDirection,currentVelocity,currentDirection,tideTrend3h,depthMeters});
  // Each available load contributes independently; a high wave reading cannot mask all wind changes.
  const loads=[{value:flow.contactWind,scale:12,weight:.46},{value:flow.contactWave,scale:1.8,weight:.32},{value:flow.currentKmh,scale:1.8,weight:.22}].filter(x=>finite(x.value));
  const contact=loads.length?loads.reduce((sum,x)=>sum+clamp(x.value/x.scale,0,1)*x.weight,0)/loads.reduce((sum,x)=>sum+x.weight,0):null;
  const load=contact??.40;
  const coldStrength=finite(actualWaterTemp)?clamp((10-actualWaterTemp)/8,0,1):null;
  const warmStrength=finite(actualWaterTemp)?clamp((actualWaterTemp-10)/7,0,1):null;
  const coldMix=coldStrength??.40,warmMix=warmStrength??.20;
  const shallowLimit=depthKnown?clamp((3.5-depthMeters)/3.5,0,1):conservativeShallow?.5:0;
  const depthOpportunity=depthKnown?clamp((depthMeters-1.5)/10.5,0,1):.25;
  const rough=(finite(flow.contactWind)&&flow.contactWind>=7)||(finite(flow.contactWave)&&flow.contactWave>=.7)||(contact===null&&Boolean(exposed));
  // km/t. 0,35 km/t (0,1 m/s) is weak tidal drift; it placed almost every modelled coastal
  // point in the "rough/strong current" daytime branch, so wind no longer mattered by day.
  // 0,9 km/t (0,25 m/s) is half of the 1,8 km/t level where the contact-load model saturates.
  const strongCurrent=Number.isFinite(currentVelocity)&&currentVelocity>=.9;
  // A first search near the surface is advice, not evidence that every heavier
  // lure is unusable throughout the water column. Keep the physical shallow
  // constraint; allow control-oriented alternatives at deeper, moving water.
  const depthFlexible=night&&deep&&load>=.65&&!vegetation;
  const nearSurface=shallowSite||vegetation&&!deep||(night&&!depthFlexible);
  const daylightMode=clarity?.id==='stained'?'contrast':lightMode==='overcast'?(cold?'cold-light':'overcast'):cold&&cloud>=35?'cold-light':'natural';
  const colorMode=night||twilight||light.fade>=.48?'silhouette':daylightMode;
  let targetTypes,targetDepth,targetSize,targetVibration,targetPause,targetCast;
  if(night){
    // Darkness favours a visible silhouette and an initial upper-water search,
    // but never erases temperature, vegetation, depth or control requirements.
    const metalOpportunity=load*(.55+.45*depthOpportunity)*(1-.65*shallowLimit);
    targetTypes={
      spoon:clamp(.88+.10*coldMix+.07*load-.07*shallowLimit,.65,1),
      minnow:clamp(.98-.15*load+.08*shallowLimit+.05*warmMix,.65,1),
      'casting-metal':clamp(.35+.62*metalOpportunity-.12*coldMix,.15,.98),
      spinner:clamp(.72+.10*load+.10*warmMix-.16*coldMix,.35,.94)
    };
    targetDepth=clamp(.13+.18*load+.17*depthOpportunity-.18*shallowLimit-.07*coldMix-.05*(vegetation?1:0),.035,.55);
    targetSize=clamp((goal==='big'?.65:.44)-.12*coldMix+.08*warmMix+.06*load-.05*shallowLimit,.20,.85);
    targetVibration=clamp(.21+.23*load+.12*warmMix-.09*coldMix,.13,.60);
    targetPause=clamp(.58+.31*coldMix-.20*warmMix-.09*load,.35,.93);
    targetCast=clamp(.30+.58*load+.08*depthOpportunity-.08*shallowLimit,.20,.98);
  }else{
    // REV68: daytime targets were step functions of cold (<=7 °C) / warm (>=15 °C)
    // and of the depth class, so 3 °C and 6 °C (or 10 °C and 14 °C, 1 m and 3 m)
    // produced identical targets and an identical lure. Blend smoothly between the
    // documented cold and mild endpoints instead; branch selection is unchanged.
    const T=actualWaterTemp,tc=finite(T)?clamp((9-T)/4,0,1):(cold?1:0),tw=finite(T)?clamp((T-13)/4,0,1):(warm?1:0);
    const C=(coldValue,mildValue)=>lerp(mildValue,coldValue,tc),Wm=(mildValue,warmValue)=>lerp(mildValue,warmValue,tw);
    const mixTypes=(coldTypes,mildTypes)=>Object.fromEntries([...new Set([...Object.keys(coldTypes),...Object.keys(mildTypes)])].map(k=>[k,C(coldTypes[k]??mildTypes[k],mildTypes[k]??coldTypes[k])]));
    if(shallowSite||vegetation&&!deep){
      targetTypes=rough?{spoon:1,minnow:.87,'casting-metal':.77,spinner:.71}:mixTypes({spoon:1,minnow:.90,spinner:.68,'casting-metal':.44},{minnow:1,spoon:.93,spinner:.79,'casting-metal':.47});
      // Very shallow water keeps the presentation higher than 3 m water does.
      targetDepth=(rough?.27:.16)+.08*(.5-shallowLimit);targetSize=goal==='big'?.54:C(.31,.42);
      targetVibration=rough?.46:C(.25,.37);targetPause=C(.87,.56);targetCast=rough?.75:.40;
    }else if(deep&&(!cold||rough||strongCurrent)){
      targetTypes=rough||strongCurrent?{'casting-metal':1,spoon:.83,minnow:.65,spinner:.56}:{'casting-metal':1,minnow:.88,spoon:.83,spinner:.61};
      targetDepth=Wm(.62,.72)+.06*(depthOpportunity-.6);targetSize=goal==='big'?.68:.56;
      targetVibration=rough?.54:.40;targetPause=C(.79,.43);targetCast=rough?.92:.73;
    }else if(rough||strongCurrent){
      targetTypes={'casting-metal':1,spoon:.88,minnow:.72,spinner:.70};targetDepth=deep?.64:.46;
      targetSize=goal==='big'?.65:C(.43,.55);targetVibration=.50;targetPause=C(.76,.48);targetCast=.90;
    }else if(edge){
      targetTypes=mixTypes({spoon:1,minnow:.94,'casting-metal':.62,spinner:.63},{minnow:1,spoon:.87,'casting-metal':.80,spinner:.72});
      targetDepth=Wm(C(.32,.46),.57);targetSize=goal==='big'?.60:C(.34,.48);
      targetVibration=C(.26,.40);targetPause=C(.85,.54);targetCast=.55;
    }else{
      targetTypes=mixTypes({spoon:1,minnow:.90,spinner:.75,'casting-metal':.54},{minnow:1,spoon:.92,spinner:.85,'casting-metal':.64});
      targetDepth=Wm(.28,.48);targetSize=goal==='big'?.60:C(.34,.48);
      targetVibration=C(.28,.43);targetPause=C(.82,.51);targetCast=.52;
    }
    // Warm water: faster, less pause-driven presentation (continuous, all day branches).
    targetPause=clamp(targetPause-.10*tw,.25,.95);targetVibration=clamp(targetVibration+.08*tw,.1,.9);
  }
  // Blend the presentation BEFORE sunset instead of changing abruptly at the horizon.
  if(!night){const fade=light.fade;const surfaceWeight=fade*.72;
    targetDepth=lerp(targetDepth,rough?.24:.13,surfaceWeight);
    targetVibration=lerp(targetVibration,.27,fade*.65);
    targetPause=lerp(targetPause,.68,fade*.45);
    targetSize=lerp(targetSize,goal==='big'?.60:.43,fade*.28);
    const duskTypes=rough?{spoon:1,minnow:.95,'casting-metal':.72,spinner:.72}:{minnow:1,spoon:.91,spinner:.76,'casting-metal':.42};
    targetTypes=Object.fromEntries(Object.entries(targetTypes).map(([k,v])=>[k,lerp(v,duskTypes[k]??v,surfaceWeight)]));
  }
  // Regional movement and direction only influence contact/presentation; never invent a local flow measurement.
  if(!night&&contact!==null){targetCast=lerp(targetCast,.35+load*.65,.25);}
  const clarityStrength=clarity?.id==='stained'?(clarity.kind==='measured'||clarity.kind==='manual'?1:.45):0;
  // Reduced visibility also affects detectable movement and retrieve tempo.
  // It does not establish a measured underwater light level or fish depth.
  if(clarityStrength){targetVibration=clamp(targetVibration+.13*clarityStrength,.1,.9);targetPause=clamp(targetPause+.06*clarityStrength,.25,.95);}
  const shoreControl=fishingMode==='shore'&&windKnown ? .07*clamp(wind/8,0,1) : 0;
  targetCast=clamp(targetCast+shoreControl,.2,.98);
  if(flow.currentCrossKmh!==null&&Math.abs(flow.currentCrossKmh)>.05){targetDepth=clamp(targetDepth+Math.min(.07,Math.abs(flow.currentCrossKmh)*.035),.08,.9);}
  if(flow.tideInfluence){targetDepth=clamp(targetDepth-flow.tideInfluence*(night?.035:.08),.035,.9);targetTypes.spoon=clamp((targetTypes.spoon??.7)+Math.max(0,flow.tideInfluence)*.05,0,1);}
  let upper=night?clamp(.65+.65*load+.22*depthOpportunity-.22*coldMix-.24*shallowLimit,.35,1.5):nearSurface?(rough?1.5:1.1):targetDepth>=.60?5:targetDepth>=.45?3:2;
  if(!night){upper=lerp(upper,rough?1.5:.8,light.fade*.68);upper*=1-flow.tideInfluence*.15;}
  if(depthKnown&&depthMeters>=0)upper=Math.max(0,Math.min(upper,depthMeters*.78));
  if(!depthKnown)upper=Math.min(upper,1.0);
  const lower=Math.min(upper*.45,night?.2:nearSurface?.3:targetDepth>=.6?1.5:.7);
  const depthBand={minM:Math.min(Number(lower.toFixed(1)),Math.floor(upper*10)/10),maxM:Math.floor(upper*10)/10};
  let weightRange=night?[Math.round(clamp(6+11*load+4*depthOpportunity-4*coldMix-5*shallowLimit,4,22)),Math.round(clamp(11+13*load+6*depthOpportunity-5*coldMix-7*shallowLimit,7,30))]:nearSurface?(rough?[12,20]:cold?[6,12]:[7,15]):targetDepth>=.6?(rough?[20,28]:[15,22]):rough?[15,25]:cold?[7,14]:[10,18];
  if(!night&&light.fade>.05)weightRange=weightRange.map((v,i)=>Math.round(lerp(v,(rough?[12,20]:[7,12])[i],light.fade*.65)));
  if(!night&&contact!==null){const adjustment=Math.round(clamp((load-.55)*5,-2,3));weightRange=weightRange.map(v=>Math.max(4,v+adjustment));}
  if(shoreControl>.04&&depthKnown&&depthMeters>=1.5)weightRange=weightRange.map(v=>v+2);
  if(depthKnown&&depthMeters<1.5){const cap=Math.round(8+depthMeters*4);weightRange=[Math.min(weightRange[0],Math.max(4,cap-3)),Math.min(weightRange[1],cap)];}
  if(!depthKnown)weightRange=[Math.min(weightRange[0],10),Math.min(weightRange[1],15)];
  let presentation=night?'Fisk høyt i vannet med tydelig silhuett; rolig, kontrollert innsveiving.':cold?'Fisk sakte med kontrollert synk og pauser; begynn over grunna eller øvre del av kanten.':rough?'Hold kontakt i vind/strøm; fisk på tvers av strømmen med kontrollerte stopp.':'Varier tempo og korte stopp; start høyt og søk gradvis dypere ved manglende respons.';
  if(night){
    const thermal=actualWaterTemp==null?'Temperaturen er ukjent; start rolig og prøv ulike tempo.':coldMix>=.6?'Kaldt vann: små agn, svært rolig fart og lengre stopp.':coldMix>=.25?'Kjølig vann: rolig fart og kontrollerte spinnstopp.':'Mildere vann: varier rolig og moderat fart med korte stopp.';
    const control=load>=.67?'Vind, bølger eller strøm gir høy kontrollbelastning: velg nok kastvekt, men behold gruntgående presentasjon.':load>=.35?'Moderat kontrollbelastning: tilpass vekten slik at du kjenner agnet.':'Roligere forhold: prøv lettere, langsomtgående agn.';
    presentation='Start i øvre vannlag med tydelig silhuett. '+thermal+' '+control;
    if(depthKnown&&depthMeters<1.5)presentation+=' Svært grunt: unngå lange synkestopp og bunnkontakt.';
    else if(depthKnown&&depthMeters>=8)presentation+=' Ved manglende respons kan du teste gradvis dypere langs kanten; ingen fiskedybde er målt.';
  }
  if(!depthKnown)presentation+=' Bunndybden er ukjent: start grunt og kontroller bunnkontakt.';
  if(!night&&light.fade>=.45)presentation+=' Ved lav sol: prøv først høyt med mørkere silhuett.';
  if(clarityStrength)presentation+=' Redusert sikt: prøv tydeligere bevegelse og gi fisken tid til å oppdage agnet.';
  if(shoreControl>.04)presentation+=' Fra land: nok kastvekt for kontroll i vinden, uten å la agnet synke ned i grunna.';
  if(depthFlexible)presentation+=' Dypere vann og høy belastning: også mer kompakte agn vurderes for kontroll; begynn høyt før du søker dypere.';
  if(flow.currentCrossKmh!==null&&Math.abs(flow.currentCrossKmh)>.05)presentation+=' Prøv kast på tvers av den modellerte strømmen; hold kontakt over kanten.';
  if(flow.tideInfluence>.15)presentation+=' Stigende vann: prøv inn mot grunna og over kanten.';
  else if(flow.tideInfluence<-.15)presentation+=' Fallende vann: søk langs ytterkanten og utløp.';
  const seaPlan={lightMode,colorMode,daylightMode,light,flow,cold,warm,rough,strongCurrent,nearSurface,depthFlexible,upperWaterSearch:night,shallowSite,depthBand,weightRange,presentation,depthKnown,waterTempSource,habitatSignals:habitat.signals||[],weatherObserved,windKnown,cloudKnown,fishingMode,clarityStrength,waterTempKnown:finite(actualWaterTemp),contactLoad:rounded(contact,3),coldStrength:rounded(coldStrength,3),warmStrength:rounded(warmStrength,3),depthOpportunity:depthKnown?rounded(depthOpportunity,3):null,depthLimit:depthKnown?rounded(shallowLimit,3):null,ruleVersion:'REV67'};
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
  const plan=strategy.seaPlan,mode=plan.daylightMode||plan.colorMode;
  let value;
  if(mode==='silhouette')value=24+75*t.dark+13*t.contrast-18*t.flash;
  else if(mode==='contrast')value=24+54*t.warm+31*t.contrast+9*t.flash;
  else if(mode==='cold-light')value=35+49*natural+20*t.flash+14*(/hvit|perlemor/i.test(item.color||'')?1:0)-25*t.dark;
  else if(mode==='overcast')value=30+35*natural+32*t.warm+20*t.contrast+12*t.flash-18*t.dark;
  else{
    value=35+65*natural+12*t.flash-25*t.dark-20*t.warm;
    // REV79: skydekke skal virke glidende, ikke som et hopp ved 70 %. Fra ca. 35 % blandes dagslysfargene gradvis over mot dempet kontrast.
    const cl=plan.light?.cloud;
    if(finite(cl)&&plan.colorMode!=='silhouette'){const overcastValue=30+35*natural+32*t.warm+20*t.contrast+12*t.flash-18*t.dark;value=lerp(value,overcastValue,clamp((cl-35)/45,0,1)*.7);}
  }
  const darkScore=24+75*t.dark+13*t.contrast-18*t.flash;
  return clamp(Math.round(lerp(value,darkScore,plan.light?.fade??(plan.colorMode==='silhouette'?1:0))),5,100);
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
function legacySeaTroutReferenceCards(profile,models){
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
  const ranked=options.filter(x=>!plan.nearSurface||x[3]<=(plan.depthBand.maxM<=.6?.30:.45)).map(([id,cls,title,sink,pause,vibe,modelId,range,shape])=>{
    const colorFit=mode==='silhouette'?(cls==='minnow'?1:cls==='spoon'?.94:cls==='casting-metal'?.62:.78):mode==='contrast'?(cls==='spoon'||cls==='spinner'?1:.91):1;
    const overlap=Math.max(0,Math.min(weight[1],range[1])-Math.max(weight[0],range[0])+1);
    const weightFit=clamp(overlap/Math.max(1,weight[1]-weight[0]+1),0,1);
    const fit=Math.round(100*(.36*(types[cls]??.2)+.25*(1-Math.abs(sink-depth))+.12*(1-Math.abs(pause-p.targetPause))+.07*(1-Math.abs(vibe-p.targetVibration))+.10*colorFit+.10*weightFit));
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
function seaTroutReferenceCards(profile,models){return require('./sea-trout-reference').selectReferences(profile);}
function seaTroutSources(plan){
  return [{label:'NJFF – Sjøørret: habitat og agn',url:'https://www.njff.no/fiske/fiske-i-saltvann/sjoorret',kind:'Variert bunn, strøm og sesong'},{label:'NJFF – Sjøørret om våren',url:'https://www.njff.no/fiske/slik-fisker-du-sjoorret-om-varen',kind:'Erfaringsbaserte temperatur- og habitatregler'},{label:plan.lightMode==='night'||plan.warm?'Seatrout Fyn – natt og sommer':'Bergen Aktiv – sjøørret med haspel',url:plan.lightMode==='night'||plan.warm?'https://en.seatrout.dk/travel-planner/gear/tips-tricks/summer/':'https://www.bergenaktiv.no/fiskemetode-nr-1-haspel-etter-sjoorret',kind:'Erfaringsbasert presentasjon og farge'},{label:'Raet nasjonalpark – sjøørret',url:'https://raetnasjonalpark.no/sjoorretfiske-i-nasjonalparken/',kind:'Kaldt vann, små agn, lokal struktur'}];
}
module.exports={lightConditions,localSeaConditions,seaTroutStrategy,seaTroutColorFit,seaTroutVisibility,seaTroutReferenceCards,seaTroutSources,colors};

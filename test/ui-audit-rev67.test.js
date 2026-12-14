'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=require('../server');
const js=fs.readFileSync(require.resolve('../public/app.js'),'utf8');

// Execute the actual frontend functions with minimal DOM/Leaflet adapters.
// These regressions complement the real browser checks; no external API is used.
function source(name){
  const start=js.indexOf('function '+name+'(');assert.ok(start>=0,`Missing function ${name}`);
  const lineEnd=js.indexOf('\n',start);
  if(js.slice(start,lineEnd).endsWith('}'))return js.slice(start,lineEnd);
  return js.slice(start,js.indexOf('\n}',start)+2);
}

test('REV67 marine extrema distinguish astronomical tide from total-water-level forecasts',()=>{
  const nodes={fishType:{value:'sjoorret'},marineCard:{},marineGrid:{},marineCaveat:{}};
  const context={$:id=>nodes[id],freshwaterFishTypes:new Set(),fishLabels:{sjoorret:'Sjøørret'},signed:(x,d,s)=>Number(x).toFixed(d)+s,compass:x=>String(x),formatSourceTime:String};
  const render=vm.runInNewContext(['escapeHtml','formatMarineTime','marineKind','marineEvidence','renderMarine'].map(source).join('\n')+'\nrenderMarine',context);
  const high={time:'2026-12-02T00:00:00Z',level:.35,ref:'MSL',kind:'forecast',source:'Open-Meteo Marine modell'};
  const low={...high,time:'2026-12-02T06:00:00Z',level:0};
  render({available:true,seaLevel:0,seaLevelReference:'MSL',nextHigh:high,nextLow:low},null);
  assert.match(nodes.marineGrid.innerHTML,/<span>Neste høyvann \(prognose\)<\/span>/);
  assert.match(nodes.marineGrid.innerHTML,/<span>Neste lavvann \(prognose\)<\/span>/);
  assert.doesNotMatch(nodes.marineGrid.innerHTML,/<span>Neste (?:flo|fjære) \(astronomisk\)<\/span>/);
  assert.match(nodes.marineGrid.innerHTML,/35 cm MSL · Open-Meteo Marine modell/);
  assert.match(nodes.marineGrid.innerHTML,/0 cm over middelvann \(MSL\)/);
  render({available:true,seaLevelReference:'CD',tidePrediction:0,nextHigh:{...high,kind:'tidal-prediction',ref:'CD',source:'Kartverket'},nextLow:{...low,kind:'tidal-prediction',ref:'CD',source:'Kartverket'}},null);
  assert.match(nodes.marineGrid.innerHTML,/<span>Neste flo \(astronomisk\)<\/span>/);
  assert.match(nodes.marineGrid.innerHTML,/<span>Neste fjære \(astronomisk\)<\/span>/);
  assert.match(nodes.marineGrid.innerHTML,/35 cm CD · Kartverket/);
  assert.match(nodes.marineGrid.innerHTML,/0 cm over sjøkartnull \(CD\)/);
});

test('REV67 personal lure history preserves the chosen candidate score evidence',()=>{
  const lure=app.recommendLure({fishType:'sjoorret',goal:'numbers',fishingMode:'boat',now:'2026-12-01T20:00:00Z',lat:59.15117,lon:10.83194,cloud:100,wind:7,windDirection:194,waveHeight:.4,waveDirection:226,currentVelocity:1.08,currentDirection:315,seaTemp:7.1,depthMeters:8,structureLabel:'Bratt marbakke / kant',coastQuality:.8,exposure:.65,localConditions:{shallowBearing:0}});
  const candidate=lure.candidates.find(c=>c.id!==lure.id&&c.conditionScore>=lure.conditionScore-5);
  assert.ok(candidate,'Fixture needs a genuine close alternative for personal history');
  const entries=Array.from({length:3},()=>({fish:'sjoorret',result:'fangst',lure:candidate.id}));
  const personalize=vm.runInNewContext(source('applyPersonalLureHistory')+'\napplyPersonalLureHistory',{$:()=>({value:'sjoorret'}),readCatchEntries:()=>entries});
  const selected=personalize({fishType:'sjoorret',lure}).lure;
  assert.equal(selected.id,candidate.id);
  assert.notEqual(selected.id,lure.id);
  assert.deepEqual(selected.scoreBreakdown,candidate.scoreBreakdown);
  assert.equal(selected.rawMatchScore,candidate.rawMatchScore);
  assert.equal(selected.uncertaintyPenalty,candidate.uncertaintyPenalty);
  const byId=new Map(lure.candidates.map(row=>[row.id,row]));
  for(const row of [selected,...selected.alternatives]){
    const original=byId.get(row.id);assert.ok(original);
    assert.deepEqual(row.scoreBreakdown,original.scoreBreakdown);
    assert.equal(row.rawMatchScore,original.rawMatchScore);
    assert.equal(row.uncertaintyPenalty,original.uncertaintyPenalty);
    const reconstructed=Math.round(row.scoreBreakdown.reduce((sum,part)=>sum+part.contribution,0))-row.uncertaintyPenalty;
    assert.equal(Math.max(0,reconstructed),row.matchScore);
  }
});

test('REV67 inactive radius cannot hide a changed viewport from the saved-analysis cache',()=>{
  const matches=vm.runInNewContext(source('distanceKm')+'\n'+source('cachedAnalysisMatches')+'\ncachedAnalysisMatches');
  const cached={data:{},fish:'sjoorret',goal:'big',fishingMode:'boat',radius:250,zoom:15,center:{lat:59.15,lon:10.83},base:null,bounds:[10.82,59.14,10.84,59.16]};
  const resized={...cached,bounds:[10.80,59.14,10.86,59.16]};
  assert.equal(matches(cached,{...cached}),true);
  assert.equal(matches(cached,resized),false,'radius has no effect on the API request without a base point');
  const base={lat:59.15,lon:10.83};
  assert.equal(matches({...cached,base},{...resized,base}),true,'active radius search has unchanged geographic bounds around its base');
  assert.equal(matches({...cached,base,radius:0},{...resized,base,radius:0}),false);
});

test('REV67 time guidance treats missing weather differently from real calm and clear zero values',()=>{
  const now=new Date('2026-12-01T20:00:00Z');
  const result=patch=>app.bestFishingTimes([{time:now.toISOString(),...patch}],'sjoorret',now).windows[0];
  const missing=result({wind:null,cloud:null,precipitation:null}),omitted=result({}),zero=result({wind:0,cloud:0,precipitation:0});
  assert.equal(missing.score,omitted.score);
  assert.match(missing.reason,/vinddata mangler og skydata mangler/);
  assert.doesNotMatch(missing.reason,/svak vind|klart vær/);
  assert.ok(zero.score>missing.score);
  assert.match(zero.reason,/svak vind og klart vær/);
});

test('REV67 wind/current arrows use north as zero and current is independent of weather availability',()=>{
  function render(latestWeather,latestMarine){
    const icons=[],positions=[];
    const context={conditionLayer:{clearLayers(){}},showConditionVectors:true,freshwaterFishTypes:new Set(),$:()=>({value:'sjoorret'}),latestWeather,latestMarine,escapeHtml:String,map:{getCenter:()=>({lat:59.15,lng:10.83}),getBounds:()=>({getNorth:()=>59.16,getSouth:()=>59.14})},L:{divIcon:icon=>{icons.push(icon);return icon;},marker:position=>{positions.push(position);return {addTo(){}};}}};
    vm.runInNewContext(source('renderConditionVectors')+'\nrenderConditionVectors();',context);
    return {icons,positions};
  }
  for(const heading of [0,90,180,270]){
    const {icons}=render({wind:5,windDirection:(heading+180)%360},{currentVelocity:1.08,currentDirection:heading});
    assert.equal(icons.length,2);
    for(const icon of icons){assert.match(icon.html,new RegExp('rotate\\('+heading+'deg\\)'));assert.match(icon.html,/>▲<\/span>/);assert.doesNotMatch(icon.html,/➤/);}
  }
  const currentOnly=render(null,{currentVelocity:0,currentDirection:0});
  assert.equal(currentOnly.icons.length,1);assert.match(currentOnly.icons[0].className,/current/);
  assert.match(currentOnly.icons[0].html,/0\.00 km\/t/);
  assert.equal(render(null,{currentVelocity:null,currentDirection:null}).icons.length,0);
});

test('REV68 marine card labels a wave direction taken from another source than the BarentsWatch height',()=>{
  const nodes={fishType:{value:'sjoorret'},marineCard:{},marineGrid:{},marineCaveat:{}};
  const context={$:id=>nodes[id],freshwaterFishTypes:new Set(),fishLabels:{sjoorret:'Sjøørret'},signed:(x,d,s)=>Number(x).toFixed(d)+s,compass:x=>Number.isFinite(x)?x+'°':'–',formatSourceTime:String};
  const render=vm.runInNewContext(['escapeHtml','formatMarineTime','marineKind','marineEvidence','renderMarine'].map(source).join('\n')+'\nrenderMarine',context);
  const t='2026-12-14T17:00:00Z';
  render({available:true,waveHeight:.27,wavePeriod:5.1,waveDirection:0,fieldSources:{waveHeight:'BarentsWatch punktbølgevarsel',waveDirection:'MET Norway Oceanforecast modell'},fieldTimes:{waveHeight:t,waveDirection:t},
    fieldMetadata:{waveHeight:{kind:'forecast'},waveDirection:{kind:'forecast',directionFallback:true}}},null);
  const html=nodes.marineGrid.innerHTML;
  assert.match(html,/<span>Bølger fra<\/span><strong>0°<\/strong><small>[^<]*MET Norway Oceanforecast modell[^<]*annen kilde enn bølgehøyden<\/small>/,'0° is a real north bearing and the other source is named');
  assert.match(html,/<span>Bølger \(signifikant\)<\/span><strong>0\.27 m · 5\.1 s<\/strong><small>[^<]*BarentsWatch punktbølgevarsel/);
});

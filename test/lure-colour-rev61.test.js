'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),app=require('../server');
const src=fs.readFileSync(require('node:path').join(__dirname,'../public/app.js'),'utf8');
function fn(name){const start=src.indexOf('function '+name+'(');assert.ok(start>=0,name);const end=src.indexOf('\nfunction ',start+1);let s=src.slice(start,end);const tail=s.lastIndexOf('\n}');return s.slice(0,tail+2);}
const context=vm.createContext({escapeHtml:s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'),formatClock:()=>'-',formatSourceTime:()=>'-',waterReadingIsStale:()=>false,freshwaterFishTypes:new Set(['orret','abbor','gjedde']),biteGuideWaterReferenceHtml:()=>''});
for(const name of ['lureColourLineHtml','lureSizeLineHtml','biteGuideHtml','leanAlternativeLures','lureComponentStripHtml','lureDetailsHtml'])vm.runInContext(fn(name),context);
test('REV61 reference cards show each actual colour separately from weight and image',()=>{
 const lure=app.recommendLure({fishType:'sjoorret',lat:59.2,lon:10.9,now:'2026-11-30T21:00:00Z',seaTemp:7,depthMeters:3,wind:4,cloud:90});
 const guide=app.buildZoneBiteGuide({zone:{lure},fishType:'sjoorret'});
 const html=context.biteGuideHtml({lure,biteGuide:guide,fishType:'sjoorret'});
 assert.equal((html.match(/class="lure-colour-line"/g)||[]).length,guide.references.length);
 assert.ok(guide.references.length>=3);
 for(const ref of guide.references){assert.ok(html.includes(context.escapeHtml(ref.color)));assert.ok(html.includes(context.escapeHtml(ref.image)));assert.ok(html.includes(context.escapeHtml(ref.size)));}
});
test('REV61 owned primary and alternatives have explicit escaped colours and unknown fallback',()=>{
 const lure={name:'Eksempel',color:'Kobber / sort / rød',weight:'Vekt ukjent',alternatives:[{name:'A',color:'Sølv / blå',weight:'18 g',matchScore:90},{name:'B',color:'<svg onload="bad">',matchScore:80},{name:'C',color:null}]};
 const html=context.lureDetailsHtml(lure);
 assert.equal((html.match(/class="lure-colour-line"/g)||[]).length,4);
 assert.match(html,/Farge:<\/strong> Kobber \/ sort \/ rød/);
 assert.match(html,/Farge:<\/strong> Sølv \/ blå/);
 assert.match(html,/Vekt:<\/strong> 18 g/);
 assert.match(html,/&lt;svg onload=&quot;bad&quot;&gt;/);
 assert.match(html,/Farge:<\/strong> Ikke oppgitt/);
 assert.doesNotMatch(html,/<svg onload=/);
});

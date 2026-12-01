'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {fetchText}=require('../lib/condition-fetch');
const js=fs.readFileSync(require.resolve('../public/app.js'),'utf8');
test('REV67 XML transport bounds bytes before parsing and preserves true zero',async()=>{
 assert.equal(await fetchText('https://example.test',{},100,{fetchImpl:async()=>new Response('<level>0</level>')}),'<level>0</level>');
 await assert.rejects(fetchText('https://example.test',{},100,{maxBytes:5,fetchImpl:async()=>new Response('øøø')}),/for mye data/);
 await assert.rejects(fetchText('https://example.test',{},10,{fetchImpl:(_url,{signal})=>new Promise((_r,reject)=>signal.addEventListener('abort',()=>reject(new Error('deadline'))))}),/deadline/);
});
test('REV67 cached analysis cannot cross zoom, viewport, method or a nearby new reference point',()=>{
 const distance=js.match(/function distanceKm[^\n]+/)[0],start=js.indexOf('function cachedAnalysisMatches('),code=js.slice(start,js.indexOf('\n}',start)+2);
 const matches=vm.runInNewContext(distance+'\n'+code+'\ncachedAnalysisMatches');
 const a={data:{},fish:'sjoorret',goal:'big',fishingMode:'boat',radius:250,zoom:15,center:{lat:59.15,lon:10.83},base:{lat:59.15,lon:10.83}};
 assert.equal(matches(a,{...a}),true);
 for(const patch of [{zoom:16},{fishingMode:'shore'},{base:{lat:59.1503,lon:10.83}},{radius:500},{fish:'sei'},{goal:'numbers'}])assert.equal(matches(a,{...a,...patch}),false);
 const b={...a,radius:0,base:null,bounds:[10.8,59.1,10.9,59.2]};assert.equal(matches(b,{...b,bounds:[10.8,59.1,10.91,59.2]}),false);
});
test('REV67 all non-null lure factors including mass and temperature are visible without null-to-zero',()=>{
 const start=js.indexOf('function lureComponentStripHtml('),code=js.slice(start,js.indexOf('\n}',start)+2);
 const render=vm.runInNewContext(code+'\nlureComponentStripHtml',{escapeHtml:String});
 const html=render({componentScores:{weight:0,tempSeason:71,species:null}});
 assert.match(html,/Vekt/);assert.match(html,/>0</);assert.match(html,/Temperatur/);assert.match(html,/>71</);assert.doesNotMatch(html,/Art/);
});

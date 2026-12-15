const test=require('node:test');const assert=require('node:assert/strict');
const {chooseDiverseSeaTrout,seaTroutColourGroup}=require('../server');

// Referanse: den opprinnelige (trege) algoritmen fra REV 72, uendret bortsett fra navn.
function referenceChoose(ranked,strategy){
  const best=ranked[0],picked=[best],used=new Set([best.item.id]);
  const mode=strategy.seaPlan||{},family=r=>r.traits.typeClass,shape=r=>r.item.photoReview?.bodyShape||family(r),color=r=>seaTroutColourGroup(r.item,r.traits),group=r=>r.item.visualGroup||r.item.id;
  const limit=mode.depthBand?.maxM<=.6?.36:mode.nearSurface?.55:.85;
  while(picked.length<10){
    const possible=ranked.filter(r=>!used.has(r.item.id)&&!picked.some(q=>group(q)===group(r))&&r.score>=Math.max(45,best.score-23)&&(!mode.nearSurface||r.traits.sink<=limit||r.traits.typeClass==='shad'));
    if(!possible.length)break;
    const merit=r=>r.score+(!picked.some(q=>family(q)===family(r))?11:0)+(!picked.some(q=>shape(q)===shape(r))?8:0)+(!picked.some(q=>color(q)===color(r))?8:0)-picked.filter(q=>family(q)===family(r)).length*4-picked.filter(q=>color(q)===color(r)).length*3;
    possible.sort((a,b)=>merit(b)-merit(a)||b.score-a.score||a.item.id.localeCompare(b.item.id));const row=possible[0];picked.push(row);used.add(row.item.id);
  }
  for(const depthCompatible of [true,false]){
    for(const row of ranked){
      if(picked.length>=10)break;
      if(used.has(row.item.id)||picked.some(q=>group(q)===group(row)))continue;
      if(depthCompatible&&mode.nearSurface&&row.traits.sink>limit&&row.traits.typeClass!=='shad')continue;
      picked.push({...row,reserve:true});used.add(row.item.id);
    }
  }
  return picked;
}
function rng(seed){return()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};}
function makeRows(seed,n){
  const r=rng(seed),colors=['sølv/blå','rosa','hvit/perlemor','rød/oransje','gull','oliven/grønn','sort/sølv','kobber'],types=['spoon','wobbler','shad','jig','fly'],shapes=['slank','bred','rund'];
  return Array.from({length:n},(_,i)=>({item:{id:'L'+String(i).padStart(3,'0'),color:colors[Math.floor(r()*colors.length)],visualGroup:'g'+Math.floor(r()*n*.8),photoReview:r()>.3?{bodyShape:shapes[Math.floor(r()*3)]}:undefined},score:Math.round(95-i*.6+r()*4),traits:{typeClass:types[Math.floor(r()*types.length)],dark:r(),warm:r(),sink:r()}})).sort((a,b)=>b.score-a.score);
}
test('chooseDiverseSeaTrout gir samme utvalg og rekkefølge som den opprinnelige algoritmen',()=>{
  for(const [seed,plan] of [[1,{}],[2,{nearSurface:true}],[3,{depthBand:{maxM:.5}}],[4,{nearSurface:true}],[5,{}]]){
    const strategy={seaPlan:plan};const rows=makeRows(seed,120);
    const a=chooseDiverseSeaTrout(structuredClone(rows),strategy).map(r=>r.item.id+(r.reserve?'*':''));
    const b=referenceChoose(structuredClone(rows),strategy).map(r=>r.item.id+(r.reserve?'*':''));
    assert.deepEqual(a,b,'seed '+seed);assert.ok(a.length>=5);
  }
});
test('chooseDiverseSeaTrout er rask på 130 kandidater',()=>{
  const rows=makeRows(9,130),t=process.hrtime.bigint();
  for(let i=0;i<5;i++)chooseDiverseSeaTrout(rows,{seaPlan:{}});
  assert.ok(Number(process.hrtime.bigint()-t)/1e6<400);
});
test('colorTagsFromText gir samme tagger ved gjentatte kall og kan ikke endres utenfra',()=>{
  const {colorTagsFromText}=require('../server');
  const a=colorTagsFromText('Rosa/hvit med sølv prikker');a.push('x');
  const b=colorTagsFromText('Rosa/hvit med sølv prikker');
  assert.ok(!b.includes('x'));assert.ok(b.includes('pink')&&b.includes('silver')&&b.includes('bright'));
});
test('norwegianHour gir riktig time i Oslo-tid (sommer- og vintertid)',()=>{
  const {norwegianHour}=require('../server');
  assert.equal(norwegianHour(new Date('2026-07-01T10:30:00Z')),12);
  assert.equal(norwegianHour(new Date('2026-12-15T22:59:00Z')),23);
  assert.equal(norwegianHour(new Date('2026-12-15T23:00:00Z')),0);
});
test('colorTagsFromText gir samme tagger for store og små bokstaver',()=>{
  const {colorTagsFromText}=require('../server');
  assert.deepEqual(colorTagsFromText('ROSA/HVIT'),colorTagsFromText('rosa/hvit'));
  assert.deepEqual(colorTagsFromText('ROSA/HVIT'),colorTagsFromText('ROSA/HVIT'));
});

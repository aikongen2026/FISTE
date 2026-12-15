const test=require('node:test');const assert=require('node:assert');const fs=require('fs');const path=require('path');
const src=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
test('kartoppslag som bare trenger bbox startes før vær/marine-kallene er ferdige',()=>{
  const prefetch=src.indexOf('fetchMarineHabitatContext(input).catch');
  const wait=src.indexOf('await Promise.all(tasks);');
  assert.ok(prefetch>0&&wait>prefetch,'habitat/dybdeprøver skal prefetches før await Promise.all(tasks)');
  assert.match(src,/marineSearchCells\(input\)\.catch/);
});
test('ferskvannets dybdegrid startes parallelt med vannlookupen',()=>{
  const start=src.indexOf('const freshwaterBathyPromise=');
  const lookup=src.indexOf('freshwaterAreas=await fetchNveFreshwaterAreas');
  assert.ok(start>0&&start<lookup);
  assert.match(src,/freshwaterBathy=await freshwaterBathyPromise/);
});

test('landfiske: Kartverket-prøver startes parallelt med vær/marine, og lukket forespørsel avbrytes før tung analyse', () => {
  const src=require('fs').readFileSync(require('path').join(__dirname,'..','server.js'),'utf8');
  const prefetch=src.indexOf("terrainShoreCandidates(input).catch");
  assert.ok(prefetch>0,'terrainShoreCandidates forhåndshentes');
  assert.ok(prefetch<src.indexOf('const tasks=[weather(lat,lon)'),'forhåndshenting før vær/marine-kallene');
  assert.ok(src.includes('res.destroyed'),'avbryter når klienten har lukket forespørselen');
  assert.ok(src.includes('Promise.all(seaTypes.map'),'alle sjøarter kjøres parallelt');
});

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

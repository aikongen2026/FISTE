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

test('avrundet søkeutsnitt: nærliggende basepunkt gir samme utsnitt og dekker alltid hele radiusen',()=>{
  const {snappedSearchBoundsForBase:snap,searchBoundsForBase:exact}=require('../server');
  for(const radius of [250,1000,3000,10000]){
    const a=snap(59.8601,10.6503,radius),b=snap((a.south+a.north)/2+0.00004,(a.west+a.east)/2+0.00004,radius);
    assert.deepEqual(a,b,'nesten samme punkt → samme utsnitt ('+radius+' m)');
    let same=0;
    for(let i=0;i<40;i++){
      const lat=59.8+i*0.0007,lon=10.6+i*0.0011,s=snap(lat,lon,radius),e=exact(lat,lon,radius);
      assert.ok(s.west<=e.west+1e-12&&s.east>=e.east-1e-12&&s.south<=e.south+1e-12&&s.north>=e.north-1e-12,'dekker eksakt utsnitt');
      assert.ok(s.east-s.west<(e.east-e.west)*1.9,'utsnittet vokser lite');
      if(i&&snap(59.8+(i-1)*0.0007,10.6+(i-1)*0.0011,radius).west===s.west)same++;
    }
    assert.ok(same>0||radius<=250,'gjenbruk mellom nabopunkter ('+radius+' m)');
  }
});

'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const provider=require('../lib/kartverket-waterlevel');
const now=Date.parse('2026-12-01T20:00:00Z');
const point={lat:59.151169572726786,lon:10.83194410385292};
const stations=[{code:'VIK',name:'Viker',lat:59.036046,lon:10.949769}];
const row=(value,time,flag)=>`<waterlevel value="${value}" time="${time}"${flag===null?'':` flag="${flag}"`}/>`;
const data=(type,rows,extra='')=>`<data type="${type}" unit="cm" ${extra}>${rows.join('')}</data>`;
function xml(blocks,{lat=point.lat,lon=point.lon,reference='CD',factor=1.01,delay=5,code='VIK'}={}){
  return `<tide><locationdata><location name="Viker" code="${code}" latitude="${lat}" longitude="${lon}" factor="${factor}" delay="${delay}" obsname="Viker" obscode="${code}"/><reflevelcode>${reference}</reflevelcode>${blocks.join('')}</locationdata></tide>`;
}
const observations=()=>data('observation',[
  row('30','2026-12-01T16:50:00+00:00','obs'),
  row('70.4','2026-12-01T19:40:00+00:00','obs'),
  row('72.2','2026-12-01T19:50:00+00:00','obs')
], 'qualityFlag="1614167178" qualityClass=""');
const prediction=()=>data('prediction',[
  row('65.9','2026-12-01T20:00:00+00:00','pre'),
  row('67.3','2026-12-01T20:10:00+00:00','pre'),
  row('76','2026-12-01T23:00:00+00:00','pre')
], 'qualityFlag="2" qualityClass="Quality OK"');
const forecast=()=>data('forecast',[
  row('73.9','2026-12-01T20:00:00+00:00','forecast'),
  row('75.3','2026-12-01T20:10:00+00:00','forecast'),
  row('63.9','2026-12-01T23:00:00+00:00','forecast')
]);
const table=()=>xml([data('prediction',[
  row('60','2026-12-01T10:00:00+00:00','high'),
  row('76.9','2026-12-01T22:12:00+00:00','high'),
  row('50.2','2026-12-02T03:32:00+00:00','low')
])]);

test('Kartverket metadata accepts actual location tags and documented station tags',()=>{
  const actual='<tide><stationinfo><location name="Viker" code="VIK" latitude="59.036046" longitude="10.949769" type="PERM"/><location name="Bad" code="BAD" latitude="" longitude="10" type="PERM"/></stationinfo></tide>';
  assert.deepEqual(provider.parseStations(actual),stations);
  assert.deepEqual(provider.parseStations(actual.replaceAll('<location','<station')),stations);
});

test('local total water level, astronomical tide and forward trend remain distinct',()=>{
  const result=provider.normalize(xml([observations(),prediction(),forecast(),data('weathereffect',[row('7.8','2026-12-01T19:50:00+00:00',null)])]),point,{now,stations,tableXml:table()});
  assert.equal(result.available,true);
  assert.equal(result.seaLevel,.722);
  assert.equal(result.seaLevelReference,'CD');
  assert.equal(result.tidePrediction,.659); // Matches BW's rounded 66 cm.
  assert.equal(result.currentForecast.value,.739);
  assert.equal(result.observation.kind,'estimated-observation');
  assert.equal(result.fieldMetadata.seaLevel.kind,'estimated-observation');
  assert.equal(result.fieldMetadata.seaLevel.quality.flag,'1614167178');
  assert.equal(result.fieldMetadata.seaLevel.referenceLabel,'Sjøkartnull');
  assert.ok(result.station.distanceKm>10 && result.station.distanceKm<20);
  assert.equal(result.modelPosition.lat,point.lat);
  assert.equal(result.historicalTrend3h,.422); // Observations have risen.
  assert.equal(result.tideTrend3h,-.1); // Forecast says fall next 3 hours.
  assert.equal(result.tideState,'fallende');
  assert.equal(result.fieldMetadata.tideTrend3h.component,'total-water-level');
  assert.equal(result.fieldMetadata.tideTrend3h.periodEnd,'2026-12-01T23:00:00.000Z');
  assert.equal(result.weatherContribution.value,.078);
  assert.equal(result.nextHigh.time,'2026-12-01T22:12:00.000Z');
  assert.equal(result.nextLow.time,'2026-12-02T03:32:00.000Z');
  assert.equal(result.nextHigh.kind,'tidal-prediction');
  assert.equal(result.nextHigh.level,.769);
});

test('real gauge observation requires actual station coordinates and unadjusted tide',()=>{
  const gauge={lat:stations[0].lat,lon:stations[0].lon};
  const result=provider.normalize(xml([observations()],{...gauge,factor:1,delay:0}),gauge,{now,stations});
  assert.equal(result.kind,'observation');
  assert.equal(result.estimated,false);
  const adjusted=provider.normalize(xml([observations()],{...gauge,factor:1.01,delay:0}),gauge,{now,stations});
  assert.equal(adjusted.kind,'estimated-observation');
});

test('zero is valid, empty and nonfinite water levels are not zero',()=>{
  const result=provider.normalize(xml([data('observation',[
    row('0','2026-12-01T19:30:00Z','obs'),
    row('','2026-12-01T19:40:00Z','obs'),
    row('NaN','2026-12-01T19:50:00Z','obs')
  ])]),point,{now,stations});
  assert.equal(result.available,true);
  assert.equal(result.seaLevel,0);
  assert.equal(result.observedAt,'2026-12-01T19:30:00.000Z');
  const none=provider.normalize(xml([data('observation',[row('','2026-12-01T19:50:00Z','obs')])]),point,{now});
  assert.equal(none.available,false);
  assert.equal(none.seaLevel,null);
});

test('stale/future observations never become current observations; forecast remains labeled',()=>{
  const rows=data('observation',[
    row('40','2026-12-01T17:00:00Z','obs'),
    row('100','2026-12-01T21:00:00Z','obs')
  ]);
  const result=provider.normalize(xml([rows,forecast()]),point,{now});
  assert.equal(result.seaLevel,.739);
  assert.equal(result.kind,'forecast');
  assert.equal(result.observation,null);
  assert.equal(result.observedAt,null);
  assert.equal(result.historicalTrend3h,null);
  assert.equal(provider.normalize(xml([rows]),point,{now}).available,false);
});

test('timestamps require timezone and preserve UTC through a daylight-saving transition',()=>{
  const dstNow=Date.parse('2026-10-25T01:30:00Z');
  const result=provider.normalize(xml([data('observation',[
    row('12','2026-10-25T02:30:00+02:00','obs'),
    row('22','2026-10-25T02:30:00+01:00','obs'),
    row('99','2026-10-25T02:40:00','obs')
  ])]),point,{now:dstNow});
  assert.equal(result.seaLevel,.22);
  assert.equal(result.observedAt,'2026-10-25T01:30:00.000Z');
});

test('wrong coordinates, units or datum cannot become locally usable values',()=>{
  assert.equal(provider.normalize(xml([observations()],{lat:60}),point,{now}).status,'invalid-data');
  assert.equal(provider.normalize(xml([observations()],{reference:'NN2000'}),point,{now}).status,'invalid-data');
  assert.equal(provider.normalize(xml([observations()]).replace('unit="cm"','unit="m"'),point,{now}).available,false);
  assert.equal(provider.normalize(xml([observations()]).replace('unit="cm"','unit="cm" reflevelcode="MSL"'),point,{now}).available,false);
  assert.equal(provider.normalize('<error>Unknown file type</error>',point,{now}).status,'invalid-data');
  assert.equal(provider.normalize('<tide><locationlevel unit="cm" reflevel="NN2000"><reflevel code="200YMAX" value="170"/></locationlevel></tide>',point,{now}).available,false);
  assert.equal(provider.normalize('<!DOCTYPE tide [<!ENTITY x SYSTEM "file:///etc/passwd">]>'+xml([observations()]),point,{now}).available,false);
});

test('astronomical predictions alone are not presented as total water level',()=>{
  const result=provider.normalize(xml([prediction()]),point,{now,tableXml:table()});
  assert.equal(result.available,true);
  assert.equal(result.status,'partial');
  assert.equal(result.seaLevel,null);
  assert.equal(result.tidePrediction,.659);
  assert.equal(result.tideTrend3h,.101);
  assert.equal(result.fieldMetadata.tideTrend3h.kind,'tidal-prediction');
  assert.equal(result.fieldMetadata.tideTrend3h.component,'astronomical-tide');
});

test('interpolation only bridges adjacent 10/20-minute samples and never extrapolates',()=>{
  const rows=[{time:now,value:0},{time:now+10*60000,value:.2}];
  assert.equal(provider.atTime(rows,now+5*60000).value,.1);
  assert.equal(provider.atTime(rows,now-1),null);
  assert.equal(provider.atTime(rows,now+20*60000),null);
  assert.equal(provider.atTime([{time:now,value:0},{time:now+30*60000,value:.3}],now+5*60000),null);
});

test('extrema from a different tide zone are rejected',()=>{
  const badTable=table().replace('factor="1.01"','factor="1.15"');
  const result=provider.normalize(xml([observations(),forecast()]),point,{now,tableXml:badTable});
  assert.equal(result.nextHigh,null);
  assert.equal(result.nextLow,null);
});

test('collector uses the production XML default, caches by point/time, and tolerates missing metadata',async()=>{
  const urls=[],cache=new Map();
  const cached=(key,_ttl,load)=>{if(!cache.has(key))cache.set(key,load());return cache.get(key);};
  const fetchText=async value=>{
    const url=new URL(value);urls.push(url);
    assert.equal(url.searchParams.has('file'),false);
    if(url.searchParams.get('tide_request')==='stationlist')throw new Error('Temporary metadata outage');
    assert.equal(url.searchParams.get('tzone'),'0');
    assert.equal(url.searchParams.get('dst'),'0');
    return url.searchParams.get('datatype')==='tab'?table():xml([observations(),forecast(),prediction()]);
  };
  const first=await provider.collect(point,{now,fetchText,cached});
  const second=await provider.collect(point,{now:now+60000,fetchText,cached});
  assert.equal(first.seaLevel,.722);
  assert.equal(first.kind,'estimated-observation');
  assert.equal(first.station.distanceKm,null);
  assert.equal(second.fieldMetadata.tidePrediction.validAt,'2026-12-01T20:01:00.000Z');
  assert.equal(urls.length,3);
  await provider.collect({...point,lon:point.lon+.01},{now,fetchText,cached});
  assert.equal(urls.length,5); // Distinct coordinate needs new data/table.
  await provider.collect(point,{now:now+10*60000,fetchText,cached});
  assert.equal(urls.length,6); // New time slot, same static table and stations.
});

test('bounded HTTP reader rejects oversized and failed responses',async()=>{
  await assert.rejects(provider.fetchTextBounded('https://example.test',{},100,{fetchImpl:async()=>new Response('bad',{status:503})}),/HTTP 503/);
  await assert.rejects(provider.fetchTextBounded('https://example.test',{},100,{fetchImpl:async()=>new Response('x',{headers:{'content-length':String(provider.MAX_BYTES+1)}})}),/for stort/);
  await assert.rejects(provider.fetchTextBounded('https://example.test',{},100,{fetchImpl:async()=>new Response('x'.repeat(provider.MAX_BYTES+1))}),/for stort/);
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const obs=require('../lib/local-observations'),wind=require('../lib/wind-field'),app=require('../server');
const now=Date.parse('2026-12-01T12:00:00Z'),point={lat:59.2,lon:10.9};
const station=(id,lat,lon)=>({key:id,name:'Station '+id,latitude:lat,longitude:lon,active:true,mobile:false});
const cache=async(k,ttl,fn)=>fn();
test('REV65 station discovery selects closest active station and changes with location',()=>{
 const payload={station:[station('1',59.21,10.91),station('2',59.5,10.91),{...station('3',59.2,10.9),active:false}]};
 assert.equal(obs.nearbyStations(payload,point,65)[0].id,'1');
 assert.equal(obs.nearbyStations(payload,{lat:59.5,lon:10.91},65)[0].id,'2');
 assert.ok(!obs.nearbyStations(payload,point,65).some(s=>s.id==='3'));
});
test('REV65 zero values, nearest fresh observations, source errors and missing credentials remain distinguishable',async()=>{
 const fetchJson=async url=>{
  const param=Number(url.match(/parameter\/(\d+)/)[1]),ocean=url.includes('ocobs');
  if(url.endsWith(param+'.json'))return {station:[station('1',59.21,10.91),station('2',59.23,10.91)]};
  const id=url.match(/station\/(\d+)/)[1];
  if(id==='1'&&param===11)throw Error('upstream unavailable');
  const values=ocean?param===1?['Våghöjd','m',1.2]:['Havstemperatur','°C',6]:param===11?['Global Irradians','W/m²',0]:param===4?['Vindhastighet','m/s',4]:param===3?['Vindriktning','°',0]:['Lufttemperatur','°C',7];
  return {station:{key:id},parameter:{name:values[0],unit:values[1]},value:[{date:now,value:values[2],quality:'G'}]};
 };
 const r=await obs.collect(point,{cached:cache,fetchJson,fetchText:async()=>{throw Error('offline');},userAgent:'test',now});
 assert.equal(r.wind.direction,0);assert.equal(r.solar.value,0);assert.equal(r.solar.id,'2');assert.equal(r.airTemp.value,7);assert.equal(r.wave.value,1.2);assert.equal(r.waterTemp.value,6);assert.equal(r.waterLevel,null);assert.match(r.status.waterLevel,/utilgjengelig/);assert.match(r.status.frost,/mangler/);
 const stale=obs.parseReading({station:{key:'1'},parameter:{name:'Global Irradians',unit:'W/m²'},value:[{date:now-2*3600000,value:0,quality:'G'}]},{id:'1'},'solar',now);assert.equal(stale,null);
});
test('REV65 wind bulk failure gets geographical MET fallback rather than zero points',async()=>{
 const points=[point,{lat:59.24,lon:10.95}];const called=[];
 const result=await wind.fetchField(points,{cached:cache,fetchJson:async()=>{throw Error('provider unavailable');},userAgent:'test',now,fetchWeather:async(lat,lon)=>{called.push([lat,lon]);return {wind:lat===point.lat?3:8,windDirection:0,windGust:10,temp:7,cloud:20,observedAt:new Date(now).toISOString()};}});
 assert.equal(result.length,2);assert.equal(called.length,2);
 assert.equal(wind.atPoint(result,points[1],null,now).wind,8);
 assert.equal(wind.atPoint(result,point,null,now).windDirection,0);
 assert.match(wind.atPoint(result,point,null,now).windSource,/MET Norway/);
});
test('REV65 actual model solar is propagated without mislabeling zero as a measurement',()=>{
 const payload={latitude:point.lat,longitude:point.lon,current:{time:now/1000,wind_speed_10m:4,wind_direction_10m:0,wind_gusts_10m:7,shortwave_radiation:10,temperature_2m:6,cloud_cover:90},current_units:{wind_speed_10m:'m/s',wind_direction_10m:'°',wind_gusts_10m:'m/s',shortwave_radiation:'W/m²',temperature_2m:'°C',cloud_cover:'%'}};
 const wx=wind.atPoint(wind.parseField(payload,[point],now),point,null,now);
 assert.equal(wx.solarRadiation,10);assert.equal(wx.temp,6);assert.equal(wx.cloud,90);
 const day=Date.parse('2026-07-01T11:00:00Z'),base={fishType:'sjoorret',lat:59.2,lon:10.9,now:new Date(day).toISOString(),wind:4,cloud:40,seaTemp:11,depthMeters:4};
 const evidence=obs.modelSolarAdjustment({elevation:50},{solarRadiation:10,solarTime:new Date(day).toISOString()},day);assert.equal(evidence.modeled,true);
 const a=app.recommendLure(base),b=app.recommendLure({...base,solarEvidence:evidence,solarRadiation:10,solarTime:evidence.time});
 assert.equal(b.idealProfile.inputSummary.solarRadiation,10);assert.equal(b.idealProfile.seaPlan.light.solarEvidence.modeled,true);assert.notEqual(a.idealProfile.seaPlan.light.relativeLight,b.idealProfile.seaPlan.light.relativeLight);
 assert.equal(obs.modelSolarAdjustment({elevation:-8},{solarRadiation:0,solarTime:new Date(day).toISOString()},day),null);
});
test('REV65 water level stationdata accepts self-closing station metadata and preserves zero',()=>{
 const xml='<tide><location code="OSL" name="Oslo" latitude="59.2" longitude="10.9"/><data type="observation" unit="cm" reflevelcode="MSL"><waterlevel flag="obs" value="0" time="2026-12-01T12:00:00Z"/></data></tide>';
 const reading=obs.tideRows(xml,point,now,{id:'OSL',name:'Oslo',...point});assert.equal(reading.value,0);assert.equal(reading.source,'Kartverket');
 assert.equal(obs.tideRows(xml.replace('flag="obs"','flag="pre"'),point,now,{id:'OSL',name:'Oslo',...point}),null);
});

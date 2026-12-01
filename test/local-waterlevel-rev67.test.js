'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const observations=require('../lib/local-observations');
const now=Date.parse('2026-12-01T20:00:00Z');
const point={lat:59.151169572726786,lon:10.83194410385292};
const station={id:'VIK',name:'Viker',lat:59.036046,lon:10.949769};
const metadata='<tide><stationinfo><location name="Viker" code="VIK" latitude="59.036046" longitude="10.949769" type="PERM"/><location name="Oslo" code="OSL" latitude="59.908559" longitude="10.734510" type="PERM"/></stationinfo></tide>';
const rows='<waterlevel value="-10" time="2026-12-01T16:50:00+00:00" flag="obs"/><waterlevel value="13.7" time="2026-12-01T19:40:00+00:00" flag="obs"/><waterlevel value="15.5" time="2026-12-01T19:50:00+00:00" flag="obs"/>';
const xml=`<tide><stationdata><location name="Viker" code="VIK" latitude="59.036046" longitude="10.949769"><data type="observation" unit="cm" reflevelcode="MSL">${rows}</data></location></stationdata></tide>`;

test('regional collector actually discovers Viker and requests observable MSL data without file=xml',async()=>{
  const calls=[];
  const result=await observations.collect(point,{
    now,userAgent:'Fiste test',cached:(_key,_ttl,load)=>load(),fetchJson:async()=>({station:[]}),
    fetchText:async value=>{
      const url=new URL(value);calls.push(url);
      if(url.searchParams.get('tide_request')==='stationlist')return metadata;
      assert.equal(url.searchParams.get('tide_request'),'stationdata');
      assert.equal(url.searchParams.get('stationcode'),'VIK');
      assert.equal(url.searchParams.get('refcode'),'msl');
      assert.equal(url.searchParams.get('tzone'),'0');
      assert.equal(url.searchParams.has('file'),false);
      return xml;
    }
  });
  assert.equal(calls.length,2);
  assert.equal(result.waterLevel.id,'VIK');
  assert.equal(result.waterLevel.value,.155);
  assert.equal(result.waterLevel.reference,'MSL');
  assert.equal(result.waterLevel.observationKind,'observation');
  assert.equal(result.waterLevel.distanceKm,14.5);
  assert.equal(result.waterLevel.trend3h,.255);
  assert.equal(result.waterLevel.trendKind,'historical-observed-change');
  assert.match(result.status.waterLevel,/fersk måling/);
});

test('station reading never labels CD, NN2000 or unspecified reference as MSL',()=>{
  for(const reference of ['CD','NN2000','']){
    const changed=reference?xml.replace('reflevelcode="MSL"',`reflevelcode="${reference}"`):xml.replace(' reflevelcode="MSL"','');
    assert.equal(observations.tideRows(changed,point,now,station),null,reference||'missing reference');
  }
});

test('legacy self-closing station metadata accepts explicitly declared global MSL and preserves zero',()=>{
  const old='<tide><location code="VIK" name="Viker" latitude="59.036046" longitude="10.949769"/><reflevelcode>MSL</reflevelcode><data type="observation" unit="cm"><waterlevel flag="obs" value="0" time="2026-12-01T19:50:00Z"/></data></tide>';
  const reading=observations.tideRows(old,point,now,station);
  assert.equal(reading.value,0);
  assert.equal(reading.reference,'MSL');
  assert.equal(observations.tideRows(old.replace('value="0"','value=""'),point,now,station),null);
  assert.equal(observations.tideRows(old.replace('flag="obs"','flag="pre"'),point,now,station),null);
});

test('wrong station, substituted point or zone-adjusted series cannot become direct gauge observations',()=>{
  assert.equal(observations.tideRows(xml,point,now,{...station,id:'OSL'}),null);
  assert.equal(observations.tideRows(xml,point,now,{id:'VIK',name:'Viker'}),null);
  assert.equal(observations.tideRows(xml.replace('latitude="59.036046"','latitude="59.15"'),point,now,station),null);
  assert.equal(observations.tideRows(xml.replace('code="VIK"','code="VIK" obscode="OSL"'),point,now,station),null);
  assert.equal(observations.tideRows(xml.replace('code="VIK"','code="VIK" factor="1.01" delay="5"'),point,now,station),null);
  assert.equal(observations.tideRows(xml,{lat:60.398046,lon:5.320487},now,station),null);
});

test('stale, timezone-less, future, invalid unit and malformed station data remain unavailable',()=>{
  assert.equal(observations.tideRows(xml,point,now+3*3600000,station),null);
  assert.equal(observations.tideRows(xml.replaceAll('+00:00',''),point,now,station),null);
  assert.equal(observations.tideRows(xml.replaceAll('2026-12-01','2026-12-02'),point,now,station),null);
  assert.equal(observations.tideRows(xml.replace('unit="cm"','unit="m"'),point,now,station),null);
  assert.equal(observations.tideRows('<error>Unknown file type</error>',point,now,station),null);
});

test('metadata outage is reported as source failure instead of falsely claiming no nearby station',async()=>{
  const result=await observations.collect(point,{now,userAgent:'Fiste test',cached:(_key,_ttl,load)=>load(),fetchJson:async()=>({station:[]}),fetchText:async()=>'<error>Unavailable</error>'});
  assert.equal(result.waterLevel,null);
  assert.match(result.status.waterLevel,/utilgjengelig/);
  assert.doesNotMatch(result.status.waterLevel,/ingen fast målestasjon/);
});

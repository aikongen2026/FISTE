'use strict';
// The BiteGuide reference cards must draw the colour profile that the card text recommends.
const test=require('node:test'),assert=require('node:assert/strict');
const ref=require('../lib/sea-trout-reference');
const app=require('../server');
const svg=row=>decodeURIComponent(ref.illustration(row).replace('data:image/svg+xml,',''));

test('every reference profile is drawn in its own palette and pattern',()=>{
  const byColour={};
  for(const row of ref.profiles){
    const s=svg(row);
    for(const c of row.palette.slice(0,2))assert.ok(s.toLowerCase().includes(c.toLowerCase()),`${row.id} missing ${c}`);
    assert.match(s,/clip-path/);
    (byColour[row.colorId]??=new Set()).add(s.replace(/<path d="M[^"]*"/g,''));
  }
  assert.equal(Object.keys(byColour).length,6);
  const looks=Object.values(byColour).map(set=>[...set][0]);
  assert.equal(new Set(looks).size,6,'six colour profiles look different');
});

test('reference card image matches the colour named on the same card',()=>{
  for(const now of ['2026-12-14T20:00:00Z','2026-12-14T11:00:00Z','2026-06-14T11:00:00Z']){
    const r=app.recommendLure({fishType:'sjoorret',now,lat:59.15,lon:10.83,cloud:40,wind:5,seaTemp:now.startsWith('2026-06')?15:5,depthMeters:4,structureLabel:'Bratt marbakke / kant'});
    const profile=r.idealProfile,picked=ref.selectReferences(profile);
    for(const card of picked){
      const row=ref.profiles.find(p=>p.id===card.profileId);
      assert.equal(card.color,row.color);
      assert.ok(decodeURIComponent(card.image).includes(row.palette[1]),`${card.profileId} image uses its back colour`);
    }
  }
});

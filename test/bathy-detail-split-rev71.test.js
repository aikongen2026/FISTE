const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('fs'),path=require('path');
const src=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
const m=src.match(/function bathyDetailJobs[\s\S]*?\n}\n/);
assert.ok(m,'bathyDetailJobs finnes');
const bathyDetailJobs=new Function(m[0]+';return bathyDetailJobs;')();
const spanOf=(grid,plan,j)=>({lon:(grid.east-grid.west)*(j.c1-j.c0)/(plan.width-1),lat:(grid.north-grid.south)*(j.r1-j.r0)/(plan.height-1)});
test('live-case: 0,16 x 0,12 grader gir biter under serverens 0,06-grense',()=>{
  const grid={west:10.85,east:11.01,south:59.148,north:59.272},plan={width:128,height:96};
  const jobs=bathyDetailJobs(grid,plan);
  assert.ok(jobs.length>=6&&jobs.length<=12);
  for(const j of jobs){const s=spanOf(grid,plan,j);assert.ok(s.lon<0.06&&s.lat<0.06);assert.ok(j.c1-j.c0+1<=80&&j.r1-j.r0+1<=80);}
});
test('alle celler dekkes nøyaktig én gang',()=>{
  const grid={west:10.85,east:11.01,south:59.148,north:59.272},plan={width:128,height:96};
  const seen=new Set();let n=0;
  for(const j of bathyDetailJobs(grid,plan))for(let r=j.r0;r<=j.r1;r++)for(let c=j.c0;c<=j.c1;c++){seen.add(r*1000+c);n++;}
  assert.equal(seen.size,128*96);assert.equal(n,128*96);
});
test('lite utsnitt gir én bit, og enormt utsnitt hoppes over',()=>{
  assert.equal(bathyDetailJobs({west:10,east:10.03,south:59,north:59.03},{width:60,height:60}).length,1);
  assert.deepEqual(bathyDetailJobs({west:9,east:11,south:58,north:60},{width:128,height:128}),[]);
});

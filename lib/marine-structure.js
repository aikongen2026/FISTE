'use strict';
// Samples are from the public Kartverket endpoint, not invented or inferred
// from aerial photo colours. A sampling interval is NOT the source resolution.
const finite=Number.isFinite,clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
function gridPlan(bounds){
  const {west,south,east,north}=bounds,lat=(south+north)/2;
  const widthM=(east-west)*111320*Math.cos(lat*Math.PI/180),heightM=(north-south)*110540;
  const cols=clamp(Math.floor(widthM/55)+1,1,13),rows=clamp(Math.floor(heightM/55)+1,1,13);
  const dx=cols>1?widthM/(cols-1):widthM,dy=rows>1?heightM/(rows-1):heightM;
  const points=[];
  for(let row=0;row<rows;row++)for(let col=0;col<cols;col++)points.push({row,col,lat:rows===1?lat:north-(north-south)*row/(rows-1),lon:cols===1?(west+east)/2:west+(east-west)*col/(cols-1)});
  return {rows,cols,dx,dy,spacingM:Math.round(Math.max(dx,dy)),points};
}
// Fit depth change against east/north offsets. A single steepest neighbour
// quantises direction to eight grid axes and gives an arbitrary direction at a
// symmetric ridge. Require a coherent local plane before reporting a bearing.
function depthGradient(cell,water,plan){
  if(water.length<3)return null;
  let xx=0,xy=0,yy=0,xz=0,yz=0,total=0;
  const samples=water.map(({n,dr,dc,distance})=>({x:dc*plan.dx,y:-dr*plan.dy,z:n.depth-cell.depth,w:1/(distance*distance)}));
  for(const {x,y,z,w} of samples){xx+=w*x*x;xy+=w*x*y;yy+=w*y*y;xz+=w*x*z;yz+=w*y*z;total+=w*z*z;}
  const determinant=xx*yy-xy*xy;
  if(determinant<1e-8||total<1e-10)return null;
  const east=(xz*yy-yz*xy)/determinant,north=(yz*xx-xz*xy)/determinant;
  const residual=samples.reduce((sum,{x,y,z,w})=>sum+w*(z-east*x-north*y)**2,0);
  const fit=clamp(1-residual/total,0,1),slope=Math.hypot(east,north)*100;
  if(fit<.55||slope<.55)return null;
  return {deeperBearing:(Math.atan2(east,north)*180/Math.PI+360)%360,slopeMPer100:+slope.toFixed(2),fit:+fit.toFixed(3),sampleCount:samples.length};
}
function analyseCells(plan,cells,habitatAt=()=>({})){
  const by=new Map(cells.map(c=>[c.row+','+c.col,c]));
  const rows=[];
  const directions=[[0,-1],[0,1],[-1,0],[1,0],[-1,-1],[-1,1],[1,-1],[1,1]];
  for(const c of cells){
    if(!c.isSea||!finite(c.depth)||c.depth<=0)continue;
    const neighbors=directions.map(([dr,dc])=>{const n=by.get((c.row+dr)+','+(c.col+dc));return n?{n,dr,dc,distance:Math.hypot(dr*plan.dy,dc*plan.dx)}:null;}).filter(Boolean);
    const water=neighbors.filter(({n,distance})=>n.isSea&&finite(n.depth)&&n.depth>0&&distance>=50);
    const landNeighbor=neighbors.filter(({n,distance})=>n.isLand&&distance<=150).sort((a,b)=>a.distance-b.distance)[0];
    const landNearby=Boolean(landNeighbor);
    const h=habitatAt(c.lat,c.lon)||{};
    const veg=Boolean(h.eelgrass||h.kelp),food=Boolean(h.shellSand||h.softBottom||h.nurseryArea);
    const adjacentVegetation=!veg&&water.some(({n,distance})=>{if(distance>130)return false;const other=habitatAt(n.lat,n.lon)||{};return other.eelgrass||other.kelp;});
    const vegetationBoundary=veg&&h.serviceAvailable&&water.some(({n,distance})=>{if(distance>130)return false;const other=habitatAt(n.lat,n.lon)||{};return other.serviceAvailable&&!other.eelgrass&&!other.kelp;});
    let steep=null,shallowSides=0,deepSides=0;
    for(const x of water){
      const delta=x.n.depth-c.depth;
      if(delta>=1.5)deepSides++;
      if(delta<=-1.5)shallowSides++;
      const slope=Math.abs(delta)/x.distance*100;
      if(Math.abs(delta)>=1.5&&(!steep||slope>steep.slope))steep={...x,slope,delta};
    }
    const ridge=water.length>=4&&!landNearby&&c.depth<=8&&deepSides>=3&&shallowSides===0;
    const edge=steep&&steep.slope>=1.15&&c.depth<=25;
    let structure={available:water.length>=2,label:'For få dybdeprøver til lokal struktur',score:null,kind:'unknown',slopeMPer100:null,depthDelta:null,offshoreDepth:null,offshoreDistanceM:null,source:'Kartverket – lokale naboprøver',samplingApproxM:plan.spacingM};
    if(structure.available){
      if(ridge)Object.assign(structure,{label:'Grunne / undervannsrygg',score:96,kind:'ridge'});
      else if(edge)Object.assign(structure,{label:steep.slope>=2.2?'Bratt marbakke / kant':'Tydelig dybdekant',score:steep.slope>=2.2?97:91,kind:'edge'});
      else if(c.depth<=5)Object.assign(structure,{label:'Grunt, relativt flatt område',score:72,kind:'shallow'});
      else Object.assign(structure,{label:'Jevn / svak dybdeendring',score:48,kind:'flat'});
      if(steep)Object.assign(structure,{slopeMPer100:+steep.slope.toFixed(1),depthDelta:+steep.delta.toFixed(1),offshoreDepth:steep.n.depth,offshoreDistanceM:Math.round(steep.distance)});
    }
    const gradient=depthGradient(c,water,plan);
    structure.gradient=gradient;
    structure.edgeBearing=gradient?.deeperBearing??null;
    const bearing=x=>(Math.atan2(x.dc*plan.dx,-x.dr*plan.dy)*180/Math.PI+360)%360;
    const shallowBearing=landNeighbor?bearing(landNeighbor):gradient?(gradient.deeperBearing+180)%360:null;
    structure.shallowBearing=shallowBearing;structure.orientationBasis=landNeighbor?'nærmeste lokale landprøve':shallowBearing!==null?'beregnet gradient fra lokale dybdeprøver':null;
    // A mapped habitat can be useful even in an area without a depth gradient.
    // Absence from a nature-type layer is not evidence of absence on the seabed.
    const habitat={...h,adjacentVegetation,vegetationBoundary};
    const depthScore=c.depth<=5?95:c.depth<=10?80:c.depth<=18?60:c.depth<=25?43:20;
    const foodScore=veg?100:adjacentVegetation?85:food?75:55;
    const priority=clamp(Math.round(depthScore*.29+(structure.score??50)*.43+foodScore*.28+(vegetationBoundary?4:0)),0,100);
    if(c.depth>25&&!veg&&!edge)continue;
    rows.push({...c,structure,habitat,priority,landNearby,locationKind:landNearby?'kystnær':'ute i vannflaten'});
  }
  return rows.sort((a,b)=>b.priority-a.priority||a.row-b.row||a.col-b.col);
}
function separatedRanked(rows,limit,minDistanceM,distance){
  const picked=[];
  for(const row of rows){if(picked.length>=limit)break;if(picked.some(p=>distance(p,row)<minDistanceM))continue;picked.push(row);}
  return picked;
}
module.exports={gridPlan,analyseCells,separatedRanked,depthGradient};

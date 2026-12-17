const uiStateKey='fiste-guiden-ui-state-v3';
function readUiState(){try{return JSON.parse(localStorage.getItem(uiStateKey)||'{}')||{};}catch{return {};}}
function saveUiState(){try{const c=map.getCenter();localStorage.setItem(uiStateKey,JSON.stringify({fishType:$('fishType')?.value||'',fishGoal:$('fishGoal')?.value||'numbers',fishingMode:$('fishingMode')?.value||'boat',baseRadius:$('baseRadius')?.value||'500',mapStyle:$('mapStyle')?.value||'fishing',center:[c.lat,c.lng],zoom:map.getZoom(),basePoint,nationalSeaTrout:showNationalSeaTrout}));}catch{}}
const savedUiState=readUiState();
const initialCenter=Array.isArray(savedUiState.center)&&savedUiState.center.length===2?savedUiState.center:[59.21,10.93];
const initialZoom=Number.isFinite(savedUiState.zoom)?savedUiState.zoom:12;
const map = L.map('map', { zoomControl: true }).setView(initialCenter, initialZoom);
const standardLayer=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(map);
const topoLayer=L.tileLayer('https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png',{maxZoom:19,updateWhenIdle:true,keepBuffer:1,attribution:'© Kartverket (CC BY 4.0)'});
const satelliteLayer=L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxZoom:19,attribution:'Tiles © Esri'});
const seaChartLayer=L.tileLayer.wms('https://wms.geonorge.no/skwms1/wms.sjokartraster2',{layers:'all',styles:'',format:'image/png',transparent:false,version:'1.3.0',tileSize:512,updateWhenIdle:true,updateWhenZooming:false,keepBuffer:1,maxZoom:18,attribution:'© Kartverket · sjøkart raster'});
const detailedDepthLayer=L.tileLayer.wms('https://wms.geonorge.no/skwms1/wms.dybdedata2',{layers:'Dybdedata2',styles:'',format:'image/png',transparent:true,version:'1.3.0',tileSize:512,updateWhenIdle:true,updateWhenZooming:false,keepBuffer:1,opacity:.94,maxZoom:18,attribution:'© Kartverket · Sjøkart Dybdedata'});
let seaChartTileErrors=0,depthTileErrors=0;

const $ = id => document.getElementById(id);
const warningMessages=new Map();
let coastalPanel=null;
function renderWarnings(){const el=$('warnings');if(!el)return;const values=[...warningMessages.values()].filter(Boolean);el.textContent=[...new Set(values)].join(' ');}
function setWarning(key,message){if(!message){warningMessages.delete(key);}else warningMessages.set(key,String(message).trim());renderWarnings();}
function clearWarning(key){warningMessages.delete(key);renderWarnings();}
function clearTransientWarnings(){for(const key of ['analysis-fallback','analysis-error','ramps','nve-map'])warningMessages.delete(key);renderWarnings();}
seaChartLayer.on('tileerror',()=>{ if(++seaChartTileErrors===3 && $('mapStyle')?.value==='chart') setWarning('chart-tiles','Kartverkets sjøkart mangler noen kartfliser akkurat nå. Grunnkartet beholdes under.'); });
detailedDepthLayer.on('tileerror',()=>{ if(++depthTileErrors===3 && $('mapStyle')?.value==='fishing'&&!freshwaterFishTypes.has($('fishType')?.value)) setWarning('marine-depth-tiles','Kartverkets sjødybder mangler noen kartfliser akkurat nå. Grunnkartet beholdes under.'); });
seaChartLayer.on('tileload',()=>{seaChartTileErrors=0;clearWarning('chart-tiles');}); detailedDepthLayer.on('tileload',()=>{depthTileErrors=0;clearWarning('marine-depth-tiles');});
const zoneLayer = L.layerGroup().addTo(map);
const navigationLayer = L.layerGroup().addTo(map);
const sourceSpotLayer = L.layerGroup().addTo(map);
const restrictionLayer = L.layerGroup().addTo(map);
const conditionLayer = L.layerGroup().addTo(map);
const boatRampLayer = L.layerGroup().addTo(map);
const nationalSeaTroutLayer = L.layerGroup().addTo(map);
// REV43: freshwater depth overlay comes from the same NVE REST layers used by 3D.
// This avoids relying on a separate WMS toggle and lets the app say clearly when a lake has no surveyed depths.
const freshwaterDepthLayer=L.layerGroup();
let freshwaterDepthController=null;
let freshwaterDepthGridController=null;
let freshwaterDepthKey='';
let freshwaterDepthInfo=null;
let freshwaterDepthGrid=null;
const mapContainerObserver = new ResizeObserver(() => map.invalidateSize({ pan: false }));
mapContainerObserver.observe(document.querySelector('.map-wrap'));
window.addEventListener('load', () => setTimeout(() => map.invalidateSize({ pan: false }), 0));
let timer;
let controller;
let lastAnalysisAttempt=0;
let analysisInFlight=false;
let analysisRequestId=0;
let locationMarker;
let baseMarker;
let baseRadiusCircle;
let basePoint=savedUiState.basePoint&&Number.isFinite(savedUiState.basePoint.lat)&&Number.isFinite(savedUiState.basePoint.lon)?savedUiState.basePoint:null;
// REV27 LIVE GPS: kontinuerlig posisjonsfolging for dorging og forflytning.
const liveTrackLayer=L.polyline([],{color:'#38d477',weight:4,opacity:.9,lineCap:'round',lineJoin:'round'}).addTo(map);
let liveWatchId=null;
let liveActive=false;
let livePosition=null;
let liveLocationMarker=null;
let liveAccuracyCircle=null;
let liveTrackPoints=[];
let liveLastFix=null;
let liveLastAnalysisAt=0;
let liveLastAnalysisPoint=null;
let liveWakeLock=null;
function currentAnalysisBase(){ return liveActive&&livePosition?{lat:livePosition.lat,lon:livePosition.lon}:basePoint; }
function liveDistanceMeters(a,b){ return a&&b?distanceKm(a,b)*1000:Infinity; }
function liveSpeedKmh(coords,timestamp,lat,lon){
  if(Number.isFinite(coords.speed)&&coords.speed>=0) return coords.speed*3.6;
  if(liveLastFix&&Number.isFinite(liveLastFix.timestamp)&&timestamp>liveLastFix.timestamp){
    const moved=liveDistanceMeters({lat:liveLastFix.lat,lon:liveLastFix.lon},{lat,lon});
    const seconds=(timestamp-liveLastFix.timestamp)/1000;
    if(seconds>0&&Number.isFinite(moved)) return Math.min(80,(moved/seconds)*3.6);
  }
  return null;
}
function renderLiveHud(){
  const hud=$('liveHud'),text=$('liveHudText');
  if(!hud||!text) return;
  hud.hidden=!liveActive;
  if(!liveActive) return;
  if(!livePosition){text.textContent='Venter på GPS-signal …';return;}
  const speed=Number.isFinite(livePosition.speedKmh)?`${livePosition.speedKmh.toFixed(1).replace('.',',')} km/t`:'fart –';
  const accuracy=Number.isFinite(livePosition.accuracy)?`±${Math.round(livePosition.accuracy)} m`:'nøyaktighet –';
  const heading=Number.isFinite(livePosition.heading)?` · kurs ${Math.round(livePosition.heading)}°`:'';
  text.textContent=`${speed} · ${accuracy}${heading}`;
}
function setLiveButton(){
  const button=$('live');
  if(!button) return;
  button.classList.toggle('live-active',liveActive);
  button.setAttribute('aria-pressed',String(liveActive));
  button.textContent=liveActive?'● LIVE PÅ':'● Live';
}
async function acquireLiveWakeLock(){
  if(!liveActive||document.visibilityState!=='visible'||!('wakeLock' in navigator)) return;
  try{liveWakeLock=await navigator.wakeLock.request('screen');liveWakeLock.addEventListener?.('release',()=>{liveWakeLock=null;},{once:true});}catch{}
}
async function releaseLiveWakeLock(){
  try{await liveWakeLock?.release();}catch{}
  liveWakeLock=null;
}
function updateLiveMapPosition(position){
  if(!liveActive) return;
  const {latitude,longitude,accuracy,heading}=position.coords||{};
  if(!Number.isFinite(latitude)||!Number.isFinite(longitude)) return;
  const timestamp=Number(position.timestamp)||Date.now();
  const speedKmh=liveSpeedKmh(position.coords||{},timestamp,latitude,longitude);
  livePosition={lat:latitude,lon:longitude,accuracy:Number.isFinite(accuracy)?accuracy:null,heading:Number.isFinite(heading)?heading:null,speedKmh,timestamp};
  const latlng=L.latLng(latitude,longitude);
  if(!liveLocationMarker){
    liveLocationMarker=L.circleMarker(latlng,{radius:9,color:'#fff',weight:3,fillColor:'#38d477',fillOpacity:1,pane:'markerPane'}).addTo(map).bindTooltip('LIVE-posisjon',{direction:'top'});
  }else liveLocationMarker.setLatLng(latlng);
  if(Number.isFinite(accuracy)){
    if(!liveAccuracyCircle) liveAccuracyCircle=L.circle(latlng,{radius:accuracy,color:'#38d477',weight:1,fillColor:'#38d477',fillOpacity:.08,interactive:false}).addTo(map);
    else liveAccuracyCircle.setLatLng(latlng).setRadius(accuracy);
  }
  const lastTrack=liveTrackPoints[liveTrackPoints.length-1];
  if(!lastTrack||liveDistanceMeters({lat:lastTrack.lat,lon:lastTrack.lng},{lat:latitude,lon:longitude})>=3){
    liveTrackPoints.push(latlng);
    if(liveTrackPoints.length>1500) liveTrackPoints.shift();
    liveTrackLayer.setLatLngs(liveTrackPoints);
  }
  updateBaseRadiusCircle();
  renderLiveHud();
  sync3DReferenceAndLive();
  if(is3DMode()&&threeDMap){threeDProgrammaticMove=true;threeDMap.easeTo({center:[longitude,latitude],zoom:Math.max(15,threeDMap.getZoom()),pitch:62,duration:liveLastFix?320:500});threeDSyncing=true;map.setView(latlng,Math.max(15,map.getZoom()),{animate:false});setTimeout(()=>{threeDSyncing=false;},0);}
  else if(is3DMode()){map.setView(latlng,Math.max(15,map.getZoom()),{animate:!liveLastFix});scheduleNative3DRefresh(240);}
  else if(!liveLastFix) map.setView(latlng,Math.max(15,map.getZoom()),{animate:true});
  else map.panTo(latlng,{animate:true,duration:.35,noMoveStart:true});
  const now=Date.now();
  const movedSinceAnalysis=liveLastAnalysisPoint?liveDistanceMeters(liveLastAnalysisPoint,{lat:latitude,lon:longitude}):Infinity;
  if(!liveLastAnalysisAt||now-liveLastAnalysisAt>=20000||movedSinceAnalysis>=60){
    coastalPanel?.refresh({point:{lat:latitude,lon:longitude}});
    liveLastAnalysisAt=now;
    liveLastAnalysisPoint={lat:latitude,lon:longitude};
    loadZones({immediate:true});
  }
  liveLastFix={lat:latitude,lon:longitude,timestamp};
  setState('ready',`LIVE GPS · ${Number.isFinite(speedKmh)?speedKmh.toFixed(1).replace('.',',')+' km/t · ':''}${Number.isFinite(accuracy)?'±'+Math.round(accuracy)+' m · ':''}kartet følger posisjonen`);
}
function handleLiveGpsError(error){
  if(error?.code===1){stopLiveMode({message:false});setState('error','LIVE GPS fikk ikke tilgang til posisjon. Tillat posisjon for dette nettstedet og prøv igjen.');return;}
  setState('locating','LIVE GPS: venter på bedre GPS-signal …');
  const text=$('liveHudText'); if(text) text.textContent='GPS-signal midlertidig utilgjengelig …';
}
function startLiveMode(){
  if(liveActive){stopLiveMode();return;}
  if(!navigator.geolocation){setState('error','Denne nettleseren støtter ikke kontinuerlig GPS.');return;}
  liveActive=true;
  livePosition=null;
  liveLastFix=null;
  liveLastAnalysisAt=0;
  liveLastAnalysisPoint=null;
  liveTrackPoints=[];
  liveTrackLayer.setLatLngs([]);
  setLiveButton();
  renderLiveHud();
  setState('locating','LIVE GPS starter … kartet vil følge deg kontinuerlig.');
  acquireLiveWakeLock();
  liveWatchId=navigator.geolocation.watchPosition(updateLiveMapPosition,handleLiveGpsError,{enableHighAccuracy:true,maximumAge:1000,timeout:20000});
}
function stopLiveMode({message=true}={}){
  if(liveWatchId!==null&&navigator.geolocation) navigator.geolocation.clearWatch(liveWatchId);
  liveWatchId=null;
  liveActive=false;
  livePosition=null;
  liveLastFix=null;
  liveLastAnalysisAt=0;
  liveLastAnalysisPoint=null;
  if(liveAccuracyCircle){liveAccuracyCircle.remove();liveAccuracyCircle=null;}
  if(liveLocationMarker){liveLocationMarker.remove();liveLocationMarker=null;}
  updateBaseRadiusCircle();
  sync3DReferenceAndLive();
  setLiveButton();
  renderLiveHud();
  releaseLiveWakeLock();
  if(message) setState('ready','LIVE GPS stoppet. Sporlinjen blir stående på kartet til Live startes igjen.');
}
let latestZones=[];
let selectedZoneId=null;
// REV36: optional lazy-loaded MapLibre 3D terrain view with dual-CDN mobile fallback. Leaflet remains the analysis engine;
// the two maps are synchronized so 3D never changes the scoring logic or Live GPS behavior.
let threeDMap=null;
let threeDReady=false;
let threeDLoadPromise=null;
let threeDActive=false;
let threeDSyncing=false;
let threeDProgrammaticMove=false;
let threeDErrorCount=0;
let forceNative3DTerrain=true;
let nativeThreeDLoadToken=0;
let nativeThreeDReady=false;
let nativeThreeDScene=null;
let nativeThreeDResizeObserver=null;
let nativeThreeDProjectedZones=[];
const nativeThreeDView={yaw:-0.55,pitch:0.88,zoom:1,pointers:new Map(),moved:false,lastPinch:0};
const THREE_D_LIB_VERSION='6.10.0';
function is3DMode(){return threeDActive&&$('mapStyle')?.value==='3d';}
function ensureMapLibre(){
  if(window.maplibregl) return Promise.resolve(window.maplibregl);
  if(threeDLoadPromise) return threeDLoadPromise;
  threeDLoadPromise=(async()=>{
    const probe=document.createElement('canvas');
    if(!probe.getContext('webgl2')&&!probe.getContext('webgl')) throw new Error('Nettleseren har ikke WebGL aktivert for 3D-kart.');
    const cssUrls=[`https://unpkg.com/maplibre-gl@${THREE_D_LIB_VERSION}/dist/maplibre-gl.css`,`https://cdn.jsdelivr.net/npm/maplibre-gl@${THREE_D_LIB_VERSION}/dist/maplibre-gl.css`];
    cssUrls.forEach((href,index)=>{if(!document.querySelector(`link[data-maplibre-css="${index}"]`)){const link=document.createElement('link');link.rel='stylesheet';link.dataset.maplibreCss=String(index);link.href=href;document.head.appendChild(link);}});
    const load=src=>new Promise((resolve,reject)=>{const tag=document.createElement('script');tag.src=src;tag.async=true;tag.dataset.maplibre='1';const timer=setTimeout(()=>{tag.remove();reject(new Error('timeout'));},9000);tag.onload=()=>{clearTimeout(timer);window.maplibregl?resolve(window.maplibregl):reject(new Error('MapLibre mangler etter lasting'));};tag.onerror=()=>{clearTimeout(timer);tag.remove();reject(new Error('lastingsfeil'));};document.head.appendChild(tag);});
    const sources=[`https://unpkg.com/maplibre-gl@${THREE_D_LIB_VERSION}/dist/maplibre-gl.js`,`https://cdn.jsdelivr.net/npm/maplibre-gl@${THREE_D_LIB_VERSION}/dist/maplibre-gl.js`];
    let lastError=null;for(const src of sources){try{return await load(src);}catch(error){lastError=error;}}
    throw new Error(`MapLibre kunne ikke lastes på denne enheten${lastError?.message?`: ${lastError.message}`:''}`);
  })().catch(error=>{threeDLoadPromise=null;throw error;});
  return threeDLoadPromise;
}
function threeDStyleSpec(){
  const freshwater=freshwaterFishTypes.has($('fishType')?.value);
  return {version:8,glyphs:'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',sources:{
    topo:{type:'raster',tiles:['https://cache.kartverket.no/v1/wmts/1.0.0/toporaster/default/webmercator/{z}/{y}/{x}.png'],tileSize:256,maxzoom:19,attribution:'© Kartverket (CC BY 4.0)'},
    terrain:{type:'raster-dem',tiles:['https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png'],tileSize:256,minzoom:0,maxzoom:15,encoding:'terrarium',attribution:'© AWS Terrain Tiles'},
    depthwms:{type:'raster',tiles:['https://wms.geonorge.no/skwms1/wms.dybdedata2?service=WMS&request=GetMap&version=1.1.1&layers=Dybdedata2&styles=&format=image/png&transparent=true&srs=EPSG:3857&bbox={bbox-epsg-3857}&width=256&height=256'],tileSize:256,maxzoom:18,attribution:'© Kartverket · dybdedata'}
  },layers:[
    {id:'topo-raster',type:'raster',source:'topo',paint:{'raster-opacity':1}},
    {id:'terrain-hillshade',type:'hillshade',source:'terrain',paint:{'hillshade-exaggeration':0.42,'hillshade-shadow-color':'#27352f','hillshade-highlight-color':'#f7fbf6','hillshade-accent-color':'#556b60'}},
    {id:'depth-overlay',type:'raster',source:'depthwms',layout:{visibility:freshwater?'none':'visible'},paint:{'raster-opacity':0.78}}
  ]};
}
function emptyFeatureCollection(){return {type:'FeatureCollection',features:[]};}
function ensure3DDataLayers(){
  if(!threeDMap||!(threeDMap.isStyleLoaded?.()||threeDReady)) return;
  const addSource=(id)=>{if(!threeDMap.getSource(id))threeDMap.addSource(id,{type:'geojson',data:emptyFeatureCollection()});};
  addSource('fiste-zones');addSource('fiste-casts');addSource('fiste-reference');addSource('fiste-live-track');addSource('fiste-restrictions');addSource('fiste-source-spots');
  if(!threeDMap.getLayer('fiste-restrictions')) threeDMap.addLayer({id:'fiste-restrictions',type:'line',source:'fiste-restrictions',paint:{'line-color':'#ff3b30','line-width':6,'line-opacity':0.9,'line-dasharray':[2,1.4]}});
  if(!threeDMap.getLayer('fiste-source-spots')) threeDMap.addLayer({id:'fiste-source-spots',type:'circle',source:'fiste-source-spots',paint:{'circle-radius':8,'circle-color':['get','color'],'circle-opacity':0.45,'circle-stroke-color':['get','color'],'circle-stroke-width':2}});
  if(!threeDMap.getLayer('fiste-casts')) threeDMap.addLayer({id:'fiste-casts',type:'line',source:'fiste-casts',paint:{'line-color':['case',['==',['get','selected'],1],'#ff9f1c','#f2d477'],'line-width':['case',['==',['get','selected'],1],4,2],'line-opacity':0.9}});
  if(!threeDMap.getLayer('fiste-live-track')) threeDMap.addLayer({id:'fiste-live-track',type:'line',source:'fiste-live-track',paint:{'line-color':'#38d477','line-width':4,'line-opacity':0.95}});
  if(!threeDMap.getLayer('fiste-zone-halo')) threeDMap.addLayer({id:'fiste-zone-halo',type:'circle',source:'fiste-zones',paint:{'circle-radius':['case',['==',['get','selected'],1],18,14],'circle-color':['get','color'],'circle-opacity':0.20,'circle-stroke-color':['case',['==',['get','selected'],1],'#ffffff','#0b241d'],'circle-stroke-width':['case',['==',['get','selected'],1],4,2]}});
  if(!threeDMap.getLayer('fiste-zone-points')) threeDMap.addLayer({id:'fiste-zone-points',type:'circle',source:'fiste-zones',paint:{'circle-radius':7,'circle-color':['get','color'],'circle-stroke-color':'#10251f','circle-stroke-width':2}});
  if(!threeDMap.getLayer('fiste-zone-labels')) threeDMap.addLayer({id:'fiste-zone-labels',type:'symbol',source:'fiste-zones',layout:{'text-field':['get','label'],'text-size':12,'text-font':['Open Sans Bold'],'text-offset':[0,1.55],'text-anchor':'top','text-allow-overlap':true},paint:{'text-color':'#ffffff','text-halo-color':'#071b16','text-halo-width':2}});
  if(!threeDMap.getLayer('fiste-reference')) threeDMap.addLayer({id:'fiste-reference',type:'circle',source:'fiste-reference',paint:{'circle-radius':['case',['==',['get','kind'],'live'],9,7],'circle-color':['case',['==',['get','kind'],'live'],'#38d477','#f2c94c'],'circle-stroke-color':'#ffffff','circle-stroke-width':2}});
}
function threeDFeatureColor(zone){const fish=zone.fishType||$('fishType')?.value;return $('fishType')?.value==='all'?(speciesColors[fish]||scoreColor(zone.score)):scoreColor(zone.score);}
function sync3DZones(){
  if((!threeDMap||!threeDReady)&&native3DActiveNow()){renderNative3DCanvas();return;}
  if(!threeDMap||!threeDReady) return;
  ensure3DDataLayers();
  const zoneSource=threeDMap.getSource('fiste-zones'),castSource=threeDMap.getSource('fiste-casts');
  if(!zoneSource||!castSource)return;
  const features=latestZones.map((zone,index)=>({type:'Feature',geometry:{type:'Point',coordinates:[zone.marker.lon,zone.marker.lat]},properties:{id:zone.id,rank:index+1,score:Math.round(zone.score||0),selected:zone.id===selectedZoneId?1:0,color:threeDFeatureColor(zone),label:`${index+1}${Number.isFinite(zone.depth?.meters)?' · '+zone.depth.meters.toFixed(1)+' m':''}`}}));
  zoneSource.setData({type:'FeatureCollection',features});
  const castFeatures=latestZones.filter(zone=>castForZone(zone)).map(zone=>({type:'Feature',geometry:{type:'LineString',coordinates:[[(zone.cast.start||zone.marker).lon,(zone.cast.start||zone.marker).lat],[zone.cast.end.lon,zone.cast.end.lat]]},properties:{id:zone.id,selected:zone.id===selectedZoneId?1:0}}));
  castSource.setData({type:'FeatureCollection',features:castFeatures});
  if(native3DActiveNow()) renderNative3DCanvas();
}
function sync3DReferenceAndLive(){
  if((!threeDMap||!threeDReady)&&native3DActiveNow()){renderNative3DCanvas();return;}
  if(!threeDMap||!threeDReady) return;
  ensure3DDataLayers();
  const ref=threeDMap.getSource('fiste-reference'),track=threeDMap.getSource('fiste-live-track');
  const point=liveActive&&livePosition?{lon:livePosition.lon,lat:livePosition.lat,kind:'live'}:basePoint?{lon:basePoint.lon,lat:basePoint.lat,kind:'base'}:null;
  ref?.setData({type:'FeatureCollection',features:point?[{type:'Feature',geometry:{type:'Point',coordinates:[point.lon,point.lat]},properties:{kind:point.kind}}]:[]});
  track?.setData({type:'FeatureCollection',features:liveTrackPoints.length>1?[{type:'Feature',geometry:{type:'LineString',coordinates:liveTrackPoints.map(p=>[p.lng,p.lat])},properties:{}}]:[]});
}
function sync3DReferenceLayers(){
  if((!threeDMap||!threeDReady)&&native3DActiveNow()){renderNative3DCanvas();return;}
  if(!threeDMap||!threeDReady)return;
  ensure3DDataLayers();
  const freshwater=freshwaterFishTypes.has($('fishType')?.value);
  const restrictionFeatures=[];
  if(showRestrictions&&!freshwater&&noFishingAreas){
    for(const feature of noFishingAreas.features||[])for(const ring of feature.geometry?.coordinates||[])restrictionFeatures.push({type:'Feature',geometry:{type:'LineString',coordinates:ring},properties:{name:feature.properties?.name||'Fiskeforbudsområde'}});
  }
  if(showRestrictions&&!freshwater&&restrictionData){
    for(const zone of restrictionData.zones.filter(item=>item.renderBoundary&&Array.isArray(item.outerBoundary)&&item.outerBoundary.length>=2)){
      restrictionFeatures.push({type:'Feature',geometry:{type:'LineString',coordinates:zone.outerBoundary.map(point=>[point.lon,point.lat])},properties:{name:zone.name||'Fredningsgrense'}});
    }
  }
  threeDMap.getSource('fiste-restrictions')?.setData({type:'FeatureCollection',features:restrictionFeatures});
  const spotFeatures=[];
  if(showSourceSpots&&$('fishType')?.value==='sjoorret'&&sourceSpotData){
    for(const spot of sourceSpotData.spots||[]) spotFeatures.push({type:'Feature',geometry:{type:'Point',coordinates:[spot.lon,spot.lat]},properties:{name:spot.name||'',color:spot.status==='restricted'?'#ff5d55':'#f2c94c'}});
  }
  threeDMap.getSource('fiste-source-spots')?.setData({type:'FeatureCollection',features:spotFeatures});
  if(native3DActiveNow()) renderNative3DCanvas();
}
function sync3DWaterMode(){
  if(!threeDMap||!threeDReady||!threeDMap.getLayer('depth-overlay'))return;
  const freshwater=freshwaterFishTypes.has($('fishType')?.value);
  try{threeDMap.setLayoutProperty('depth-overlay','visibility',freshwater?'none':'visible');}catch{}
}
function focusMapOnZone(zone,zoom=15){
  if(!zone?.marker)return;
  if(is3DMode()&&threeDMap){threeDProgrammaticMove=true;threeDMap.easeTo({center:[zone.marker.lon,zone.marker.lat],zoom:Math.max(threeDMap.getZoom(),zoom),pitch:62,bearing:threeDMap.getBearing(),duration:550});}
  else{map.setView([zone.marker.lat,zone.marker.lon],Math.max(map.getZoom(),zoom),{animate:true});if(is3DMode())scheduleNative3DRefresh(180);}
}
function syncLeafletFrom3D({reload=true}={}){
  if(!threeDMap||!threeDActive)return;
  const c=threeDMap.getCenter(),z=Math.max(3,Math.min(19,threeDMap.getZoom()));
  threeDSyncing=true;map.setView([c.lat,c.lng],z,{animate:false});setTimeout(()=>{threeDSyncing=false;},0);
  if(reload)followMapSearchCenter();saveUiState();if(reload)loadZones();
}
async function enable3DMap(){
  threeDActive=true;
  const wrap=document.querySelector('.map-wrap'),container=$('map3d'),hud=$('threeDHud');
  wrap?.classList.add('three-d-active');if(container)container.hidden=false;if(hud)hud.hidden=false;
  const notice=document.querySelector('.map-notice');if(notice)notice.textContent='Laster 3D topo … 10 beste punkter, GPS-spor og dybdeetiketter vises også i 3D.';
  if(freshwaterFishTypes.has($('fishType')?.value)){await enableNative3DMap();return;}
  if(forceNative3DTerrain){await enableNative3DMap();return;}
  try{
    const lib=await ensureMapLibre();
    if(!threeDActive||$('mapStyle')?.value!=='3d')return;
    if(!threeDMap){
      const c=map.getCenter();
      threeDMap=new lib.Map({container:'map3d',style:threeDStyleSpec(),center:[c.lng,c.lat],zoom:map.getZoom(),pitch:62,bearing:-18,maxPitch:78,renderWorldCopies:false,attributionControl:true});
      threeDMap.addControl(new lib.NavigationControl({visualizePitch:true}),'top-right');
      threeDMap.on('load',()=>{threeDReady=true;try{threeDMap.setTerrain({source:'terrain',exaggeration:1.35});}catch{}ensure3DDataLayers();sync3DZones();syncBathyZones();sync3DReferenceAndLive();sync3DReferenceLayers();sync3DWaterMode();
        const zoneLayers=['fiste-zone-halo','fiste-zone-points','fiste-zone-labels'];
        threeDMap.on('click',event=>{const layers=zoneLayers.filter(id=>threeDMap.getLayer(id));const hit=layers.length?threeDMap.queryRenderedFeatures(event.point,{layers})[0]:null;if(hit?.properties?.id){selectZone(hit.properties.id,{scroll:false});return;}setBasePoint(L.latLng(event.lngLat.lat,event.lngLat.lng),{label:'Kartklikk 3D',focus:false});setState('ready','3D-kartklikk satt som referansepunkt. Oppdaterer 10 beste soner …');});
        zoneLayers.forEach(id=>{threeDMap.on('mouseenter',id,()=>{threeDMap.getCanvas().style.cursor='pointer';});threeDMap.on('mouseleave',id,()=>{threeDMap.getCanvas().style.cursor='';});});
        const n=document.querySelector('.map-notice');if(n)n.textContent='3D topo: roter kartet for å lese terreng og kanter. Dybdekoter vises i sjø; de er ikke en 3D-ekkoloddmodell.';
      });
      threeDMap.on('moveend',()=>{const reload=!threeDProgrammaticMove;threeDProgrammaticMove=false;syncLeafletFrom3D({reload});});
      threeDMap.on('error',event=>{threeDErrorCount++;if(threeDErrorCount===2)setWarning('3d','3D-terreng svarte ikke akkurat nå. 2D-kartet fungerer fortsatt.');});
    }else{
      const c=map.getCenter();threeDProgrammaticMove=true;threeDMap.jumpTo({center:[c.lng,c.lat],zoom:map.getZoom(),pitch:62});threeDMap.resize();sync3DZones();syncBathyZones();sync3DReferenceAndLive();sync3DReferenceLayers();sync3DWaterMode();
    }
  }catch(error){
    forceNative3DTerrain=true;
    clearWarning('3d');const n=document.querySelector('.map-notice');if(n)n.textContent='3D-topo bruker innebygd terrengvisning på denne enheten.';
    await enableNative3DMap();
  }
}
function disable3DMap(){
  threeDActive=false;document.querySelector('.map-wrap')?.classList.remove('three-d-active');if($('map3d'))$('map3d').hidden=true;if($('threeDHud'))$('threeDHud').hidden=true;const notice=document.querySelector('.map-notice');if(notice)notice.textContent='Klikk i kartet = nytt referansepunkt. De 10 beste sonene oppdateres automatisk.';setTimeout(()=>map.invalidateSize({pan:false}),0);
}

function ensureNative3DCanvas(){
  const container=$('map3d');
  if(!container||container.dataset.nativeTerrain==='1') return;
  container.dataset.nativeTerrain='1';
  container.innerHTML='<canvas id="terrain3DCanvas" aria-label="Interaktivt 3D topografisk kart. Dra for å rotere, bruk to fingre eller musehjul for zoom."></canvas><div id="terrain3DEmpty" class="terrain3d-empty">Åpner 3D terreng …</div><div id="terrain3DAttribution" class="terrain3d-attribution">Kartverket terreng og dybdedata · innebygd 3D</div>';
}
function native3DCanvas(){return $('terrain3DCanvas');}
function native3DEmpty(){return $('terrain3DEmpty');}
function native3DActiveNow(){return threeDActive&&$('mapStyle')?.value==='3d'&&forceNative3DTerrain;}
function renderNative3DCanvas(){
  const canvas=native3DCanvas();
  if(!canvas||!nativeThreeDScene||!native3DActiveNow()) return;
  const {ctx,w,h}=bathyEnsureCanvasSize(canvas),scene=nativeThreeDScene;if(w<20||h<20)return;
  const bg=ctx.createLinearGradient(0,0,0,h);bg.addColorStop(0,'#173a31');bg.addColorStop(.38,'#0e241d');bg.addColorStop(1,'#061713');ctx.fillStyle=bg;ctx.fillRect(0,0,w,h);
  bathyPaintSurface(ctx,scene,w,h,nativeThreeDView);
  ctx.strokeStyle='rgba(195,246,252,.72)';ctx.lineWidth=1.15;ctx.beginPath();
  for(let r=0;r<scene.grid.height;r++)for(let c=0;c<scene.grid.width-1;c++){const a=scene.vertices[r][c],b=scene.vertices[r][c+1];if(a&&b&&a.sea!==b.sea){const pa=bathyProject(scene,{x:(a.x+b.x)/2,y:(a.y+b.y)/2,z:0},w,h,nativeThreeDView);ctx.moveTo(pa.x-1,pa.y);ctx.lineTo(pa.x+1,pa.y);}}
  ctx.stroke();
  bathyPaintContours(ctx,scene,w,h,nativeThreeDView);
  bathyPaintScale(ctx,scene,w,h,nativeThreeDView);
  nativeThreeDProjectedZones=[];
  const zones=latestZones.filter(v=>v?.marker&&v.marker.lon>=scene.grid.west&&v.marker.lon<=scene.grid.east&&v.marker.lat>=scene.grid.south&&v.marker.lat<=scene.grid.north).slice(0,10);
  for(const zone of zones){const c=castForZone(zone);if(!c||c.end.lon<scene.grid.west||c.end.lon>scene.grid.east||c.end.lat<scene.grid.south||c.end.lat>scene.grid.north)continue;const project=q=>bathyProject(scene,{x:scene.frame.xForLon(q.lon),y:scene.frame.yForLat(q.lat),z:2},w,h,nativeThreeDView);const a=project(c.start||zone.marker),b=project(c.end),angle=Math.atan2(b.y-a.y,b.x-a.x),active=zone.id===selectedZoneId;ctx.strokeStyle=active?'#ff9f1c':'#f2d477';ctx.fillStyle=ctx.strokeStyle;ctx.lineWidth=active?4:2;ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();ctx.beginPath();ctx.moveTo(b.x,b.y);ctx.lineTo(b.x-8*Math.cos(angle-.45),b.y-8*Math.sin(angle-.45));ctx.lineTo(b.x-8*Math.cos(angle+.45),b.y-8*Math.sin(angle+.45));ctx.closePath();ctx.fill();}
  zones.forEach((zone,index)=>{const z=(bathyGridValueAt(scene.grid,zone.marker.lon,zone.marker.lat)??0)+2;const p=bathyProject(scene,{x:scene.frame.xForLon(zone.marker.lon),y:scene.frame.yForLat(zone.marker.lat),z},w,h,nativeThreeDView);nativeThreeDProjectedZones.push({x:p.x,y:p.y,id:zone.id});ctx.beginPath();ctx.arc(p.x,p.y,8,0,Math.PI*2);ctx.fillStyle=threeDFeatureColor(zone);ctx.fill();ctx.lineWidth=2;ctx.strokeStyle='#fff';ctx.stroke();ctx.font='700 10px system-ui,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#09231b';ctx.fillText(String(index+1),p.x,p.y);if(zone.id===selectedZoneId&&Number.isFinite(zone.depth?.meters)){const text=zone.depth.meters.toFixed(1)+' m',width=ctx.measureText(text).width+12;ctx.fillStyle='rgba(6,23,19,.92)';ctx.fillRect(p.x-width/2,p.y-34,width,20);ctx.fillStyle='#fff';ctx.fillText(text,p.x,p.y-24);}});
  const focusPoint=liveActive&&livePosition?{lat:livePosition.lat,lon:livePosition.lon,color:'#38d477',radius:7}:{lat:map.getCenter().lat,lon:map.getCenter().lng,color:'#ef4444',radius:6};
  if(focusPoint.lon>=scene.grid.west&&focusPoint.lon<=scene.grid.east&&focusPoint.lat>=scene.grid.south&&focusPoint.lat<=scene.grid.north){const z=(bathyGridValueAt(scene.grid,focusPoint.lon,focusPoint.lat)??0)+3;const p=bathyProject(scene,{x:scene.frame.xForLon(focusPoint.lon),y:scene.frame.yForLat(focusPoint.lat),z},w,h,nativeThreeDView);ctx.beginPath();ctx.arc(p.x,p.y,focusPoint.radius,0,Math.PI*2);ctx.fillStyle=focusPoint.color;ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke();}
  ctx.fillStyle='rgba(222,244,234,.92)';ctx.font='700 11px system-ui,sans-serif';ctx.textAlign='left';ctx.textBaseline='top';if($('threeDHud')?.hidden)ctx.fillText(scene.mode==='relief'?'3D skyggerelieff':scene.mode==='bottom'?'Bunntype · NGU-kart + estimat':scene.mode==='current'?(scene.overlay?'Norfjords160 · historisk overflatestrøm':'Strømdata utilgjengelig · grå bunnmodell'):'3D dybdekart · dybde i meter',12,12);
  ctx.font='600 11px system-ui,sans-serif';ctx.textBaseline='alphabetic';ctx.fillStyle='rgba(222,244,234,.88)';ctx.fillText(`${scene.grid.waterType==='freshwater'?'NVE':'Kartverket'} · prøver ca. ${scene.grid.sampling||scene.grid.samplingApproxM||'–'} m · kilde ${scene.grid.sourceResolution?scene.grid.sourceResolution+' m':'ukjent'} · høyde ×${scene.verticalExaggeration.toFixed(1)}`,12,h-14);
}
function native3DCamera(kind='pitch'){
  if(kind==='top'){nativeThreeDView.yaw=0;nativeThreeDView.pitch=0;nativeThreeDView.zoom=.98;}
  else{nativeThreeDView.yaw=-0.55;nativeThreeDView.pitch=0.88;nativeThreeDView.zoom=1;}
  renderNative3DCanvas();
}
function bindNative3DCanvas(){
  const canvas=native3DCanvas();if(!canvas||canvas.dataset.bound==='1')return;canvas.dataset.bound='1';
  const point=e=>({x:e.clientX,y:e.clientY});
  canvas.addEventListener('pointerdown',e=>{canvas.setPointerCapture?.(e.pointerId);nativeThreeDView.pointers.set(e.pointerId,point(e));nativeThreeDView.moved=false;if(nativeThreeDView.pointers.size===2){const q=[...nativeThreeDView.pointers.values()];nativeThreeDView.lastPinch=Math.hypot(q[0].x-q[1].x,q[0].y-q[1].y);}});
  canvas.addEventListener('pointermove',e=>{const prev=nativeThreeDView.pointers.get(e.pointerId);if(!prev)return;const now=point(e),dx=now.x-prev.x,dy=now.y-prev.y;nativeThreeDView.pointers.set(e.pointerId,now);if(Math.abs(dx)+Math.abs(dy)>2)nativeThreeDView.moved=true;if(nativeThreeDView.pointers.size===1){nativeThreeDView.yaw+=dx*.009;nativeThreeDView.pitch=bathyClamp(nativeThreeDView.pitch-dy*.006,0,1.28);renderNative3DCanvas();}else if(nativeThreeDView.pointers.size>=2){const q=[...nativeThreeDView.pointers.values()].slice(0,2),dist=Math.hypot(q[0].x-q[1].x,q[0].y-q[1].y);if(nativeThreeDView.lastPinch>0)nativeThreeDView.zoom=bathyClamp(nativeThreeDView.zoom*(dist/nativeThreeDView.lastPinch),.58,2.7);nativeThreeDView.lastPinch=dist;renderNative3DCanvas();}});
  const end=e=>{const pos=point(e);nativeThreeDView.pointers.delete(e.pointerId);if(nativeThreeDView.pointers.size<2)nativeThreeDView.lastPinch=0;if(!nativeThreeDView.moved){let best=null;for(const z of nativeThreeDProjectedZones){const d=Math.hypot(z.x-(pos.x-canvas.getBoundingClientRect().left),z.y-(pos.y-canvas.getBoundingClientRect().top));if(d<28&&(!best||d<best.d))best={...z,d};}if(best)selectZone(best.id,{scroll:false});}};
  canvas.addEventListener('pointerup',end);canvas.addEventListener('pointercancel',end);
  canvas.addEventListener('wheel',e=>{e.preventDefault();nativeThreeDView.zoom=bathyClamp(nativeThreeDView.zoom*(e.deltaY>0?.92:1.08),.58,2.7);renderNative3DCanvas();},{passive:false});
  canvas.addEventListener('dblclick',e=>{e.preventDefault();native3DCamera('pitch');});
  if('ResizeObserver' in window&&!nativeThreeDResizeObserver){nativeThreeDResizeObserver=new ResizeObserver(()=>renderNative3DCanvas());nativeThreeDResizeObserver.observe(canvas);}
}
async function refreshNative3DMap(){
  if(!native3DActiveNow()) return;
  ensureNative3DCanvas();
  const token=++nativeThreeDLoadToken;const empty=native3DEmpty();
  if(empty){empty.hidden=false;empty.textContent='Henter terreng- og dybdedata fra Kartverket …';}
  const notice=document.querySelector('.map-notice');if(notice)notice.textContent='3D bunn og terreng: dra for å rotere, bruk musehjul eller to fingre for zoom. Velg sone i listen for å flytte utsnittet.';
  try{
    const grid=await fetchBathymetryGrid();
    if(token!==nativeThreeDLoadToken||!native3DActiveNow()) return;
    nativeThreeDScene=buildBathyScene(grid);nativeThreeDReady=true;bindNative3DCanvas();void loadBathyOverlay(nativeThreeDScene,renderNative3DCanvas);requestAnimationFrame(()=>{renderNative3DCanvas();if(empty)empty.hidden=true;});
    void refineBathymetryGrid(grid,()=>token===nativeThreeDLoadToken&&native3DActiveNow(),dense=>{nativeThreeDScene=buildBathyScene(dense);void loadBathyOverlay(nativeThreeDScene,renderNative3DCanvas);renderNative3DCanvas();});
  }catch(error){
    if(token!==nativeThreeDLoadToken) return;
    nativeThreeDReady=false;nativeThreeDScene=null;
    if(empty){empty.hidden=false;empty.textContent=error.message+' – velg Fiskekart for 2D.';}
    setWarning('3d',`3D terreng kunne ikke oppdateres: ${error.message}`);
  }
}
async function enableNative3DMap(){
  ensureNative3DCanvas();
  await refreshNative3DMap();
}
function scheduleNative3DRefresh(delay=650){if(!native3DActiveNow()) return;clearTimeout(scheduleNative3DRefresh._t);scheduleNative3DRefresh._t=setTimeout(()=>refreshNative3DMap(),delay);}

// REV36: mobile-first 3D bathymetry lives in a collapsible panel BELOW the normal map.
// The renderer uses the browser's native 2D canvas instead of a third-party 3D CDN,
// so Android/Samsung browsers do not depend on Plotly/WebGL just to show the seabed.
let bathyActive=false;
let bathyLoadToken=0;
let bathyPlotReady=false;
let bathyLastGrid=null;
let bathyScene=null;
let bathyRefreshTimer=null;
let bathyResizeObserver=null;
let bathyProjectedZones=[];
const bathyView={yaw:-0.55,pitch:0.88,zoom:1,pointers:new Map(),moved:false,lastPinch:0};
function isBathy3DMode(){return bathyActive&&Boolean($('bathyPanel')?.open);}
function focusedBathyBounds(base,radius){
  if(!base||![base.lat,base.lon,radius].every(Number.isFinite)||radius<250||radius>2000)return null;
  const pad=radius*1.18+60,latPad=pad/110540,lonPad=pad/(111320*Math.max(.15,Math.cos(base.lat*Math.PI/180)));
  return {west:base.lon-lonPad,south:base.lat-latPad,east:base.lon+lonPad,north:base.lat+latPad,centerLat:base.lat,centerLon:base.lon,focused:true};
}
function bathyBounds(){
  const b=map.getBounds();let west=b.getWest(),east=b.getEast(),south=b.getSouth(),north=b.getNorth();
  const c=map.getCenter(),maxSpan=.16;
  const radius=Number($('baseRadius')?.value)||0;
  const focus=$('threeDAreaMode')?.value!=='viewport'?focusedBathyBounds(currentAnalysisBase(),radius):null;
  if(focus)return focus;
  if(east-west>maxSpan){west=c.lng-maxSpan/2;east=c.lng+maxSpan/2;}
  if(north-south>maxSpan){south=c.lat-maxSpan/2;north=c.lat+maxSpan/2;}
  return {west,south,east,north,centerLat:c.lat,centerLon:c.lng,focused:false};
}
function bathyLocalFrame(grid){
  const centerLat=(grid.south+grid.north)/2,centerLon=(grid.west+grid.east)/2;
  const metresPerLon=111320*Math.cos(centerLat*Math.PI/180),metresPerLat=110540;
  return {centerLat,centerLon,metresPerLon,metresPerLat,xForLon:lon=>(lon-centerLon)*metresPerLon,yForLat:lat=>(lat-centerLat)*metresPerLat};
}
function bathyGridValueAt(grid,lon,lat){
  if(lon<grid.west||lon>grid.east||lat<grid.south||lat>grid.north)return null;
  const col=Math.max(0,Math.min(grid.width-1,Math.round((lon-grid.west)/(grid.east-grid.west)*Math.max(1,grid.width-1))));
  const row=Math.max(0,Math.min(grid.height-1,Math.round((grid.north-lat)/(grid.north-grid.south)*Math.max(1,grid.height-1))));
  return grid.elevations?.[row]?.[col]??null;
}
async function fetchBathymetryGrid(){
  const requested=bathyBounds(),zoom=requested.focused?16:Math.max(10,Math.min(18,Math.round(map.getZoom())));
  const mobile=window.matchMedia?.('(max-width: 850px)').matches||navigator.maxTouchPoints>0;
  const quality=mobile?'mobile':'standard';
  const water=freshwaterFishTypes.has($('fishType')?.value)?'freshwater':'saltwater';
  const selected=latestZones.find(z=>z.id===selectedZoneId)?.marker;
  const base=currentAnalysisBase(),focus=selected||base||{lat:requested.centerLat,lon:requested.centerLon};
  const inView=focus.lat>=requested.south&&focus.lat<=requested.north&&focus.lon>=requested.west&&focus.lon<=requested.east;
  const focusQuery=water==='freshwater'&&inView?`&focusLat=${focus.lat.toFixed(6)}&focusLon=${focus.lon.toFixed(6)}`:'';
  const url=`/api/bathymetry-grid?bbox=${encodeURIComponent([requested.west,requested.south,requested.east,requested.north].join(','))}&zoom=${zoom}&quality=${quality}&water=${water}${focusQuery}`;
  // REV78: Render-gratisinstansen kan trenge ~25 s på å våkne, og Kartverket kan svare tregt. Serveren fortsetter jobben og deler den
  // mellom like kall, så ett automatisk nytt forsøk fanger opp resultatet i stedet for å vise feil med en gang.
  let response;
  for(let attempt=0;attempt<2;attempt++){
    const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),attempt?30000:20000);
    try{response=await fetch(url,{headers:{Accept:'application/json'},signal:controller.signal,cache:'no-store'});break;}
    catch(error){if(error?.name==='AbortError'){if(attempt===0)continue;throw new Error('Dybdekilden brukte for lang tid. Zoom nærmere og trykk Oppdater.');}throw error;}
    finally{clearTimeout(timer);}
  }
  if(!response.ok){let message='Kunne ikke hente 3D-bunn';try{const j=await response.json();message=j.error||message;}catch{}throw new Error(message);}
  const grid=await response.json();
  if(!grid||!Array.isArray(grid.elevations)||!Array.isArray(grid.depths)||!Number.isFinite(grid.width)||!Number.isFinite(grid.height))throw new Error('3D-bunnen kom tilbake i ugyldig format.');
  if(grid.elevations.length!==grid.height||grid.depths.length!==grid.height)throw new Error('3D-bunnen er ufullstendig.');
  let smoothed=grid;
  if(Array.isArray(grid.interp)&&grid.interp.length===grid.height){
    const rel=bathyRelaxInterpolated(grid.elevations,grid.depths,(r,c)=>grid.interp[r]?.[c]==='1');
    smoothed={...grid,elevations:rel.elevations,depths:rel.depths,maxDepth:Math.max(grid.maxDepth||0,rel.maxDepth),smoothedInterp:true};
  }
  return {...smoothed,sourceResolution:Number(grid.sourceResolution)||null,sampling:Number(grid.samplingApproxM)||null};
}
// REV70: tettere 3D-bunn. Det grove rutenettet vises med en gang; Topobathy (Kartverket, opptil 1 m) hentes i små biter i bakgrunnen
// og slås sammen. Celler uten ekte målinger (null) fylles fra det grove rutenettet. Feiler noe, blir det grove 3D-bildet stående.
const bathyDetailCache=new Map();
function bathyCoarseAt(grid,lon,lat){
  const fx=(lon-grid.west)/(grid.east-grid.west)*(grid.width-1),fy=(grid.north-lat)/(grid.north-grid.south)*(grid.height-1);
  const c0=Math.max(0,Math.min(grid.width-1,Math.floor(fx))),r0=Math.max(0,Math.min(grid.height-1,Math.floor(fy)));
  const c1=Math.min(grid.width-1,c0+1),r1=Math.min(grid.height-1,r0+1),tx=Math.max(0,Math.min(1,fx-c0)),ty=Math.max(0,Math.min(1,fy-r0));
  const v=[grid.elevations[r0]?.[c0],grid.elevations[r0]?.[c1],grid.elevations[r1]?.[c0],grid.elevations[r1]?.[c1]];
  if(v.every(Number.isFinite))return (v[0]*(1-tx)+v[1]*tx)*(1-ty)+(v[2]*(1-tx)+v[3]*tx)*ty;
  const near=v.find(Number.isFinite);return near===undefined?null:near;
}
function bathyDetailPlan(grid,mobile){
  const midLat=(grid.north+grid.south)/2,widthM=(grid.east-grid.west)*111320*Math.cos(midLat*Math.PI/180),heightM=(grid.north-grid.south)*110540;
  const longestCells=mobile?84:128,longest=Math.max(widthM,heightM);
  const width=Math.max(8,Math.round(longestCells*widthM/longest)),height=Math.max(8,Math.round(longestCells*heightM/longest));
  const spacingM=Math.max(widthM/(width-1),heightM/(height-1));
  return {width,height,spacingM:Math.round(spacingM)};
}
// Serveren avviser biter bredere enn 0,06 grader. Del derfor rutenettet i nok biter til at hver er smalere enn 0,055 grader og har maks 80 celler per side.
function bathyDetailJobs(grid,plan,maxSpanDeg=0.055,maxCells=80,maxJobs=12){
  const nx=Math.max(1,Math.ceil((grid.east-grid.west)/maxSpanDeg),Math.ceil(plan.width/maxCells));
  const ny=Math.max(1,Math.ceil((grid.north-grid.south)/maxSpanDeg),Math.ceil(plan.height/maxCells));
  if(nx*ny>maxJobs)return [];
  const ranges=(n,k)=>Array.from({length:k},(_,i)=>[Math.floor(n*i/k),Math.floor(n*(i+1)/k)-1]).filter(([a,b])=>b>a);
  const jobs=[];for(const [r0,r1] of ranges(plan.height,ny))for(const [c0,c1] of ranges(plan.width,nx))jobs.push({c0,c1,r0,r1});
  return jobs;
}
async function fetchBathyDetailTile(grid,plan,c0,c1,r0,r1,signal){
  const lon=c=>grid.west+(grid.east-grid.west)*c/(plan.width-1),lat=r=>grid.north-(grid.north-grid.south)*r/(plan.height-1);
  const bbox=[lon(c0),lat(r1),lon(c1),lat(r0)];
  const url=`/api/bathymetry-detail?bbox=${encodeURIComponent(bbox.map(v=>v.toFixed(6)).join(','))}&w=${c1-c0+1}&h=${r1-r0+1}`;
  if(bathyDetailCache.has(url))return bathyDetailCache.get(url);
  let response=await fetch(url,{headers:{Accept:'application/json'},signal});
  if(!response.ok&&response.status>=500&&!signal?.aborted){await new Promise(r=>setTimeout(r,400));response=await fetch(url,{headers:{Accept:'application/json'},signal});}
  if(!response.ok)throw new Error('detalj '+response.status);
  const tile=await response.json();
  if(!Array.isArray(tile.elevations)||tile.elevations.length!==r1-r0+1)throw new Error('detalj ugyldig');
  if(bathyDetailCache.size>40)bathyDetailCache.delete(bathyDetailCache.keys().next().value);
  bathyDetailCache.set(url,tile);return tile;
}
async function refineBathymetryGrid(grid,isCurrent,apply){
  try{
    if(!grid||grid.waterType==='freshwater'||grid.detailLevel)return;
    const mobile=window.matchMedia?.('(max-width: 850px)').matches||navigator.maxTouchPoints>0;
    const plan=bathyDetailPlan(grid,mobile);
    if(!(Number(grid.sampling)>0)||plan.spacingM>grid.sampling*.7)return; // ingen merkbar gevinst
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
    const jobs=bathyDetailJobs(grid,plan);
    if(!jobs.length)return; // utsnittet er for stort for detaljbiter: behold grov versjon
    let tiles;
    try{tiles=await Promise.all(jobs.map(j=>fetchBathyDetailTile(grid,plan,j.c0,j.c1,j.r0,j.r1,controller.signal).catch(()=>null)));}finally{clearTimeout(timer);}
    if(!isCurrent())return;
    const real=tiles.reduce((n,t)=>n+(t?.realShare||0),0);
    if(real<.05*tiles.length)return; // ingen Topobathy-dekning her: behold grov versjon
    const elevations=Array.from({length:plan.height},()=>Array(plan.width).fill(null)),depths=Array.from({length:plan.height},()=>Array(plan.width).fill(null));
    let maxDepth=0,maxLand=0,validSea=0,validLand=0,realCells=0;
    jobs.forEach((j,i)=>{
      const tile=tiles[i];
      for(let r=j.r0;r<=j.r1;r++)for(let c=j.c0;c<=j.c1;c++){
        let z=tile?.elevations?.[r-j.r0]?.[c-j.c0];
        if(Number.isFinite(z))realCells++;
        else z=bathyCoarseAt(grid,grid.west+(grid.east-grid.west)*c/(plan.width-1),grid.north-(grid.north-grid.south)*r/(plan.height-1));
        if(!Number.isFinite(z))continue;
        if(z<-.02){elevations[r][c]=z;depths[r][c]=-z;validSea++;if(-z>maxDepth)maxDepth=-z;}
        else{elevations[r][c]=Math.max(0,z);validLand++;if(z>maxLand)maxLand=z;}
      }
    });
    if(validSea<12)return;
    const realMask=Array.from({length:plan.height},()=>Array(plan.width).fill(false));
    jobs.forEach((j,i)=>{const t=tiles[i];for(let r=j.r0;r<=j.r1;r++)for(let c=j.c0;c<=j.c1;c++)realMask[r][c]=Number.isFinite(t?.elevations?.[r-j.r0]?.[c-j.c0]);});
    const rel=bathyRelaxInterpolated(elevations,depths,(r,c)=>!realMask[r][c],10);
    elevations.splice(0,elevations.length,...rel.elevations);depths.splice(0,depths.length,...rel.depths);maxDepth=Math.max(maxDepth,rel.maxDepth);
    const interpRows=realMask.map((row,r)=>row.map((real,c)=>!real&&Number.isFinite(depths[r][c])?'1':'0').join(''));
    apply({...grid,interp:interpRows,width:plan.width,height:plan.height,elevations,depths,maxDepth:Math.max(maxDepth,0),maxLand,validSea,validLand,sampling:plan.spacingM,samplingApproxM:plan.spacingM,detailLevel:'topobathy',detailShare:Number((realCells/(plan.width*plan.height)).toFixed(2)),dataSource:'Kartverket Topobathy + høydedata'});
  }catch(error){/* behold grovt 3D-bilde */}
}
function bathyVertexSlopeDeg(scene,v){
  const g=scene.grid,E=g?.elevations,r=v.row,c=v.col;if(!E)return 0;
  const at=(rr,cc)=>{const z=E[Math.max(0,Math.min(g.height-1,rr))]?.[Math.max(0,Math.min(g.width-1,cc))];return Number.isFinite(z)?z:null;};
  const dxM=Math.max(1,scene.widthM/Math.max(1,g.width-1)),dyM=Math.max(1,scene.heightM/Math.max(1,g.height-1));
  const zl=at(r,c-1),zr=at(r,c+1),zu=at(r-1,c),zd=at(r+1,c);
  const gx=zl!==null&&zr!==null?(zr-zl)/(2*dxM):0,gy=zu!==null&&zd!==null?(zd-zu)/(2*dyM):0;
  return Math.atan(Math.hypot(gx,gy))*180/Math.PI;
}
// REV76: helningsfarge (varm tone på bratte kanter) og blek farge på celler som er beregnet mellom dybdekoter (ikke målt).
function bathyDepthModeColor(scene,v,base){
  const m=/rgb\((\d+),(\d+),(\d+)\)/.exec(base);if(!m)return base;
  let rgb=[+m[1],+m[2],+m[3]];
  const slope=bathyVertexSlopeDeg(scene,v),k=bathyClamp((slope-7)/22,0,.5);
  if(k>0)rgb=rgb.map((x,i)=>Math.round(x*(1-k)+[255,176,72][i]*k));
  if(v.interp)rgb=rgb.map((x,i)=>Math.round(x*.72+[214,224,228][i]*.28));
  return 'rgb('+rgb.join(',')+')';
}
// REV72: Kartverkets sjødata mangler målinger mange steder og er da interpolert mellom dybdekoter (flate terrasser).
// Glatter bare slike celler (målte celler ligger fast, og ingen celle flyttes mer enn 1,5 m) slik at trapper blir skråninger uten å fjerne grunner.
function bathyRelaxInterpolated(elevations,depths,isInterp,passes=12,maxShift=1.5){
  const H=elevations.length,W=elevations[0]?.length||0;if(!H||!W)return {elevations,depths,maxDepth:0};
  let cur=elevations.map(r=>r.slice());const free=[];
  for(let r=0;r<H;r++)for(let c=0;c<W;c++)if(isInterp(r,c)&&Number.isFinite(cur[r][c])&&cur[r][c]<-.02)free.push([r,c]);
  if(free.length){
    for(let p=0;p<passes;p++){
      const next=cur.map(r=>r.slice());
      for(const [r,c] of free){
        let sum=0,n=0;
        for(let dr=-1;dr<=1;dr++)for(let dc=-1;dc<=1;dc++){
          if(!dr&&!dc)continue;const z=cur[r+dr]?.[c+dc];
          if(Number.isFinite(z)&&z<-.02){const w=dr&&dc?.7:1;sum+=z*w;n+=w;}
        }
        if(n){const o=elevations[r][c],v=.5*cur[r][c]+.5*sum/n;next[r][c]=Math.min(-.05,Math.max(o-maxShift,Math.min(o+maxShift,v)));} // grunner og skrenter beholdes: maks ±1,5 m fra kildeverdien
      }
      cur=next;
    }
  }
  let maxDepth=0;const nd=depths.map((row,r)=>row.map((d,c)=>{const z=cur[r][c];if(Number.isFinite(d)&&Number.isFinite(z)&&z<-.02){const v=-z;if(v>maxDepth)maxDepth=v;return v;}return d;}));
  return {elevations:cur,depths:nd,maxDepth};
}
// REV71: NGUs sedimentkart dekker bare deler av kysten. Der det mangler, vises et ESTIMAT fra helning og dybde (ikke en måling).
function bathyBottomEstimate(scene,v){
  const g=scene.grid,r=v.row,c=v.col,E=g.elevations,at=(rr,cc)=>{const z=E[Math.max(0,Math.min(g.height-1,rr))]?.[Math.max(0,Math.min(g.width-1,cc))];return Number.isFinite(z)?z:null;};
  const dxM=Math.max(1,scene.widthM/Math.max(1,g.width-1)),dyM=Math.max(1,scene.heightM/Math.max(1,g.height-1));
  const zl=at(r,c-1),zr=at(r,c+1),zu=at(r-1,c),zd=at(r+1,c),z0=at(r,c);
  if(z0===null)return [66,79,83];
  const gx=zl!==null&&zr!==null?(zr-zl)/(2*dxM):0,gy=zu!==null&&zd!==null?(zd-zu)/(2*dyM):0;
  const slope=Math.atan(Math.hypot(gx,gy))*180/Math.PI,depth=Math.max(0,-z0);
  // Dempede farger, i samme fargefamilier som NGU-tegnforklaringen.
  if(slope>=28)return [176,130,130];            // fjell / stein og blokk
  if(slope>=14)return [196,150,92];             // grus og stein
  if(slope>=6||depth<4)return [205,196,120];    // sand / grus
  if(depth>=12)return [112,176,196];            // slam / leire
  return [170,196,150];                         // sand med slam
}
function bathyTriangleShade(vertices,exaggeration=1){
  const [a,b,c]=vertices;
  const u=[b.x-a.x,b.y-a.y,(b.z-a.z)*exaggeration],v=[c.x-a.x,c.y-a.y,(c.z-a.z)*exaggeration];
  let n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
  if(n[2]<0)n=n.map(x=>-x);
  const len=Math.hypot(...n);if(!len)return 1;
  return bathyClamp(.5+.7*(-.5*n[0]+.5*n[1]+Math.SQRT1_2*n[2])/len,.42,1.2);
}
function bathyOverlayColor(scene,t,base){
  if(!t.sea)return base;
  const mode=scene.mode||'none',v=t.v[0],shade=bathyClamp(t.shade??1,.42,1.2);
  if(mode==='none')return v?bathyDepthModeColor(scene,v,base):base;
  // Different visual modes are independent of network availability.
  // Local shaded relief is derived from the original terrain normals, not a new survey.
  const relief=bathyClamp(Math.round(130+(shade-.8)*200),48,220);
  let neutral=mode==='relief'?[relief,relief,relief]:[66,79,83];
  const pixels=scene.overlay?.kind===mode?scene.overlay.pixels:null;
  if(pixels&&v){
    const x=bathyClamp(Math.round(v.col/Math.max(1,scene.grid.width-1)*127),0,127),y=bathyClamp(Math.round(v.row/Math.max(1,scene.grid.height-1)*127),0,127),i=(y*128+x)*4;
    if(pixels[i+3]>=32){
      if(mode==='relief'){
        const gray=(pixels[i]+pixels[i+1]+pixels[i+2])/3;
        const g=Math.round(relief*.55+gray*.45);neutral=[g,g,g];
      }else{
        // Source-defined colours, no invented speeds and no recolouring based on depth.
        const alpha=pixels[i+3]/255;
        neutral=neutral.map((n,j)=>Math.round(n*(1-alpha)+pixels[i+j]*alpha));
      }
    }
  }
  if(mode==='bottom'&&!(pixels&&v&&pixels[(bathyClamp(Math.round(v.row/Math.max(1,scene.grid.height-1)*127),0,127)*128+bathyClamp(Math.round(v.col/Math.max(1,scene.grid.width-1)*127),0,127))*4+3]>=32))neutral=bathyBottomEstimate(scene,v);
  return 'rgb('+neutral.join(',')+')';
}
// Smooth visual normals only: original depths and elevations remain unchanged.
function bathySurfaceNormals(vertices,exaggeration){
  const normals=new Map();
  for(const row of vertices)for(const v of row){if(!v)continue;
    const get=(r,c)=>{const q=vertices[r]?.[c];return q&&q.sea===v.sea?q:null;};
    const l=get(v.row,v.col-1)||v,r=get(v.row,v.col+1)||v,n=get(v.row-1,v.col)||v,b=get(v.row+1,v.col)||v;
    const dx=r.x-l.x,dy=n.y-b.y;
    const nx=dx?-(r.z-l.z)*exaggeration/dx:0,ny=dy?-(n.z-b.z)*exaggeration/dy:0;
    const len=Math.hypot(nx,ny,1);
    normals.set(v,bathyClamp(.5+.7*(-.5*nx+.5*ny+Math.SQRT1_2)/len,.42,1.2));
  }return normals;
}
function bathyPaintSurface(ctx,scene,w,h,view){
  const projected=new Map();
  for(const row of scene.vertices)for(const v of row)if(v)projected.set(v,bathyProject(scene,v,w,h,view));
  const polys=scene.triangles.map(t=>{const p=t.v.map(v=>projected.get(v)||bathyProject(scene,v,w,h,view));return {t,p,d:(p[0].depth+p[1].depth+p[2].depth)/3};}).sort((a,b)=>a.d-b.d);
  for(const {t,p} of polys){
    const shadeMap=scene.mode==='relief'?scene.reliefNormals:scene.normals;
    const shades=t.v.map(v=>shadeMap?.get(v)??t.shade);
    const color=(v,i)=>{
      const part={...t,v:[v],depth:v.depth??t.depth,shade:shades[i]};
      return bathyOverlayColor(scene,part,t.sea?bathySeaColor(part.depth,scene.depthCap,shades[i]):bathyLandColor(Math.max(0,v.z),scene.landCap,shades[i]));
    };
    // Gradient shading along the projected color slope; no visible triangle wireframe.
    const colors=t.v.map(color);let a=0,b=1,span=0;
    for(let i=0;i<3;i++)for(let j=i+1;j<3;j++){const d=Math.abs(shades[i]-shades[j])+Math.abs((t.v[i].depth??0)-(t.v[j].depth??0))/Math.max(5,scene.depthCap);if(d>span){a=i;b=j;span=d;}}
    let fill=colors[0];
    if(colors[a]!==colors[b]&&Math.hypot(p[a].x-p[b].x,p[a].y-p[b].y)>.25){
      const g=ctx.createLinearGradient(p[a].x,p[a].y,p[b].x,p[b].y);g.addColorStop(0,colors[a]);g.addColorStop(1,colors[b]);fill=g;
    }
    ctx.beginPath();ctx.moveTo(p[0].x,p[0].y);ctx.lineTo(p[1].x,p[1].y);ctx.lineTo(p[2].x,p[2].y);ctx.closePath();
    ctx.fillStyle=fill;ctx.fill();ctx.strokeStyle=fill;ctx.lineWidth=.65;ctx.stroke();
  }
}
function bathyPaintContours(ctx,scene,w,h,view){
  ctx.font='600 10px system-ui,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
  const labels=[];
  for(const level of scene.contourLevels||[]){
    const segments=bathyContourSegments(scene,level);ctx.beginPath();let longest=null;
    for(const seg of segments){
      const a=bathyProject(scene,seg[0],w,h,view),b=bathyProject(scene,seg[1],w,h,view),d=Math.hypot(b.x-a.x,b.y-a.y);
      ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);
      const x=(a.x+b.x)/2,y=(a.y+b.y)/2;
      if(BATHY_LABEL_LEVELS.has(level)&&x>35&&x<w-35&&y>55&&y<h-36&&(!longest||d>longest.d)&&!labels.some(q=>Math.hypot(q.x-x,q.y-y)<46))longest={x,y,d};
    }
    const index=level%5===0;ctx.strokeStyle=index?'rgba(240,252,255,.78)':level<=10?'rgba(229,250,255,.46)':'rgba(202,233,246,.34)';ctx.lineWidth=index?1.3:level<=10?.8:.6;ctx.stroke();
    if(longest){labels.push(longest);ctx.lineWidth=3;ctx.strokeStyle='rgba(4,30,42,.85)';ctx.strokeText(level+' m',longest.x,longest.y);ctx.fillStyle='#e6f7ff';ctx.fillText(level+' m',longest.x,longest.y);}
  }
}
function bathyPaintScale(ctx,scene,w,h,view){
  const x=w-22,y=h-36,height=Math.min(125,h*.25),g=ctx.createLinearGradient(0,y-height,0,y);
  if(scene.mode!=='current'&&scene.mode!=='relief'&&scene.mode!=='bottom'){
  for(let i=0;i<=10;i++)g.addColorStop(i/10,bathySeaColor(scene.depthCap*i/10,scene.depthCap,1));
  ctx.fillStyle=g;ctx.fillRect(x-9,y-height,9,height);ctx.strokeStyle='rgba(230,250,255,.5)';ctx.strokeRect(x-9,y-height,9,height);
  ctx.fillStyle='#e7f7ff';ctx.font='600 10px system-ui,sans-serif';ctx.textAlign='right';ctx.textBaseline='middle';
  ctx.fillText('0 m',x-13,y-height);ctx.fillText(Math.round(scene.depthCap/2)+' m',x-13,y-height/2);ctx.fillText(scene.depthCap+' m+',x-13,y);
  }
  if((scene.mode||'none')==='none'){ctx.font='600 10px system-ui,sans-serif';ctx.textAlign='right';ctx.textBaseline='bottom';ctx.fillStyle='rgba(231,247,255,.9)';ctx.fillText('Varm kant = bratt skråning',x-13,y-height-30);if(scene.grid?.interp)ctx.fillText('Blek flate = beregnet mellom dybdekoter',x-13,y-height-16);}
  const nx=w-32,ny=65,dx=-Math.sin(view.yaw)*17,dy=-Math.cos(view.yaw)*17;
  ctx.strokeStyle='#e7f7ff';ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(nx,ny);ctx.lineTo(nx+dx,ny+dy);ctx.stroke();ctx.textAlign='center';ctx.fillText('N',nx+dx*1.4,ny+dy*1.4);
}

function bathyOverlayMode(){return $('threeDOverlayMode')?.value||'none';}
async function loadBathyOverlay(scene,render){
  if(!scene)return;
  const kind=bathyOverlayMode(),token=(scene.overlayToken||0)+1;
  scene.overlayToken=token;scene.mode=kind;scene.overlay=null;render();
  const label=scene===nativeThreeDScene?$('threeDOverlayStatus'):$('bathyOverlayStatus');
  const g=scene.grid,fresh=g.waterType==='freshwater';
  const provenance=(fresh?'NVE':'Kartverket')+' · prøveavstand ca. '+(g.sampling||g.samplingApproxM||'–')+' m · kildens oppløsning '+(g.sourceResolution?g.sourceResolution+' m':'ikke dokumentert');
  const active=()=>scene.overlayToken===token&&(scene===nativeThreeDScene||scene===bathyScene);
  const legend=$('threeDCurrentLegend');if(legend)legend.hidden=true;
  if(kind==='none'){if(label)label.textContent=provenance;return;}
  if(kind==='current'&&fresh){if(label)label.textContent='Norfjords160 dekker ikke ferskvann. Grå bunnmodell uten strømdata.';return;}
  if(kind==='bottom'&&fresh){if(label)label.textContent='NGU bunntype dekker bare saltvann. Grå bunnmodell.';return;}
  if(label)label.textContent=kind==='bottom'?'Henter NGU bunntype …':kind==='relief'?'Lokalt skyggerelieff · '+provenance+(fresh?'':' · henter eventuelt Kartverket-raster …'):'Henter historisk overflatestrøm (2018–2020, 160 m) …';
  if(fresh)return;
  try{
    const bbox=[g.west,g.south,g.east,g.north].join(',');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),19000);
    let response,data;try{response=await fetch('/api/bathymetry-overlay?kind='+kind+'&bbox='+encodeURIComponent(bbox)+'&zoom=13',{signal:controller.signal,cache:'no-store'});data=await response.json();}finally{clearTimeout(timer);}
    if(!active())return;
    if(kind==='bottom'&&response.ok&&!data.available){scene.overlay={kind,pixels:null};if(label)label.textContent='Ingen NGU-bunnkart her. Viser ESTIMERT bunntype fra helning og dybde (mattere farger): rosa = fjell/blokk, oransje = grus/stein, gul = sand, blå = slam. Ikke en måling.';render();return;}
    if(!response.ok||!data.available||typeof data.image!=='string'||!data.image.startsWith('data:image/png;base64,'))throw Error(data.reason||'Ingen bekreftet dekning');
    const img=new Image();img.src=data.image;await img.decode();if(!active())return;
    const canvas=document.createElement('canvas');canvas.width=128;canvas.height=128;const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0,128,128);
    scene.overlay={kind,pixels:ctx.getImageData(0,0,128,128).data};
    if(label)label.textContent=kind==='bottom'?'NGU-bunnkart der det finnes (sterke farger). Resten er ESTIMERT fra helning og dybde (mattere farger). Rosa = fjell/stein, oransje = grus, gul = sand, blå = slam.':kind==='current'?'HI · Norfjords160 · gjennomsnittlig overflatestrøm 2018–2020 · 160 m · ikke sanntid':'Lokalt skyggerelieff + '+data.source+' · '+provenance;
    if(legend&&kind==='current')legend.hidden=false;
    render();
  }catch(error){if(!active())return;if(label)label.textContent=kind==='bottom'?(scene.overlay={kind,pixels:null},render(),'NGU-kartet svarte ikke. Viser ESTIMERT bunntype fra helning og dybde (mattere farger). Ikke en måling.'):kind==='relief'?'Lokalt skyggerelieff · '+provenance+' · eksternt raster utilgjengelig':'Ingen bekreftet strømdekning: '+(error.message||'kartkilde utilgjengelig')+' · grå bunnmodell uten strømdata';render();}
}

function bathyClamp(v,a,b){return Math.max(a,Math.min(b,v));}
function bathyMix(a,b,t){t=bathyClamp(t,0,1);return Math.round(a+(b-a)*t);}
function bathySeaColor(depth,cap,shade=1){
  // Fixed shallow-water breakpoints make banks and channels comparable across views.
  const stops=[[0,[238,235,164]],[1,[178,226,163]],[3,[82,211,182]],[5,[43,185,203]],[10,[37,139,197]],[20,[24,92,169]],[50,[13,52,119]],[100,[9,31,80]],[180,[6,19,55]]];
  const d=bathyClamp(Number.isFinite(depth)?depth:0,0,180);
  const hi=stops.findIndex(p=>p[0]>=d),a=stops[Math.max(0,hi-1)],b=stops[Math.max(0,hi)];
  const t=a[0]===b[0]?0:(d-a[0])/(b[0]-a[0]),light=bathyClamp(.55+.45*shade,.72,1.1);
  return 'rgb('+a[1].map((c,i)=>bathyClamp(Math.round(bathyMix(c,b[1][i],t)*light),0,255)).join(',')+')';
}
function bathyLandColor(height,cap,shade=1){
  const t=bathyClamp((height||0)/Math.max(1,cap),0,1),a=[49,78,63],b=[16,37,31];
  return `rgb(${bathyClamp(Math.round(bathyMix(a[0],b[0],t)*shade),0,255)},${bathyClamp(Math.round(bathyMix(a[1],b[1],t)*shade),0,255)},${bathyClamp(Math.round(bathyMix(a[2],b[2],t)*shade),0,255)})`;
}
function smoothBathymetryGrid(grid,passes=1){
  if(!grid?.elevations||!grid?.depths||passes<=0)return grid;
  let elevations=grid.elevations.map(r=>r.slice()),depths=grid.depths.map(r=>r.slice());
  for(let pass=0;pass<passes;pass++){
    const nextE=elevations.map(r=>r.slice()),nextD=depths.map(r=>r.slice());
    for(let r=1;r<grid.height-1;r++)for(let c=1;c<grid.width-1;c++){
      const centerE=elevations[r][c],centerD=depths[r][c];if(!Number.isFinite(centerE))continue;
      const isWater=Number.isFinite(centerD),valsE=[],valsD=[];
      for(let rr=r-1;rr<=r+1;rr++)for(let cc=c-1;cc<=c+1;cc++){
        const e=elevations[rr][cc],d=depths[rr][cc];if(!Number.isFinite(e)||Number.isFinite(d)!==isWater)continue;valsE.push(e);if(isWater&&Number.isFinite(d))valsD.push(d);
      }
      if(valsE.length>=4){const avg=valsE.reduce((a,b)=>a+b,0)/valsE.length;nextE[r][c]=centerE*.58+avg*.42;}
      if(isWater&&valsD.length>=4){const avg=valsD.reduce((a,b)=>a+b,0)/valsD.length;nextD[r][c]=centerD*.58+avg*.42;}
    }
    elevations=nextE;depths=nextD;
  }
  return {...grid,elevations,depths};
}
// REV76: dybdekurver hver meter i grunt vann (1–10 m), deretter 2 m til 20 m, så grovere. Dybdeforskjeller er det viktigste å se.
function bathyContourLevels(maxDepth){return [1,2,3,4,5,6,7,8,9,10,12,14,16,18,20,25,30,40,50,75,100,150].filter(v=>v<maxDepth*.98);}
const BATHY_LABEL_LEVELS=new Set([1,2,3,5,7,10,15,20,30,50,75,100,150]);
function bathyContourSegments(scene,level){
  const out=[];
  const edgePoint=(a,b)=>{const da=a?.depth,db=b?.depth;if(!Number.isFinite(da)||!Number.isFinite(db)||(da-level)*(db-level)>0||da===db)return null;const t=(level-da)/(db-da);if(t<0||t>1)return null;return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t,depth:level};};
  for(let r=0;r<scene.grid.height-1;r++)for(let c=0;c<scene.grid.width-1;c++){
    const a=scene.vertices[r][c],b=scene.vertices[r][c+1],d=scene.vertices[r+1][c],e=scene.vertices[r+1][c+1];if(!a||!b||!d||!e)continue;
    const pts=[edgePoint(a,b),edgePoint(b,e),edgePoint(e,d),edgePoint(d,a)].filter(Boolean);if(pts.length===2)out.push([pts[0],pts[1]]);else if(pts.length===4){out.push([pts[0],pts[1]],[pts[2],pts[3]]);}
  }
  return out;
}
// Split mixed land/water triangles at the interpolated zero-elevation shoreline.
// Never bridge missing samples or change any original depth value.
function bathyClipTriangle(vertices,sea){
  if(!vertices.every(Boolean))return [];
  const inside=v=>v.sea===sea;
  const out=[];
  for(let i=0;i<vertices.length;i++){
    const a=vertices[i],b=vertices[(i+1)%vertices.length],ai=inside(a),bi=inside(b);
    if(ai)out.push(a);
    if(ai!==bi){
      const t=bathyClamp(a.z===b.z?.5:a.z/(a.z-b.z),0,1);
      out.push({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:0,depth:sea?0:null,sea,row:a.row+(b.row-a.row)*t,col:a.col+(b.col-a.col)*t});
    }
  }
  const triangles=[];
  for(let i=1;i+1<out.length;i++){
    const a=out[0],b=out[i],c=out[i+1];
    if(Math.abs((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x))>1e-6)triangles.push([a,b,c]);
  }
  return triangles;
}
function buildBathyScene(grid){
  const smoothPasses=0;grid=smoothBathymetryGrid(grid,smoothPasses);
  const frame=bathyLocalFrame(grid),vertices=[];
  const lonForCol=i=>grid.west+(grid.east-grid.west)*i/Math.max(1,grid.width-1);
  const latForRow=i=>grid.north-(grid.north-grid.south)*i/Math.max(1,grid.height-1);
  const depthCap=Math.max(10,Math.min(180,Math.ceil(Math.max(1,grid.maxDepth||0)/10)*10));
  const landCap=Math.max(12,Math.min(140,Math.ceil(Math.min(grid.maxLand||0,140)/10)*10||20));
  for(let r=0;r<grid.height;r++){
    const row=[];
    for(let c=0;c<grid.width;c++){
      const elevation=grid.elevations[r]?.[c],depth=grid.depths[r]?.[c];
      row.push(Number.isFinite(elevation)?{x:frame.xForLon(lonForCol(c)),y:frame.yForLat(latForRow(r)),z:elevation,depth:Number.isFinite(depth)?depth:null,sea:Number.isFinite(depth),interp:grid.interp?.[r]?.[c]==='1',row:r,col:c}:null);
    }
    vertices.push(row);
  }
  const widthM=Math.abs(frame.xForLon(grid.east)-frame.xForLon(grid.west)),heightM=Math.abs(frame.yForLat(grid.north)-frame.yForLat(grid.south));
  const maxXY=Math.max(1,widthM,heightM),verticalSpan=Math.max(20,depthCap+landCap);
  const verticalExaggeration=bathyClamp((maxXY/verticalSpan)*.13,1.6,4);
  const triangles=[];
  const addTri=(a,b,c)=>{if(!a||!b||!c)return;const original=[a,b,c];
    const groups=original.every(v=>v.sea===a.sea)?[original]:[...bathyClipTriangle(original,true),...bathyClipTriangle(original,false)];
    for(const vals of groups){const sea=vals[0].sea,avgDepth=sea?vals.reduce((n,v)=>n+v.depth,0)/3:null,avgZ=vals.reduce((n,v)=>n+v.z,0)/3;triangles.push({v:vals,sea,depth:avgDepth,z:avgZ,shade:bathyTriangleShade(vals,verticalExaggeration)});}
  };
  for(let r=0;r<grid.height-1;r++)for(let c=0;c<grid.width-1;c++){const a=vertices[r][c],b=vertices[r][c+1],d=vertices[r+1][c],e=vertices[r+1][c+1];addTri(a,b,e);addTri(a,e,d);}

  const normals=bathySurfaceNormals(vertices,verticalExaggeration);
  const reliefNormals=bathySurfaceNormals(vertices,Math.max(4,verticalExaggeration*3));
  const contourLevels=bathyContourLevels(grid.maxDepth||depthCap);
  return {grid,frame,vertices,triangles,normals,reliefNormals,mode:'none',depthCap,landCap,widthM,heightM,maxXY,verticalExaggeration,contourLevels};
}
function bathyProject(scene,v,w,h,view=bathyView){
  const yaw=view.yaw,pitch=view.pitch,cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
  const nx=v.x/scene.maxXY,ny=v.y/scene.maxXY,nz=(v.z*scene.verticalExaggeration)/scene.maxXY;
  const rx=nx*cy-ny*sy,ry=nx*sy+ny*cy;
  const py=ry*cp+nz*sp,depth=ry*sp-nz*cp;
  const scale=Math.min(w,h)*.76*view.zoom;
  return {x:w*.5+rx*scale,y:h*.56-py*scale,depth};
}
function bathyEnsureCanvasSize(canvas){
  const rect=canvas.getBoundingClientRect(),dpr=Math.min(2,Math.max(1,window.devicePixelRatio||1));
  const width=Math.max(1,Math.round(rect.width*dpr)),height=Math.max(1,Math.round(rect.height*dpr));
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  const ctx=canvas.getContext('2d',{alpha:false});ctx.setTransform(dpr,0,0,dpr,0,0);return {ctx,w:rect.width,h:rect.height,dpr};
}
function renderBathyCanvas(){
  const canvas=$('bathyCanvas');if(!canvas||!bathyScene||!$('bathyPanel')?.open)return;
  const {ctx,w,h}=bathyEnsureCanvasSize(canvas),scene=bathyScene;if(w<20||h<20)return;
  const bg=ctx.createLinearGradient(0,0,0,h);bg.addColorStop(0,'#12332b');bg.addColorStop(1,'#061713');ctx.fillStyle=bg;ctx.fillRect(0,0,w,h);
  bathyPaintSurface(ctx,scene,w,h,bathyView);
  // Sea-level coastline accent where sign changes between adjacent samples.
  ctx.strokeStyle='rgba(183,242,245,.72)';ctx.lineWidth=1.15;ctx.beginPath();
  for(let r=0;r<scene.grid.height;r++)for(let c=0;c<scene.grid.width-1;c++){const a=scene.vertices[r][c],b=scene.vertices[r][c+1];if(a&&b&&a.sea!==b.sea){const pa=bathyProject(scene,{x:(a.x+b.x)/2,y:(a.y+b.y)/2,z:0},w,h);ctx.moveTo(pa.x-1,pa.y);ctx.lineTo(pa.x+1,pa.y);}}
  ctx.stroke();
  bathyPaintContours(ctx,scene,w,h,bathyView);
  bathyPaintScale(ctx,scene,w,h,bathyView);
  bathyProjectedZones=[];
  const zones=latestZones.filter(v=>v?.marker&&v.marker.lon>=scene.grid.west&&v.marker.lon<=scene.grid.east&&v.marker.lat>=scene.grid.south&&v.marker.lat<=scene.grid.north).slice(0,10);
  zones.forEach((zone,index)=>{const z=(bathyGridValueAt(scene.grid,zone.marker.lon,zone.marker.lat)??0)+2;const p=bathyProject(scene,{x:scene.frame.xForLon(zone.marker.lon),y:scene.frame.yForLat(zone.marker.lat),z},w,h);bathyProjectedZones.push({x:p.x,y:p.y,id:zone.id});ctx.beginPath();ctx.arc(p.x,p.y,8,0,Math.PI*2);ctx.fillStyle=threeDFeatureColor(zone);ctx.fill();ctx.lineWidth=2;ctx.strokeStyle='#fff';ctx.stroke();ctx.font='700 11px system-ui,sans-serif';ctx.textAlign='center';ctx.textBaseline='bottom';ctx.fillStyle='#fff';ctx.shadowColor='rgba(0,0,0,.8)';ctx.shadowBlur=3;ctx.fillText(`${index+1} · ${Math.round(zone.score||0)}`,p.x,p.y-10);ctx.shadowBlur=0;});
  const center=map.getCenter();if(center.lng>=scene.grid.west&&center.lng<=scene.grid.east&&center.lat>=scene.grid.south&&center.lat<=scene.grid.north){const z=(bathyGridValueAt(scene.grid,center.lng,center.lat)??0)+3;const p=bathyProject(scene,{x:scene.frame.xForLon(center.lng),y:scene.frame.yForLat(center.lat),z},w,h);ctx.beginPath();ctx.arc(p.x,p.y,6,0,Math.PI*2);ctx.fillStyle='#ef4444';ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke();}
  ctx.font='600 11px system-ui,sans-serif';ctx.textAlign='left';ctx.textBaseline='alphabetic';ctx.fillStyle='rgba(222,244,234,.88)';const source=scene.grid.waterType==='freshwater'?`NVE · ${scene.grid.lakeName||'oppmålt vann'}`:'Kartverket';ctx.fillText(`${source} · interaktiv 3D-bunn`,12,h-14);
}
function bathyCamera(kind='pitch'){
  if(kind==='top'){bathyView.yaw=0;bathyView.pitch=0;bathyView.zoom=.96;}
  else{bathyView.yaw=-.55;bathyView.pitch=.88;bathyView.zoom=1;}
  renderBathyCanvas();
}
function bathyResetView(){bathyView.yaw=-.55;bathyView.pitch=.88;bathyView.zoom=1;renderBathyCanvas();}
function bindBathyCanvas(){
  const canvas=$('bathyCanvas');if(!canvas||canvas.dataset.bound==='1')return;canvas.dataset.bound='1';
  const point=e=>({x:e.clientX,y:e.clientY});
  canvas.addEventListener('pointerdown',e=>{canvas.setPointerCapture?.(e.pointerId);bathyView.pointers.set(e.pointerId,point(e));bathyView.moved=false;if(bathyView.pointers.size===2){const q=[...bathyView.pointers.values()];bathyView.lastPinch=Math.hypot(q[0].x-q[1].x,q[0].y-q[1].y);}});
  canvas.addEventListener('pointermove',e=>{const prev=bathyView.pointers.get(e.pointerId);if(!prev)return;const now=point(e),dx=now.x-prev.x,dy=now.y-prev.y;bathyView.pointers.set(e.pointerId,now);if(Math.abs(dx)+Math.abs(dy)>2)bathyView.moved=true;if(bathyView.pointers.size===1){bathyView.yaw+=dx*.009;bathyView.pitch=bathyClamp(bathyView.pitch-dy*.006,0,1.28);renderBathyCanvas();}else if(bathyView.pointers.size>=2){const q=[...bathyView.pointers.values()].slice(0,2),dist=Math.hypot(q[0].x-q[1].x,q[0].y-q[1].y);if(bathyView.lastPinch>0)bathyView.zoom=bathyClamp(bathyView.zoom*(dist/bathyView.lastPinch),.58,2.7);bathyView.lastPinch=dist;renderBathyCanvas();}});
  const end=e=>{const pos=point(e);bathyView.pointers.delete(e.pointerId);if(bathyView.pointers.size<2)bathyView.lastPinch=0;if(!bathyView.moved){let best=null;for(const z of bathyProjectedZones){const d=Math.hypot(z.x-(pos.x-canvas.getBoundingClientRect().left),z.y-(pos.y-canvas.getBoundingClientRect().top));if(d<28&&(!best||d<best.d))best={...z,d};}if(best)selectZone(best.id,{scroll:false});}};
  canvas.addEventListener('pointerup',end);canvas.addEventListener('pointercancel',end);
  canvas.addEventListener('wheel',e=>{e.preventDefault();bathyView.zoom=bathyClamp(bathyView.zoom*(e.deltaY>0?.92:1.08),.58,2.7);renderBathyCanvas();},{passive:false});
  canvas.addEventListener('dblclick',e=>{e.preventDefault();bathyResetView();});
  if('ResizeObserver'in window){bathyResizeObserver=new ResizeObserver(()=>renderBathyCanvas());bathyResizeObserver.observe(canvas);}
}
async function refreshBathy3D(){
  if(!bathyActive||!$('bathyPanel')?.open)return;const token=++bathyLoadToken,status=$('bathyStatus'),summary=$('bathySummaryStatus'),empty=$('bathyEmpty');
  const freshwater=freshwaterFishTypes.has($('fishType')?.value);if(status)status.textContent='Henter bunn for kartutsnittet …';if(summary)summary.textContent='Laster …';if(empty){empty.hidden=false;empty.textContent=freshwater?'Henter oppmålte NVE-dybder …':'Henter Kartverkets høyde- og dybdedata …';}
  try{
    const grid=await fetchBathymetryGrid();if(token!==bathyLoadToken||!bathyActive)return;
    bathyLastGrid=grid;bathyScene=buildBathyScene(grid);bathyPlotReady=true;bindBathyCanvas();void loadBathyOverlay(bathyScene,renderBathyCanvas);
    void refineBathymetryGrid(grid,()=>token===bathyLoadToken&&bathyActive,dense=>{bathyLastGrid=dense;bathyScene=buildBathyScene(dense);void loadBathyOverlay(bathyScene,renderBathyCanvas);renderBathyCanvas();if(status)status.textContent=`Kartverket 3D (tett) · ca. ${dense.sampling} m rutenett`;});
    requestAnimationFrame(()=>{renderBathyCanvas();if(empty)empty.hidden=true;});
    const pointCount=latestZones.filter(v=>v?.marker&&v.marker.lon>=grid.west&&v.marker.lon<=grid.east&&v.marker.lat>=grid.south&&v.marker.lat<=grid.north).slice(0,10).length;
    const sourceLabel=grid.waterType==='freshwater'?`NVE 3D · ${grid.lakeName||'innsjø'}`:'Kartverket 3D';
    if(status)status.textContent=`${sourceLabel} · ca. ${grid.sampling||'–'} m rutenett · ${pointCount} fiskepunkt`;
    if(summary)summary.textContent=`Klar · ${grid.waterType==='freshwater'?'NVE oppmålt':'Kartverket'} · ca. ${grid.sampling||'–'} m`;
  }catch(error){if(token!==bathyLoadToken)return;bathyPlotReady=false;bathyScene=null;if(status)status.textContent='3D bunn kunne ikke lastes';if(summary)summary.textContent='Kunne ikke laste';if(empty){empty.hidden=false;empty.textContent=`${error.message}`;}if(!freshwaterFishTypes.has($('fishType')?.value))setWarning('bathy',`3D bunn kunne ikke oppdateres: ${error.message}`);else clearWarning('bathy');}
}
async function enableBathy3D(){
  bathyActive=true;bindBathyCanvas();
  await refreshBathy3D();
}
function disableBathy3D(){bathyActive=false;bathyLoadToken++;clearTimeout(bathyRefreshTimer);const summary=$('bathySummaryStatus');if(summary)summary.textContent=bathyPlotReady?'Klar – trykk for å åpne':'Trykk for å åpne';}
function scheduleBathyRefresh(delay=650){if(!isBathy3DMode())return;clearTimeout(bathyRefreshTimer);bathyRefreshTimer=setTimeout(()=>refreshBathy3D(),delay);}
function syncBathyZones(){if(isBathy3DMode()&&bathyPlotReady&&bathyScene)renderBathyCanvas();}


const labels = { vind:'Vind', skydekke:'Skydekke', kyst:'Kyst', vannkant:'Vannkant', eksponering:'Eksponering', temperatur:'Temperatur', lufttemperatur:'Lufttemperatur', tidspunkt:'Tidspunkt', dybde:'Dybde', storfisk:'Stor fisk', lufttrykk:'Lufttrykk', sjoetemperatur:'Sjøtemp', boelger:'Bølger', havstroem:'Havstrøm', tidevann:'Tidevann', maane:'Måne', personlig:'Mine fangster', habitat:'Habitat', forhold:'Nå' };
const freshwaterFishTypes = new Set(['orret','abbor','gjedde']);
const catchStorageKey='fiste-guiden-catch-log-v1';
const analysisCacheKey='fiste-guiden-last-analysis-v67';
const fishLabels={all:'Alle sjøarter',sjoorret:'Sjøørret',makrell:'Makrell',sei:'Sei',orret:'Ørret (ferskvann)',abbor:'Abbor',gjedde:'Gjedde'};
const speciesColors={sjoorret:'#ef4444',makrell:'#3b82f6',sei:'#22c55e'};
let latestWeather=null;
let latestMarine=null;
let latestMoon=null;
let latestAnalysis=null;
let latestHydrology=null;
let showConditionVectors=false;
let showBoatRamps=false;
let sourceSpotData=null;
let noFishingAreas=null;
let restrictionData=null;
let showSourceSpots=true;
let showRestrictions=true;
let showNationalSeaTrout=(savedUiState.nationalSeaTrout??savedUiState.agderSeaTrout)!==false;
let nationalSeaTroutController=null;
let nationalSeaTroutKey='';
let nationalSeaTroutFeatures=[];
const lureViewer = $('lureViewer');
const lureViewerImage = $('lureViewerImage');
const lureViewerCaption = $('lureViewerCaption');

let lureViewerHistoryActive=false;
function openLureViewer(src, caption='Anbefalt sluk') {
  if(!lureViewer.open){ history.pushState({lureViewer:true},''); lureViewerHistoryActive=true; }
  lureViewerImage.src = src;
  lureViewerImage.alt = caption;
  lureViewerCaption.textContent = caption;
  if (typeof lureViewer.showModal === 'function') lureViewer.showModal();
  else lureViewer.setAttribute('open', '');
}


function formatDistance(m){ if(!Number.isFinite(m)) return 'Avstand ikke satt'; return m<1000?`${Math.round(m)} m`:`${(m/1000).toFixed(1).replace('.',',')} km`; }
function radiusBounds(point,radiusM){
  const radius=Math.max(150,Number(radiusM)||0);
  const latPad=radius/110540;
  const lonPad=radius/(111320*Math.max(.2,Math.cos(point.lat*Math.PI/180)));
  return L.latLngBounds([point.lat-latPad,point.lon-lonPad],[point.lat+latPad,point.lon+lonPad]);
}
function updateBaseRadiusCircle(){
  if(baseRadiusCircle){baseRadiusCircle.remove();baseRadiusCircle=null;}
  const radius=Number($('baseRadius').value)||0;
  const analysisBase=currentAnalysisBase();
  if(!analysisBase||!radius) return;
  baseRadiusCircle=L.circle([analysisBase.lat,analysisBase.lon],{radius,color:'#38d477',weight:2,dashArray:'7 7',fillColor:'#38d477',fillOpacity:.045,interactive:false}).addTo(map);
}
function focusBaseRadius(){
  const radius=Number($('baseRadius').value)||0;
  const analysisBase=currentAnalysisBase();
  if(!analysisBase||!radius) return;
  updateBaseRadiusCircle();
  map.fitBounds(radiusBounds(analysisBase,radius*1.08),{padding:[28,28],maxZoom:radius<=250?16:radius<=500?15:radius<=1000?14:13});
}
function clearBasePoint(){
  basePoint=null;
  if(baseMarker){baseMarker.remove();baseMarker=null;}
  if(baseRadiusCircle){baseRadiusCircle.remove();baseRadiusCircle=null;}
  $('baseRadius').value='0';
  $('setBase').textContent='⌖ Sett base';
  $('setBase').classList.remove('base-active');
  $('setBase').setAttribute('aria-pressed','false');
  navigationLayer.clearLayers();
  sync3DReferenceAndLive();
  saveUiState();
  setState('ready','Base fjernet · avstandsfilter er slått av.');
  const center=map.getCenter();coastalPanel?.refresh({point:{lat:center.lat,lon:center.lng}});
  loadZones({immediate:true});
  scheduleNative3DRefresh(350);
}
function setBasePoint(latlng,{label='Base',focus=true}={}){
  basePoint={lat:Number(latlng.lat),lon:Number(latlng.lng)};
  if(baseMarker) baseMarker.remove();
  baseMarker=L.circleMarker([basePoint.lat,basePoint.lon],{radius:7,color:'#fff',weight:2,fillColor:'#f2c94c',fillOpacity:.95}).addTo(map).bindTooltip(label,{direction:'top'});
  $('setBase').textContent='✓ Base satt · fjern';
  $('setBase').classList.add('base-active');
  $('setBase').setAttribute('aria-pressed','true');
  saveUiState();
  updateBaseRadiusCircle();
  sync3DReferenceAndLive();
  if(focus) focusBaseRadius();
  syncAerialCompare(latlng);
  coastalPanel?.refresh({point:basePoint});
  loadZones({immediate:true});
  scheduleNative3DRefresh(350);
}
// Only draw directions checked by the backend; no guessed compass angle or length.
function castForZone(zone){
  const c=zone?.cast,point=zone?.marker;
  if(!c||!point||![point.lat,point.lon,c.bearing,c.lengthM,c.end?.lat,c.end?.lon].every(Number.isFinite)||c.bearing<0||c.bearing>=360||c.lengthM<=0||c.lengthM>150)return null;
  if(Math.abs(c.end.lat-point.lat)>.003||Math.abs(c.end.lon-point.lon)>.006)return null;
  if(zone.fishingMode==='shore'){
    if(!c.start||![c.start.lat,c.start.lon].every(Number.isFinite)||c.lengthM>60||!Number.isFinite(zone.shore?.distanceM)||zone.shore.distanceM>60)return null;
    if(Math.abs(c.end.lat-point.lat)>1e-7||Math.abs(c.end.lon-point.lon)>1e-7)return null;
    const r=Math.PI/180,h=Math.sin((c.end.lat-c.start.lat)*r/2)**2+Math.cos(c.start.lat*r)*Math.cos(c.end.lat*r)*Math.sin((c.end.lon-c.start.lon)*r/2)**2;
    if(12742000*Math.asin(Math.min(1,Math.sqrt(h)))>60)return null;
  }
  return c;
}
function drawNavigation(zones=[]){
  navigationLayer.clearLayers();
  if(!zones.length)return;
  const selected=zones.find(z=>z.id===selectedZoneId)||zones[0];
  const analysisBase=currentAnalysisBase();
  if(analysisBase&&Number.isFinite(selected.distanceM)){
    L.polyline([[analysisBase.lat,analysisBase.lon],[selected.marker.lat,selected.marker.lon]],{color:'#38d477',weight:2,dashArray:'6 8',opacity:.75,interactive:false}).addTo(navigationLayer);
  }
  for(const zone of zones){
    const c=castForZone(zone);if(!c)continue;
    const active=zone.id===selected.id,color=active?'#ff9f1c':'#f2d477';
    // Actual endpoint remains geographically anchored, including at high zoom.
    const origin=c.start||zone.marker;
    L.polyline([[origin.lat,origin.lon],[c.end.lat,c.end.lon]],{color,weight:active?4:2,opacity:active?1:.72,interactive:false}).addTo(navigationLayer);
    // Fixed pixel-size arrow beside the point stays visible at low zoom.
    const icon=L.divIcon({className:'cast-arrow-icon'+(active?' cast-arrow-selected':''),html:'<span style="transform:rotate('+c.bearing+'deg) translateY(-23px)">▲</span>',iconSize:[30,30],iconAnchor:[15,15]});
    L.marker([origin.lat,origin.lon],{icon,interactive:false,keyboard:false,zIndexOffset:active?500:100}).addTo(navigationLayer);
  }
}
function renderBestNow(zones=[]){
  const holder=$('bestNow');
  $('goalBadge').textContent=$('fishType').value==='all'?'Alle sjøarter':($('fishGoal').value==='big'?'STOR FISK':'Mest fisk');
  if(!zones.length){ holder.innerHTML='<p class="muted">Ingen anbefalt sone innen valgt utsnitt/avstand. Øk radius eller flytt kartet litt.</p>'; return; }
  const zone=zones[0], lure=zone.lure||{}, w=lure.wobbler||{};
  const big=$('fishGoal').value==='big';
  const allMode=$('fishType').value==='all';
  const zoneFish=zone.fishType||$('fishType').value;
  const zoneFishLabel=zone.fishLabel||fishLabels[zoneFish]||'';
  holder.innerHTML=`<div class="best-now-grid"><div class="best-now-score"><strong>${zone.score}</strong><span>/100</span></div><div><span class="best-now-kicker">${big&&!allMode?'🏆 STOR FISK':'🎯 BEST MATCH'} · ${escapeHtml(zoneFishLabel)}</span><h3>${escapeHtml(zone.waterName||zone.name)}</h3><p>${escapeHtml(zone.reason||'')}</p></div></div><div class="best-now-facts"><article><span>${liveActive?'Avstand fra deg':'Avstand fra base'}</span><b>${formatDistance(zone.distanceM)}</b></article><article><span>Bruk nå</span><b>${escapeHtml(lure.type||'Anbefalt agn')} · ${escapeHtml(lure.weight||'')}</b></article><article><span>Farge</span><b>${escapeHtml(lure.color||'')}</b></article>${zone.personalAdjustment?`<article><span>Mine fangstdata</span><b>+${zone.personalAdjustment} poeng</b></article>`:''}</div><div class="best-now-actions"><button type="button" id="goBest">VIS PÅ KART</button><span>Orange linje = praktisk kastretning langs vannkanten.</span></div>`;
  $('goBest')?.addEventListener('click',()=>{ focusMapOnZone(zone,16); selectZone(zone.id,{scroll:true}); });
}

function scoreColor(score) { return score >= 82 ? '#38d477' : score >= 68 ? '#b8df45' : '#f2c94c'; }
function setState(state, text) {
  $('appState').dataset.state = state;
  $('status').textContent = text;
  $('retry').hidden = state !== 'error';
}
function formatValue(value, suffix='') { return Number.isFinite(value) ? `${value}${suffix}` : '–'; }
function formatSourceTime(value) {
  if (!value) return 'ukjent tidspunkt';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'ukjent tidspunkt' : date.toLocaleString('no-NO',{timeZone:'Europe/Oslo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
}
function signed(value,digits=1,suffix='') {
  if(!Number.isFinite(value)) return '–';
  return `${value>0?'+':''}${Number(value).toFixed(digits)}${suffix}`;
}
function compass(degrees) {
  if(!Number.isFinite(degrees)) return '–';
  const dirs=['N','NØ','Ø','SØ','S','SV','V','NV'];
  return `${dirs[Math.round((((degrees%360)+360)%360)/45)%8]} · ${Math.round(degrees)}°`;
}
function renderWeather(weather) {
  if (!weather) {
    $('weatherGrid').innerHTML = '<p class="muted span-all">Værdata er ikke tilgjengelig akkurat nå.</p>';
    return;
  }
  const trend = Number.isFinite(weather.tempTrend) ? `${weather.tempTrend > 0 ? '+' : ''}${weather.tempTrend}° / 3 t` : '–';
  const pressureTrend=Number.isFinite(weather.pressureTrend)?signed(weather.pressureTrend,1,' hPa / 3 t'):'–';
  $('weatherGrid').innerHTML = [
    ['Vind', formatValue(weather.wind, ' m/s')],
    ['Retning', compass(weather.windDirection)],
    ['Skydekke', formatValue(Number.isFinite(weather.cloud)?Math.round(weather.cloud):null, '%')],
    ['Nedbør', formatValue(weather.precipitation, ' mm/t')],
    ['Temperatur', formatValue(weather.temp, '°C')],
    ['Temptrend', trend],
    ['Lufttrykk', Number.isFinite(weather.pressure)?`${Math.round(weather.pressure)} hPa`:'–'],
    ['Trykktrend', pressureTrend],
    ['Kilde', weather.source || 'MET Norway']
  ].map(([label,value]) => `<div class="weather-item"><span>${label}</span><strong>${value}</strong></div>`).join('');
}
function formatMarineTime(point) {
  if(!point?.time) return '–';
  const d=new Date(point.time);
  return Number.isNaN(d.getTime())?'–':`${d.toLocaleString('nb-NO',{timeZone:'Europe/Oslo',day:'numeric',month:'numeric',hour:'2-digit',minute:'2-digit'})}${Number.isFinite(point.level)?' · '+Math.round(point.level*100)+' cm '+(point.ref||''):''}`;
}
function marineKind(kind) {
  return {observation:'måling','estimated-observation':'lokalt beregnet fra måling',prediction:'astronomisk beregning','tidal-prediction':'astronomisk beregning',forecast:'prognose'}[kind]||'modell';
}
function marineEvidence(marine,key) {
  if(!Number.isFinite(marine?.[key]))return '';
  const meta=marine.fieldMetadata?.[key]||{};
  return `${marineKind(meta.kind)} · ${marine.fieldSources?.[key]||marine.source||'Ukjent kilde'} · ${formatSourceTime(marine.fieldTimes?.[key]||marine.observedAt)}${Number.isFinite(meta.distanceKm)?' · '+meta.distanceKm.toLocaleString('nb-NO',{maximumFractionDigits:2})+' km fra kildepunkt':''}${meta.directionFallback?' · annen kilde enn bølgehøyden':''}${meta.qualifier==='zero-without-period'?' · 0 m uten bølgeperiode i modellen, ikke en måling':''}`;
}
function renderMarine(marine,moon) {
  const card=$('marineCard');
  const freshwater=freshwaterFishTypes.has($('fishType').value);
  card.hidden=freshwater||!Object.hasOwn(fishLabels,$('fishType').value);
  if(card.hidden) return;
  if(!marine){$('marineGrid').innerHTML='<p class="muted span-all">Marine data er ikke tilgjengelig ved valgt punkt akkurat nå.</p>';$('marineCaveat').textContent='Slukvalget beregnes uten marine verdier som mangler.';return;}
  const datum=marine.seaLevelReference==='CD'?'sjøkartnull (CD)':marine.seaLevelReference==='MSL'?'middelvann (MSL)':'ukjent referanse';
  const level=key=>Number.isFinite(marine[key])?`${Math.round(marine[key]*100)} cm over ${key==='tidePrediction'?'sjøkartnull (CD)':datum}`:'–';
  const highLabel=marine.nextHigh?.kind==='tidal-prediction'?'Neste flo (astronomisk)':'Neste høyvann (prognose)';
  const lowLabel=marine.nextLow?.kind==='tidal-prediction'?'Neste fjære (astronomisk)':'Neste lavvann (prognose)';
  const tide=marine.tideState?`${marine.tideState[0].toUpperCase()+marine.tideState.slice(1)} · ${signed(marine.tideTrend3h*100,0,' cm neste 3 t')}`:'–';
  $('marineGrid').innerHTML=[
    ['Sjøtemperatur',Number.isFinite(marine.seaTemp)?`${marine.seaTemp.toFixed(1)} °C`:'–','seaTemp'],
    ['Bølger (signifikant)',Number.isFinite(marine.waveHeight)?`${marine.waveHeight.toFixed(2)} m · ${Number.isFinite(marine.wavePeriod)?marine.wavePeriod.toFixed(1)+' s':'–'}`:'–','waveHeight'],
    ['Bølger fra',compass(marine.waveDirection),'waveDirection'],
    ['Havstrøm',Number.isFinite(marine.currentVelocity)?`${(marine.currentVelocity/3.6).toFixed(2)} m/s (${marine.currentVelocity.toFixed(2)} km/t)`:'–','currentVelocity'],
    ['Strøm mot',compass(marine.currentDirection),'currentDirection'],
    ['Vannstand inkl. vær',level('seaLevel'),'seaLevel'],
    ['Astronomisk tidevann',level('tidePrediction'),'tidePrediction'],
    ['Vannstandsendring',tide,'tideTrend3h'],
    [highLabel,formatMarineTime(marine.nextHigh)+(marine.nextHigh?.source?' · '+marine.nextHigh.source:''),null],
    [lowLabel,formatMarineTime(marine.nextLow)+(marine.nextLow?.source?' · '+marine.nextLow.source:''),null],
    ['Saltholdighet',Number.isFinite(marine.salinity)?`${marine.salinity.toFixed(1)} ‰`:'–','salinity'],
    ['Måne',moon?`${moon.label} · ${moon.illuminationPct}%`:'–',null]
  ].map(([label,value,key])=>`<div class="weather-item"><span>${label}</span><strong>${escapeHtml(value)}</strong>${key?`<small>${escapeHtml(marineEvidence(marine,key))}</small>`:''}</div>`).join('');
  $('marineCaveat').textContent='Vannstand inkluderer værets bidrag. Astronomisk tidevann og flo/fjære beregnes separat. CD (sjøkartnull) og MSL (middelvann) har ulike nullnivå. Modellverdier er ikke lokale målinger eller navigasjonsdata.';
}
function waterReadingIsStale(reading) {
  return reading?.stale||Number.isFinite(reading?.validUntil)&&Date.now()>reading.validUntil;
}
function waterReadingLabel(reading,unit,digits) {
  if(!Number.isFinite(reading?.value)) return '–';
  const value=reading.value.toLocaleString('nb-NO',{maximumFractionDigits:digits});
  if(!reading.time) return `${value} ${unit}`;
  const time=new Date(reading.time);
  if(Number.isNaN(time.getTime())) return `${value} ${unit}`;
  const date=time.toLocaleString('nb-NO',{timeZone:'Europe/Oslo',dateStyle:'short',timeStyle:'short'});
  return `${value} ${unit} · ${waterReadingIsStale(reading)?'sist målt':'målt'} ${date}`;
}
function hydrologySourceHtml(data) {
  const source=escapeHtml(data.source||'NVE HydAPI');
  return /^https:\/\//.test(data.sourceUrl||'')
    ? `<a href="${escapeHtml(data.sourceUrl)}" target="_blank" rel="noopener noreferrer">${source}</a>`
    : source;
}
function renderHydrology(data) {
  latestHydrology=data||null;
  const card=$('hydrologyCard');
  const freshwater=freshwaterFishTypes.has($('fishType').value);
  card.hidden=!freshwater&&!data?.available;
  if(card.hidden) return;
  if(!data?.available){
    $('hydrologyGrid').innerHTML=`<p class="muted span-all">${escapeHtml(data?.reason||'Måledata er ikke tilgjengelige for dette området.')}</p>`;
    $('hydrologyCaveat').innerHTML=data?.sourceUrl?hydrologySourceHtml(data):escapeHtml(data?.setup||'');
    return;
  }
  $('hydrologyGrid').innerHTML=[
    ['Målestasjon',data.stationName||data.stationId||'–'],
    ['Avstand',Number.isFinite(data.distanceM)?formatDistance(data.distanceM):'–'],
    ['Vanntemperatur',waterReadingLabel(data.waterTemp,'°C',1)],
    ...(data.turbidity?[['Turbiditet (partikler i vannet)',waterReadingLabel(data.turbidity,'NTU',1)]]:[]),
    ...(data.stage?[['Vannstand',waterReadingLabel(data.stage,'m',2)]]:[]),
    ...(data.discharge?[['Vannføring',waterReadingLabel(data.discharge,'m³/s',1)]]:[])
  ].map(([label,value])=>`<div class="weather-item"><span>${label}</span><strong>${escapeHtml(value)}</strong></div>`).join('');
  $('hydrologyCaveat').innerHTML=`<b>Kilde:</b> ${hydrologySourceHtml(data)}. ${escapeHtml(data.caveat||'Bruk målestasjonen som referanse og kontroller lokalt vassdrag.')}`;
}

function nationalSeaTroutRelevant(){
  const fish=$('fishType')?.value;
  if(!showNationalSeaTrout||!['sjoorret','all'].includes(fish)) return false;
  const b=map.getBounds();return b.getEast()>=3.0&&b.getWest()<=32.0&&b.getNorth()>=57.0&&b.getSouth()<=72.5;
}
const ORIGINAL_SEATROUT_APP_ID='1523c2a68ddd446db3582aa01599aec7';
const ORIGINAL_SEATROUT_SOURCE_URL=`https://agderfk.maps.arcgis.com/apps/webappviewer/index.html?id=${ORIGINAL_SEATROUT_APP_ID}`;
const ORIGINAL_ARCGIS_PORTALS=['https://agderfk.maps.arcgis.com','https://www.arcgis.com'];
let originalSeaTroutLayerCache=null;
let originalSeaTroutLayerCacheAt=0;

function nationalSafeProperties(properties={}){
  const skip=/^(_|objectid$|shape|globalid|created_|creator|edited_|editor)/i;
  return Object.entries(properties).filter(([key,value])=>!skip.test(key)&&value!==null&&value!==''&&typeof value!=='object').slice(0,10);
}
function nationalPopupHtml(feature){
  const p=feature?.properties||{}, rows=nationalSafeProperties(p).map(([key,value])=>`<tr><td>${escapeHtml(String(key).replace(/_/g,' '))}</td><td>${escapeHtml(String(value))}</td></tr>`).join('');
  const label=p._fisteLayerTitle||'Sjøørretregistrering';
  const source=p._fisteSource||'Sjøørretbekker – ArcGIS originalkart';
  const sourceUrl=p._fisteSourceUrl||ORIGINAL_SEATROUT_SOURCE_URL;
  return `<div class="national-stream-popup"><b>${escapeHtml(label)}</b>${rows?`<table>${rows}</table>`:''}<small>Kilde: ${escapeHtml(source)}.</small><br><a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener">Åpne kilden</a></div>`;
}
function nationalMarkerForFeature(feature,latlng){
  const category=feature?.properties?._fisteCategory||'observation';
  const symbols={outlet:'↘','barrier-human':'×','barrier-natural':'▲','barrier-other':'◆',observation:'•','fish-presence':'➜'};
  const fish=category==='fish-presence';
  return L.marker(latlng,{icon:L.divIcon({className:'',html:`<span class="national-marker national-marker-${category}">${fish?'🐟':(symbols[category]||'•')}</span>`,iconSize:fish?[26,20]:[20,20],iconAnchor:fish?[13,10]:[10,10]})});
}
function renderNationalSeaTroutFeatures(data){
  nationalSeaTroutLayer.clearLayers();nationalSeaTroutFeatures=Array.isArray(data?.features)?data.features:[];
  if(!nationalSeaTroutRelevant()||!nationalSeaTroutFeatures.length)return;
  L.geoJSON({type:'FeatureCollection',features:nationalSeaTroutFeatures},{
    style(feature){const c=feature?.properties?._fisteCategory;return c==='stream'?{color:'#22c9d6',weight:3,opacity:.9}:{color:'#79d9ea',weight:2,opacity:.75,fillOpacity:.12};},
    pointToLayer:nationalMarkerForFeature,
    onEachFeature(feature,layer){layer.bindPopup(nationalPopupHtml(feature),{maxWidth:390,className:'source-leaflet-popup'});}
  }).addTo(nationalSeaTroutLayer);
}
function originalNormalize(value=''){
  return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[øØ]/g,'o').replace(/[åÅ]/g,'a').replace(/[æÆ]/g,'ae').toLowerCase();
}
function originalCollectItemIds(value,out=new Set()){
  if(typeof value==='string'){if(/^[0-9a-f]{32}$/i.test(value.trim()))out.add(value.trim());return out;}
  if(Array.isArray(value)){for(const item of value)originalCollectItemIds(item,out);return out;}
  if(value&&typeof value==='object')for(const item of Object.values(value))originalCollectItemIds(item,out);
  return out;
}
function originalFlattenLayers(layers=[],parentTitle=''){
  const out=[];
  for(const layer of Array.isArray(layers)?layers:[]){
    if(!layer||typeof layer!=='object')continue;
    const title=[parentTitle,layer.title||layer.name||''].filter(Boolean).join(' / ');
    if(layer.url||layer.itemId)out.push({title,url:layer.url||null,itemId:layer.itemId||null,layerId:Number.isInteger(layer.layerId)?layer.layerId:null});
    if(Array.isArray(layer.layers))out.push(...originalFlattenLayers(layer.layers,title));
    if(Array.isArray(layer.featureCollection?.layers))out.push(...originalFlattenLayers(layer.featureCollection.layers,title));
  }
  return out;
}
async function originalFetchItem(itemId,{data=false,signal}={}){
  let lastError=null;
  for(const portal of ORIGINAL_ARCGIS_PORTALS){
    try{
      const suffix=data?'/data':'';
      const response=await fetch(`${portal}/sharing/rest/content/items/${encodeURIComponent(itemId)}${suffix}?f=json`,{cache:'no-store',signal});
      if(!response.ok)throw new Error(`ArcGIS ${response.status}`);
      const json=await response.json();
      if(json?.error)throw new Error(json.error.message||'ArcGIS item-feil');
      if(json&&Object.keys(json).length)return json;
    }catch(error){if(error?.name==='AbortError')throw error;lastError=error;}
  }
  throw lastError||new Error('ArcGIS-item kunne ikke hentes');
}
async function originalMapLimit(items,limit,worker){
  const results=new Array(items.length);let next=0;
  const runners=Array.from({length:Math.min(limit,items.length)},async()=>{while(true){const i=next++;if(i>=items.length)return;try{results[i]=await worker(items[i],i);}catch(error){results[i]={__error:error};}}});
  await Promise.all(runners);return results;
}
async function originalExpandDescriptor(descriptor,signal){
  let url=String(descriptor?.url||'').replace(/\/$/,'');
  let title=descriptor?.title||'';
  if(!url&&descriptor?.itemId){
    try{const meta=await originalFetchItem(descriptor.itemId,{signal});url=String(meta?.url||'').replace(/\/$/,'');title=[title,meta?.title].filter(Boolean).join(' / ');}catch{}
  }
  if(!url)return [];
  if(Number.isInteger(descriptor.layerId)&&!/\/(?:FeatureServer|MapServer)\/\d+$/i.test(url))url+=`/${descriptor.layerId}`;
  if(/\/(?:FeatureServer|MapServer)\/\d+$/i.test(url))return [{url,title}];
  if(/\/(?:FeatureServer|MapServer)$/i.test(url)){
    try{
      const response=await fetch(`${url}?f=json`,{cache:'no-store',signal});if(!response.ok)return[];
      const meta=await response.json();
      return (meta?.layers||[]).map(layer=>({url:`${url}/${layer.id}`,title:[title,layer.name].filter(Boolean).join(' / ')}));
    }catch(error){if(error?.name==='AbortError')throw error;return[];}
  }
  return [];
}
async function resolveOriginalSeaTroutLayers(signal){
  if(originalSeaTroutLayerCache&&Date.now()-originalSeaTroutLayerCacheAt<6*60*60*1000)return originalSeaTroutLayerCache;
  const appData=await originalFetchItem(ORIGINAL_SEATROUT_APP_ID,{data:true,signal});
  const descriptors=[];
  if(Array.isArray(appData?.operationalLayers))descriptors.push(...originalFlattenLayers(appData.operationalLayers));
  const directIds=[appData?.map?.itemId,appData?.webmap,appData?.webMapId,appData?.map?.webmap].filter(id=>/^[0-9a-f]{32}$/i.test(String(id||'')));
  const ids=[...new Set([...directIds,...originalCollectItemIds(appData)])].filter(id=>id!==ORIGINAL_SEATROUT_APP_ID).slice(0,100);
  const metas=await originalMapLimit(ids,10,async id=>({id,meta:await originalFetchItem(id,{signal})}));
  const webMapIds=[];
  for(const entry of metas){
    if(!entry||entry.__error)continue;
    const {id,meta}=entry;
    const type=String(meta?.type||'').toLowerCase();
    if(type.includes('web map'))webMapIds.push(id);
    if(meta?.url&&/(FeatureServer|MapServer)/i.test(String(meta.url)))descriptors.push({title:meta.title||'',url:meta.url,itemId:id});
  }
  const webMaps=await originalMapLimit(webMapIds.slice(0,24),8,async id=>originalFetchItem(id,{data:true,signal}));
  for(const data of webMaps)if(data&&!data.__error&&Array.isArray(data.operationalLayers))descriptors.push(...originalFlattenLayers(data.operationalLayers));
  const expanded=await originalMapLimit(descriptors.slice(0,180),10,descriptor=>originalExpandDescriptor(descriptor,signal));
  const unique=[],seen=new Set();
  for(const group of expanded)for(const layer of Array.isArray(group)?group:[]){
    if(!layer?.url||seen.has(layer.url))continue;seen.add(layer.url);unique.push(layer);
  }
  if(!unique.length)throw new Error('Fant ingen kartlag bak originalportalen');
  originalSeaTroutLayerCache=unique.slice(0,120);originalSeaTroutLayerCacheAt=Date.now();
  return originalSeaTroutLayerCache;
}
function originalCategory(title,attributes={},geometry=null){
  const text=originalNormalize([title,...Object.keys(attributes),...Object.values(attributes).filter(v=>typeof v==='string'||typeof v==='number')].join(' '));
  if(/menneske.*hinder|kulvert|stikkrenne|ror.*hinder|dam.*hinder/.test(text))return'barrier-human';
  if(/naturlig.*hinder|foss.*hinder/.test(text))return'barrier-natural';
  if(/vandringshinder|hinder|sperre/.test(text))return'barrier-other';
  if(/bekke?utlop|utlop|munning/.test(text))return'outlet';
  const type=geometry?.type||'';
  if(type.includes('Line')||type.includes('Polygon'))return'stream';
  if(/fisk|orret|sjoorret|sjoaure|laks|yngel|bekk|vassdrag|anadrom/.test(text))return'fish-presence';
  return type==='Point'||type==='MultiPoint'?'fish-presence':'observation';
}
function originalArcgisGeometry(geometry){
  if(!geometry||typeof geometry!=='object')return null;
  if(Number.isFinite(geometry.x)&&Number.isFinite(geometry.y))return{type:'Point',coordinates:[geometry.x,geometry.y]};
  if(Array.isArray(geometry.points)&&geometry.points.length)return{type:'MultiPoint',coordinates:geometry.points};
  if(Array.isArray(geometry.paths)&&geometry.paths.length)return geometry.paths.length===1?{type:'LineString',coordinates:geometry.paths[0]}:{type:'MultiLineString',coordinates:geometry.paths};
  if(Array.isArray(geometry.rings)&&geometry.rings.length)return{type:'Polygon',coordinates:geometry.rings};
  return null;
}
async function queryOriginalSeaTroutLayer(layer,bounds,signal){
  const params=new URLSearchParams({
    f:'json',where:'1=1',outFields:'*',returnGeometry:'true',outSR:'4326',
    geometry:`${bounds.getWest()},${bounds.getSouth()},${bounds.getEast()},${bounds.getNorth()}`,
    geometryType:'esriGeometryEnvelope',inSR:'4326',spatialRel:'esriSpatialRelIntersects',
    resultRecordCount:'2000',geometryPrecision:'6',returnZ:'false',returnM:'false'
  });
  const response=await fetch(`${layer.url}/query?${params}`,{cache:'no-store',signal});
  if(!response.ok)throw new Error(`Lag ${response.status}`);
  const json=await response.json();if(json?.error)throw new Error(json.error.message||'Lagfeil');
  const features=(json?.features||[]).map((item,index)=>{
    const geometry=originalArcgisGeometry(item.geometry);if(!geometry)return null;
    const attributes=item.attributes||{};
    const category=originalCategory(layer.title,attributes,geometry);
    return{type:'Feature',id:`original-${index}-${Math.random().toString(36).slice(2,8)}`,geometry,properties:{...attributes,_fisteCategory:category,_fisteLayerTitle:layer.title||'Registrering av sjøørretbekker',_fisteSource:'Sjøørretbekker – ArcGIS originalkart',_fisteSourceUrl:ORIGINAL_SEATROUT_SOURCE_URL,_fisteOriginalPortal:true}};
  }).filter(Boolean);
  return{title:layer.title||'Originalportal',features,count:features.length};
}
async function loadOriginalSeaTroutPortal(bounds,signal){
  const layers=await resolveOriginalSeaTroutLayers(signal);
  const queried=await originalMapLimit(layers,8,layer=>queryOriginalSeaTroutLayer(layer,bounds,signal));
  const ok=queried.filter(x=>x&&!x.__error);
  const features=ok.flatMap(x=>x.features).slice(0,5000);
  return{available:true,source:'Sjøørretbekker – ArcGIS originalkart',features,count:features.length,layers:ok.filter(x=>x.count).map(x=>({title:x.title,category:'portal',count:x.count}))};
}
function nationalFeatureKey(feature){
  const g=feature?.geometry;if(!g)return'';
  if(g.type==='Point')return`p:${Number(g.coordinates?.[0]).toFixed(5)}:${Number(g.coordinates?.[1]).toFixed(5)}`;
  if(g.type==='MultiPoint')return`mp:${JSON.stringify(g.coordinates?.slice(0,3)||[])}`;
  const coords=g.type==='LineString'?g.coordinates:g.type==='MultiLineString'?g.coordinates?.[0]:g.type==='Polygon'?g.coordinates?.[0]:[];
  const first=coords?.[0],last=coords?.[coords.length-1];
  return`${g.type}:${JSON.stringify(first||[])}:${JSON.stringify(last||[])}:${coords?.length||0}`;
}
function mergeNationalSeaTroutData(primary={},portal={}){
  const features=[],seen=new Set();
  for(const feature of [...(portal.features||[]),...(primary.features||[])]){
    const key=nationalFeatureKey(feature)||`id:${feature?.id||Math.random()}`;
    if(seen.has(key))continue;seen.add(key);features.push(feature);
  }
  return{...primary,features,count:features.length,portalCount:Number(portal.count)||0,featuresFromPortal:Number(portal.count)||0,layers:[...(portal.layers||[]),...(primary.layers||[])]};
}
async function loadNationalSeaTrout({force=false}={}){
  const status=$('nationalSeaTroutStatus');
  if(!nationalSeaTroutRelevant()){nationalSeaTroutController?.abort();nationalSeaTroutController=null;nationalSeaTroutLayer.clearLayers();nationalSeaTroutFeatures=[];if(status)status.hidden=true;return;}
  if(map.getZoom()<9){nationalSeaTroutLayer.clearLayers();if(status){status.hidden=false;status.innerHTML='<strong>Sjøørretbekker:</strong> zoom nærmere for detaljer.';}return;}
  const b=map.getBounds(),key=[b.getWest(),b.getSouth(),b.getEast(),b.getNorth()].map(v=>v.toFixed(3)).join(',')+':'+map.getZoom();
  if(!force&&key===nationalSeaTroutKey&&nationalSeaTroutFeatures.length)return;
  nationalSeaTroutController?.abort();nationalSeaTroutController=new AbortController();
  const signal=nationalSeaTroutController.signal;
  if(status){status.hidden=false;status.innerHTML='<strong>Sjøørretbekker:</strong> henter data fra ArcGIS-kartet …';}
  try{
    const response=await fetch(`/api/national-seatrout?bbox=${encodeURIComponent([b.getWest(),b.getSouth(),b.getEast(),b.getNorth()].join(','))}&zoom=${map.getZoom()}`,{cache:'no-store',signal});
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||'ArcGIS-kartet svarte ikke');
    nationalSeaTroutKey=key;
    renderNationalSeaTroutFeatures(data);
    const counts=(data.layers||[]).filter(layer=>Number(layer.count)>0).slice(0,6).map(layer=>`${layer.count} ${escapeHtml(layer.title||layer.category||'objekter')}`);
    if(status){status.hidden=false;status.innerHTML=`<strong>Sjøørretbekker:</strong> ${data.count||0} objekter i utsnittet${counts.length?' · '+counts.join(' · '):''}.`;}
    const selected=latestZones.find(zone=>zone.id===selectedZoneId);if(selected)renderSelectedZone(selected);
  }catch(error){
    if(error?.name==='AbortError')return;
    nationalSeaTroutLayer.clearLayers();nationalSeaTroutFeatures=[];
    if(status){status.hidden=false;status.innerHTML='<strong>Sjøørretbekker:</strong> klarte ikke hente ArcGIS-kartet akkurat nå.';}
  }
}

function geometryDistanceMetersToZone(geometry,zone){
  if(!geometry||!zone?.marker)return Infinity;const target={lat:zone.marker.lat,lon:zone.marker.lon};
  const pointDist=coord=>Array.isArray(coord)&&coord.length>=2?distanceKm(target,{lat:Number(coord[1]),lon:Number(coord[0])})*1000:Infinity;
  if(geometry.type==='Point')return pointDist(geometry.coordinates);
  const coords=geometry.type==='LineString'?geometry.coordinates:geometry.type==='MultiLineString'?geometry.coordinates.flat():geometry.type==='Polygon'?geometry.coordinates.flat():geometry.type==='MultiPoint'?geometry.coordinates:[];
  return coords.reduce((best,coord)=>Math.min(best,pointDist(coord)),Infinity);
}
function nearestNationalSeaTroutContext(zone){
  if(!['sjoorret','all'].includes($('fishType')?.value)||!nationalSeaTroutFeatures.length)return null;
  let best=null;
  for(const feature of nationalSeaTroutFeatures){const category=feature?.properties?._fisteCategory;if(!['stream','outlet','barrier-human','barrier-natural','barrier-other'].includes(category))continue;const distanceM=geometryDistanceMetersToZone(feature.geometry,zone);if(!best||distanceM<best.distanceM)best={distanceM,category,title:feature.properties?._fisteLayerTitle||'Sjøørretbekk'};}
  return best&&best.distanceM<=1500?best:null;
}
function nationalContextHtml(zone){
  const ctx=nearestNationalSeaTroutContext(zone);if(!ctx)return '';
  const label={'stream':'kartlagt sjøørretbekk','outlet':'kartlagt bekkeutløp','barrier-human':'menneskeskapt vandringshinder','barrier-natural':'naturlig vandringshinder','barrier-other':'vandringshinder'}[ctx.category]||'sjøørretdata';
  return `<details class="zone-detail national-context"><summary><span>🐟 Sjøørretbekk-data</span><small>${Math.round(ctx.distanceM)} m</small></summary><p>Nærmeste ${escapeHtml(label)} ligger ca. <b>${Math.round(ctx.distanceM)} m</b> fra punktet. Dette brukes som biologisk kontekst, ikke som automatisk fisketips.</p><p><strong>Viktig:</strong> gytebekker og utløp kan ha særskilte fredningsregler. Kontroller «Fredningsgrenser» og lokale regler før fiske.</p></details>`;
}

function renderConditionVectors() {
  conditionLayer.clearLayers();
  if(!showConditionVectors||freshwaterFishTypes.has($('fishType').value)) return;
  const center=map.getCenter();
  const windHeading=Number.isFinite(latestWeather?.windDirection)?(latestWeather.windDirection+180)%360:null;
  const currentHeading=Number.isFinite(latestMarine?.currentDirection)?latestMarine.currentDirection:null;
  const make=(kind,label,heading,value,offset)=>{
    if(!Number.isFinite(heading)) return;
    const icon=L.divIcon({className:`condition-vector ${kind}`,html:`<div><span style="transform:rotate(${heading}deg)">▲</span><b>${escapeHtml(label)}</b><small>${escapeHtml(value)}</small></div>`,iconSize:[106,52],iconAnchor:[53,26]});
    L.marker([center.lat+offset,center.lng],{icon,interactive:false}).addTo(conditionLayer);
  };
  const span=Math.max(.001,map.getBounds().getNorth()-map.getBounds().getSouth());
  make('wind','Vind',windHeading,Number.isFinite(latestWeather?.wind)?`${latestWeather.wind} m/s`:'',span*.07);
  make('current','Strøm',currentHeading,Number.isFinite(latestMarine?.currentVelocity)?`${latestMarine.currentVelocity.toFixed(2)} km/t`:'',-span*.07);
}
async function loadBoatRamps() {
  boatRampLayer.clearLayers();
  if(!showBoatRamps) return;
  const bounds=map.getBounds();
  const bbox=[bounds.getWest(),bounds.getSouth(),bounds.getEast(),bounds.getNorth()].join(',');
  try{
    const response=await fetch(`/api/ramps?bbox=${encodeURIComponent(bbox)}&zoom=${map.getZoom()}`,{cache:'no-store'});
    const data=await response.json();if(!response.ok)throw new Error(data.error||'Båtrampedata feilet');
    for(const ramp of data.ramps||[]){
      const access=ramp.access?`<br>Adgang: ${escapeHtml(ramp.access)}`:'';
      const fee=ramp.fee?` · avgift: ${escapeHtml(ramp.fee)}`:'';
      L.circleMarker([ramp.lat,ramp.lon],{radius:7,color:'#051d27',weight:2,fillColor:'#72d7ff',fillOpacity:1}).bindTooltip(ramp.name||'Båtrampe',{sticky:true}).bindPopup(`<b>${escapeHtml(ramp.name||'Båtrampe / slip')}</b>${access}${fee}<br><small>Kilde: OpenStreetMap – kontroller adgang og lokale forhold før bruk.</small>`).addTo(boatRampLayer);
    }
    clearWarning('ramps');
    if(!(data.ramps||[]).length){$('boatRampToggle').title='Ingen OSM-registrerte båtramper i dette utsnittet.';}else $('boatRampToggle').title='';
  }catch(error){clearWarning('ramps');if(showBoatRamps)$('boatRampToggle').title='Båtramper kunne ikke hentes akkurat nå.';}
}
function escapeHtml(value) {
  return String(value??'').replace(/[&<>'"]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[char]));
}
function formatClock(value) {
  const date=new Date(value);
  return Number.isNaN(date.getTime())?'–':date.toLocaleTimeString('no-NO',{hour:'2-digit',minute:'2-digit'});
}
function renderBestTimes(advice={}) {
  if(!advice.available||!Array.isArray(advice.windows)||!advice.windows.length) {
    $('bestTimes').innerHTML=`<p class="muted">${escapeHtml(advice.message||'Dagens tidsprognose er ikke tilgjengelig akkurat nå.')}</p><small class="best-times-source">${escapeHtml(advice.source||'MET Norway')}</small>`;
    return;
  }
  const calculated=advice.generatedAt?` · beregnet ${formatSourceTime(advice.generatedAt)}`:'';
  $('bestTimes').innerHTML=`<div class="time-windows">${advice.windows.map((window,index)=>`<article class="time-window" data-rank="${index+1}"><div><span>${index===0?'Beste vindu':`Alternativ ${index+1}`}</span><b>${formatClock(window.start)}–${formatClock(window.end)}</b></div><strong>${escapeHtml(window.label)} · ${Number(window.score)||0}/100</strong><small>${escapeHtml(window.reason)}</small></article>`).join('')}</div><p class="best-times-disclaimer">${escapeHtml(advice.disclaimer||'Veiledende anbefaling – ingen garanti for fangst.')}</p><small class="best-times-source">Kilde: ${escapeHtml(advice.source||'MET Norway')}${calculated}</small>`;
}
function localDateTimeValue(date=new Date()) {
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
}
function readCatchEntries() {
  try {
    const parsed=JSON.parse(localStorage.getItem(catchStorageKey)||'[]');
    return Array.isArray(parsed)?parsed.filter(entry=>entry&&typeof entry==='object').slice(0,200):[];
  } catch {
    $('catchStatus').textContent='Kunne ikke lese den lokale fangstloggen. Nye poster kan fortsatt lagres.';
    return [];
  }
}
function writeCatchEntries(entries) {
  try { localStorage.setItem(catchStorageKey,JSON.stringify(entries.slice(0,200))); return true; }
  catch { $('catchStatus').textContent='Kunne ikke lagre lokalt. Kontroller at nettleserlagring er tillatt.'; return false; }
}
function catchWeatherText(weather) {
  weather=weather||{};
  const parts=[];
  if(Number.isFinite(weather.wind)) parts.push(`${weather.wind} m/s`);
  if(Number.isFinite(weather.cloud)) parts.push(`${Math.round(weather.cloud)} % skydekke`);
  if(Number.isFinite(weather.precipitation)) parts.push(`${weather.precipitation} mm/t nedbør`);
  if(Number.isFinite(weather.temp)) parts.push(`${weather.temp} °C`);
  if(Number.isFinite(weather.tempTrend)) parts.push(`${weather.tempTrend>0?'+':''}${weather.tempTrend} °C / 3 t`);
  if(Number.isFinite(weather.pressure)) parts.push(`${Math.round(weather.pressure)} hPa`);
  if(Number.isFinite(weather.seaTemp)) parts.push(`${weather.seaTemp.toFixed(1)} °C sjø`);
  if(Number.isFinite(weather.waveHeight)) parts.push(`${weather.waveHeight.toFixed(2)} m bølger`);
  if(weather.tideState) parts.push(`${weather.tideState} vann`);
  return parts.join(' · ');
}
function renderFishingInsights(entries=readCatchEntries(),fish=$('fishType').value) {
  if(fish==='all') return;
  const api=globalThis.FishingInsights;
  if(!api) {
    $('speciesGuide').innerHTML='<p class="muted">Artsguiden er midlertidig utilgjengelig.</p>';
    $('catchInsights').innerHTML='<p class="muted">Fangstmønstre er midlertidig utilgjengelige.</p>';
    return;
  }
  const guide=api.getSpeciesGuide(fish);
  $('speciesGuide').innerHTML=`<div class="species-guide-head"><div><span>Valgt art</span><h3>${escapeHtml(guide.name)}</h3></div><b>${escapeHtml(guide.season)}</b></div><div class="species-guide-grid"><article><span>Hvor</span><p>${escapeHtml(guide.habitat)}</p></article><article><span>Hvordan</span><p>${escapeHtml(guide.presentation)}</p></article><article><span>Vannsøyle</span><p>${escapeHtml(guide.waterColumn)}</p></article></div><p class="species-caution"><b>Husk:</b> ${escapeHtml(guide.caution)}</p>`;
  const insight=api.buildCatchInsights(entries,fish);
  const weather=catchWeatherText(insight.caughtWeather);
  const bestTime=insight.bestTime?`${escapeHtml(insight.bestTime.label)} · ${escapeHtml(insight.bestTime.range)} · ${insight.bestTime.rate} % fangstrate`:'Trenger minst to turer i samme tidsrom';
  const topLure=insight.topLure?`${escapeHtml(insight.topLure.label)} · ${insight.topLure.count} fangst${insight.topLure.count===1?'':'er'}`:'Ikke nok registrerte fangster';
  $('catchInsights').innerHTML=`<div class="insight-heading"><div><span>Mine data for ${escapeHtml(guide.name)}</span><h3>${escapeHtml(insight.confidence)}</h3></div><small>${escapeHtml(insight.message)}</small></div><div class="insight-metrics"><article><span>Turer</span><b>${insight.sessions}</b></article><article><span>Fangster</span><b>${insight.catches}</b></article><article><span>Fangstrate</span><b>${insight.catchRate} %</b></article></div><div class="pattern-list"><p><span>Beste tidsrom</span><b>${bestTime}</b></p><p><span>Mest vellykket agn</span><b>${topLure}</b></p><p><span>Gjennomsnittsvær ved fangst</span><b>${weather?escapeHtml(weather):'Ikke nok værdata'}</b></p></div>`;
}
function renderCatchEntries(entries=readCatchEntries()) {
  renderFishingInsights(entries);
  if(!entries.length) {
    $('catchEntries').innerHTML='<div class="empty catch-empty"><b>Ingen turer registrert ennå</b><span>Registrer både fangst og turer uten fangst. Det gir et ærligere erfaringsgrunnlag.</span></div>';
    return;
  }
  $('catchEntries').innerHTML=entries.map(entry=>{
    const date=new Date(entry.time);
    const when=Number.isNaN(date.getTime())?'Ukjent tid':date.toLocaleString('no-NO',{timeZone:'Europe/Oslo',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
    const metrics=[entry.length?`${escapeHtml(entry.length)} cm`:null,entry.weight?`${escapeHtml(entry.weight)} kg`:null].filter(Boolean).join(' · ');
    const weather=catchWeatherText(entry.weather);
    return `<article class="catch-entry" data-catch-id="${escapeHtml(entry.id)}"><div class="catch-entry-head"><div><span class="catch-result ${entry.result==='fangst'?'caught':'blank'}">${entry.result==='fangst'?'Fangst':'Ingen fangst'}</span><b>${escapeHtml(fishLabels[entry.fish]||entry.fish||'Ukjent art')}</b></div><button type="button" class="delete-catch secondary" data-delete-catch="${escapeHtml(entry.id)}" aria-label="Slett loggpost">Slett</button></div><time datetime="${escapeHtml(entry.time)}">${escapeHtml(when)}</time><p><b>${escapeHtml(entry.place||'Ukjent sted')}</b>${metrics?` · ${metrics}`:''}</p>${entry.lure?`<p>Sluk/agn: ${escapeHtml(entry.lure)}</p>`:''}${weather?`<small>Registrert vær: ${escapeHtml(weather)}</small>`:''}${entry.note?`<blockquote>${escapeHtml(entry.note)}</blockquote>`:''}</article>`;
  }).join('');
}
function setCatchDefaults() {
  $('catchTime').value=localDateTimeValue();
  if($('fishType').value!=='all') $('catchFish').value=$('fishType').value;
}
function initCatchLog() {
  setCatchDefaults();
  renderCatchEntries();
  $('catchForm').addEventListener('submit',event=>{
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const center=map.getCenter();
    const rawTime=String(form.get('time')||'');
    const parsedTime=new Date(rawTime);
    if(!rawTime||Number.isNaN(parsedTime.getTime())) { $('catchStatus').textContent='Velg gyldig dato og tidspunkt.'; return; }
    const entry={
      id:globalThis.crypto?.randomUUID?.()||`catch-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      createdAt:new Date().toISOString(),result:String(form.get('result')||'ingen-fangst'),time:parsedTime.toISOString(),fish:String(form.get('fish')||$('fishType').value),
      place:String(form.get('place')||'').trim()||`Kartposisjon ${center.lat.toFixed(4)}, ${center.lng.toFixed(4)}`,
      length:String(form.get('length')||'').trim(),weight:String(form.get('weight')||'').trim(),lure:String(form.get('lure')||'').trim().slice(0,120),note:String(form.get('note')||'').trim().slice(0,500),
      mapCenter:{lat:Number(center.lat.toFixed(5)),lon:Number(center.lng.toFixed(5))},weather:latestWeather?{wind:latestWeather.wind,cloud:latestWeather.cloud,precipitation:latestWeather.precipitation,temp:latestWeather.temp,tempTrend:latestWeather.tempTrend,pressure:latestWeather.pressure,pressureTrend:latestWeather.pressureTrend,seaTemp:latestMarine?.seaTemp??null,waveHeight:latestMarine?.waveHeight??null,currentVelocity:latestMarine?.currentVelocity??null,tideState:latestMarine?.tideState??null,tideTrend3h:latestMarine?.tideTrend3h??null,moonPhase:latestMoon?.label??null,observedAt:latestWeather.observedAt}:null
    };
    const entries=[entry,...readCatchEntries()];
    if(!writeCatchEntries(entries)) return;
    event.currentTarget.reset(); setCatchDefaults(); renderCatchEntries(entries);
    $('catchStatus').textContent='Loggpost lagret lokalt på denne enheten.';
  });
  $('catchEntries').addEventListener('click',event=>{
    const button=event.target.closest?.('[data-delete-catch]'); if(!button) return;
    if(!confirm('Slette denne loggposten?')) return;
    const entries=readCatchEntries().filter(entry=>entry.id!==button.dataset.deleteCatch);
    if(writeCatchEntries(entries)){renderCatchEntries(entries);$('catchStatus').textContent='Loggpost slettet.';}
  });
}
function breakdownHtml(breakdown={}) {
  return Object.entries(breakdown).map(([key,value]) => `<span class="factor">${labels[key] || key}: <b>${Number(value)>0?'+':''}${value}</b></span>`).join('');
}
function strongestFactorsHtml(breakdown={}) {
  return Object.entries(breakdown).sort((a,b)=>Math.abs(b[1])-Math.abs(a[1])).slice(0,3).map(([key,value])=>`<span>${labels[key]||key} <b>${Number(value)>0?'+':''}${value}</b></span>`).join('');
}
function dataQualityHtml(quality={}) {
  const level=quality.level || 'Begrenset';
  const weather=quality.weather || {}, depth=quality.depth || {}, coast=quality.coast || {};
  const inlandDepth=String(depth.source || '').toLowerCase().includes('innland');
  const depthText=depth.available ? `${depth.source || 'EMODnet'} · estimert · ca. ${depth.resolutionM || 125} m oppløsning` : inlandDepth ? 'Innlandsdybde er ikke tilgjengelig – vurder lokalt dybdekart og synlige grunner' : 'Dybde mangler – slukvalget er et konservativt startvalg';
  return `<div class="data-quality" data-level="${level.toLowerCase()}"><div><span>Datagrunnlag</span><b>${level}</b></div><small>${quality.summary || 'Kildestatus ukjent'}</small><details><summary>Kilder og usikkerhet</summary><ul><li><b>${weather.kind || 'Værmodell'}:</b> ${weather.source || 'MET Norway'} · ${formatSourceTime(weather.updatedAt)}</li><li><b>${coast.kind || 'Beregnet analyse'}:</b> ${coast.source || 'OSM-vannmaske og kystgeometri'}</li><li><b>Dybde:</b> ${depthText}</li></ul></details></div>`;
}
function renderSources(weather,stats={},observations={},selected=null) {
  const freshwater=stats.waterType==='freshwater',marine=selected?.conditions?.marine||latestMarine;
  const point=selected?.marker||observations?.point;
  const location=point&&Number.isFinite(point.lat)&&Number.isFinite(point.lon)?`${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}`:'Ukjent posisjon';
  const rows=[['Vindmåling','wind',' m/s'],['Lufttemperatur','airTemp',' °C'],['Solstråling','solar',' W/m²'],...(!freshwater?[['Bølgemåling','wave',' m'],['Sjøtemperatur ved stasjon','waterTemp',' °C'],['Vannstand ved stasjon','waterLevel',' m over middelvann (MSL)']]:[])];
  const regional=rows.map(([label,key,unit])=>{
    const o=observations?.[key];
    return escapeHtml(o&&Number.isFinite(o.value)?`${label}: ${o.value}${unit} · ${o.name} (${o.source}) · ${o.distanceKm} km · ${o.aggregation==='hourly_mean'?'timesmiddel til ':''}${formatSourceTime(o.time)}`:`${label}: ${observations?.status?.[key]||'ingen fersk måling tilgjengelig'}`);
  }).join('<br>');
  const fields=!freshwater&&marine?[['Sjøtemperatur','seaTemp'],['Bølger','waveHeight'],['Strøm','currentVelocity'],['Vannstand','seaLevel']].map(([label,key])=>`<br><b>${label}:</b> ${escapeHtml(marineEvidence(marine,key)||'Ingen gyldig verdi ved punktet')}`).join(''):'';
  $('analysisSources').innerHTML=`<b>${selected?'Datagrunnlag for valgt sone':'Datagrunnlag for søkeområdet'}:</b> ${escapeHtml(location)}<br><b>Analyse:</b> ${escapeHtml(formatSourceTime(selected?.conditions?.analysisAt||stats.generatedAt))}<br><b>Vind:</b> ${escapeHtml(weather?.windSource||weather?.source||'Ingen gyldig kilde')} · ${escapeHtml(formatSourceTime(weather?.windTime||weather?.observedAt))}${fields}<br><b>Dybde:</b> ${freshwater?'NVE dybdekart der oppmålte data finnes':stats.marineWholeArea?`Kartverket · ${Number.isFinite(stats.marineSamples)?stats.marineSamples:'–'} dybde-/landprøver · ca. ${Number.isFinite(stats.marineSamplingM)?stats.marineSamplingM:'–'} m prøveavstand (ikke kildeoppløsning)`:'EMODnet-dybde / lokal kystgeometri'}<br><b>Fiskemåte:</b> ${stats.fishingMode==='shore'?'Land · kast opptil 60 m fra kartlagt strandlinje':'Båt · valgt søkeradius'}${stats.shoreSource?'<br>Strandlinje: '+escapeHtml(stats.shoreSource):''}<details class="regional-source-details"><summary>Målestasjoner og tilleggskilder</summary><p>${regional}<br>Frost: ${escapeHtml(observations?.status?.frost||'status ukjent')}</p><p>Stasjonsmålinger gjelder målestedet. Manglende stasjonsmåling betyr ikke at prognosen over mangler. Solstråling gjelder overflaten; lys og sikt under vann er ikke målt.</p></details>`;
}

function freshwaterDepthFocus(){
  const b=map.getBounds(),c=map.getCenter(),base=currentAnalysisBase();
  const focus=base&&base.lat>=b.getSouth()&&base.lat<=b.getNorth()&&base.lon>=b.getWest()&&base.lon<=b.getEast()?base:{lat:c.lat,lon:c.lng};
  return focus;
}
function freshwaterDepthBoundsKey(){
  const b=map.getBounds(),z=Math.max(7,Math.min(18,Math.round(map.getZoom()))),f=freshwaterDepthFocus();
  const vals=[b.getWest(),b.getSouth(),b.getEast(),b.getNorth()].map(v=>Number(v).toFixed(4));
  return `${vals.join(',')}@${z}:${f.lat.toFixed(5)},${f.lon.toFixed(5)}`;
}
function clearFreshwaterDepthOverlay(){
  freshwaterDepthController?.abort();freshwaterDepthGridController?.abort();freshwaterDepthController=null;freshwaterDepthGridController=null;freshwaterDepthKey='';freshwaterDepthInfo=null;freshwaterDepthGrid=null;freshwaterDepthLayer.clearLayers();
  if(map.hasLayer(freshwaterDepthLayer))map.removeLayer(freshwaterDepthLayer);
  clearWarning('nve-map');
}
function nveDepthBandColor(depth,maxDepth=30){
  if(!Number.isFinite(depth))return [0,0,0,0];
  const d=Math.max(0,depth),cap=Math.max(5,maxDepth||30);
  if(d<=2)return [191,244,250,190];
  if(d<=5)return [118,223,241,198];
  if(d<=10)return [53,181,225,204];
  if(d<=20)return [24,118,191,210];
  if(d<=40)return [13,76,145,214];
  return [5,44,99,218];
}
function sampleDepthGrid(grid,x,y){
  const gx=x*(grid.width-1),gy=y*(grid.height-1),x0=Math.floor(gx),x1=Math.min(grid.width-1,x0+1),y0=Math.floor(gy),y1=Math.min(grid.height-1,y0+1),tx=gx-x0,ty=gy-y0;
  const cells=[[x0,y0,(1-tx)*(1-ty)],[x1,y0,tx*(1-ty)],[x0,y1,(1-tx)*ty],[x1,y1,tx*ty]];let sum=0,w=0;
  for(const [cx,cy,cw] of cells){const d=grid.depths?.[cy]?.[cx];if(Number.isFinite(d)){sum+=d*cw;w+=cw;}}
  return w>.35?sum/w:null;
}
function renderFreshwaterDepthRaster(grid){
  if(!grid?.depths||!Number.isFinite(grid.width)||!Number.isFinite(grid.height))return;
  const aspect=Math.max(.35,Math.min(2.8,(grid.east-grid.west)/Math.max(.000001,grid.north-grid.south)));
  const height=360,width=Math.max(180,Math.min(720,Math.round(height*aspect)));
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const ctx=canvas.getContext('2d'),img=ctx.createImageData(width,height),data=img.data;
  for(let py=0;py<height;py++)for(let px=0;px<width;px++){
    const d=sampleDepthGrid(grid,px/Math.max(1,width-1),py/Math.max(1,height-1));const c=nveDepthBandColor(d,grid.maxDepth);const i=(py*width+px)*4;data[i]=c[0];data[i+1]=c[1];data[i+2]=c[2];data[i+3]=c[3];
  }
  ctx.putImageData(img,0,0);
  const overlay=L.imageOverlay(canvas.toDataURL('image/png'),[[grid.south,grid.west],[grid.north,grid.east]],{opacity:.78,interactive:false,className:'freshwater-depth-raster'}).addTo(freshwaterDepthLayer);
  try{overlay.bringToBack();}catch{}
  return overlay;
}
function lineCoords(feature){const g=feature?.geometry||{};return g.type==='LineString'?[g.coordinates]:g.type==='MultiLineString'?(g.coordinates||[]):[];}
function lineVertexCount(feature){return lineCoords(feature).reduce((n,line)=>n+(line?.length||0),0);}
function lineMidpoint(feature){const lines=lineCoords(feature).filter(line=>Array.isArray(line)&&line.length);if(!lines.length)return null;const line=lines.slice().sort((a,b)=>b.length-a.length)[0],p=line[Math.floor(line.length/2)];return Array.isArray(p)&&p.length>=2?{lon:Number(p[0]),lat:Number(p[1])}:null;}
function addNveDepthLabels(features=[],maxDepth=null){
  const byDepth=new Map();
  for(const f of features){const d=Number(f?.properties?.dybde_m);if(!Number.isFinite(d)||d<=0)continue;const key=Number(d.toFixed(1));const old=byDepth.get(key);if(!old||lineVertexCount(f)>lineVertexCount(old))byDepth.set(key,f);}
  let depths=[...byDepth.keys()].sort((a,b)=>a-b);const cap=Number(maxDepth)||Math.max(0,...depths);
  const major=d=>cap<=8?d>=1:cap<=20?(Math.abs(d%2)<.15||Math.abs(d%5)<.15):(Math.abs(d%5)<.15||d>=20&&Math.abs(d%10)<.15);
  depths=depths.filter(major).slice(0,12);
  for(const d of depths){const p=lineMidpoint(byDepth.get(d));if(!p||!Number.isFinite(p.lat)||!Number.isFinite(p.lon))continue;const label=L.marker([p.lat,p.lon],{interactive:false,keyboard:false,icon:L.divIcon({className:'nve-depth-label',html:`<span>${String(d).replace('.',',')} m</span>`,iconSize:[44,18],iconAnchor:[22,9]})});label.addTo(freshwaterDepthLayer);}
}
function addNveDepthFeature(feature){
  const depth=Number(feature?.properties?.dybde_m),kind=feature?.properties?.fisteKind||'';
  if(kind==='point'||feature?.geometry?.type==='Point'){
    const c=feature.geometry?.coordinates;if(!Array.isArray(c)||c.length<2)return;
    const marker=L.circleMarker([Number(c[1]),Number(c[0])],{radius:2.8,color:'#e8fcff',weight:1,fillColor:'#0d7fb9',fillOpacity:.9,interactive:true});
    if(Number.isFinite(depth))marker.bindTooltip(`${depth.toFixed(depth%1?1:0)} m`,{direction:'top'});marker.addTo(freshwaterDepthLayer);return;
  }
  const color=Number.isFinite(depth)?(depth<=2?'#d8fbff':depth<=5?'#81e2ef':depth<=10?'#35b9df':depth<=20?'#1776bc':'#093d82'):'#159fe0';
  const major=Number.isFinite(depth)&&(Math.abs(depth%5)<.01||depth>=20&&Math.abs(depth%10)<.01);
  const line=L.geoJSON(feature,{style:{color,weight:major?2.5:1.45,opacity:.96,interactive:true}});
  if(Number.isFinite(depth))line.bindTooltip(`${depth.toFixed(depth%1?1:0)} m`,{sticky:true,direction:'top'});line.addTo(freshwaterDepthLayer);
}
async function fetchFreshwaterDepthGridForMap(bbox,zoom,signal,focus=null){
  // NVE interpolation is local on the server after contours are fetched, so standard grid quality is affordable even on phone.
  const quality='standard',focusQuery=focus&&Number.isFinite(focus.lat)&&Number.isFinite(focus.lon)?`&focusLat=${focus.lat.toFixed(6)}&focusLon=${focus.lon.toFixed(6)}`:'';
  const response=await fetch(`/api/bathymetry-grid?bbox=${encodeURIComponent(bbox)}&zoom=${zoom}&quality=${quality}&water=freshwater${focusQuery}`,{headers:{Accept:'application/json'},signal,cache:'no-store'});
  if(!response.ok)return null;const grid=await response.json().catch(()=>null);return grid?.depths?grid:null;
}
async function loadFreshwaterDepthOverlay({force=false}={}){
  const freshwater=freshwaterFishTypes.has($('fishType')?.value),style=$('mapStyle')?.value;
  if(!freshwater||style!=='fishing'){clearFreshwaterDepthOverlay();return null;}
  if(!map.hasLayer(freshwaterDepthLayer))freshwaterDepthLayer.addTo(map);
  const key=freshwaterDepthBoundsKey();if(!force&&key===freshwaterDepthKey&&freshwaterDepthInfo)return freshwaterDepthInfo;
  freshwaterDepthKey=key;freshwaterDepthController?.abort();freshwaterDepthGridController?.abort();freshwaterDepthController=new AbortController();freshwaterDepthGridController=new AbortController();
  const notice=document.querySelector('.map-notice');if(notice)notice.textContent='Henter NVE-dybdekart …';
  const b=map.getBounds(),bbox=[b.getWest(),b.getSouth(),b.getEast(),b.getNorth()].join(','),zoom=Math.max(7,Math.min(18,Math.round(map.getZoom())));
  const focus=freshwaterDepthFocus(),focusQuery=focus&&Number.isFinite(focus.lat)&&Number.isFinite(focus.lon)?`&focusLat=${focus.lat.toFixed(6)}&focusLon=${focus.lon.toFixed(6)}`:'';
  try{
    const response=await fetch(`/api/freshwater-depth-overlay?bbox=${encodeURIComponent(bbox)}&zoom=${zoom}${focusQuery}`,{headers:{Accept:'application/json'},signal:freshwaterDepthController.signal,cache:'no-store'});
    const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'NVE dybdedata kunne ikke hentes');
    if(freshwaterDepthKey!==key||$('mapStyle').value!=='fishing')return null;
    freshwaterDepthLayer.clearLayers();freshwaterDepthInfo=data;freshwaterDepthGrid=null;clearWarning('nve-map');
    if(data.available){
      if(Array.isArray(data?.lake?.features))L.geoJSON({type:'FeatureCollection',features:data.lake.features},{style:{color:'#b8f4fb',weight:1.8,opacity:.88,fill:false,interactive:false}}).addTo(freshwaterDepthLayer);
      for(const feature of data?.curves?.features||[])addNveDepthFeature(feature);
      for(const feature of data?.points?.features||[])addNveDepthFeature(feature);
      addNveDepthLabels(data?.curves?.features||[],data.maxDepth);
      const bits=[data.lakeName||'NVE-vann',`${data.curveCount||0} koter`];if(data.pointCount)bits.push(`${data.pointCount} målepunkter`);if(Number.isFinite(data.maxDepth))bits.push(`maks ${Number(data.maxDepth).toFixed(1).replace('.',',')} m`);if(data.surveyQuality?.grade)bits.push(`oppmålt ${data.surveyQuality.grade}`);
      if(notice)notice.textContent=`NVE OPPMÅLT · ${bits.join(' · ')}`;
      const requestKey=freshwaterDepthKey;
      fetchFreshwaterDepthGridForMap(bbox,zoom,freshwaterDepthGridController.signal,focus).then(grid=>{if(!grid||freshwaterDepthKey!==requestKey||$('mapStyle')?.value!=='fishing')return;freshwaterDepthGrid=grid;renderFreshwaterDepthRaster(grid);}).catch(()=>{});
    }else{
      if(Array.isArray(data?.lake?.features))L.geoJSON({type:'FeatureCollection',features:data.lake.features},{style:{color:'#7fb8c8',weight:1.2,opacity:.65,fill:false,dashArray:'5 5',interactive:false}}).addTo(freshwaterDepthLayer);
      if(notice)notice.textContent=`${data.lakeName||'Dette vannet'}: ingen oppmålte NVE-dybder. Viser detaljert topo uten falske dybdekoter.`;
    }
    updateMapLegend();return data;
  }catch(error){
    if(error?.name==='AbortError'||freshwaterDepthKey!==key)return null;freshwaterDepthLayer.clearLayers();freshwaterDepthInfo=null;freshwaterDepthGrid=null;
    if(notice)notice.textContent='NVE-dybder kunne ikke hentes akkurat nå. grunnkartet vises videre.';
    setWarning('nve-map','NVE-dybdekartet svarte ikke akkurat nå. Topokartet og fiskeanalysen fungerer fortsatt.');
    return null;
  }
}

function openAerialMap(position=map.getCenter(),zoom=map.getZoom()-1) {
  const lon=position.lon??position.lng;
  if(!Number.isFinite(position.lat)||!Number.isFinite(lon)) return;
  const url=new URL('https://www.gulesider.no/kart');
  url.searchParams.set('l','aerial');
  url.searchParams.set('c',`${position.lat.toFixed(6)},${lon.toFixed(6)}`);
  url.searchParams.set('z',String(Math.min(19,Math.max(3,zoom))));
  $('aerialExternal').href=url.href;
  url.searchParams.set('embed','true');
  $('aerialFrame').src=url.href;
  $('aerialViewer').showModal();
}
// Gule Sider offers a share/embed view, not a licensed Leaflet tile API.
let aerialCompareLastUrl='';
function syncAerialCompare(position=map.getCenter(),zoom=map.getZoom()-1){
  if($('mapStyle').value!=='aerial')return;
  const lon=position.lon??position.lng;
  if(!Number.isFinite(position.lat)||!Number.isFinite(lon))return;
  const url=new URL('https://www.gulesider.no/kart');
  url.searchParams.set('l','aerial');
  url.searchParams.set('c',`${position.lat.toFixed(6)},${lon.toFixed(6)}`);
  url.searchParams.set('z',String(Math.min(19,Math.max(3,zoom))));
  $('aerialCompareExternal').href=url.href;
  url.searchParams.set('embed','true');
  if(url.href!==aerialCompareLastUrl){$('aerialCompareFrame').src=url.href;aerialCompareLastUrl=url.href;}
}
function setAerialCompare(active){
  const panel=$('aerialComparePanel'),column=panel.closest('.map-column');
  panel.hidden=!active;column.classList.toggle('aerial-compare-active',active);
  $('showAerial').setAttribute('aria-pressed',String(active));
  $('showAerial').textContent=active?'Lukk flyfoto':'Flyfoto – Gule Sider';
  if(active)syncAerialCompare();
  else{aerialCompareLastUrl='';$('aerialCompareFrame').removeAttribute('src');}
  requestAnimationFrame(()=>map.invalidateSize({pan:false}));
}
function applyMapStyle() {
  const freshwater=freshwaterFishTypes.has($('fishType').value);
  const allowed=new Set(['fishing','3d','satellite','aerial','chart']);
  let style=$('mapStyle').value;
  if(!allowed.has(style))style='fishing';
  if(freshwater&&style==='chart')style='fishing';
  $('mapStyle').value=style;
  for(const layer of [standardLayer,topoLayer,satelliteLayer,seaChartLayer,detailedDepthLayer]) if(map.hasLayer(layer)) map.removeLayer(layer);
  if(map.hasLayer(freshwaterDepthLayer))map.removeLayer(freshwaterDepthLayer);
  setAerialCompare(style==='aerial');
  if(style==='3d'){
    topoLayer.addTo(map); // 2D fallback under the built-in 3D renderer
    enable3DMap();saveUiState();return;
  }
  disable3DMap();
  if(style==='fishing'){
    topoLayer.addTo(map);
    if(freshwater){freshwaterDepthLayer.addTo(map);loadFreshwaterDepthOverlay({force:true});}
    else detailedDepthLayer.addTo(map);
  } else if(style==='chart'&&!freshwater) seaChartLayer.addTo(map);
  else if(style==='satellite'||style==='aerial') satelliteLayer.addTo(map);
  else topoLayer.addTo(map);
  if(!(freshwater&&style==='fishing'))clearFreshwaterDepthOverlay();
  saveUiState();
}

function updateMapLegend(){
  const legend=$('mapLegend');
  if(!legend) return;
  if($('fishType').value==='all'){
    legend.innerHTML='<span><i class="species-sjoorret"></i> sjøørret</span><span><i class="species-makrell"></i> makrell</span><span><i class="species-sei"></i> sei</span><span><i class="no-fishing"></i> helårsforbud</span>';
  }else if(freshwaterFishTypes.has($('fishType').value)){
    const nve=$('mapStyle').value==='fishing'?'<span class="nve-depth-legend"><i class="depth-gradient"></i> NVE dybde</span>':'';
    legend.innerHTML=`<span><i class="best"></i> svært høy</span><span><i class="high"></i> høy</span><span><i class="moderate"></i> moderat</span>${nve}`;
  }else{
    legend.innerHTML='<span><i class="best"></i> svært høy</span><span><i class="high"></i> høy</span><span><i class="moderate"></i> moderat</span><span><i class="source-spot"></i> historisk omtalt</span><span><i class="no-fishing"></i> helårsforbud</span>';
  }
}

function updateWaterModeUI() {
  const fishType=$('fishType').value;
  const hasSelection=Object.hasOwn(fishLabels,fishType);
  const allMode=fishType==='all';
  const freshwater=freshwaterFishTypes.has(fishType);
  const fishingOption=$('mapStyle')?.querySelector('option[value="fishing"]');
  const chartOption=$('mapStyle')?.querySelector('option[value="chart"]');
  const threeDOption=$('mapStyle')?.querySelector('option[value="3d"]');
  if(fishingOption)fishingOption.textContent=freshwater?'Fiskekart – NVE dybder':'Fiskekart – sjødybder';
  if(chartOption){chartOption.disabled=freshwater;chartOption.hidden=freshwater;}
  if(threeDOption)threeDOption.textContent=freshwater?'3D bunn – NVE':'3D bunn / terreng';
  if($('mapStyle').value==='marine-depth') $('mapStyle').value='fishing';
  $('multiSpeciesCard').hidden=!allMode;
  $('insightsCard').hidden=allMode;
  $('fishGoal').disabled=allMode;
  if(allMode) $('fishGoal').value='numbers';
  if(freshwater&&$('mapStyle').value==='chart') $('mapStyle').value='fishing';
  $('conditionToggle').hidden=!hasSelection||freshwater;
  $('marineCard').hidden=!hasSelection||freshwater;
  $('hydrologyCard').hidden=!freshwater;
  if(!freshwater) clearFreshwaterDepthOverlay();
  if(freshwater){showConditionVectors=false;$('conditionToggle').setAttribute('aria-pressed','false');$('conditionToggle').classList.remove('layer-active');conditionLayer.clearLayers();}
  $('sourceSpotToggle').hidden=fishType!=='sjoorret';
  $('restrictionToggle').hidden=!hasSelection||freshwater;
  $('analysisMode').textContent=!hasSelection?'Velg fisketype for analyse':allMode?'Alle sjøarter · MET Norway · Kartverket':freshwater ? 'Ferskvann · MET Norway · NVE · OSM' : 'Sjøanalyse · MET Norway · Kartverket';
  $('mask').textContent=!hasSelection?'Velg fisketype for å starte analysen.':allMode?'Kontrollerer sjø og kyst for tre arter …':freshwater ? 'Kontrollerer innsjø/elv og vannkant …' : 'Kontrollerer sjø og kyst …';
  updateMapLegend();
  applyMapStyle();
  renderReferenceLayers();
  sync3DWaterMode();
  return freshwater;
}

// Fiskeforbudsområdene i Oslofjorden (FOR-2025-12-19-2889 § 7), fra /api/no-fishing-areas.
function noFishingStatusAt(lat,lon){
  if(!noFishingAreas||!Number.isFinite(lat)||!Number.isFinite(lon))return {inside:false,uncertain:false,name:null};
  for(const feature of noFishingAreas.features||[]){
    let hits=0;
    for(const ring of feature.geometry?.coordinates||[]){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const [xi,yi]=ring[i],[xj,yj]=ring[j];if(((yi>lat)!==(yj>lat))&&lon<(xj-xi)*(lat-yi)/((yj-yi)||Number.EPSILON)+xi)inside=!inside;}if(inside)hits++;}
    if(hits%2===1)return {inside:true,uncertain:false,name:feature.properties?.name||'Oslofjorden',source:feature.properties?.source};
  }
  for(const area of noFishingAreas.uncertain||[]){const b=area.box;if(b&&lat>=b.south&&lat<=b.north&&lon>=b.west&&lon<=b.east)return {inside:false,uncertain:true,name:area.name};}
  return {inside:false,uncertain:false,name:null};
}
function noFishingPopup(name,source){
  const rule=noFishingAreas?.regulation||{};
  return `<article class="source-map-popup restricted"><span>Fiskeforbudsområde i Oslofjorden</span><h3>${escapeHtml(name)}</h3><p class="legal-warning"><b>Alt fiske forbudt hele året fra 1. januar 2026</b><br>${escapeHtml(rule.rule||'')}</p><p>${escapeHtml(rule.seaTrout||'')}</p><small>${source==='official'?'Grense fra Fiskeridirektoratets offisielle kartlag.':'Fiskeridirektoratets kartlag svarte ikke: flaten viser bare koordinatpunktene i § 7 med rette linjer. Kystnære deler kan mangle; kontroller offisielt kart.'}</small><div class="map-popup-sources"><a href="${escapeHtml(rule.url||'')}" target="_blank" rel="noopener noreferrer">Lovdata ${escapeHtml(rule.id||'')}</a><a href="${escapeHtml(rule.currentVersionUrl||'')}" target="_blank" rel="noopener noreferrer">Fiskeridirektoratet</a></div></article>`;
}

function sourceSpotPopup(spot,source={},fjord={}) {
  const restricted=spot.status==='restricted'||Boolean(fjord.inside);
  return `<article class="source-map-popup ${restricted?'restricted':''}"><span>${restricted?'Historisk omtale – ikke anbefaling':'Historisk omtalt sjøørretområde'}</span><h3>${escapeHtml(spot.name)}</h3>${fjord.inside?`<p class="legal-warning"><b>Alt fiske forbudt hele året</b><br>Ligger i fiskeforbudsområdet ${escapeHtml(fjord.name)} (Oslofjorden, fra 1. januar 2026).</p>`:restricted?`<p class="legal-warning"><b>Alt fiske forbudt hele året</b><br>${escapeHtml(spot.legalNote||spot.safety)}</p>`:fjord.uncertain?`<p class="legal-caution"><b>Kan ligge i fiskeforbudsområdet ${escapeHtml(fjord.name)}.</b> Det offisielle kartet svarte ikke; kontroller før fiske.</p>`:''}<p>${escapeHtml(spot.summary)}</p><p><b>Kjennetegn:</b> ${escapeHtml((spot.features||[]).join(' · '))}</p><p><b>Sikkerhet/adkomst:</b> ${escapeHtml(spot.safety)}</p>${!restricted&&spot.legalNote?`<p class="legal-caution"><b>Nær fredningssone:</b> ${escapeHtml(spot.legalNote)}</p>`:''}<small>Gul/rød sirkel er en omtrentlig områdeindikator, ikke en eiendoms-, frednings- eller fangstgrense. ${escapeHtml(spot.disclaimer)}</small><div class="map-popup-sources"><a href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">Rosareke – erfaringskilde</a><a href="${escapeHtml(spot.coordinateSourceUrl)}" target="_blank" rel="noopener noreferrer">Kartverket – stedsnavn/koordinat</a></div></article>`;
}

function restrictionPopup(zone,regulation={}) {
  return `<article class="source-map-popup restricted"><span>Gjeldende fredningsgrense</span><h3>${escapeHtml(zone.name)}</h3><p class="legal-warning"><b>Alt fiske forbudt hele året</b><br>${escapeHtml(zone.legalText)}</p><p><b>Rød linje:</b> koordinatfestet yttergrense · ${escapeHtml(zone.sourceRef)} · oppgitt lengde ${escapeHtml(zone.lengthM)} m.</p><small>Linjen er yttergrensen, ikke hele flaten. Ved tvil gjelder ajourført Lovdata og offisielt kartvedlegg.</small><div class="map-popup-sources"><a href="${escapeHtml(regulation.url)}" target="_blank" rel="noopener noreferrer">Lovdata ${escapeHtml(regulation.id||'')}</a></div></article>`;
}

function renderReferenceLayers() {
  sourceSpotLayer.clearLayers();
  restrictionLayer.clearLayers();
  const fishType=$('fishType').value;
  if(showSourceSpots&&fishType==='sjoorret'&&sourceSpotData) {
    for(const spot of sourceSpotData.spots) {
      const fjord=noFishingStatusAt(spot.lat,spot.lon),restricted=spot.status==='restricted'||fjord.inside;
      L.circle([spot.lat,spot.lon],{radius:spot.radiusM,color:restricted?'#ff5d55':'#f2c94c',weight:restricted?3:2,dashArray:restricted?'7 5':'5 5',fillColor:restricted?'#ff5d55':'#f2c94c',fillOpacity:restricted?.12:.08})
        .bindTooltip(spot.name,{sticky:true,className:restricted?'restricted-source-tip':'source-spot-tip'})
        .bindPopup(sourceSpotPopup(spot,sourceSpotData.source,fjord),{maxWidth:360,className:'source-leaflet-popup'}).addTo(sourceSpotLayer);
    }
  }
  if(showRestrictions&&!freshwaterFishTypes.has(fishType)&&noFishingAreas) {
    for(const feature of noFishingAreas.features||[]){
      const name=feature.properties?.name||'Oslofjorden';
      L.polygon((feature.geometry?.coordinates||[]).map(ring=>ring.map(([lon,lat])=>[lat,lon])),{color:'#ff3b30',weight:3,opacity:.9,fillColor:'#ff3b30',fillOpacity:.14,dashArray:feature.properties?.source==='official'?null:'8 6'})
        .bindTooltip(`Fiskeforbud hele året · ${name}`,{sticky:true,className:'restriction-tip'})
        .bindPopup(noFishingPopup(name,feature.properties?.source),{maxWidth:360,className:'source-leaflet-popup'}).addTo(restrictionLayer);
    }
    for(const area of noFishingAreas.uncertain||[]){const b=area.box;if(!b)continue;
      L.rectangle([[b.south,b.west],[b.north,b.east]],{color:'#ff9f0a',weight:2,dashArray:'4 6',fill:false,interactive:true})
        .bindTooltip(`Usikker grense · ${area.name}: offisielt kart svarte ikke`,{sticky:true,className:'restriction-tip'}).addTo(restrictionLayer);}
  }
  if(showRestrictions&&!freshwaterFishTypes.has(fishType)&&restrictionData) {
    for(const zone of restrictionData.zones.filter(item=>item.renderBoundary)) {
      L.polyline(zone.outerBoundary.map(point=>[point.lat,point.lon]),{color:'#ff3b30',weight:6,opacity:.95,dashArray:'12 7',lineCap:'round'})
        .bindTooltip(`Helårsforbud · ${zone.name}`,{sticky:true,className:'restriction-tip'})
        .bindPopup(restrictionPopup(zone,restrictionData.regulation),{maxWidth:360,className:'source-leaflet-popup'}).addTo(restrictionLayer);
    }
  }
  sync3DReferenceLayers();
}

async function loadReferenceLayers() {
  try {
    const noFishingRequest=fetch('/api/no-fishing-areas').then(r=>r.ok?r.json():null).catch(()=>null);
    const [spotsResponse,restrictionsResponse]=await Promise.all([
      fetch('/data/kirkoy-seatrout-spots.json',{cache:'no-cache'}),
      fetch('/data/fishing-restrictions-2024.json',{cache:'no-cache'})
    ]);
    noFishingAreas=await noFishingRequest;
    if(!spotsResponse.ok||!restrictionsResponse.ok) throw new Error('Kildelag kunne ikke lastes');
    [sourceSpotData,restrictionData]=await Promise.all([spotsResponse.json(),restrictionsResponse.json()]);
    renderReferenceLayers();
  } catch(error) {
    if($('fishType')?.value==='sjoorret')setWarning('reference-layers','Kildelag for Kirkøy/fredningsgrenser er midlertidig utilgjengelig.');
  }
}
function alternativeLuresHtml(alternatives=[]){
  if(!Array.isArray(alternatives)||!alternatives.length) return '';
  return `<div class="lure-alternatives"><div class="alt-head"><b>BYTT TIL DISSE HVIS DET ER DØDT</b><span>${alternatives.length} reelle alternativer fra din slukboks</span></div><div class="alt-lure-grid">${alternatives.map((alt,index)=>`<article class="alt-lure"><span class="alt-rank">${index+2}</span><img class="zoomable-lure" src="${escapeHtml(alt.image||'')}" alt="${escapeHtml(alt.name||'Alternativ sluk')}" loading="lazy" tabindex="0" role="button"><div><b>${escapeHtml(alt.name||alt.type||'Alternativ')}</b><small>${escapeHtml(alt.color||'')} · match ${Number.isFinite(alt.matchScore)?alt.matchScore:'–'}/100</small></div></article>`).join('')}</div></div>`;
}
function popupAlternativeLuresHtml(alternatives=[]){
  if(!Array.isArray(alternatives)||!alternatives.length) return '';
  return `<div class="popup-alternatives"><b>Alternativer:</b>${alternatives.slice(0,9).map((alt,index)=>`<span>${index+2}. ${escapeHtml(alt.name||alt.type||'Sluk')} · ${Number.isFinite(alt.matchScore)?alt.matchScore+'/100':''} · ${escapeHtml(alt.color||'')}</span>`).join('')}</div>`;
}
function genericCombinationsHtml(){ return ''; }
function sourceBackedLureHtml(){ return ''; }
function presentationTacticsHtml(lure={}) {
  const presentation=lure.presentation||{};
  const fly=lure.dropperFly||{};
  if(!presentation.band&&!fly.pattern) return '';
  return `<div class="presentation-tactics"><article><span>Slukhøyde i vannet</span><b>${presentation.band||'Søk trinnvis i vannsøylen'}</b><small>${presentation.method||''}<br><em>${presentation.basis||''}</em></small></article><article class="dropper-fly" data-recommended="${fly.recommended?'yes':'no'}"><span>Opphengerflue · ${fly.recommended?'Ja':'Nei'}</span>${fly.image?`<img class="dropper-fly-image zoomable-lure" src="${fly.image}" alt="Illustrasjon av ${fly.pattern} – ${fly.color}" loading="lazy" tabindex="0" role="button">`:''}<b>${fly.pattern||'Ikke anbefalt'}${fly.color&&fly.color!=='Ikke aktuelt'?` · ${fly.color}`:''}</b><small>${fly.distance||''}<br>${fly.reason||''}<br><em>${fly.rulesNote||''}</em></small></article></div>`;
}
function waterEnvironmentHtml(environment={}) {
  if(!environment.label) return '';
  return `<div class="water-environment"><b>${escapeHtml(environment.label)} · ${escapeHtml(environment.classification||'')}</b><span>${escapeHtml(environment.basis||'')}</span><small>${escapeHtml(environment.caveat||'')}</small></div>`;
}
function lureHtml(lure={}) {
  const depth = lure.depth || {};
  return `<div class="lure-cell"><div class="lure-main"><img class="lure-photo zoomable-lure" src="${escapeHtml(lure.image || '')}" alt="${escapeHtml(lure.name || 'Anbefalt sluk fra din samling')}" loading="lazy" tabindex="0" role="button"><div><span class="lure-label">BEST NÅ · KUN FRA DIN EGEN SLUKBOKS</span><b>${escapeHtml(lure.name || lure.type || 'Valgt sluk')}</b><span class="lure-color">◉ ${escapeHtml(lure.color || '')}</span><span class="depth-note">${escapeHtml(lure.type||'')} · ${escapeHtml(lure.weight||'')}</span><span class="depth-note">Dybde: ${escapeHtml(depth.label || 'ukjent')}</span></div></div><small>${escapeHtml(lure.reason || 'Tilpass innsveivingen etter forholdene.')}</small>${alternativeLuresHtml(lure.alternatives)}${waterEnvironmentHtml(lure.waterEnvironment)}${presentationTacticsHtml(lure)}</div>`;
}
function compactPopupHtml(zone,index) {
  const lure=zone.lure || {};
  const presentation=lure.presentation||{};
  const fly=lure.dropperFly||{};
  return `<div class="compact-popup"><div class="compact-popup-head"><span>${$('fishType').value==='all'?escapeHtml(zone.fishLabel||'Sjøart')+' · ':''}Sone ${index+1}</span><b>${zone.name}</b></div><div class="popup-score"><span>Fiskeforhold</span><b>${zone.score}/100</b><small>Veiledende rangering – ikke fangstsannsynlighet</small></div><div class="popup-factors">${strongestFactorsHtml(zone.breakdown)}</div><div class="popup-quality"><span>Datagrunnlag</span><b>${zone.dataQuality?.level || 'Begrenset'}</b><small>${zone.dataQuality?.summary || 'Kildestatus ukjent'}</small></div><div class="popup-primary"><img class="popup-lure-thumb zoomable-lure" src="${lure.image || '/lures/blue-silver-shallow.jpg'}" alt="${lure.name || 'Anbefalt sluk'} – ${lure.color || 'Sølv/blå'}" tabindex="0" role="button"><div><span>Ditt bildevalg · ${escapeHtml(lure.waterEnvironment?.label||'riktig vannmiljø')}</span><b>${lure.name ? `${lure.name} · ` : ''}${lure.type || 'Smal kystsluk'} · ${lure.weight || '18–22 g'}</b><small>${lure.color || 'Sølv/blå'}${lure.inventoryNote?`<br>På bildet: ${escapeHtml(lure.inventoryNote)}`:''}</small></div></div>${popupAlternativeLuresHtml(lure.alternatives)}<div class="popup-tactics"><b>Slukhøyde:</b> ${presentation.band||'Søk trinnvis'}<br><b>Opphengerflue:</b> ${fly.recommended?'Ja':'Nei'}${fly.recommended&&fly.color?` · ${fly.color}`:''}</div><button type="button" class="popup-details" data-zone="${zone.id}">Vis alle detaljer i listen</button></div>`;
}
function lureText(zone={}) { const lure=zone.lure||{}; return [lure.name,lure.type,lure.color,lure.weight].filter(Boolean).join(' '); }
function tokenOverlap(a,b) {
  const tokens=value=>new Set(String(value||'').toLocaleLowerCase('no-NO').replace(/[^a-z0-9æøå]+/gi,' ').split(/\s+/).filter(word=>word.length>=3));
  const left=tokens(a),right=tokens(b);let count=0;for(const token of left)if(right.has(token))count++;return count;
}
function applyPersonalLureHistory(zone={}) {
  const fish=zone.fishType||$('fishType')?.value,lure=zone.lure||{},candidates=Array.isArray(lure.candidates)?lure.candidates:[];
  if(!fish||fish==='all'||candidates.length<2)return zone;
  const entries=readCatchEntries().filter(entry=>entry?.fish===fish),sessions=entries.length,catches=entries.filter(entry=>entry?.result==='fangst'&&String(entry.lure||'').trim());
  if(sessions<3||catches.length<2)return zone;
  const bestCondition=Math.max(...candidates.map(c=>Number(c.conditionScore)||0));
  const evaluated=candidates.map((candidate,index)=>{
    const text=[candidate.name,candidate.type,candidate.color].filter(Boolean).join(' ');
    const matched=catches.filter(entry=>fish==='sjoorret'?String(entry.lure||'').match(/\bL\d{3}\b/i)?.[0]?.toUpperCase()===candidate.id:tokenOverlap(entry.lure,text)>0);
    const historyBoost=matched.length>=2?Math.min(6,matched.length*2):0;
    const condition=Number(candidate.conditionScore)||0;
    const eligible=condition>=bestCondition-8;
    return {...candidate,_index:index,_historyBoost:eligible?historyBoost:0,_historyMatches:matched.length,_combined:condition+(eligible?historyBoost:0)};
  }).sort((a,b)=>b._combined-a._combined||b.conditionScore-a.conditionScore||a._index-b._index);
  const selected=evaluated[0];if(!selected||selected._historyBoost<=0)return zone;
  if(fish==='sjoorret'&&selected.id===lure.id)return zone; // Retain server-selected tactical diversity.
  const remaining=fish==='sjoorret'?candidates.filter(c=>c.id!==selected.id):evaluated.filter(c=>c.id!==selected.id);
  const rest=remaining.slice(0,9).map((c,index)=>({id:c.id,rank:index+2,reserve:c.reserve,name:c.name,type:c.type,color:c.color,image:c.image,inventoryNote:c.inventoryNote,ownedPhoto:true,matchScore:c.matchScore,conditionScore:c.conditionScore,rawMatchScore:c.rawMatchScore,uncertaintyPenalty:c.uncertaintyPenalty,scoreBreakdown:c.scoreBreakdown,matchReasons:c.matchReasons,componentScores:c.componentScores,engineConfidence:c.engineConfidence,strategy:c.strategy,weight:c.weight}));
  const personal=`Egen fangstlogg støtter dette valget (${selected._historyMatches} relevante fangster); grunnmatchen mot dagens forhold er fortsatt innenfor 8 poeng av beste kandidat.`;
  const nextLure={...lure,rank:1,id:selected.id,name:selected.name,type:selected.type||lure.type,color:selected.color,image:selected.image,inventoryNote:selected.inventoryNote,matchScore:selected.matchScore,conditionScore:selected.conditionScore,rawMatchScore:selected.rawMatchScore,uncertaintyPenalty:selected.uncertaintyPenalty,scoreBreakdown:selected.scoreBreakdown,matchReasons:selected.matchReasons,componentScores:selected.componentScores,engineConfidence:selected.engineConfidence,strategy:selected.strategy,weight:selected.weight,physicalProfile:selected.physicalProfile,matchQuality:selected.matchQuality,identificationConfidence:selected.identificationConfidence,modelIdentification:selected.modelIdentification,alternatives:rest,personalHistory:{matches:selected._historyMatches,boost:selected._historyBoost,reason:personal},reason:`${lure.reason||''} ${personal}`.trim()};
  return {...zone,lure:nextLure};
}

function applyPersonalRanking(zones=[]) {
  const api=globalThis.FishingInsights;
  const fish=$('fishType').value;
  if(!api||fish==='all') return zones;
  const insight=api.buildCatchInsights(readCatchEntries(),fish);
  return zones.map(zone=>{
    const modelScore=Number(zone.score)||0;
    if(insight.sessions<3) return {...zone,modelScore,personalAdjustment:0};
    let adjustment=0;
    const band=api.timeBand(new Date());
    if(insight.bestTime?.id===band.id) adjustment+=2;
    const overlap=insight.topLure?tokenOverlap(insight.topLure.label,lureText(zone)):0;
    if(overlap) adjustment+=Math.min(3,overlap);
    let weatherFit=0;
    if(Number.isFinite(insight.caughtWeather?.wind)&&Number.isFinite(latestWeather?.wind)&&Math.abs(insight.caughtWeather.wind-latestWeather.wind)<=2) weatherFit++;
    if(Number.isFinite(insight.caughtWeather?.cloud)&&Number.isFinite(latestWeather?.cloud)&&Math.abs(insight.caughtWeather.cloud-latestWeather.cloud)<=20) weatherFit++;
    if(Number.isFinite(insight.caughtWeather?.temp)&&Number.isFinite(latestWeather?.temp)&&Math.abs(insight.caughtWeather.temp-latestWeather.temp)<=3) weatherFit++;
    adjustment+=Math.min(2,weatherFit);
    adjustment=Math.min(6,adjustment);
    const adjusted=Math.min(100,modelScore+adjustment);return {...zone,modelScore,personalAdjustment:adjustment,score:adjusted,analysis:zone.analysis?{...zone.analysis,total:adjusted,personalAdjustment:adjustment}:zone.analysis,breakdown:adjustment?{...zone.breakdown,personlig:adjustment}:zone.breakdown};
  }).sort((a,b)=>b.score-a.score||b.modelScore-a.modelScore);
}
function downloadTextFile(name,text,type) {
  const blob=new Blob([text],{type});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function exportCatchGpx() {
  const entries=readCatchEntries().filter(entry=>Number.isFinite(entry.mapCenter?.lat)&&Number.isFinite(entry.mapCenter?.lon));
  if(!entries.length){$('catchStatus').textContent='Ingen loggposter med kartposisjon å eksportere.';return;}
  const xmlEscape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  const waypoints=entries.map(entry=>`<wpt lat="${entry.mapCenter.lat}" lon="${entry.mapCenter.lon}"><time>${xmlEscape(entry.time)}</time><name>${xmlEscape(entry.place||fishLabels[entry.fish]||'Fisketur')}</name><desc>${xmlEscape(`${entry.result==='fangst'?'Fangst':'Ingen fangst'} · ${fishLabels[entry.fish]||entry.fish}${entry.lure?' · '+entry.lure:''}`)}</desc><type>${entry.result==='fangst'?'catch':'session'}</type></wpt>`).join('');
  downloadTextFile(`fiste-guiden-fangster-${new Date().toISOString().slice(0,10)}.gpx`,`<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Fiste guiden REV43" xmlns="http://www.topografix.com/GPX/1/1">${waypoints}</gpx>`,'application/gpx+xml');
  $('catchStatus').textContent=`Eksporterte ${entries.length} posisjoner som GPX.`;
}
function exportCatchJson() { const entries=readCatchEntries();downloadTextFile(`fiste-guiden-backup-${new Date().toISOString().slice(0,10)}.json`,JSON.stringify({version:1,exportedAt:new Date().toISOString(),entries},null,2),'application/json');$('catchStatus').textContent=`Backup med ${entries.length} loggposter er eksportert.`; }
function analysisCacheContext(){
  const c=map.getCenter(),base=currentAnalysisBase();
  const b=map.getBounds();
  return {fish:$('fishType').value,goal:$('fishGoal').value,fishingMode:$('fishingMode').value,radius:Number($('baseRadius').value)||0,zoom:map.getZoom(),bounds:[b.getWest(),b.getSouth(),b.getEast(),b.getNorth()],center:{lat:c.lat,lon:c.lng},base:base?{lat:base.lat,lon:base.lon}:null};
}
function cacheAnalysis(data) { try{localStorage.setItem(analysisCacheKey,JSON.stringify({savedAt:new Date().toISOString(),...analysisCacheContext(),data}));}catch{} }
function distanceKm(a,b){const x=a?.lon??a?.lng,y=b?.lon??b?.lng;if(![a?.lat,b?.lat,x,y].every(Number.isFinite))return Infinity;const R=6371,toRad=Math.PI/180,dLat=(b.lat-a.lat)*toRad,dLon=(y-x)*toRad,h=Math.sin(dLat/2)**2+Math.cos(a.lat*toRad)*Math.cos(b.lat*toRad)*Math.sin(dLon/2)**2;return 2*R*Math.asin(Math.min(1,Math.sqrt(h)));}
function cachedAnalysisMatches(cached,current){
  if(!cached?.data||cached.fish!==current.fish||cached.goal!==current.goal||cached.radius!==current.radius||(cached.fishingMode||'boat')!==(current.fishingMode||'boat'))return false;
  if(Boolean(cached.base)!==Boolean(current.base)||cached.zoom!==current.zoom)return false;
  if(!(current.base&&current.radius>0)&&Array.isArray(current.bounds)&&(!Array.isArray(cached.bounds)||current.bounds.some((v,i)=>Math.abs(v-cached.bounds[i])>0.00005)))return false;
  const tolerance=.005;
  if(current.base)return distanceKm(cached.base,current.base)<=tolerance;
  return distanceKm(cached.center,current.center)<=tolerance;
}
function readCachedAnalysis() { try{const cached=JSON.parse(localStorage.getItem(analysisCacheKey)||'null');const age=Date.now()-Date.parse(cached?.savedAt);return Number.isFinite(age)&&age>=0&&age<=24*60*60*1000&&cachedAnalysisMatches(cached,analysisCacheContext())?cached:null;}catch{return null;} }
function applyAnalysisData(data,{cached=false,offline=false,errorMessage=''}={}) {
  latestAnalysis=data;latestWeather=data.weather||null;latestMarine=data.marine||null;latestMoon=data.moon||null;
  renderWeather(latestWeather);renderMarine(latestMarine,latestMoon);renderSources(latestWeather,data.stats||{},data.observations||{});renderBestTimes(data.bestTimes||{});renderHydrology(data.waterReference);renderZones(data.zones||[]);renderConditionVectors();
  $('mask').textContent=data.stats?.waterMaskAvailable===false?'Vannkontrollen er midlertidig redusert.':`Aktiv · ${data.stats?.tested??0} kandidater kontrollert · ${data.stats?.rejected??0} forkastet`;
  const warnings=[...(data.warnings||[])].filter(Boolean).filter(item=>!/NVE har ikke registrert oppmålt dybdekart|NVE-dybde:/i.test(String(item)));
  setWarning('analysis',warnings.join(' '));
  if(cached){
    const saved=formatSourceTime(data.stats?.generatedAt);
    setWarning('analysis-fallback',offline?`Ingen nettforbindelse – viser sist lagrede analyse fra ${saved}.`:`Ny analyse kunne ikke hentes akkurat nå – viser sist lagrede analyse fra ${saved}.`);
  }else{clearWarning('analysis-fallback');clearWarning('analysis-error');}
}
function leanAlternativeLures(alternatives=[]){
  if(!Array.isArray(alternatives)||!alternatives.length)return '';
  return `<div class="lean-alt-grid owned-ranked-grid">${alternatives.slice(0,9).map((alt,index)=>`<article data-owned-rank="${index+2}" data-owned-id="${escapeHtml(alt.id||'')}" data-owned-score="${Number.isFinite(alt.matchScore)?alt.matchScore:''}"><span class="owned-rank-number">${index+2}</span><img class="zoomable-lure" src="${escapeHtml(alt.image||'')}" alt="${escapeHtml(alt.name||alt.type||'Alternativ sluk')}" loading="lazy" tabindex="0"><div><b>${escapeHtml(alt.name||alt.type||'Alternativ')}</b>${lureColourLineHtml(alt.color)}${lureSizeLineHtml('Vekt',alt.weight)}<small class="owned-rank-score">Match: ${Number.isFinite(alt.matchScore)?Math.round(alt.matchScore)+'/100':'ukjent'}${alt.strategy?' · '+escapeHtml(alt.strategy):''}</small>${alt.reserve?'<small class="owned-reserve">Reserve – svakere alternativ; kontroller arbeidsdybde.</small>':''}${Array.isArray(alt.matchReasons)&&alt.matchReasons.length?`<small class="owned-rank-reasons">Hvorfor: ${escapeHtml(alt.matchReasons.join(' · '))}</small>`:''}</div></article>`).join('')}</div>`;
}

const depthProfileCache=new Map();
function analysisScoreStripHtml(zone={}){
  const analysis=zone.analysis||{};
  const total=Number.isFinite(analysis.total)?analysis.total:Math.round(zone.score||0);
  const habitat=Number.isFinite(analysis.habitat)?analysis.habitat:null;
  const now=Number.isFinite(analysis.now)?analysis.now:null;
  const confidence=Number.isFinite(analysis.confidence)?analysis.confidence:zone.dataQuality?.confidence;
  return `<div class="analysis-score-strip"><span><small>TOTAL</small><b>${Math.round(total)}/100</b></span>${habitat!==null?`<span><small>HABITAT</small><b>${Math.round(habitat)}</b></span>`:''}${now!==null?`<span><small>NÅ</small><b>${Math.round(now)}</b></span>`:''}${Number.isFinite(confidence)?`<span><small>DATA</small><b>${Math.round(confidence)}%</b></span>`:''}</div>`;
}
function factorRowsHtml(factors=[]){
  if(!Array.isArray(factors)||!factors.length) return '<p class="muted">Ingen detaljer tilgjengelig for denne delen.</p>';
  return `<div class="analysis-factor-list">${factors.slice().sort((a,b)=>(b.weight||0)-(a.weight||0)).map(f=>`<div><span>${escapeHtml(f.label||f.key||'Faktor')}</span><i><em style="width:${Math.max(0,Math.min(100,Number(f.score)||0))}%"></em></i><b>${Math.round(Number(f.score)||0)}</b></div>`).join('')}</div>`;
}
function habitatDetailHtml(habitat={}){
  if(!habitat?.serviceAvailable) return '<p class="muted">Marine naturtypedata var ikke tilgjengelig i denne analysen. Sonen rangeres fortsatt på dybde, kyststruktur og liveforhold.</p>';
  const signals=Array.isArray(habitat.signals)?habitat.signals:[];
  return `<div class="habitat-pills">${signals.length?signals.map(x=>`<span>${escapeHtml(x)}</span>`).join(''):'<span>Ingen registrert naturtype akkurat på punktet</span>'}</div><p class="detail-caveat">Kildedekning ${Math.round(habitat.serviceCoveragePercent||0)} %. Manglende registrering betyr ikke at naturtypen ikke finnes fysisk.</p>`;
}
function legalDetailHtml(legal={}){
  const blocked=Boolean(legal.blocked),uncertain=!blocked&&Boolean(legal.uncertain);
  return `<div class="legal-status ${blocked?'blocked':uncertain?'uncertain':'clear'}"><b>${blocked?'⛔ '+escapeHtml(legal.status||'Fiskeforbud'):uncertain?'⚠️ '+escapeHtml(legal.status||'Usikker fiskeforbudsgrense'):'✓ '+escapeHtml(legal.status||'Ingen kjent hard sperre')}</b>${legal.name?`<span>${escapeHtml(legal.name)}</span>`:''}<p>${escapeHtml(legal.caveat||'Kontroller alltid lokale regler før fiske.')}</p>${legal.url?`<a href="${escapeHtml(legal.url)}" target="_blank" rel="noopener noreferrer">Åpne forskriften</a>`:''}</div>`;
}
function confidenceDetailHtml(zone={}){
  const quality=zone.dataQuality||{},components=quality.components||zone.analysis?.confidenceComponents||[];
  return `<p class="confidence-lead"><b>${Math.round(quality.confidence??zone.analysis?.confidence??0)} %</b> · ${escapeHtml(quality.level||'Begrenset')}</p>${factorRowsHtml(components.map(c=>({label:c.label,score:c.score,weight:c.weight})))}<p class="detail-caveat">Scoren og datadekningen er to forskjellige ting. Høy fiskescore med lav datadekning skal tolkes mer forsiktig.</p>`;
}
function quickStructureHtml(zone={}){
  const s=zone.structure||{},d=zone.depth||{};
  const depth=Number.isFinite(d.meters)?`${d.meters.toFixed(1).replace('.',',')} m`:'ukjent';
  const slope=Number.isFinite(s.slopeMPer100)?`${s.slopeMPer100.toFixed(1).replace('.',',')} m / 100 m`:'ikke beregnet';
  const nve=String(d.source||'').includes('NVE');return `<div class="structure-summary"><span><small>Dybde ved punkt</small><b>${depth}</b></span><span><small>Struktur</small><b>${escapeHtml(s.label||'Ikke beregnet')}</b></span><span><small>Helning</small><b>${slope}</b></span></div><div class="depth-profile-slot" data-depth-profile><p class="muted">${nve?'NVE-dybden brukes direkte i rangering, BiteGuide og 3D-bunn.':'Åpne menyen for å hente detaljert modellert tverrprofil.'}</p></div>`;
}
function depthProfileSvgHtml(data={}){
  const samples=(data.samples||[]).filter(s=>Number.isFinite(s.meters)&&Number.isFinite(s.distanceM));
  if(samples.length<2) return `<p class="muted">For få dybdedata til å lage profil.</p><p class="detail-caveat">${escapeHtml(data.caveat||'')}</p>`;
  const maxD=Math.max(1,...samples.map(s=>s.meters)),maxX=Math.max(1,...samples.map(s=>s.distanceM));
  const points=samples.map(s=>`${18+(s.distanceM/maxX)*304},${16+(s.meters/maxD)*66}`).join(' ');
  const labels=samples.map(s=>`<text x="${18+(s.distanceM/maxX)*304}" y="96" text-anchor="middle">${s.distanceM}m</text>`).join('');
  const dots=samples.map(s=>`<g><circle cx="${18+(s.distanceM/maxX)*304}" cy="${16+(s.meters/maxD)*66}" r="3"></circle><text x="${18+(s.distanceM/maxX)*304}" y="${Math.max(11,12+(s.meters/maxD)*66)}" text-anchor="middle">${s.meters.toFixed(1)}</text></g>`).join('');
  return `<div class="depth-profile"><div class="depth-profile-head"><b>${escapeHtml(data.label||'Dybdeprofil')}</b><span>${escapeHtml(data.kind||'Modellert')} · ca. ${Number(data.resolutionM)||125} m</span></div><svg viewBox="0 0 340 104" role="img" aria-label="Modellert dybdeprofil"><line x1="18" y1="16" x2="322" y2="16" class="profile-surface"></line><polyline points="${points}" class="profile-line"></polyline>${dots}${labels}</svg><p class="detail-caveat">${escapeHtml(data.caveat||'')}</p></div>`;
}
async function loadDepthProfileForZone(zone,slot){
  if(!slot||slot.dataset.loaded==='yes') return;
  if(!zone?.structure?.profileAvailable||!Number.isFinite(zone.structure.coastNormal)){const nve=String(zone?.depth?.source||'').includes('NVE');slot.innerHTML=`<p class="muted">${nve?'NVE-dybde og struktur er allerede beregnet for punktet. Se Fiskekart – NVE dybder eller 3D bunn for hele formen.':'Detaljert dybdeprofil er ikke tilgjengelig for dette punktet.'}</p>`;slot.dataset.loaded='yes';return;}
  slot.innerHTML='<p class="muted">Henter modellert dybdeprofil …</p>';
  const key=`${zone.marker.lat.toFixed(5)}:${zone.marker.lon.toFixed(5)}:${Math.round(zone.structure.coastNormal)}`;
  try{
    let data=depthProfileCache.get(key);
    if(!data){const params=new URLSearchParams({lat:String(zone.marker.lat),lon:String(zone.marker.lon),coastNormal:String(zone.structure.coastNormal)});const response=await fetch(`/api/depth-profile?${params}`,{cache:'no-store'});data=await response.json();if(!response.ok)throw new Error(data.error||'Profilen kunne ikke hentes');depthProfileCache.set(key,data);}
    slot.innerHTML=depthProfileSvgHtml(data);slot.dataset.loaded='yes';
  }catch(error){slot.innerHTML=`<p class="muted">Dybdeprofil utilgjengelig: ${escapeHtml(error.message||String(error))}</p>`;}
}
function compactReasonText(value=''){
  const parts=String(value||'').split(/(?<=[.!?])\s+/).filter(Boolean);return parts.slice(0,2).join(' ').trim()||String(value||'');
}
function biteGuideWaterReferenceHtml(reference) {
  if(!reference?.available) return '';
  const distance=Number.isFinite(reference.distanceM)?` · ${formatDistance(reference.distanceM)} unna`:'';
  const temperature=reference.waterTemp?waterReadingLabel(reference.waterTemp,'°C',1):'';
  const turbidity=reference.turbidity?waterReadingLabel(reference.turbidity,'NTU',1):'';
  const use=reference.usedInBiteGuide&&!waterReadingIsStale(reference.waterTemp)
    ? 'Temperaturen er brukt i slukrådet (lokal eller nærliggende ferskvannsmåling).' : 'Vises som referanse.';
  return `<p class="detail-caveat water-reference"><b>${escapeHtml(reference.stationName)}${escapeHtml(distance)}</b><br>${temperature?escapeHtml(`Vanntemperatur ${temperature}`)+'<br>':''}${turbidity?escapeHtml(`Turbiditet ${turbidity}`)+'<br>':''}${escapeHtml(use)} ${escapeHtml(reference.caveat)} · ${hydrologySourceHtml(reference)}</p>`;
}
function lureColourLineHtml(color){
  const value=typeof color==='string'&&color.trim()?color.trim():'Ikke oppgitt';
  return '<small class="lure-colour-line"><strong>Farge:</strong> '+escapeHtml(value)+'</small>';
}
function lureSizeLineHtml(label,value){
  return typeof value==='string'&&value.trim()?'<small class="lure-size-line"><strong>'+escapeHtml(label)+':</strong> '+escapeHtml(value.trim())+'</small>':'';
}
function biteGuideHtml(zone={}){
  const guide=zone.biteGuide||{},rec=guide.recommended||{},timeline=Array.isArray(guide.timeline)?guide.timeline.slice(0,10):[];
  const best=guide.bestTime?formatClock(guide.bestTime):'–',score=Math.round(Number(guide.score)||zone.score||0);
  const bars=timeline.length?`<div class="bite-time-strip">${timeline.map(item=>`<article title="${escapeHtml(item.label||'')}"><time>${formatClock(item.time)}</time><i><em style="height:${Math.max(10,Math.min(100,Number(item.score)||0))}%"></em></i><b>${Math.round(Number(item.score)||0)}</b></article>`).join('')}</div>`:'<p class="muted">Ingen timeprognose tilgjengelig akkurat nå.</p>';
  const sourceLabels=(rec.sources||[]).map(src=>src.label).filter(Boolean).slice(0,2).join(' · ');
  const referenceExpired=zone.waterReference?.usedInBiteGuide&&waterReadingIsStale(zone.waterReference.waterTemp);
  const waterTempLabel=Number.isFinite(rec.waterTemp)&&!referenceExpired
    ? `${rec.waterTemp.toFixed(1).replace('.',',')} °C ${zone.fishType&&!freshwaterFishTypes.has(zone.fishType)?'modellert sjøtemperatur':'vann'}`
    : 'Vanntemperatur ukjent';
  const context=[rec.clarity?.label,waterTempLabel].filter(Boolean).join(' · ');
  const plan=rec.seaPlan||{},inputs=rec.inputSummary||{},light=plan.light||{},flow=plan.flow||{};
  const fmt=(v,unit='',digits=1)=>Number.isFinite(v)?v.toLocaleString('nb-NO',{maximumFractionDigits:digits})+unit:'Ukjent';
  const factors=[
    ['Lys',light.label||rec.lightMode||'Ukjent'],
    ['Solhøyde',fmt(light.elevation,'°')],
    ['Solstråling',fmt(light.solarEvidence?.irradiance??inputs.solarRadiation,' W/m²',0)],
    ['Skydekke',fmt(inputs.cloud,' %',0)],
    ['Vind',fmt(inputs.wind,' m/s')+' · '+fmt(inputs.windDirection,'°',0)],
    ['Vindkast (modell)',fmt(inputs.windGust,' m/s')],
    ['Bølger',fmt(inputs.waveHeight,' m',2)+' · '+fmt(inputs.waveDirection,'°',0)],
    ['Strøm',fmt(Number.isFinite(inputs.currentVelocity)?inputs.currentVelocity/3.6:null,' m/s',2)+' · '+fmt(inputs.currentDirection,'°',0)],
    ['Vannstand neste 3 t',fmt(Number.isFinite(inputs.tideTrend3h)?inputs.tideTrend3h*100:null,' cm',0)],
    ['Vannstand (kontekst)',fmt(Number.isFinite(inputs.seaLevel)?inputs.seaLevel*100:null,' cm '+(inputs.seaLevelReference||''),0)],
    ['Mot land / grunnere vann',fmt(flow.shallowBearing,'°',0)],
    ['Modellert vindeksponering',Number.isFinite(flow.windExposure)?fmt(flow.windExposure*100,' %',0):'Ukjent'],
    ['Bunndybde',fmt(inputs.depthMeters,' m')],
    ['Vanntemperatur',fmt(inputs.waterTemp,' °C')],
    ['Anbefalt agnvekt',Array.isArray(plan.weightRange)?plan.weightRange.join('–')+' g':'Ikke beregnet']
  ];
  const conditionsHtml=rec.inputSummary?`<div class="bite-rec bite-rec-profile"><section><b>Dette ligger bak slukvalget</b><small>Beregnet ${escapeHtml(formatSourceTime(rec.analysisAt))} · automatisk ny analyse ca. hvert 10. minutt når appen er åpen.</small><div class="lure-score-grid">${factors.map(([label,value])=>`<span><small>${escapeHtml(label)}</small><b>${escapeHtml(value)}</b></span>`).join('')}</div><small>Vindkilde: ${escapeHtml(inputs.windSource||'Ukjent')} · ${escapeHtml(formatSourceTime(inputs.windTime))}${Number.isFinite(inputs.windSampleDistanceKm)?' · modelloppslag '+fmt(inputs.windSampleDistanceKm,' km',2)+' unna':''}.</small><small>${escapeHtml(light.solarEvidence?`Solstråling ${light.solarEvidence.irradiance} W/m² · ${light.solarEvidence.station} · ${light.solarEvidence.distanceKm} km · ${formatSourceTime(light.solarEvidence.time)} (${light.solarEvidence.modeled?'modellert, ikke måling':'vektet regional referanse'})`:light.basis||'Beregnet lys, ingen målt solstråling brukt.')}</small><small>${escapeHtml(flow.basis||'Vær og temperatur er kildedata; sikt er estimert.')}</small><small>Vanntemperatur: ${escapeHtml(inputs.waterTempSource||'Kilde ikke angitt')}. Trykktrend og månefase er ikke direkte fargevalg.</small></section></div>`:'';
  const refs=Array.isArray(guide.references)?guide.references:[];
  const referenceHtml=refs.length?`<div class="bite-reference-wrap"><div class="bite-reference-head"><b>REFERANSEAGN · IKKE FRA DIN SLUKBOKS</b><span>${guide.referenceAudit?escapeHtml(String(guide.referenceAudit.evaluated))+' profiler vurdert · '+escapeHtml(String(guide.referenceAudit.feasible))+' aktuelle · ':''}Illustrasjoner er ikke produktfoto</span></div><div class="bite-reference-grid">${refs.map((ref,index)=>`<article class="bite-reference-card"><div class="bite-ref-mode">${escapeHtml(ref.mode||`Alternativ ${index+1}`)}</div>${ref.image?`<img class="zoomable-lure" src="${escapeHtml(ref.image)}" alt="Referanseagn: ${escapeHtml(ref.title||ref.type||'sluk')}" loading="lazy" tabindex="0">`:''}<div><b>${escapeHtml(ref.title||ref.type||'Referanseagn')}</b>${lureColourLineHtml(ref.color)}${lureSizeLineHtml('Størrelse / vekt',ref.size)}<p>${escapeHtml(ref.why||'')}</p>${ref.sourceLabel?`<em>${escapeHtml(ref.sourceLabel)}${ref.colorSourceLabel&&ref.colorSourceLabel!==ref.sourceLabel?' · '+escapeHtml(ref.colorSourceLabel):''}</em>`:''}</div></article>`).join('')}</div></div>`:'';
  return `<details class="zone-detail bite-guide-detail" data-pane="biteguide"><summary><span>🎯 BiteGuide</span><small>${score}/100 · best ${best}</small></summary><div class="bite-score-card"><strong>${score}</strong><div><b>${escapeHtml(guide.label||'Huggforhold')}</b><small>Best neste timer: ${best}${Number.isFinite(Number(rec.confidence))?` · datatillit ${Math.round(Number(rec.confidence))}%`:''}</small></div></div>${bars}<div class="bite-rec bite-rec-profile"><section><span>ANBEFALT PROFIL · UAVHENGIG AV DIN SLUKBOKS</span><b>${escapeHtml(rec.type||'Sluk/wobbler')}</b><p><strong>Farge:</strong> ${escapeHtml(rec.color||'–')}<br><strong>Størrelse:</strong> ${escapeHtml(rec.size||'–')}${rec.targetDepth?`<br><strong>Måldybde:</strong> ${escapeHtml(rec.targetDepth)}`:''}${Number.isFinite(Number(rec.activity))?`<br><strong>Aktivitetsnivå:</strong> ${Math.round(Number(rec.activity))}/100`:''}${rec.habitatClass?`<br><strong>Mikrohabitat:</strong> ${escapeHtml(rec.habitatClass)}`:''}${context?`<br><strong>Forhold:</strong> ${escapeHtml(context)}`:''}</p><small>${escapeHtml(rec.method||'')}</small>${rec.whyNow?`<p class="bite-why">${escapeHtml(rec.whyNow)}</p>`:''}${sourceLabels?`<em>Grunnlag: ${escapeHtml(sourceLabels)}</em>`:''}</section></div>${conditionsHtml}${referenceHtml}${biteGuideWaterReferenceHtml(zone.waterReference)}<p class="detail-caveat">${escapeHtml(guide.disclaimer||'Veiledende score – ingen garanti for fangst.')}</p></details>`;
}

function lureComponentStripHtml(lure={}){
  const c=lure.componentScores||{};
  const items=[['Art',c.species],['Type',c.type],['Habitat',c.habitat],['Dybde',c.depth],['Størrelse',c.size],['Vekt',c.weight],['Temperatur',c.tempSeason],['Lys/sikt',c.color],['Vind',c.windWater]];
  const valid=items.filter(([,v])=>Number.isFinite(v));if(!valid.length)return '';
  return `<div class="lure-score-grid">${valid.map(([label,value])=>`<span><small>${escapeHtml(label)}</small><b>${Math.round(Number(value))}</b></span>`).join('')}</div>`;
}
function lureDetailsHtml(lure={},presentation={},fly={}){
  const match=(lure.matchReasons||[]).slice(0,4).join(' · ');
  const personal=lure.personalHistory?.reason||'';
  const quality=lure.matchQuality|| (Number(lure.matchScore)>=88?'Svært god':Number(lure.matchScore)>=74?'God':'Brukbar');
  const weak=Number.isFinite(Number(lure.matchScore))&&Number(lure.matchScore)<70;
  const model=lure.modelIdentification&& !/ikke fastslått/i.test(lure.modelIdentification)?lure.modelIdentification:'';
  const rankedAlternatives=Array.isArray(lure.alternatives)?lure.alternatives.slice(0,9):[];
  const count=1+rankedAlternatives.length;
  const clarity=lure.idealProfile?.clarity;
  const rankingNote=clarity?.label?clarity.label+(clarity.reason?' – '+clarity.reason:''):'Ingen direkte siktmåling';
  return `<details class="zone-detail lure-detail" data-pane="sluk"><summary><span>🎣 Sluk fra min boks · ${count} rangert</span><small>${escapeHtml(quality)} match · ${Number.isFinite(Number(lure.matchScore))?Math.round(Number(lure.matchScore)):'–'}/100</small></summary>${weak?`<p class="own-lure-warning">Du har ingen sterk match til idealprofilen her. Dette er nærmeste alternativ i slukboksen.</p>`:''}<div class="lean-lure" data-owned-rank="1" data-owned-id="${escapeHtml(lure.id||'')}" data-owned-score="${Number.isFinite(lure.matchScore)?lure.matchScore:''}"><img class="zoomable-lure" src="${escapeHtml(lure.image||'')}" alt="${escapeHtml(lure.name||lure.type||'Anbefalt sluk')}" tabindex="0"><div><span>1. PLASS · DITT FAKTISKE FOTO · ${Number.isFinite(lure.matchScore)?Math.round(lure.matchScore)+'/100':'Ukjent match'}</span><b>${escapeHtml(lure.name||lure.type||'Anbefalt agn')}</b>${lureColourLineHtml(lure.color)}${lureSizeLineHtml('Vekt',lure.weight)}${model?`<p><strong>Identifisert som:</strong> ${escapeHtml(model)}</p>`:''}${match?`<p><strong>Hvorfor:</strong> ${escapeHtml(match)}</p>`:''}${personal?`<p><strong>Egen logg:</strong> ${escapeHtml(personal)}</p>`:''}</div></div>${lureComponentStripHtml(lure)}${lure.rankingAudit?`<p class="strategy-confidence">${escapeHtml(String(lure.rankingAudit.evaluated))} av ${escapeHtml(String(lure.rankingAudit.inventory))} agn vurdert for valgt art. ${escapeHtml(String(lure.rankingAudit.notEligible))} utenfor kandidatgruppen.</p>`:''}${Number.isFinite(Number(lure.engineConfidence))?`<p class="strategy-confidence">Strategimotorens datatillit: <b>${Math.round(Number(lure.engineConfidence))}%</b>. Matchscoren er absolutt – den blir ikke tvunget opp til 100 bare fordi dette er beste sluk i boksen.</p>`:''}<p class="strategy-confidence owned-ranking-note"><b>${count} ulike foto fra din egen slukboks.</b> Rangert etter match mot forholdene: sted, art, dybde, lys, vind, temperatur og antatt sikt. ${escapeHtml(rankingNote)}. ${personal?'Førstevalget er også påvirket av din fangstlogg. ':''}${count<10?'Færre enn ti egnede, ulike foto i kandidatgruppen eller en eldre lagret analyse.':''}</p>${leanAlternativeLures(rankedAlternatives)}<div class="quick-advice"><b>Fisk slik</b><p>${escapeHtml(presentation.method||presentation.band||'Fisk av sonen systematisk og varier tempo og dybde.')}</p>${presentation.band?`<small>Måldybde: ${escapeHtml(presentation.band)}</small>`:''}${fly.recommended?`<small>Opphengerflue: ${escapeHtml(fly.pattern||'Ja')}${fly.color?' · '+escapeHtml(fly.color):''}</small>`:''}</div></details>`;
}
function analysisDetailsHtml(zone={}){
  const analysis=zone.analysis||{},habitat=zone.habitat||{},legal=zone.legal||{};
  return `<div class="selected-detail-stack">${nationalContextHtml(zone)}<details class="zone-detail" data-pane="forhold" open><summary><span>📍 Hvorfor akkurat her</span><small>kort analyse</small></summary><div class="detail-columns"><section><b>Habitat/struktur</b>${factorRowsHtml(analysis.habitatFactors||[])}</section><section><b>Forhold nå</b>${factorRowsHtml(analysis.liveFactors||[])}</section></div></details><details class="zone-detail depth-detail" data-pane="forhold"><summary><span>🌊 Dybde og struktur</span><small>${escapeHtml(zone.structure?.label||'profil')}</small></summary>${quickStructureHtml(zone)}</details><details class="zone-detail" data-pane="mer" open><summary><span>⚠️ Regler</span><small>${legal.blocked?'SPERRET':'kontroll'}</small></summary>${legalDetailHtml(legal)}</details><details class="zone-detail" data-pane="forhold"><summary><span>ℹ️ Mer analyse</span><small>${Math.round(zone.dataQuality?.confidence??analysis.confidence??0)} % data</small></summary><div class="detail-columns"><section><b>Habitatdata</b>${habitatDetailHtml(habitat)}</section><section><b>Datagrunnlag</b>${confidenceDetailHtml(zone)}</section></div></details></div>`;
}
// REV69: kompakt sammendrag for bunnarket – beste sluk og de neste alternativene.
function sheetPeekHtml(zone={},lure={}){
  if(!lure||(!lure.name&&!lure.type&&!lure.image))return '';
  const score=Number.isFinite(Number(lure.matchScore))?Math.round(Number(lure.matchScore)):null;
  const reasons=(lure.matchReasons||[]).slice(0,2).join(' · ');
  const alts=Array.isArray(lure.alternatives)?lure.alternatives.slice(0,9):[];
  const legal=zone.legal||{};
  return `<div class="sheet-peek">${legal.blocked?'<p class="peek-blocked">Fiske er sperret her. Se Regler under Mer.</p>':''}<div class="peek-lure"><img class="zoomable-lure" src="${escapeHtml(lure.image||'')}" alt="${escapeHtml(lure.name||lure.type||'Beste sluk')}" tabindex="0"><div><small>Beste sluk fra boksen din</small><b>${escapeHtml(lure.name||lure.type||'Anbefalt agn')}</b>${reasons?`<span>${escapeHtml(reasons)}</span>`:''}</div><strong>${score??'–'}</strong></div>${alts.length?`<div class="peek-alts">${alts.slice(0,3).map(alt=>`<img class="zoomable-lure" src="${escapeHtml(alt.image||'')}" alt="${escapeHtml(alt.name||alt.type||'Alternativ sluk')}" loading="lazy" tabindex="0">`).join('')}<button type="button" class="secondary" data-open-tab="sluk">Alle ${1+alts.length} ›</button></div>`:''}</div>`;
}
const sheetTabKey='fiste-guiden-sheet-tab-v1';
const sheetTabs=['sluk','biteguide','punkter','forhold','mer'];
const sheetPrimaryPane={sluk:'#selectedZone .lure-detail',biteguide:'#selectedZone .bite-guide-detail',punkter:'#topZonesPanel'};
function openSheetPrimary(tab){const el=sheetPrimaryPane[tab]&&document.querySelector(sheetPrimaryPane[tab]);if(el&&!el.open)el.open=true;}
function setSheetState(state){const aside=$('results');if(!aside)return;aside.dataset.sheet=state;if(aside.parentElement)aside.parentElement.dataset.sheet=state;$('sheetHandle')?.setAttribute('aria-expanded',String(state!=='peek'&&state!=='min'));}
function setSheetTab(tab,{expand=true}={}){
  const aside=$('results');if(!aside||!sheetTabs.includes(tab))return;
  aside.dataset.tab=tab;
  document.querySelectorAll('#sheetTabs [data-tab]').forEach(btn=>btn.setAttribute('aria-selected',String(btn.dataset.tab===tab)));
  openSheetPrimary(tab);
  try{localStorage.setItem(sheetTabKey,tab);}catch{}
  if(expand&&(aside.dataset.sheet==='peek'||aside.dataset.sheet==='min'))setSheetState('half');
}
function renderSelectedZone(zone){
  const holder=$('selectedZone');if(!holder)return;
  if(!zone){holder.innerHTML='<span class="card-label">VALGT PUNKT</span><h2>Ingen sikker sone i utsnittet</h2><p class="muted">Flytt kartet eller zoom litt ut.</p>';return;}
  const lure=zone.lure||{},presentation=lure.presentation||{},fly=lure.dropperFly||{};
  const fish=zone.fishType||$('fishType').value,fishLabel=zone.fishLabel||fishLabels[fish]||fish;
  const number=Math.max(1,latestZones.findIndex(x=>x.id===zone.id)+1);
  const distance=Number.isFinite(zone.distanceM)?formatDistance(zone.distanceM):'Ingen avstandsgrense';
  const summary=compactReasonText(zone.analysis?.summary||zone.reason||'');
  const cast=castForZone(zone);
  const castInfo=cast?`<div class="selected-cast"><b>↗ ${zone.fishingMode==='shore'?'Fra land: ':''}Kast ${Math.round(cast.bearing)}° · ca. ${Math.round(cast.lengthM)} m</b><small>${escapeHtml(cast.basis||'Veiledende kasteretning. Kontroller lokale forhold.')}</small></div>`:'<p class="selected-cast-unknown">Ingen sikker kasteretning beregnet for punktet.</p>';
  const photo=zone.photoHint;
  const photoHint=photo?`<div class="photo-hint"><b>${escapeHtml(photo.label)}</b><br>${escapeHtml(photo.detail)} Tolket fra flyfoto. Se Dybde og struktur for eventuell NVE-dybde.<br><button class="secondary" type="button" id="selectedAerial">Vis punkt på flyfoto</button></div>`:'';
  holder.innerHTML=`<div class="selected-title-row"><div><span class="card-label">#${number} · ${escapeHtml(fishLabel)}</span><h2>${escapeHtml(zone.waterName||zone.name||'Anbefalt sone')}</h2></div><strong class="score-badge">${Math.round(zone.score||0)}/100</strong></div><div class="selected-chips"><span>${escapeHtml(zone.name||'')}</span><span>${escapeHtml(distance)}</span>${zone.fishingMode==='shore'?`<span>Landfiske · ${Math.ceil(zone.shore?.distanceM||0)} m fra ${zone.shore?.method==='terrain'?'landprøve (beregnet)':'kartlagt strand'}</span>`:'<span>Båtfiske</span>'}</div>${sheetPeekHtml(zone,lure)}${castInfo}<p class="selected-reason" data-pane="forhold">${escapeHtml(summary)}</p><div data-pane="forhold">${photoHint}</div>${biteGuideHtml(zone)}${lureDetailsHtml(lure,presentation,fly)}${analysisDetailsHtml(zone)}<button class="secondary selected-map-button" type="button" id="selectedGo">Vis punkt på kartet</button>`;
  openSheetPrimary($('results')?.dataset.tab||'sluk');
  $('selectedGo')?.addEventListener('click',()=>focusMapOnZone(zone,15));
  $('selectedAerial')?.addEventListener('click',()=>openAerialMap(zone.marker,16));
  const depthDetails=holder.querySelector('.depth-detail');
  depthDetails?.addEventListener('toggle',()=>{if(depthDetails.open)loadDepthProfileForZone(zone,depthDetails.querySelector('[data-depth-profile]'));});
}
function selectZone(zoneId,{scroll=false,syncPhoto=true}={}) {
  selectedZoneId=zoneId;
  document.querySelectorAll('.zone-row').forEach(row=>row.classList.toggle('selected',row.dataset.zone===zoneId));
  zoneLayer.eachLayer(layer=>{if(!layer._zoneId||typeof layer.setStyle!=='function')return;layer.setStyle({weight:layer._zoneId===zoneId?4:2,fillOpacity:(layer._zoneId===zoneId ? .48 : .24)});});
  const selected=latestZones.find(zone=>zone.id===zoneId);
  renderSelectedZone(selected||null);
  drawNavigation(latestZones);
  if(selected?.conditions){
    latestWeather=selected.conditions.weather;latestMarine=selected.conditions.marine;
    renderWeather(latestWeather);renderMarine(latestMarine,latestMoon);
    renderSources(latestWeather,latestAnalysis?.stats||{},latestAnalysis?.observations||{},selected);
    renderHydrology(selected.waterReference);renderConditionVectors();
  }
  if(selected?.marker)coastalPanel?.refresh({point:liveActive&&livePosition?livePosition:selected.marker});
  if(syncPhoto&&selected?.marker)syncAerialCompare(selected.marker,Math.max(15,map.getZoom()-1));
  if(selected&&!$('catchPlace').value) $('catchPlace').value=selected?.waterName||selected?.name||'';
  if(selected&&!$('catchLure').value) $('catchLure').value=lureText(selected);
  if(selected?.fishType&&$('fishType').value==='all') $('catchFish').value=selected.fishType;
  sync3DZones();
  if(scroll){const target=$('selectedZoneCard');if(window.innerWidth<1000)target?.scrollIntoView({behavior:'smooth',block:'start'});else $('results')?.scrollTo({top:0,behavior:'smooth'});}
}
function renderZones(zones) {
  zones=applyPersonalRanking(zones).map(applyPersonalLureHistory).slice(0,10);latestZones=zones;zoneLayer.clearLayers();drawNavigation(zones);$('zoneCount').textContent=`${zones.length} soner`;
  if(!zones.length){selectedZoneId=null;renderSelectedZone(null);sync3DZones();const radius=Number($('baseRadius').value)||0;$('zones').innerHTML=currentAnalysisBase()&&radius?`<div class="empty"><b>Ingen sone innen ${escapeHtml(formatDistance(radius))}</b><span>Klikk et nytt referansepunkt eller øk avstanden.</span></div>`:'<div class="empty"><b>Ingen sikre soner i utsnittet</b><span>Flytt kartet litt eller zoom nærmere vann.</span></div>';return;}
  const allMode=$('fishType').value==='all';
  $('zones').innerHTML=zones.map((zone,index)=>{const fish=zone.fishType||$('fishType').value,fishBadge=allMode?`<span class="species-badge species-badge-${fish}">${escapeHtml(zone.fishLabel||fishLabels[fish]||fish)}</span>`:'';return `<button type="button" class="zone-row lean-zone-row" data-zone="${zone.id}"><span class="zone-rank">${index+1}</span><span class="lean-zone-copy"><b>${escapeHtml(zone.waterName||`Sone ${index+1}`)}</b><small>${escapeHtml(zone.name||'')}</small>${fishBadge}</span><span class="lean-zone-lure">${zone.lure?.image?`<img src="${escapeHtml(zone.lure.image)}" alt="" loading="lazy">`:''}<small>${escapeHtml(zone.lure?.name||zone.lure?.type||'')}</small></span><strong>${Math.round(zone.score||0)}</strong></button>`;}).join('');
  zones.forEach((zone,index)=>{const fish=zone.fishType||$('fishType').value,mapColor=allMode?(speciesColors[fish]||scoreColor(zone.score)):scoreColor(zone.score);const marker=L.circleMarker([zone.marker.lat,zone.marker.lon],{radius:7,color:'#10251f',weight:2,fillColor:mapColor,fillOpacity:1,opacity:1}).bindTooltip(String(index+1),{permanent:true,direction:'center',className:`zone-number ${allMode?`zone-number-${fish}`:''}`});const layer=Array.isArray(zone.polygon)&&zone.polygon.length>=3?L.polygon(zone.polygon,{color:mapColor,weight:2,fillColor:mapColor,fillOpacity:.24,opacity:.96}):L.circleMarker([zone.marker.lat,zone.marker.lon],{radius:15,color:mapColor,weight:2,fillColor:mapColor,fillOpacity:.10,opacity:.96});layer._zoneId=zone.id;marker._zoneId=zone.id;layer.on('click',e=>{if(e.originalEvent)L.DomEvent.stopPropagation(e.originalEvent);selectZone(zone.id,{scroll:false});});marker.on('click',e=>{if(e.originalEvent)L.DomEvent.stopPropagation(e.originalEvent);selectZone(zone.id,{scroll:false});});layer.addTo(zoneLayer);marker.addTo(zoneLayer);document.querySelector(`[data-zone="${zone.id}"]`)?.addEventListener('click',()=>{selectZone(zone.id,{scroll:false});focusMapOnZone(zone,15);});});
  if(!zones.some(z=>z.id===selectedZoneId))selectedZoneId=zones[0].id;selectZone(selectedZoneId,{syncPhoto:false});sync3DZones();sync3DReferenceAndLive();
}
async function loadZones({ immediate=false }={}) {
  if(!Object.hasOwn(fishLabels,$('fishType').value)) {
    clearTimeout(timer); ++analysisRequestId;controller?.abort(); analysisInFlight=false; zoneLayer.clearLayers(); navigationLayer.clearLayers(); latestZones=[]; selectedZoneId=null;sync3DZones();
    $('zones').innerHTML='<div class="empty"><b>Velg fisketype</b><span>Velg art i nedtrekksmenyen for å starte kartanalysen.</span></div>';
    $('mask').textContent='Velg fisketype for å starte analysen.';
    setState('ready','Velg fisketype for å starte.');
    return;
  }
  clearTimeout(timer);
  const requestId=++analysisRequestId;controller?.abort();
  lastAnalysisAttempt=Date.now();analysisInFlight=true;
  timer = setTimeout(async () => {
    const requestController=new AbortController();controller=requestController;
    const bounds = map.getBounds();
    const bbox = [bounds.getWest(),bounds.getSouth(),bounds.getEast(),bounds.getNorth()].join(',');
    const allMode=$('fishType').value==='all';
    const freshwater=freshwaterFishTypes.has($('fishType').value);
    setState('loading',allMode?'Analyserer sjøørret, makrell og sei samtidig …':freshwater ? 'Analyserer vannkant, vind og ferskvannsforhold …' : 'Analyserer kyst, vind og sjøforhold …');
    $('zones').setAttribute('aria-busy','true');
    // While the server wakes or works, show the last saved analysis for this area at once.
    if(!latestAnalysis){const saved=readCachedAnalysis();if(saved)applyAnalysisData(saved.data,{cached:true});}
    // Only say the server is starting when /api/health really does not answer; a slow analysis on a running server gets a neutral text.
    // REV72: en travel server (analysen holder CPU-en) svarer ofte ikke på /api/health innen få sekunder. Én feil betyr derfor ikke at serveren sover:
    // bannerteksten vises først etter flere sammenhengende feil på rad (se serverLooksAsleep).
    let slowNotice=0,healthFailures=0;
    const probeServer=async()=>{
      if(requestId!==analysisRequestId||!analysisInFlight||requestController.signal.aborted)return;
      let awake=false;
      try{const r=await fetch('/api/health',{cache:'no-store',signal:AbortSignal.timeout(8000)});awake=r.ok;}catch{}
      if(requestId!==analysisRequestId||!analysisInFlight||requestController.signal.aborted)return;
      healthFailures=awake?0:healthFailures+1;
      if(!serverLooksAsleep(healthFailures))setState('loading',latestAnalysis?'Henter nye punkter … viser sist lagrede imens.':'Henter punkter, første søk i et nytt område kan ta litt tid …');
      else setState('loading',latestAnalysis?'Serveren starter etter pause … viser sist lagrede punkter imens.':'Serveren starter etter pause, det kan ta opptil ett minutt …');
      slowNotice=setTimeout(probeServer,5000);
    };
    slowNotice=setTimeout(probeServer,6000);
    requestController.signal.addEventListener('abort',()=>clearTimeout(slowNotice));
    try {
      const searchParams = new URLSearchParams({ bbox, zoom:String(Math.max(7,Math.min(18,Math.round(map.getZoom())))), limit:'10' });
      searchParams.set('fish', $('fishType').value);
      searchParams.set('goal',$('fishGoal').value);
      searchParams.set('fishingMode',$('fishingMode').value);
      const radius=Number($('baseRadius').value)||0;
      const analysisBase=currentAnalysisBase();
      if(analysisBase){searchParams.set('baseLat',String(analysisBase.lat));searchParams.set('baseLon',String(analysisBase.lon));if(radius)searchParams.set('radiusM',String(radius));}
      let response=null,data=null,lastError=null;
      for(let attempt=0;attempt<2;attempt++){
        try{response=await fetch(`/api/zones?${searchParams}`,{cache:'no-store',signal:requestController.signal,headers:{Accept:'application/json'}});data=await response.json();if(!response.ok)throw new Error(data.error||`API-feil ${response.status}`);lastError=null;break;}catch(error){if(error.name==='AbortError')throw error;lastError=error;if(attempt===0)await new Promise(resolve=>setTimeout(resolve,450));}
      }
      if(lastError)throw lastError;
      if(requestId!==analysisRequestId||requestController.signal.aborted)return;
      if(data.stats?.fishingMode!==$('fishingMode').value)throw new Error('Serveren har ikke oppdatert fiskemåten. Prøv igjen etter oppdatering.');
      applyAnalysisData(data);cacheAnalysis(data);clearTransientWarnings();
      setState('ready',`Oppdatert ${new Date().toLocaleTimeString('no-NO',{hour:'2-digit',minute:'2-digit'})} · ${(data.zones || []).length} soner`);
    } catch (error) {
      if (error.name === 'AbortError'||requestId!==analysisRequestId||requestController.signal.aborted) return;
      const offline = navigator.onLine===false;
      const cached=readCachedAnalysis();
      if(cached){applyAnalysisData(cached.data,{cached:true,offline,errorMessage:error.message});setState('ready',offline?`Offline · sist lagret ${formatSourceTime(cached.savedAt)}`:`Midlertidig datafeil · viser sist lagret ${formatSourceTime(cached.savedAt)}`);}
      else{setWarning('analysis-error',offline?'Ingen nettforbindelse.':'Analysen kunne ikke oppdateres akkurat nå.');setState('error',offline ? 'Du er offline og har ingen lagret analyse for dette området.' : `Kunne ikke oppdatere: ${error.message}`);$('zones').innerHTML = `<div class="empty error"><b>${offline ? 'Ingen nettforbindelse' : 'Midlertidig analysefeil'}</b><span>Prøv igjen. Kartet kan fortsatt brukes.</span></div>`;}
    } finally { clearTimeout(slowNotice); if(requestId===analysisRequestId){analysisInFlight=false;$('zones').setAttribute('aria-busy','false');} }
  }, immediate ? 0 : 550);
}
function updateFilterSummary(){
  const target=$('filterSummary');if(!target)return;
  const fish=$('fishType')?.selectedOptions?.[0]?.textContent?.trim()||'Fisk';
  const mapName=$('mapStyle')?.selectedOptions?.[0]?.textContent?.trim()||'Kart';
  target.textContent=`${fish} · ${$('fishingMode').value==='shore'?'Land (60 m)':'Båt'} · ${mapName}`;
}
function serverLooksAsleep(consecutiveFailures,needed=3){return consecutiveFailures>=needed;}
function configureMobilePanels(){
  const filter=$('filterPanel');
  if(filter) filter.open=false;
  updateFilterSummary();
}
// ResizeObserver/invalidateSize can emit moveend without user interaction.
// Listening to dragend instead prevents a render → resize → reload feedback loop.
map.on('click',event=>{setBasePoint(event.latlng,{label:'Kartklikk',focus:false});setState('ready','Kartklikk satt som referansepunkt. Oppdaterer 10 beste soner …');if(freshwaterFishTypes.has($('fishType').value)&&$('mapStyle').value==='fishing')loadFreshwaterDepthOverlay({force:true});});
function followMapSearchCenter(){
  // Manual map search follows the viewed location; a live GPS fix remains the anchor.
  if(liveActive||!basePoint||!(Number($('baseRadius').value)>0))return;
  const c=map.getCenter();
  if(distanceKm(basePoint,{lat:c.lat,lon:c.lng})<.025)return;
  basePoint={lat:c.lat,lon:c.lng};if(baseMarker)baseMarker.setLatLng(c).setTooltipContent('Kartets søkepunkt');updateBaseRadiusCircle();sync3DReferenceAndLive();
}
map.on('dragend zoomend', (event) => {if(threeDSyncing)return;if(event.type==='dragend')followMapSearchCenter();syncAerialCompare();saveUiState();renderConditionVectors();if(showBoatRamps)loadBoatRamps();if(showNationalSeaTrout)loadNationalSeaTrout();if(freshwaterFishTypes.has($('fishType').value)&&$('mapStyle').value==='fishing')loadFreshwaterDepthOverlay();loadZones();scheduleBathyRefresh(750);scheduleNative3DRefresh(750);});
$('locate').addEventListener('click', () => { setState('locating','Finner posisjonen din …'); map.locate({ setView:true, maxZoom:14, enableHighAccuracy:true }); });
$('live').addEventListener('click',startLiveMode);
$('retry').addEventListener('click', () => loadZones({immediate:true}));
$('fishType').addEventListener('change', () => { if($('fishType').value!=='all') $('catchFish').value=$('fishType').value; if(!['aerial','satellite'].includes($('mapStyle').value)) $('mapStyle').value='fishing'; updateFilterSummary(); renderFishingInsights(); updateWaterModeUI(); loadNationalSeaTrout({force:true}); saveUiState(); loadZones({immediate:true}); });
$('fishGoal').addEventListener('change',()=>{saveUiState();loadZones({immediate:true});});
$('fishingMode').addEventListener('change',()=>{saveUiState();updateFilterSummary();selectedZoneId=null;renderZones([]);loadZones({immediate:true});});
$('baseRadius').addEventListener('change',()=>{saveUiState();updateBaseRadiusCircle();if(basePoint&&Number($('baseRadius').value)>0)focusBaseRadius();loadZones({immediate:true});scheduleNative3DRefresh(350);});
$('setBase').addEventListener('click',()=>{if(basePoint)clearBasePoint();else setBasePoint(map.getCenter(),{label:'Valgt base'});});
$('mapStyle').addEventListener('change',()=>{updateFilterSummary();updateMapLegend();applyMapStyle();saveUiState();});
$('showAerial').addEventListener('click',()=>{$('mapStyle').value=$('mapStyle').value==='aerial'?'fishing':'aerial';updateFilterSummary();updateMapLegend();applyMapStyle();});
$('aerialCompareCenter').addEventListener('click',()=>syncAerialCompare());
$('aerialCompareExpand').addEventListener('click',()=>{const url=new URL($('aerialCompareExternal').href);const [lat,lng]=(url.searchParams.get('c')||'').split(',').map(Number);if(Number.isFinite(lat)&&Number.isFinite(lng))openAerialMap({lat,lng},Number(url.searchParams.get('z')));else openAerialMap();});
$('aerialViewer').addEventListener('close',()=>$('aerialFrame').removeAttribute('src'));
$('threeDTopView')?.addEventListener('click',()=>{if(threeDMap)threeDMap.easeTo({pitch:0,bearing:0,duration:450});else native3DCamera('top');});
$('threeDOverlayMode')?.addEventListener('change',()=>{if(native3DActiveNow()&&nativeThreeDScene)void loadBathyOverlay(nativeThreeDScene,renderNative3DCanvas);});
$('threeDAreaMode')?.addEventListener('change',()=>scheduleNative3DRefresh(0));
$('threeDRefresh')?.addEventListener('click',()=>scheduleNative3DRefresh(0));
$('bathyTopView')?.addEventListener('click',()=>bathyCamera('top'));
$('bathyPitchView')?.addEventListener('click',()=>bathyCamera('pitch'));
$('bathyResetView')?.addEventListener('click',()=>bathyResetView());
$('bathyRefresh')?.addEventListener('click',()=>refreshBathy3D());
$('bathyPanel')?.addEventListener('toggle',()=>{$('bathyPanel').open?enableBathy3D():disableBathy3D();});
$('threeDPitchView')?.addEventListener('click',()=>{if(threeDMap)threeDMap.easeTo({pitch:62,bearing:-18,duration:450});else native3DCamera('pitch');});
$('sourceSpotToggle').addEventListener('click',()=>{showSourceSpots=!showSourceSpots;$('sourceSpotToggle').setAttribute('aria-pressed',String(showSourceSpots));$('sourceSpotToggle').classList.toggle('layer-active',showSourceSpots);$('sourceSpotToggle').textContent=showSourceSpots?'Kirkøy-steder':'Vis Kirkøy-steder';renderReferenceLayers();});
$('restrictionToggle').addEventListener('click',()=>{showRestrictions=!showRestrictions;$('restrictionToggle').setAttribute('aria-pressed',String(showRestrictions));$('restrictionToggle').classList.toggle('restriction-active',showRestrictions);$('restrictionToggle').textContent=showRestrictions?'Fredningsgrenser':'Vis fredningsgrenser';renderReferenceLayers();});
$('conditionToggle').addEventListener('click',()=>{showConditionVectors=!showConditionVectors;$('conditionToggle').setAttribute('aria-pressed',String(showConditionVectors));$('conditionToggle').classList.toggle('layer-active',showConditionVectors);$('conditionToggle').textContent=showConditionVectors?'Skjul vind/strøm':'Vind/strøm';renderConditionVectors();});
$('boatRampToggle').addEventListener('click',()=>{showBoatRamps=!showBoatRamps;$('boatRampToggle').setAttribute('aria-pressed',String(showBoatRamps));$('boatRampToggle').classList.toggle('layer-active',showBoatRamps);$('boatRampToggle').textContent=showBoatRamps?'Skjul båtramper':'Båtramper';if(showBoatRamps)loadBoatRamps();else{boatRampLayer.clearLayers();clearWarning('ramps');}});
$('nationalSeaTroutToggle')?.addEventListener('click',()=>{showNationalSeaTrout=!showNationalSeaTrout;$('nationalSeaTroutToggle').setAttribute('aria-pressed',String(showNationalSeaTrout));$('nationalSeaTroutToggle').classList.toggle('layer-active',showNationalSeaTrout);$('nationalSeaTroutToggle').textContent=showNationalSeaTrout?'Sjøørretbekker Norge':'Vis sjøørretbekker Norge';saveUiState();if(showNationalSeaTrout)loadNationalSeaTrout({force:true});else{nationalSeaTroutController?.abort();nationalSeaTroutLayer.clearLayers();nationalSeaTroutFeatures=[];if($('nationalSeaTroutStatus'))$('nationalSeaTroutStatus').hidden=true;}});
$('closeLureViewer').addEventListener('click', () => { lureViewer.close(); if(lureViewerHistoryActive){lureViewerHistoryActive=false;history.back();} });
lureViewer.addEventListener('click', event => { if (event.target === lureViewer){ lureViewer.close(); if(lureViewerHistoryActive){lureViewerHistoryActive=false;history.back();} } });
window.addEventListener('popstate',()=>{ if(lureViewer.open){lureViewerHistoryActive=false;lureViewer.close();} });
document.addEventListener('click', event => { const image=event.target.closest?.('.zoomable-lure'); if (!image) return; event.preventDefault(); event.stopPropagation(); openLureViewer(image.currentSrc || image.src, image.alt); }, true);
document.addEventListener('click', event => { const button=event.target.closest?.('.popup-details'); if(!button) return; event.preventDefault(); const zoneId=button.dataset.zone; map.closePopup(); selectZone(zoneId,{scroll:false}); });
document.addEventListener('keydown', event => { const image=event.target.closest?.('.zoomable-lure'); if (image && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); openLureViewer(image.currentSrc || image.src, image.alt); } });
map.on('locationfound', event => { if (locationMarker) locationMarker.remove(); locationMarker=L.circleMarker(event.latlng,{radius:7,color:'#fff',weight:2,fillColor:'#38d477',fillOpacity:1}).addTo(map).bindPopup('Din posisjon').openPopup(); setBasePoint(event.latlng,{label:'Base: din posisjon',focus:false}); if(is3DMode()&&threeDMap){threeDProgrammaticMove=true;threeDMap.easeTo({center:[event.latlng.lng,event.latlng.lat],zoom:Math.max(14,threeDMap.getZoom()),pitch:62,duration:500});} else if(is3DMode()) scheduleNative3DRefresh(120); sync3DReferenceAndLive(); $('setBase').textContent='✓ Base = GPS · fjern'; setState('ready','Posisjon funnet. Bruker den som base og oppdaterer soner …'); });
map.on('locationerror', () => setState('error','Kunne ikke hente posisjonen. Tillat posisjon eller flytt kartet manuelt.'));
window.addEventListener('online', () => loadZones({immediate:true}));
window.addEventListener('offline', () => {const cached=readCachedAnalysis();setState(cached?'ready':'error',cached?'Du er offline. Siste lagrede analyse er tilgjengelig.':'Du er offline. Kartskallet virker; lagret analyse vises når den finnes.');});
function refreshConditionsIfDue(){
  if(document.visibilityState!=='visible'||navigator.onLine===false||analysisInFlight||Date.now()-lastAnalysisAttempt<600000)return;
  if(!Object.hasOwn(fishLabels,$('fishType').value))return;
  loadZones({immediate:true});
}
setInterval(refreshConditionsIfDue,60000);
// Render's free instance sleeps after 15 min without traffic. A light ping while
// the app is open and visible keeps it awake; a hidden or closed app sends nothing.
const KEEP_AWAKE_MS=10*60*1000;let lastKeepAwake=0;
function keepServerAwake(){if(document.visibilityState!=='visible'||Date.now()-lastKeepAwake<KEEP_AWAKE_MS-5000)return;lastKeepAwake=Date.now();fetch('/api/health',{cache:'no-store'}).catch(()=>{});}
setInterval(keepServerAwake,60000);
document.addEventListener('visibilitychange',keepServerAwake);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){if(liveActive)acquireLiveWakeLock();refreshConditionsIfDue();}});
window.addEventListener('pageshow',refreshConditionsIfDue);
window.addEventListener('pagehide',()=>{if(liveWatchId!==null&&navigator.geolocation) navigator.geolocation.clearWatch(liveWatchId); releaseLiveWakeLock();});
async function loadOwnedLureNames(){try{const response=await fetch('/data/owned-lure-names.json',{cache:'force-cache'});const data=await response.json();$('ownedLures').innerHTML=(data.lures||[]).map(item=>`<option value="${escapeHtml(item.name||item.type||'')}"></option>`).join('');}catch{}}
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js?v=80.0', { updateViaCache: 'none' }).catch(() => {}));
loadOwnedLureNames();
setTimeout(()=>loadNationalSeaTrout({force:true}),250);
if(savedUiState.fishType&&Object.hasOwn(fishLabels,savedUiState.fishType)) $('fishType').value=savedUiState.fishType;
if(['numbers','big'].includes(savedUiState.fishGoal)) $('fishGoal').value=savedUiState.fishGoal;
if(['shore','boat'].includes(savedUiState.fishingMode)) $('fishingMode').value=savedUiState.fishingMode;
if(['0','250','500','1000','2000'].includes(String(savedUiState.baseRadius))) $('baseRadius').value=String(savedUiState.baseRadius);
const legacyBathyMapStyle=savedUiState.mapStyle==='bathy3d';
if(savedUiState.mapStyle==='marine-depth') $('mapStyle').value='fishing';
else if(legacyBathyMapStyle) $('mapStyle').value='3d';
else if(['satellite','aerial','fishing','chart','3d'].includes(savedUiState.mapStyle)) $('mapStyle').value=savedUiState.mapStyle;
else if(['topo','standard','toporaster','terrain','hybrid'].includes(savedUiState.mapStyle)) $('mapStyle').value='fishing';
if(freshwaterFishTypes.has($('fishType').value)&&$('mapStyle').value==='chart')$('mapStyle').value='fishing';
$('nationalSeaTroutToggle')?.setAttribute('aria-pressed',String(showNationalSeaTrout));
$('nationalSeaTroutToggle')?.classList.toggle('layer-active',showNationalSeaTrout);
if($('nationalSeaTroutToggle'))$('nationalSeaTroutToggle').textContent=showNationalSeaTrout?'Sjøørretbekker Norge':'Vis sjøørretbekker Norge';
configureMobilePanels();
if(basePoint){baseMarker=L.circleMarker([basePoint.lat,basePoint.lon],{radius:7,color:'#fff',weight:2,fillColor:'#f2c94c',fillOpacity:.95}).addTo(map).bindTooltip('Lagret referansepunkt',{direction:'top'});$('setBase').textContent='✓ Base satt · fjern';$('setBase').classList.add('base-active');$('setBase').setAttribute('aria-pressed','true');updateBaseRadiusCircle();}
initCatchLog();
$('exportGpx')?.addEventListener('click',exportCatchGpx);
$('exportJson')?.addEventListener('click',exportCatchJson);
setLiveButton();
renderLiveHud();
updateWaterModeUI();

loadReferenceLayers();
loadZones({immediate:true});

// REV69: faner og bunnark. Fanen huskes lokalt; arket starter lavt slik at kartet er synlig.
$('sheetTabs')?.addEventListener('click',event=>{const btn=event.target.closest?.('[data-tab]');if(btn)setSheetTab(btn.dataset.tab);});
$('results')?.addEventListener('click',event=>{const btn=event.target.closest?.('[data-open-tab]');if(!btn)return;setSheetTab(btn.dataset.openTab);if(window.innerWidth<1000)setSheetState('full');document.querySelector(sheetPrimaryPane[btn.dataset.openTab])?.scrollIntoView({block:'start',behavior:'smooth'});});
// Et trykk i kartet lukker filterarket, slik at kartet blir synlig igjen.
document.querySelector('.map-column')?.addEventListener('pointerdown',()=>{const filter=$('filterPanel');if(filter?.open)filter.open=false;});
// REV78: info-arket kan dras opp og ned, men aldri høyere enn kartområdet (aldri over/bak toppbaren).
(function(){
  const handle=$('sheetHandle'),aside=$('results');if(!handle||!aside)return;
  let drag=null,moved=false;
  const bounds=()=>{const main=aside.parentElement,H=main.clientHeight,max=Math.max(120,H-6),tabs=$('sheetTabs'),low=Math.min(max,Math.round(handle.offsetHeight+(tabs?tabs.offsetHeight:44)+6));return {max,min:low,H};};
  const snaps=b=>({min:b.min,peek:Math.max(b.min,Math.min(b.max,Math.min(b.H*.46,420))),half:Math.max(b.min,Math.min(b.max,b.H*.68)),full:b.max});
  handle.style.touchAction='none';
  handle.addEventListener('pointerdown',e=>{if(window.innerWidth>1000)return;const b=bounds();drag={y:e.clientY,h:aside.getBoundingClientRect().height,...b};moved=false;aside.style.transition='none';try{handle.setPointerCapture(e.pointerId);}catch{}});
  handle.addEventListener('pointermove',e=>{if(!drag)return;const dy=drag.y-e.clientY;if(Math.abs(dy)>4)moved=true;if(!moved)return;aside.style.height=Math.round(Math.max(drag.min,Math.min(drag.max,drag.h+dy)))+'px';});
  const end=()=>{if(!drag)return;const d=drag;drag=null;aside.style.transition='';if(!moved)return;const h=aside.getBoundingClientRect().height,sn=snaps(d);let best='peek',bd=1e9;for(const k in sn){const dd=Math.abs(sn[k]-h);if(dd<bd){bd=dd;best=k;}}aside.style.height='';setSheetState(best);};
  handle.addEventListener('pointerup',end);handle.addEventListener('pointercancel',end);
  handle.addEventListener('click',()=>{if(moved){moved=false;return;}const order=['min','peek','half','full'];const now=aside.dataset.sheet||'peek';setSheetState(now==='full'?'peek':order[order.indexOf(now)+1]);});
})();
(()=>{let stored=null;try{stored=localStorage.getItem(sheetTabKey);}catch{}setSheetTab(sheetTabs.includes(stored)?stored:'sluk',{expand:false});})();
coastalPanel=window.FisteCoastal.mount({map,isFollowingLive:()=>liveActive,getPoint:()=>liveActive&&livePosition?livePosition:(latestZones.find(z=>z.id===selectedZoneId)?.marker||currentAnalysisBase()),getFreshwater:()=>freshwaterFishTypes.has($('fishType').value)});

// REV80: 3D-panelet kan skjules (mobil) og valget huskes.
(function(){
  const hud=$('threeDHud'),btn=$('threeDHudToggle');if(!hud||!btn)return;
  const key='fiste-guiden-3d-hud-collapsed-v1';
  const apply=c=>{hud.classList.toggle('collapsed',c);btn.setAttribute('aria-expanded',String(!c));btn.textContent=c?'Vis':'Skjul';try{localStorage.setItem(key,c?'1':'0');}catch{}};
  let stored=null;try{stored=localStorage.getItem(key);}catch{}
  apply(stored==='1');
  btn.addEventListener('click',()=>apply(!hud.classList.contains('collapsed')));
})();

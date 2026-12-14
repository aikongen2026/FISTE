const CACHE='fiste-guiden-rev68';
const SHELL=['/','/index.html','/style.css?v=68.0','/fishing-insights.js?v=68.0','/app.js?v=68.0','/coastal.js?v=68.0','/manifest.webmanifest?v=68.0','/icon.svg','/data/kirkoy-seatrout-spots.json','/data/fishing-restrictions-2024.json','/data/source-backed-lures.json','/data/owned-lure-names.json','/lures/trout-natural.jpg','/lures/blue-silver-shallow.jpg','/lures/black-silver-diving.jpg','/lures/gold-orange-lowlight.jpg','/lures/generated/fly-shrimp-dark.svg','/lures/generated/fly-shrimp-light.svg','/lures/generated/fly-baitfish-dark.svg','/lures/generated/fly-baitfish-light.svg','/lures/generated/fly-wet-dark.svg','/lures/generated/fly-wet-light.svg'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('fiste-guiden-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;
  const u=new URL(r.url);if(u.origin!==self.location.origin)return;
  if(u.pathname.startsWith('/api/')){e.respondWith(fetch(r));return;}
  // Regulation and catalogue data must not be served stale while the network works.
  const isNavigation=r.mode==='navigate',networkFirst=isNavigation||['style','script'].includes(r.destination)||u.pathname.startsWith('/data/');
  const fromNetwork=()=>fetch(r).then(response=>{
    if(response.ok&&response.type==='basic'){const clone=response.clone();caches.open(CACHE).then(c=>c.put(r,clone)).catch(()=>{});}
    return response;
  });
  const offlineFallback=()=>caches.match(r).then(hit=>hit||(isNavigation?caches.match('/index.html').then(page=>page||Response.error()):Response.error()));
  e.respondWith(networkFirst?fromNetwork().catch(offlineFallback):caches.match(r).then(hit=>hit||fromNetwork().catch(offlineFallback)));
});

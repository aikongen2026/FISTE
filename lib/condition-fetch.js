'use strict';

// Forecasts and bounded WFS/XML queries are small documents. Stop before
// parsing an unexpectedly large upstream response on the small Render service.
async function fetchText(url,headers={},timeoutMs=6500,{fetchImpl=fetch,maxBytes=2*1024*1024}={}) {
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),timeoutMs);
  try {
    const response=await fetchImpl(url,{headers,signal:controller.signal});
    if(!response.ok)throw new Error('Datakilden svarte HTTP '+response.status);
    const declared=Number(response.headers.get('content-length'));
    if(Number.isFinite(declared)&&declared>maxBytes){controller.abort();throw new Error('Datakilden sendte for mye data.');}
    const chunks=[];let size=0;
    for await(const chunk of response.body){
      size+=chunk.byteLength;
      if(size>maxBytes){controller.abort();throw new Error('Datakilden sendte for mye data.');}
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks,size).toString('utf8');
  } finally {clearTimeout(timeout);}
}

async function fetchJson(url,headers={},timeoutMs=6500,options={}) {
  return JSON.parse(await fetchText(url,headers,timeoutMs,options));
}

module.exports={fetchJson,fetchText};

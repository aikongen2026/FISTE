/* Regional forecasts, current alerts and anonymous gear registrations. */
window.FisteCoastal = (() => {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const finite = Number.isFinite;
  const time = value => {
    const date=new Date(value);
    return value&&!Number.isNaN(date.getTime())?date.toLocaleString('nb-NO',{timeZone:'Europe/Oslo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'ukjent tidspunkt';
  };
  const num = (value,unit,digits=1) => finite(value)?value.toLocaleString('nb-NO',{maximumFractionDigits:digits})+' '+unit:'Ikke tilgjengelig';
  function link(value,label) {
    try {
      const url=new URL(value);
      if(url.protocol==='https:'&&!url.username&&!url.password&&['www.barentswatch.no','barentswatch.no','api.met.no','met.no','www.met.no','yr.no','www.yr.no','havvarsel.no','api.havvarsel.no','vannstand.kartverket.no','www.kartverket.no'].includes(url.hostname))return `<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
    } catch {}
    return esc(label);
  }
  function distance(point,coordinates) {
    const rad=Math.PI/180,lat=coordinates[1],lon=coordinates[0];
    const h=Math.sin((lat-point.lat)*rad/2)**2+Math.cos(lat*rad)*Math.cos(point.lat*rad)*Math.sin((lon-point.lon)*rad/2)**2;
    return 12742*Math.asin(Math.min(1,Math.sqrt(h)));
  }
  function mount({map,getPoint,getFreshwater,isFollowingLive=()=>false}) {
    const $=id=>document.getElementById(id);
    const layers={current:L.layerGroup().addTo(map),history:L.layerGroup().addTo(map),waves:L.layerGroup().addTo(map)};
    const enabled={current:true,history:false,waves:false};
    const buttons={current:$('coastalGearToggle'),history:$('coastalHistoryToggle'),waves:$('coastalWavesToggle')};
    let data=null,controller=null,timer=null,requestId=0,lastChecked=0,lastViewKey='';
    const viewKey=()=>{const c=map.getCenter();return c.lat.toFixed(5)+','+c.lng.toFixed(5)+'@'+map.getZoom();};
    const clearLayers=()=>Object.values(layers).forEach(layer=>layer.clearLayers());
    const buttonState=()=>Object.entries(buttons).forEach(([kind,button])=>{
      button.setAttribute('aria-pressed',String(enabled[kind]));
      button.classList.toggle('layer-active',enabled[kind]);
      button.hidden=Boolean(data?.freshwater);
      button.disabled=!data||!(kind==='waves'?data.waves?.available:data.activity?.[kind]?.available);
    });
    function drawLayers() {
      clearLayers();buttonState();
      if(!data||data.freshwater)return;
      for(const kind of ['current','history']) {
        const section=data.activity?.[kind];
        if(!enabled[kind]||!section?.available)continue;
        L.geoJSON({type:'FeatureCollection',features:section.features||[]},{
          style:()=>({color:kind==='current'?'#c47024':'#7262b5',weight:4,opacity:.85,dashArray:kind==='history'?'5 5':null,className:'coastal-gear-'+kind}),
          pointToLayer:(_feature,latlng)=>L.circleMarker(latlng,{radius:7,color:kind==='current'?'#c47024':'#7262b5',weight:2,fillOpacity:.7,className:'coastal-gear-'+kind}),
          onEachFeature:(feature,layer)=>{
            const p=feature.properties||{};
            layer.bindPopup(`<div class="coastal-popup"><b>${esc(p.toolTypeName||'Registrert redskap')}</b><p>${kind==='history'?'Historikk · satt ut i perioden':'Registrert redskap · posisjonen kan være forsinket'}</p><p>Satt ut: ${esc(time(p.setupAt))}<br>${p.removedAt?'Tatt opp: '+esc(time(p.removedAt))+'<br>':''}Sist meldt: ${esc(time(p.updatedAt))}${p.recordStale?'<br>Eldre registrering · ikke nylig bekreftet':''}</p><small>BarentsWatch / Kystvakten</small></div>`);
          }
        }).addTo(layers[kind]);
      }
      if(enabled.waves&&data.waves?.available)for(const feature of data.waves.features||[]) {
        const p=feature.properties||{},c=feature.geometry?.coordinates;
        if(feature.geometry?.type!=='Point'||!Array.isArray(c)||!c.every(finite))continue;
        L.circleMarker([c[1],c[0]],{radius:7,color:'#117986',weight:2,fillColor:'#58c5d0',fillOpacity:.8,className:'coastal-wave'})
          .bindPopup(`<div class="coastal-popup"><b>Bølgeprognose · ${esc(num(p.waveHeight,'m'))}</b><p>Gjelder ${esc(time(p.forecastAt))}<br>Periode: ${esc(num(p.wavePeriod,'s'))}<br>Høyeste bølge (modell): ${esc(num(p.waveMaxHeight,'m'))}</p><small>Modellkjøring ${esc(time(p.modelIssuedAt))}<br>${esc(p.source||'BarentsWatch / NORCE')}</small></div>`).addTo(layers.waves);
      }
    }
    function renderAlerts() {
      const target=$('coastalAlerts');
      const active=(data?.alerts?.alerts||[]).filter(a=>Date.parse(a.expires)>Date.now());
      target.hidden=!active.length;
      target.innerHTML=active.map(alert=>`<article class="coastal-alert coastal-alert-${['yellow','orange','red'].includes(alert.color)?alert.color:'unknown'}"><span class="card-label">${Date.parse(alert.onset)>Date.now()?'KOMMENDE FAREVARSEL':'FAREVARSEL'} · MET</span><h2>${esc(alert.headline)}</h2><p>${esc(alert.area||'Valgt punkt')} · ${esc(time(alert.onset))}–${esc(time(alert.expires))}</p><details><summary>Råd og varseltekst</summary><p>${esc(alert.description)}</p>${alert.instruction?'<p><b>'+esc(alert.instruction)+'</b></p>':''}<p>${link(alert.viewUrl||alert.sourceUrl,'Les hele farevarselet')}</p></details></article>`).join('');
    }
    function gearSummary(section,kind) {
      if(!section?.available) {
        if(section?.status==='filtered')return 'Ingen validerte registreringer. Kilden inneholder ugyldige data.';
        if(section?.status==='stale')return 'Registreringene er for gamle til å vises som oppdatert.';
        return 'Kan ikke hente registreringer akkurat nå.';
      }
      if(section.status==='filtered'||section.count===null)return 'Ingen validerte registreringer. Kilden inneholder ugyldige data.';
      if(section.count===0)return kind==='current'?'Ingen registreringer returnert. Dette bekrefter ikke at området er uten redskap.':'Ingen registreringer returnert for utsetting i perioden.';
      return `${section.count}${section.truncated?'+':''} ${kind==='history'?'satt ut i perioden':'registreringer i kartutsnittet'}.`;
    }
    function renderContent() {
      if(!data)return;
      const a=data.alerts,position=`${data.point.lat.toFixed(4)}, ${data.point.lon.toFixed(4)}`;
      const warningStatus=!a?.available?'Farevarsler kunne ikke kontrolleres.':a.alerts?.some(v=>Date.parse(v.expires)>Date.now())?'Se farevarsel over anbefalingen.':data.freshwater?'Ingen publiserte farevarsler for land funnet ved punktet nå.':'Ingen publiserte marine farevarsler funnet for punktet nå.';
      let html=`<p id="coastalPosition" class="source-details">${data.freshwater?'Ferskvann':'Valgt punkt'} · ${esc(position)}<br>${esc(warningStatus)}</p>`;
      if(data.freshwater)html+='<p>Farevarsler for land kontrolleres ved valgt vann. Sjødata og redskapskart gjelder saltvann.</p>';
      else if(!data.detailed)html+='<p>Zoom nærmere for bølgepunkter og redskapsregistreringer.</p>';
      else {
        const marine=data.marine;
        if(marine?.available) {
          html+='<div class="coastal-readings">'+[
            ['Sjøtemperatur','seaTemp','°C'],['Havstrøm','currentVelocity','m/s'],['Bølger ved sjøpunkt','waveHeight','m'],['Vannstand inkl. vær','seaLevel','cm'],['Astronomisk tidevann','tidePrediction','cm'],['Saltholdighet','salinity','‰']
          ].map(([label,key,unit])=>{
            const meta=marine.fieldMetadata?.[key]||{},source=marine.fieldSources?.[key]||marine.source;
            const kind={observation:'måling','estimated-observation':'beregnet fra måling','tidal-prediction':'beregnet',prediction:'beregnet',forecast:'prognose'}[meta.kind]||'modell';
            const level=key==='seaLevel'||key==='tidePrediction';
            const value=finite(marine[key])?key==='currentVelocity'?marine[key]/3.6:level?marine[key]*100:marine[key]:null;
            const datum=level?(meta.ref||marine.seaLevelReference||'ukjent referanse'):'';
            // Values below the display precision must not be shown as a flat 0.
            const shown=key==='waveHeight'&&value>0&&value<.005?'under 0,01 m':num(value,unit,level?0:2);
            const period=key==='waveHeight'&&finite(value)&&finite(marine.wavePeriod)&&marine.fieldMetadata?.wavePeriod?.validAt===meta.validAt?' · '+num(marine.wavePeriod,'s'):'';
            const zeroNote=key==='waveHeight'&&meta.qualifier==='zero-without-period'?'<br>Modellen gir 0 m uten bølgeperiode her: skjermet farvann eller et punkt uten beregnede bølger. Ikke en måling.':'';
            return `<div data-marine-field="${key}"><span>${esc(label)} · ${kind}</span><b>${esc(shown)}${esc(period)}${datum?' '+esc(datum):''}</b><small>${finite(value)?link(meta.sourceUrl||marine.sourceUrl,source)+'<br>'+esc(time(marine.fieldTimes?.[key]||marine.observedAt))+(finite(meta.distanceKm)?' · '+esc(num(meta.distanceKm,'km fra kildepunktet')):'')+zeroNote:'Ingen gyldig verdi'}</small></div>`;
          }).join('')+'</div><p class="source-details">CD = sjøkartnull. Vannstand inkluderer værpåvirkning; astronomisk tidevann viser tidevannsbidraget alene.</p>';
        } else html+='<p class="source-details">Marine modelldata er ikke tilgjengelige ved punktet.</p>';
        const points=(data.waves?.features||[]).filter(f=>f.geometry?.type==='Point').sort((x,y)=>distance(data.point,x.geometry.coordinates)-distance(data.point,y.geometry.coordinates));
        const nearest=points[0];
        html+='<div class="coastal-section"><h3>Faste bølgepunkter i kartet (BarentsWatch)</h3>';
        const pointStatus=marine?.sourceStatus?.barentsWatchPoint,pointShown=pointStatus==='ok'&&marine?.fieldSources?.waveHeight==='BarentsWatch punktbølgevarsel';
        if(pointStatus==='credentials-required')html+='<p class="source-details">Det lokale BarentsWatch-punktvarselet er ikke tilkoblet. Bølgeverdien over viser den navngitte reservekilden. BarentsWatch kan vise et annet resultat fra sin lokale bølgemodell.</p>';
        else if(pointStatus&&pointStatus!=='ok')html+='<p class="source-details">BarentsWatch-punktvarselet kunne ikke bekreftes ved dette punktet. Eventuell reservekilde er oppgitt over.</p>';
        if(nearest) {
          const p=nearest.properties;
          html+=`<p>Nærmeste punkt: <b>${esc(num(p.waveHeight,'m'))}</b> signifikant bølgehøyde · ${esc(num(distance(data.point,nearest.geometry.coordinates),'km unna'))}.<br>Prognose for <b>${esc(time(p.forecastAt))}</b> · periode ${esc(num(p.wavePeriod,'s'))}.</p><p class="source-details">${points.length}${data.waves.truncated?'+':''} prognosepunkter i utsnittet. Modellkjøring ${esc(time(p.modelIssuedAt))}. Ikke målt bølgehøyde.</p>`;
        } else html+=`<p>${data.waves?.available?'Ingen ferske, forhåndsdefinerte bølgepunkter i dette utsnittet.':'Kartlaget med forhåndsdefinerte bølgepunkter kunne ikke hentes.'} ${pointShown?'Punktvarselet for valgt punkt står over, under «Bølger ved sjøpunkt».':'Punktprognosen vises over når den er tilgjengelig.'}</p>`;
        html+='<p class="source-details">'+link('https://www.barentswatch.no/bolgevarsel/point/'+data.point.lon+'_'+data.point.lat,'Åpne samme punkt i BarentsWatch')+' · '+link('https://havvarsel.no/bade/'+data.point.lat+'/'+data.point.lon+'/14','Åpne samme punkt i Havvarsel')+'</p></div>';
        const current=data.activity?.current,history=data.activity?.history;
        const discarded=section=>Object.values(section?.discarded||{}).reduce((n,v)=>n+(finite(v)?v:0),0);
        html+=`<div class="coastal-section"><h3>Registrert redskap</h3><p>${esc(gearSummary(current,'current'))}</p>${current?.sourceUpdatedAt?'<small>Siste melding i utvalget: '+esc(time(current.sourceUpdatedAt))+'</small>':''}<h3>Historikk siste 30 dager</h3><p>${esc(gearSummary(history,'history'))}</p>${history?.period?'<small>'+esc(time(history.period.from))+'–'+esc(time(history.period.to))+'</small>':''}${discarded(current)+discarded(history)>0?'<p class="source-details">'+(discarded(current)+discarded(history))+' ugyldige eller irrelevante registreringer er utelatt.</p>':''}<p class="source-details">Oransje: registrert redskap. Lilla: historikk. Historikken viser utsettinger, og sier ikke hvor mye fisk som finnes eller om fisken biter.</p></div>`;
      }
      html+='<p class="coastal-attribution">'+link('https://www.barentswatch.no/data/fisheryactivity','BarentsWatch / Kystvakten')+' · '+link('https://www.barentswatch.no/bolgevarsel/','NORCE / Kystverket')+' · '+link('https://api.met.no/weatherapi/metalerts/2.0/documentation','MET Norway')+'</p>';
      $('coastalContent').innerHTML=html;
      $('coastalStatus').textContent='Kontrollert '+time(data.checkedAt);
      $('coastalStatus').dataset.state=!a?.available?'unknown':a.alerts?.length?'warning':'checked';
      renderAlerts();drawLayers();
    }
    async function refresh({immediate=false,point:chosenPoint=null}={}) {
      lastViewKey=viewKey();
      clearTimeout(timer);controller?.abort();const id=++requestId;
      data=null;clearLayers();buttonState();$('coastalAlerts').hidden=true;
      $('coastalStatus').textContent='Kontrollerer kilder …';
      $('coastalContent').innerHTML='<p class="source-details">Henter farevarsler og forhold ved valgt punkt …</p>';
      timer=setTimeout(async()=>{
        controller=new AbortController();const current=controller;
        const deadline=setTimeout(()=>current.abort(),22000);
        try {
          const b=map.getBounds(),center=map.getCenter(),candidate=chosenPoint||getPoint?.(),freshwater=getFreshwater();
          const point=candidate&&b.contains([candidate.lat,candidate.lon])?candidate:{lat:center.lat,lon:center.lng};
          const query=new URLSearchParams({bbox:[b.getWest(),b.getSouth(),b.getEast(),b.getNorth()].join(','),lat:String(point.lat),lon:String(point.lon),zoom:String(Math.max(7,Math.min(18,Math.round(map.getZoom())))),waterType:freshwater?'freshwater':'saltwater'});
          const response=await fetch('/api/coastal-context?'+query,{cache:'no-store',signal:current.signal});
          if(!response.ok)throw new Error('Source unavailable');
          const result=await response.json();
          if(id!==requestId||current.signal.aborted)return;
          if(!result?.point||!finite(result.point.lat)||!finite(result.point.lon))throw new Error('Invalid response');
          data=result;lastChecked=Date.now();renderContent();
        } catch(error) {
          if(id!==requestId)return;
          data=null;clearLayers();buttonState();$('coastalAlerts').hidden=true;
          $('coastalStatus').textContent='Kunne ikke oppdatere';
          $('coastalContent').innerHTML='<p>Kan ikke hente kystdata og farevarsler akkurat nå. Ingen oppdatert varselstatus er bekreftet.</p>';
        } finally {clearTimeout(deadline);}
      },immediate?0:600);
    }
    for(const [kind,button] of Object.entries(buttons))button.addEventListener('click',()=>{enabled[kind]=!enabled[kind];drawLayers();});
    $('coastalRefresh').addEventListener('click',()=>refresh({immediate:true}));
    map.on('dragend zoomend click',()=>refresh());
    // GPS and programmatic pans can retain the zoom. Ignore resize-only events.
    // A popup that auto-pans into view must not trigger a refresh that rebuilds the
    // layers and closes that same popup. This is more likely with the REV69 bottom sheet.
    let popupAutoPan=false;
    map.on('autopanstart',()=>{popupAutoPan=true;});
    map.on('moveend',()=>{if(popupAutoPan){popupAutoPan=false;return;}if(!isFollowingLive()&&viewKey()!==lastViewKey)refresh();});
    $('fishType').addEventListener('change',()=>refresh({immediate:true}));
    window.addEventListener('online',()=>refresh({immediate:true}));
    window.addEventListener('offline',()=>{clearTimeout(timer);controller?.abort();++requestId;data=null;clearLayers();buttonState();$('coastalAlerts').hidden=true;$('coastalStatus').textContent='Ingen nettforbindelse';$('coastalContent').textContent='Farevarsler og kystdata kan ikke kontrolleres uten nett.';});
    const tick=()=>{renderAlerts();if(document.visibilityState==='visible'&&navigator.onLine!==false&&Date.now()-lastChecked>10*60000)refresh({immediate:true});};
    setInterval(tick,60000);
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')tick();});
    refresh({immediate:true});
    return {refresh};
  }
  return {mount};
})();

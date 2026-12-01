# REV67 – verifikasjon av lokale sjødata og anbefalinger

Kontrolldato: 1. desember 2026, tidssone Europe/Oslo. Referanse før endringen: `e38d0a6c680d1af093321fe3a4572f57ebffb264`, REV66, eksisterende `aikongen2026/FISTE` og Render-tjenesten `srv-dadl50id0e5s73dclqhg`.

Dette dokumentet gjelder kontrollene før publisering. Kjørende commit, Render-status og publiserte brukerflyter må kontrolleres separat etter sammenslåing. Tidligere revisjoner eller grønne testmerker regnes ikke som bevis for REV67.

## Bekreftede feil og rettinger

| Feil | Rotårsak / retting | Regresjon |
|---|---|---|
| «Ingen fast vannstandsmåler innen 50 km» ved Strømtangen | Parseren ventet `<station>`; faktisk Kartverket-format er `<location>`. `file=xml` ga også et HTTP 200-feilsvar og er fjernet. Viker finnes ca. 14,46 km unna. | `local-waterlevel-rev67`, `kartverket-waterlevel-rev67` |
| Havvarsel var ikke koblet til anbefalingen | Offentlig v4-projeksjon kobles til temperatur, geografiske strømkomponenter og saltholdighet. Enheter, tidspunkt, posisjon og dybdelag valideres. | `marine-sources-rev67` |
| Nabopunkter kunne gjenbruke feil modellrute | Grov 0,01°-gruppering brukes nå bare for regionale reserver. Hvert punkt får eget 0,0001°-oppslag med maks tre samtidige forespørsler. | `geography-rev67`, marinekildetest |
| Manglende sky slettet kjent vind | `weatherObserved = wind && cloud` erstattes av uavhengige kjente/manglende felt. Ingen oppdiktet 4 m/s / 50 % sky i idealprofilen. | `strategy-sensitivity-rev67` |
| Natt begrenset alternativer for hardt | Overflatesøk er fortsatt et faglig begrunnet startvalg. Dypere vann og høy fysisk belastning åpner kontrollorienterte alternativer. | To 216-scenariomatriser og nye natt-/dybderegler |
| Faktisk agnvekt hadde liten direkte effekt | Egen vektkomponent på 10 %, og kjent masse beholdes i synke-/kasteprofil etter fotovurdering. | Identisk form/farge med ulik masse; mørkt 40 g taper mot passende lyst 7 g på grunt vann |
| Sikt og fiskemåte gikk tapt | Eksplisitt sikt med kilde/type beholdes; land-/båtfiske når strategien. Ukjent sikt vises som ukjent eller merket estimat. | En-faktor-scenarioer; browserfiltre |
| Forklaring var ikke vektet som scoren | Begrunnelser sorteres etter faktisk bidrag. Råscore, usikkerhetsfradrag og delbidrag følger også personlig omrangering. | `ui-audit-rev67` |
| Ukjent retning kunne bli nord i dybdeprofil | Manglende parameter og `null` avvises. Ekte 0° beholdes. Naboprøver tilpasses en lokal flate for kontinuerlig dybdegradient; flate/symmetriske områder får ingen oppdiktet retning. | 0/37/90/143/180/270/359°, flate og rygg |
| Retningspiler viste 90° feil | Høyrevendt pil med kompassrotasjon erstattes av nordvendt pil. Strøm vises også uten værdata. | Fire himmelretninger, null/0 |
| Viste forhold gjaldt analyseområdet mens sluken gjaldt sonen | Hver sone returnerer `conditions`; valg av sone oppdaterer marine felt, vær, kildeinformasjon og BiteGuide fra samme verdier. | Nabosoner med bevisst ulike verdier og område-reserver |
| Tidsprognosen tolket `null` som vindstille/klart | `fishingHourScore` bruker eksplisitt validering. | Manglende versus ekte 0 i timeprognosen |
| Cache kunne brukes på feil kartutsnitt | Art, mål, metode, radius, referansepunkt, zoom og faktisk utsnitt kontrolleres. Offlineanalyse har egen REV67-nøkkel og grense på 24 timer; gammel analyse merkes. | Ny base 33 m unna, zoom, metode, art, utsnitt uten aktiv base |
| PC-faktorruter hadde 8 px overløp | Minimumsbredde, linjebryting og responsivt antall kolonner. 3D viser sonenummer i markørene og dybde for valgt sone. | Samme strenge interne og ytre breddekontroll beholdt |

I den reelle REV66-kontrollen ved punktet i Fiste-bildet var ikke alle kantretninger 0°: det fantes øst, vest, nordvest, sør og ukjent. Den historiske påstanden er derfor ikke gjentatt som dagens observasjon. Feilen med manglende profilparameter var derimot reproduserbar. «Lokal kantretning» er nå tydeligere kalt «Mot land / grunnere vann»; den er ikke en påstand om eksakt retning langs kanten.

## Kontroll mot brukerens konkrete kilder

Ved prognosetid **1. desember kl. 21:00 norsk tid** ga Havvarsel:

| Koordinat | Temperatur | Strøm mot | Tolkning |
|---|---:|---:|---|
| Havvarsel-lenke: 59,150593 / 10,827526 | 7,843 °C | 0,487 m/s, ca. 337° | Avrundet 8 °C samsvarer med bildet |
| BarentsWatch-lenke: 59,151170 / 10,831944 | 7,196 °C | 0,313 m/s, ca. 315° | En annen 800 m modellrute, ca. 260 m fra første punkt |
| Fiste-bildet: 59,1514 / 10,9188 | 6,120 °C | 0,020 m/s, ca. 8,5° | Nær fem kilometer øst for BarentsWatch-punktet |

Dette er modellresultater, ikke målinger på fiskestedet. Strøm omregnes fra øst/nord-komponenter med `atan2(east,north)`. Den rå matematiske radianvinkelen brukes ikke som kompassretning. Intern strøm er km/t; UI viser m/s med km/t ved siden av.

Kartverket ved Strømtangen kl. 21:00: astronomisk tidevann **65,9 cm CD**, total vannstandsprognose **73,9 cm CD**, astronomisk flo **23:12** og fjære **04:32**. De to første tallene beskriver ulike komponenter. Senere livekontroller har andre gyldighetstider og derfor andre nåverdier; se JSON-evidensen. CD er sjøkartnull, MSL er middelvann, NN2000 er en annen referanse. Kartverket-bildets 170 cm NN2000 gjelder en **200-års stormflo til planlegging**, ikke vannstand akkurat nå.

Vannstandsendring inngår i eksisterende forholds-/tidevannsregler. Absolutt vannstand vises som kontekst; den legges ikke automatisk til bunndybden når dybdekildens vertikale datum ikke er bekreftet. Saltholdighet og temperaturtrend er beholdt som kildebelagt kontekst, uten udokumenterte poengbonuser. Sikt under vann er fortsatt ikke en automatisk lokal måling.

## Livekjede og ytelse

`node scripts/check-live-conditions.js --zones` har kontrollert alle tre kildepunktene, deretter både båt- og landfiske med ekte data. Ved Strømtangen ble **12 båtsoner og 6 landsoner** returnert. Sonene var innen 250 m; landkast var maksimalt 60 m. Temperatur/strøm i `inputSummary` var identiske med sonens `conditions`, og scorefordelingen var med i responsen.

På punktet i Fiste-bildet tok REV66s produksjonsforespørsel 31,759 s. Lokal REV67 med nye kilder og tolv punktoppslag tok 34,584 s kaldt og 4,368 s med cache. Dette er ulike kjøringer/miljøer og dokumenterer ikke en generell hastighetsgevinst. Kildenes responstid dominerer kald analyse. Requests, cache og samtidighet er avgrenset.

Før/etter-bildet i data viser at samme lille område fortsatt kan ha lik temperatur fordi punktene ligger i samme NorKyst-rute. Førstevalget var L094 i alle tolv REV66-soner; REV67 ga L094 i ti og L041 i to. Dette er en observert liveforskjell, ikke en test som krever variasjon. De kontrollerte scenarioene i strategirapporten isolerer årsaken til regelendringene.

## Visuell kontroll med ekte kilder

PC 1440 × 1000 og mobil 393 × 852 ble åpnet i Chromium. De publiserte leverandørsvarene ble hentet gjennom Node-transport i testmiljøet, uten syntetiske kartfliser eller sjøverdier. Skjermbilder er uendrede nettleserbilder.

- Ekte Kartverket-dybdekart, soner, kastretning, anbefalinger, kildevisning og registrerte slukfoto er kontrollert.
- 3D-bunnen ble tegnet fra Kartverkets lokale høyde-/dybdeprøver og rotert med pekerbevegelse.
- **Norfjords160-rasteret hadde lokal dekning og ble faktisk lagt på 3D-overflaten.** Det er merket historisk gjennomsnittlig overflatestrøm 2018–2020, 160 m; det brukes ikke som nåstrøm i slukvalget.
- Kartverkets eksterne skyggerelieff-raster var utilgjengelig i kontrollen. Appen tegnet lokalt skyggerelieff fra den reelle bunnmodellen og viste at eksternt raster manglet. Ingen påstand om målt rasterdekning ble lagt til.
- Begge visninger hadde ingen JavaScript-feil, ingen mislykkede eksterne nettleserressurser og ingen horisontal dokumentoverflow.
- Playwright-scenarier med kildefiksturer tester i tillegg filtre, null/0, to ulike soner, tidsvisning, fotoåpning, 3D-modus og foreldede svar. De er skilt fra den levende kildekontrollen.

## Samlede kontroller før publisering

Kontrollert med Node.js 22.23.5 og Chromium på den ferdige REV67-koden:

| Kontroll | Resultat |
|---|---|
| Ren avhengighetsinstallasjon, `npm ci` | Bestått; låsefilen uendret |
| `npm run verify` og syntakskontroll av berørt JavaScript | Bestått; pakke, HTML og service worker peker på REV67 |
| Hele `npm test` | **223/223 bestått**, 15,838 sekunder; ingen hoppet over |
| Hele `npm run test:browser -- --workers=2` | **14/14 bestått**, 30,2 sekunder; PC og Pixel 7 |
| Fotoaudit med Pillow 11.3.0 | **129 bilder / 129 unike**, ingen feil |
| Ekte kilder, `check-live-conditions.js --zones` | **5/5 kontroller bestått**: tre punkter, båt- og landfiske |
| Visuell livekontroll | PC og mobil, kart/sluk/forhold/3D; se bilder og JSON |
| Kritisk lesekontroll og `git diff --check` | Ingen nye blokkerende funn eller whitespace-feil |

Nettlesertesten avdekket overløpet beskrevet over. Etter en senere presisering av etiketten «Vannstand (kontekst)» ble tre lokatorer oppdatert, uten å endre forventede verdier, null-kontroll eller breddekrav, og hele pakken ble kjørt på nytt. GitHub-kontroller skal i tillegg være grønne på PR-ens konkrete commit før sammenslåing.

## Gjenstående tilgangsbegrensning

**Eksakt BarentsWatch-punktbølgevarsel er ikke aktivert uten klientlegitimasjon.** Den dokumenterte API-ruten ga HTTP 401 uten OAuth. Den nye adapteren er klar for `BARENTSWATCH_CLIENT_ID` og `BARENTSWATCH_CLIENT_SECRET` i Render, og dens autentisering, cache, tidsfrister og responsvalidering er testet med simulerte HTTP-svar. Ingen autentisert produksjonsforespørsel er bekreftet.

Åpen MET Oceanforecast-reserve ga 1,7 m ved BarentsWatch-punktet, mens brukerens bilde viste 0,4 m fra den lokale BarentsWatch-modellen. Appen oppgir den faktiske reservekilden og lenker til samme punkt hos BarentsWatch. Verdier fra to forskjellige bølgeprodukter blir ikke tvunget til å være like. Kildebeskrivelsen og manglende klienttilgang er synlige i kystpanelet.

Den eksisterende Render-tjenesten har auto-deploy ved commit på `main`. Endringen skal derfor først merges etter beståtte PR-kontroller. Ingen permanent endring til Render-innstillingen «After CI Checks Pass» er utført eller påstått.

## Evidens og reproduksjon

- [Detaljert levende datakjede](evidence/rev67/live-dataflow.json)
- [Før/etter ved punktet i Fiste-bildet](evidence/rev67/before-after.json)
- [Visuell livekontroll og kildestatus](evidence/rev67/visual-live.json)
- [PC kart](evidence/rev67/desktop-map.png), [PC forhold](evidence/rev67/desktop-conditions.png), [PC Norfjords160](evidence/rev67/desktop-3d-current.png)
- [Mobil kart](evidence/rev67/mobile-map.png), [mobil forhold](evidence/rev67/mobile-conditions.png), [mobil slukfoto](evidence/rev67/mobile-lures.png), [mobil Norfjords160](evidence/rev67/mobile-3d-current.png)
- [Strategi og scenarioer](REV67-STRATEGY.md), [marine API-er](REV67-MARINE.md), [vannstands-API](REV67-WATERLEVEL.md)

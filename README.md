# Fiste guiden – REV 73

REV69 gir nytt oppsett: kart først med bunnark, beste sluk synlig uten trykk og fem faner (Sluk, BiteGuide, Punkter, Forhold, Mer). Se [REV69-oppsett](docs/REV69-LAYOUT.md). Ingen beregning er endret.

REV67 kobler Havvarsel og Kartverket til hvert fiskepunkt og lar sonevisningen bruke samme datagrunnlag som slukrangeringen. Se [verifikasjon og begrensninger](docs/REV67-ACCEPTANCE.md), [marine kilder](docs/REV67-MARINE.md) og [regelgjennomgang](docs/REV67-STRATEGY.md). BarentsWatch sitt lokale punktbølgeprodukt er klart for valgfri klienttilgang via sikre miljøvariabler; åpen MET-reserve merkes med sin faktiske kilde.

## Nytt i REV66

- Kystpanelet følger kartutsnittet og viser gjeldende MET-farevarsler, BarentsWatch-bølgeprognoser, registrert redskap og tydelig merket utsettingshistorikk.
- Sjøtemperatur og strøm hentes primært fra MET Oceanforecast. Tids- og avstandskontroller styrer om BarentsWatch-bølger kan brukes i analysen. Hvert felt har egen kilde, tid og modellposisjon.
- Kontrollert solstråling fra NIBIO kan justere lysgrunnlaget. Måleintervall, nullverdier og kildeavstand bevares.
- Feil fra én kilde stopper ikke de andre. Manglende data blir ikke omgjort til null eller en bekreftet tom kartvisning.
- Se [kilder, datavalg og begrensninger](docs/BARENTSWATCH-REV66.md).


REV45 bygger anbefalingen i riktig rekkefølge:

1. **Sted og mikrohabitat** – dybde, dybdekant, grunne/odde/bukt, vegetasjon og eksponering.
2. **Fiskens sannsynlige aktivitet** – art, vanntemperatur når tilgjengelig, lys, skydekke og vind.
3. **Presentasjon** – sannsynlig fiskedybde, fart, stopp/vibrasjon og kastbehov.
4. **Idealagn** – agntype, størrelse/profil og synlighetsprofil beregnes uten å se i slukboksen.
5. **Fra min slukboks** – alle 98 fotograferte sluker matches mot idealprofilen med absolutt score.

## Viktige endringer fra REV42

- Artscore kan ikke lenger alene gjøre en allroundsluk til vinner overalt.
- Mikrohabitat og arbeidsdybde teller tungt i slukvalget.
- `Stor fisk` påvirker faktisk ønsket slukprofil og straffer for små profiler når det er relevant.
- Stor/deep minnow klassifiseres fortsatt som minnow; størrelse vurderes separat.
- Spinner, minnow, skjesluk, vibrasjonsagn og casting-metal er separate fysiske strategier.
- Farge vurderes fra det faktiske fargefeltet for fotografert sluk, ikke en stor samling gamle bonus-tagger.
- Ukjent gram/lengde forblir **ukjent** – `null` blir ikke lenger tolket som 0.
- Matchscore er absolutt. Beste sluk kan f.eks. være 76/100 hvis boksen mangler en virkelig god match.
- Hver anbefaling viser delscore for art, type, habitat, dybde, størrelse, lys/sikt og vind samt datatillit.
- Taktiske alternativer velges etter reell forskjell i type, dybde, synlighet og aksjon – aldri tilfeldig rotasjon.
- NVE/Kartverket, BiteGuide-referanseagn, 3D-bunn, fersk/salt-separasjon og de 98 slukbildene er beholdt.

## AutoDeploy

Kjør `1-OPPDATER-OG-APNE-FISTE.bat` etter at ZIP-en er pakket ut. Scriptet synkroniserer mot `aikongen2026/FISTE`, pusher automatisk, venter på Render og åpner `https://fiste.onrender.com` når **REV45** svarer fra `/api/health`.

Første gang på en PC kan Git Credential Manager be om en engangsinnlogging til GitHub. Ingen token ligger i pakken.

## Nytt i REV45 – nasjonal sjøørretportal

REV44 brukte Agder-visningen som kilde. REV45 bruker den nasjonale portalen **Registrering av sjøørretbekker** (ArcGIS app-id `a00fe3145f324c6c9438fe6fcee7ee37`), som ble etablert med Agder-løsningen som modell og er laget for datafangst over hele Norge.

Kartlaget er tilgjengelig for sjøørret/alle sjøarter i norske kartutsnitt og henter bare gjeldende kartutsnitt for å holde appen rask. Det viser relevante bekke-/anadrom-strekninger, utløp, vandringshindre og observasjoner når slike lag finnes i den nasjonale portalen.

Dataene brukes som biologisk kontekst og regelvarsling, **ikke** som automatisk bonus til et fiskepunkt. Dekning og kvalitet kan variere mellom fylker og vassdrag.

## REV56
3D-bunn bruker målt dybdegeometri med belysning ut fra helning. Valgfrie WMS-kartlag for skyggerelieff og historisk Norfjords160-strøm lastes separat. Manglende eller tvetydige kartlag gir lokal dybderelieffvisning, ikke oppdiktede data. Historisk strøm er ikke sanntidsdata og påvirker ikke BiteGuide. Lokal dekning varierer. 

## REV57
Felles 3D-renderer med myk normalbelysning, uten kontrasterende trekantnett, dybdekoter og målepunktavstand. Dybdegeometrien beholdes; grafisk utjevning gir ikke høyere måleoppløsning. Høydeoverdrivelse er begrenset til 2,25. Datadekning kontrolleres separat fra regresjonstester.

REV58: Ett hovedkart, lokal dybdevisning som standard, valgfritt radiusutsnitt. Prøveavstand er ikke kildeoppløsning.

REV59: Gradvis nattstrategi, temperatur, dybde og individuell belastning fra vind, bølger og strøm. Usikkerhetsfradrag ved manglende data eller ukjent slukvekt. 28 kontrollerte scenarioer.

REV60: 121 bildeoppføringer gjennomgått; 116 kandidater til sjøørret. Kvalitativ kroppstone brukes i rangeringen. Kandidatantall oppgis i appen. Fluebokser og løse jighoder holdes utenfor automatisk sjøørretrangering.

REV61: egen tydelig fargelinje på alle BiteGuide-referanseagn, eget førstevalg og egne alternativer. Vekt/størrelse vises separat; ingen endring av illustrasjoner eller beregningsmotor.

REV62: faste dybdefarger (0, 1, 3, 5, 10, 20, 50, 100, 180 m), lokalt grått skyggerelieff, separat historisk strømlag med dokumentert Norfjords160-ID, tydelig grå visning uten strømdata ved manglende dekning. Strandlinjen interpoleres mellom kjente land- og vannprøver uten å endre rådybder. Oppgitt prøveavstand er ikke kildens oppløsning.

REV63: 129 bildeoppføringer (ikke bekreftet antall unike fysiske agn), 119 sjøørretkandidater, 5 brukermerkede røde kryss i nyere katalog ekskludert. 84 uavhengige referanseprofiler med 14 agnformer og 6 fargeprofiler, kildehenvisninger, 6 synlige alternativer, veiledende vekter. Eldre foto kan vise samme fysiske agn; sannsynlige fotoaliaser kobles til eksisterende ID-er. Ingen bilder slettes. Absolutt score uendret av diversitetsrangering; alternativene velges etter nytte og avstand til beste match, ingen tilfeldig rotasjon.

REV64: opptil ti ulike fotograferte agn fra egen slukboks, sortert etter absolutt matchscore etter et deterministisk diversitetsvalg. Ikke fyll med duplikater eller agn utenfor arts-/vannmiljøfilteret. Reservevalg merkes. Sikt er estimert fra tilgjengelige forhold; ingen direkte siktmåling påstås. Eventuell eksisterende fangstlogg kan løfte førstevalget og dette merkes. PC- og mobiltesten kontrollerer rang 1–10 og at alle bildene lastes.

REV65: geografisk oppslag av aktive SMHI-stasjoner, Frost der nøkkel finnes, faste Kartverket-vannstandsstasjoner, målestatus og avstand. Lokale Open-Meteo-vind-/solmodellpunkter med MET-reserve. Kildene er ikke målinger ved hvert fiskepunkt. Bøyer/vannstand er regional referanse, lokale marine modellverdier brukes for slukvalg. Kartdrag flytter manuelt søkepunkt; aktiv Live GPS forblir anker. METs identiske oppslag caches i 30 min.

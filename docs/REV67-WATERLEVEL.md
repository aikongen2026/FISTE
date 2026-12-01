# Kartverket-vannstand – REV67

## Bekreftede feil i REV66

1. `local-observations.js` lette etter `<station>` i svaret fra `tide_request=stationlist`. Den faktiske tjenesten returnerte `<location type="PERM" .../>`. Listen ble tom, og appen meldte derfor at ingen permanent stasjon fantes innen 50 km, selv om Viker var tilgjengelig.
2. `file=xml` ga HTTP 200 med `<error>Unknown file type</error>` fra produksjonstjenestens `locationdata` 1. desember 2026. XML leveres når `file` utelates. Samme parameter er fjernet fra stasjonsoppslaget.
3. En stasjonsmåling ved Viker og en beregning ved Strømtangen beskriver forskjellige posisjoner. Direkte videreføring uten tidevannssonejustering eller uten oppgitt høydereferanse er ikke tilstrekkelig.

## Kildenes betydning

[Kartverkets API-protokoll](https://vannstand.kartverket.no/API%20for%20water%20level%20and%20tides%20-%20communication%20protocol_revJune2025.pdf) beskriver `locationdata`, `stationdata`, korreksjonsfaktor, tidsforskyvning, referansenivå og datatyper. `locationdata` anvender tidevannssoner og relevant stasjon. Utenfor den permanente måleren er også responsens datatype `observation` et lokalt estimat. Astronomisk tidevann og samlet vannstand med værbidrag er egne størrelser.

[API-siden](https://vannstand.kartverket.no/tideapi_no.html) oppgir åpen tilgang, CC BY 4.0 og behov for begrensede forespørsler/cache. [Kartverkets oversikt](https://www.kartverket.no/api-og-data/tidevann-og-vannstandsdata) oppgir at registrering ikke kreves.

Brukerens Kartverket-kart hadde laget `stormflo200ar_klimaarna` og viste F2/200-års stormflo med 2025 som planleggingsår. Den viste høyden over NN2000 er en planleggingsverdi; den brukes aldri som dagens vannstand. Adapteren aksepterer kun tidsstemplet `locationdata`, ikke statiske nivåtabeller.

## Implementasjon og grensesnitt

`lib/kartverket-waterlevel.js` eksporterer:

```js
const water = await collect({lat, lon}, {
  cached, fetchText, userAgent, now: Date.now()
});
```

`fetchText(url, headers, timeoutMs)` kan injiseres. Standardleseren har ni sekunders tidsavbrudd og maksimalt 512 KiB per svar. En forespørsel om tidsserien henter fire timer bakover og 30 timer fremover i ti minutters intervaller. Astronomisk tabell og stasjonsmetadata hentes parallelt og caches henholdsvis seks og 24 timer. Tidsseriecache gjelder fem minutter. Nøkler inkluderer posisjon og tidsintervall. Posisjonen avrundes til fire desimaler; avstand til faktisk responsposisjon oppgis.

Vesentlige felter:

| Felt | Betydning |
|---|---|
| `seaLevel` | Siste ferske lokale vannstandsestimat eller direkte måling; samlet prognose brukes som reserve. Meter over oppgitt datum. |
| `seaLevelReference` | `CD` (sjøkartnull). MSL og NN2000 blandes ikke inn. |
| `tidePrediction` | Astronomisk tidevann ved nåtid, uten værbidrag. |
| `currentForecast` | Samlet vannstandsprognose ved nåtid, holdt separat fra observasjonen. |
| `tideTrend3h` | Prognostisert endring fra nå til tre timer frem. Begge ender kommer fra samme serie. Astronomisk reserve er eksplisitt merket. |
| `historicalTrend3h` | Endring i observasjonsserien over foregående tre timer; aldri brukt som fremtidig prognose. |
| `nextHigh`, `nextLow` | Neste astronomiske flo/fjære, med `kind: tidal-prediction`. |
| `fieldMetadata` | Kilde, gyldighetstid, enhet, datum, datatype, modellposisjon, tidevannskorreksjon og stasjonsopprinnelse. |
| `station`, `tideStation` | Navn/kode, faktiske stasjonskoordinater og avstand til fiskepunktet. |

Interpolering skjer bare mellom tilstøtende punkter med høyst 20 minutters mellomrom. Ingen ekstrapolering brukes. Observasjoner eldre enn 90 minutter eller mer enn ett minutt frem i tid avvises. Manglende tall forblir `null`; ekte null beholdes. Koordinater, datum, enheter og tidsstempler valideres før bruk. Uforklarte kvalitetsflagg bevares uten å oppfinne en klassifisering.

## Faktisk kildekontroll 1. desember 2026

Direkte innhenting med den nye samleren ble gjennomført kl. **21:04:35 norsk tid**. Dette er datakontroll mot produksjons-API, ikke testdata.

| Punkt | Nytt resultat | Opprinnelse |
|---|---|---|
| Strømtangen, 59.1511696 / 10.8319441 | 72,2 cm over sjøkartnull, gyldig kl. 20:50 | Lokalt estimat fra Viker, stasjon 14,462 km unna, faktor 1,01 og tidsforskyvning 5 min. |
| Bergen måler, 60.398046 / 5.320487 | 99,9 cm over sjøkartnull, gyldig kl. 21:00 | Direkte måling ved den valgte permanente måleren. |

Begge kall ga `status: ok`. Varighet var henholdsvis 5,70 og 5,73 sekunder inkludert metadata og tabell. Strømtangen hadde stigende forventet totalvannstand de neste tre timene (+19,3 cm), mens Bergen hadde fallende forventet totalvannstand (−5,4 cm).

Den reparerte stasjonskjeden i `local-observations.collect` ble dessuten kontrollert mot Kartverkets faktiske metadata og Viker-målinger, mens de uvedkommende SMHI-oppslagene ble isolert i denne kontrollen. Den returnerte 17,1 cm over middelvann ved Viker kl. 21:00, 14,5 km fra Strømtangen. Første oppslag tok 9,60 sekunder (to sekvensielle nettforespørsler); neste oppslag på samme punkt tok 0,5 ms uten nye nettforespørsler. Stasjonslisten deler cache med posisjonsadapteren.

Sammenligning ved **kl. 21:00 norsk tid**, samme posisjon som brukerens BarentsWatch-bilde:

| Størrelse | API-resultat |
|---|---|
| Astronomisk tidevann | 65,9 cm over sjøkartnull – avrundes til bildets 66 cm. |
| Samlet vannstandsprognose | 73,9 cm over sjøkartnull. |
| Neste astronomiske flo | Kl. 23:12, 76,9 cm. |
| Neste astronomiske fjære | 2. desember kl. 04:32, 50,2 cm. |

Flo- og fjæretidene samsvarer med bildet. Forskjellen mellom 65,9 og 73,9 cm skyldes at prognosen inkluderer værbidrag; feltene skal derfor vises med forskjellige betegnelser.

## Regresjonstester

`node --test test/kartverket-waterlevel-rev67.test.js`: 12 tester bestått under Node.js 22.23.5. De dekker faktiske og dokumenterte XML-tagger, tall/null, direkte/estimerte observasjoner, tidevann/prognose/historisk trend, datofilter og sommertid, koordinater/datum/enheter, feil statiske nivåtabeller, interpolasjonsgap, feil tidevannssone, cacheoppslag, utilgjengelige metadata, HTTP-feil og begrenset responsstørrelse.

`test/local-waterlevel-rev67.test.js` legger til seks beståtte tester for stasjonskjeden: faktisk oppdagelse av Viker, korrekt spørring uten `file=xml`, MSL-kontroll, gamle og nye XML-former, koordinat-/stasjonsvalidering og skillet mellom manglende dekning og kildefeil. Den eksisterende REV65-nulltesten har fått eksplisitt `reflevelcode="MSL"` i testsvaret, slik produksjonstjenesten sender; forventningene om ekte null og observasjonsflagg er beholdt.

Dette dokumenterer adapteren. Rotoppgaven kontrollerer videre integrasjon, anbefalinger, brukergrensesnitt og publisert versjon.

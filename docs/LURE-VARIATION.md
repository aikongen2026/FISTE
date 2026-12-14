# Slukvariasjon fra egen boks – rotårsaksanalyse

Kontrollert 14. desember 2026 mot `main` (`1dc1601`, REV67). Alt nedenfor er deterministiske, lokale kjøringer av `recommendLure` med definerte testdata. Det er ingen ny driftskontroll eller fangstdata.

## Symptom

Toppsonene fikk nesten bare L129 (gull/rød liten oval skje) og L002 (liten minnow), uavhengig av tid på døgnet og vanntemperatur.

## Sensitivitetsmatrise (én faktor om gangen)

Grunnscenario: Strømtangen, sjøørret, båt, 6 °C, 6 m/s, 5 m, marbakke, strøm 0,5 km/t, 80 % sky, kl. 21 norsk tid.

| Endret faktor | Før: topp 3 | Etter: topp 3 |
| --- | --- | --- |
| Natt (grunnscenario) | L129 91 · L091 90 · L039 90 | L126 95 · L040 95 · L054 93 |
| Skumring | L023 89 · L129 84 · L091 83 | L039 92 · L054 92 · L094 90 |
| Dag | L023 87 · L067 84 · L124 81 | L067 91 · L018 87 · L001 85 |
| Dag 3 °C / 6 °C | L023 / L023 (identiske poeng) | L026 / L067 |
| Dag 10 °C / 15 °C | L023 / L023 (identiske poeng) | L023 / L023 (ulike poeng og mål) |
| Natt 3 °C / 10 °C / 15 °C | L129 / L091 / L094 | L040 / L094 / L094 |
| Dag vind 1 / 12 m/s | L023 / L023 | L067 / L067 (nå ulik strategi: rolig vs. ru) |
| Natt dybde 1 / 8 / 15 m | L002 / L091 / L023 | L002 / L126 / L068 |
| Dag redusert sikt | L023 | L023 |

72 kombinasjoner (3 lystider × 4 temperaturer × 3 dybder × 2 vind): før vant de fem slukene med kjent vekt svært ofte; etter vinner de 10 av 72, og ingen enkelt sluk vinner mer enn 14.

## Komponenter som flyttet eller ikke flyttet rangeringen

Spredning (standardavvik × vekt) over alle 119 kvalifiserte sjøørretsluker, natt 6 °C: dybde 5,0 · type 3,6 · farge 2,9 · temperatur/presentasjon 2,0 · vind/kast 1,4 · habitat 1,1 · størrelse 1,0 · vekt 0,5 · art 0,3.

## Bekreftede rotårsaker og rettelser

1. **Kjent vekt ga fast forsprang.** Bare 5 av 119 sluker har kjent vekt (L023 14 g, L041 18 g, L042 18 g, L091 21 g, L129 12 g). Ukjent vekt fikk fast 65/100 på en komponent med 10 % vekt *og* 3 poeng usikkerhetstrekk. Det ga disse fem ca. 6,5 poeng forsprang i alle forhold – større enn hele fargeeffekten. L023 vant f.eks. dagscenarioet med fargepoeng 55 over L067 med 89. Ukjent vekt scores nå nøytralt (slukens eget vektede snitt av øvrige komponenter, tilsvarer å ta faktoren ut og renormalisere) og rapporteres i `lureDataGaps`. Kjent vekt kan fortsatt heve eller senke tilpasningen. Usikkerhetstrekket gjelder nå bare forholdsdata (dybde, vanntemperatur, vind, sky), som er likt for alle kandidater.
2. **Heltallsavrunding før sortering.** Mange sluker deler fotoform og dermed alle fysiske delpoeng. Rangeringen sorterte på avrundet poeng, deretter katalog-ID, så laveste ID vant likheter. Sortering bruker nå uavrundet `exactScore`; visningen er fortsatt avrundet.
3. **Dagreglene var trinnfunksjoner.** Kald (≤7 °C) og varm (≥15 °C) var av/på, så 3 og 6 °C, eller 10 og 14 °C, ga identiske mål. Dagmålene glir nå lineært mellom de samme endepunktene (fullt kaldt ≤5 °C, fullt mildt ≥9 °C, varmt 13–17 °C). Gruntvannsgrenen bruker også dybden kontinuerlig. Grenvalget er uendret.
4. **Struktur ble ikke brukt.** For sjøørret gjentok habitatkomponenten bare dybde, pause og type, så marbakke, odde, bukt og tang ga samme sluk. Hver strukturklasse har nå egne relative presentasjonsmål (kant/dypt: kastbarhet og kontrollert synk; odde: kast og bevegelse; bukt/vegetasjon: rolig, høyt og hekte-sikkert). Habitat er 9 % (fra 7 %), artsprior 3 % (fra 5 %), fordi artsprioren er en fast slukegenskap som ikke endres med forholdene. Dette er eksplisitte produktheuristikker, ikke målte effektstørrelser.
5. **Svak strøm telte som sterk.** `strongCurrent` slo inn ved 0,35 km/t (0,1 m/s), så nesten alle modellerte kystpunkter havnet i dagens «ru/sterk strøm»-gren, og vinden betydde ikke noe på dagtid. Grensen er 0,9 km/t (0,25 m/s), halvparten av nivået der belastningsmodellen metter (1,8 km/t).

## Det som fortsatt kan gi samme sluk

- 119 bilder fordeles på 9 fotoformer. Innenfor én form er de fysiske egenskapene like, så bare farge og artsprior skiller dem. Bedre katalogdata (vekt, lengde, aksjon) gir mest presis variasjon.
- Soner som analyseres samtidig, har samme lys og vanntemperatur. Om natten i kaldt vann er en mørk, bred, saktegående skje nærmest det dokumenterte idealet (høyt i vannet, silhuett, rolig). Da er lik hovedsluk i flere soner forventet; ulike dybder, vind og struktur gir fortsatt ulike valg.

## Kjøring

`node --test test/*.test.js`: 232/232 bestått (Node 22). Nye regresjonstester: `test/lure-variation.test.js`. Playwright: én test i `coastal-context` feiler av og til både på `main` og på denne grenen (kartlag på mobil/PC), og består ved ny kjøring. Den gjelder ikke anbefalingsmotoren.

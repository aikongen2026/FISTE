# REV69 – kart med bunnark

Valgt av Christian 14.12.2026 (forslag A). Kun visning er endret; ingen beregning, datakilde eller rangering er endret.

## Hva er nytt
- **Kart først.** På mobil fyller kartet skjermen. Anbefalingen ligger i et bunnark med tre høyder (lavt, halvt, fullt) som byttes med håndtaket øverst i arket.
- **Beste sluk uten trykk.** Valgt punkt viser beste sluk fra egen slukboks med foto, matchscore og de to sterkeste grunnene, pluss foto av de neste tre og «Alle 10».
- **Fem faner i stedet for 14 nedtrekk:** Sluk (topp 10), BiteGuide, Punkter (10 beste), Forhold (hvorfor her, dybde, kyst og farevarsler, vær/sjø, datagrunnlag) og Mer (regler, kartlag, fangstlogg). Valgt fane huskes lokalt.
- **Filtre i ett ark** bak én knapp i toppen. Live GPS og «Finn meg» står alltid synlig. Et trykk i kartet lukker filterarket.
- **Farevarsler** vises fortsatt over valgt punkt i alle faner. Sperret område vises som rødt varsel i sammendraget.
- **PC:** samme panel og faner i høyre kolonne.

## Bevart
Ett hovedkart med 3D-bunn, Live GPS som anker, slukboks topp 10 med foto/score/forklaring, BiteGuide separat, alle kilder, tider og enheter, regler, fangstlogg og eksport. Alle element-ID-er er beholdt.

## Kontroll (lokalt, 14.12.2026)
- `npm run verify`, `npm test` (223/223), `node --check public/app.js public/coastal.js`, fotoaudit (129 bilder, ingen avvik).
- `npm run test:browser` med Chromium: 14/14 grønne i siste kjøring. Testen «coastal context escapes alert text …» feiler av og til med to åpne kartpopuper; den gjør det samme på `main` før denne endringen (2 av 4 kjøringer).
- Skjermbilder i `docs/evidence/rev69/` er tatt med testdata og simulerte kartfliser (eksterne kartfliser var sperret i testmiljøet). De er ikke en driftskontroll.

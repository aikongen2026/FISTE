# REV68 – fiskeforbudsområder i Oslofjorden og kodegjennomgang

Kontrolldato: 14. desember 2026 (Europe/Oslo). Grunnlag: REV67 `1dc1601`.

## Endringer
- **Fiskeforbudsområder i Oslofjorden** (FOR-2025-12-19-2889 § 7, gjeldende fra 1.1.2026, gjeldende versjon J-168-2026): Indre Oslofjord, Færder og Hvaler. Alt fiske er forbudt hele året. Det gjelder også stangfiske etter sjøørret (Miljødirektoratet). Se `lib/oslofjord-no-fishing.js`.
  - Primærkilde: Fiskeridirektoratets kartlag `FiskeridirWFS_vern/MapServer/37`, hentet på serveren og validert mot § 7-punktene.
  - Reserve: § 7-punktene med rette linjer (`public/data/oslofjord-no-fishing-2026.json`). Det som sikkert ligger innenfor, blokkeres. Resten av områdets utstrekning er *usikker*, aldri klarert.
  - `/api/health` → `oslofjordNoFishing.official` viser om det offisielle laget er i bruk.
- **Langekilsbekken og Lerdalsbekken** (§ 3 tabell 1 nr. 10, FOR-2024-05-23-829) var utelatt fra hardfilteret fordi `renderBoundary` var `false`. `renderBoundary` styrer nå bare tegning.
- Vannmaskesjekker (`nearCoastInfo`, `polygonMostlyWater`) kjører parallelt.
- Service worker henter `/data/*.json` fra nettverket først.

## Kjente mangler
- Tabell 1 for Frogn, Lier og Asker og tabell 2 (100-metersbeltet, båtfiskeperiode) i FOR-2024-05-23-829 er ikke lagt inn.
- Det offisielle Oslofjord-laget er ikke kontrollert fra utviklingsmiljøet, fordi verten er blokkert der. Det må kontrolleres i drift via `/api/health`.

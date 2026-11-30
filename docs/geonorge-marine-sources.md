# Geonorge marine sources — 2026-11-30

Research from Geonorge, Data.norge.no, Kartverket and NGU. This file is a source inventory, not an implemented provider or a claim of live coverage.

## Priority sources
- Kartverket Sjøkart Dybdedata WFS: https://wfs.geonorge.no/skwms1/wfs.dybdedata?request=GetCapabilities&service=WFS
  Metadata: https://kartkatalog.geonorge.no/Metadata/uuid/9e01fc8e-e1d3-4d11-8b9d-22e1d132ddfe
  Public CC BY 4.0. Saltwater depth contours, coastline and shoals. Depth datum EPSG:9672; coastline mean high water. Potential official replacement for OSM shore queries, plus contour/spot-depth context. Not a navigation product.
- Kartverket depth survey coverage OGC API Features: https://hybasapi.atgcp1-prod.kartverket.cloud/
  Metadata: https://kartkatalog.geonorge.no/Metadata/uuid/58a262c2-4903-4dea-9490-10065fda6756
  Check survey coverage, quality and provenance before choosing a raster. Coverage metadata is not depth itself.
- Kartverket seabed DTM WCS: https://wms.geonorge.no/skwms1/wms.dtm2?request=getcapabilities&service=wcs
  Metadata: https://kartkatalog.geonorge.no/Metadata/uuid/8896c751-f3e0-4e4c-86e2-7579cea1f111
  Public raster products 50/25/5 m; do not assume all resolutions are public or cover a selected locality. 50 m coastal coverage is incomplete.
- Kartverket seabed shaded relief WMS: https://wms.geonorge.no/skwms1/wms.havbunnraster3?service=WMS&request=GetCapabilities
  Metadata: https://kartkatalog.geonorge.no/Metadata/uuid/010c3fc4-3551-47aa-b10a-e01735bd1c0f
  Public CC BY 4.0. Optional visualization only; never decode pixel shades as depths.
- NGU detailed sediment grain size OGC API: https://geo.ngu.no/api/features/bunnsedimentkornstorrelsedetaljert
  Metadata: https://kartkatalog.geonorge.no/Metadata/uuid/802f27d3-c99f-4d15-84b5-c9f4452d516a
  Regional fallback: https://geo.ngu.no/api/features/bunnsedimentkornstorrelseregionalt
  NLOD. Potential substrate-transition input where coverage is confirmed. No-data is not absence of habitat.
- HI Norfjords160: https://kart.hi.no/mareano/marinegrunnkart_oseanografi/ows?service=WMS&version=1.3.0&request=GetCapabilities
  Current climatology metadata: https://data.norge.no/nb/datasets/b574d5e9-5ee1-3799-8558-e5b73a2d0016/norfjords160-havstrom
  Temperature metadata: https://kartkatalog.geonorge.no/metadata/norfjords160-temperatur/c016e811-02ab-4f52-b05e-30997a1f9769
  Historical model statistics, not real-time observations. Dynamic alternative to investigate: https://stromkatalogen.hi.no/apps/ncis/v1/nb/
- Kartverket current point API, already used by Fiste: https://ws.geonorge.no/hoydedata/v1/
  Metadata: https://kartkatalog.geonorge.no/Metadata/uuid/71ad2bf9-06e8-469f-9ffa-296182274154
  Inspect /datakilder and each point's source metadata, not the requested grid spacing alone.

## Not a general solution for Fredrikstad/Hvaler
Historical DTM10: https://kartkatalog.geonorge.no/metadata/dtm-10-terrengmodell-utm33-historisk/dddbb667-1303-4ac5-8640-7ec04c0e3918
Land terrain, 2013, NN54. Prefer modern national terrain data for land.
NGU 1 m inner Oslofjord: https://kartkatalog.geonorge.no/metadata/uuid/80321d12-119e-4d0c-886b-4b087843b688
Product sheet describes Bunnefjorden to Drøbak, not Hvaler.

## Implementation gates
1. Read capabilities/collection schemas and confirm actual coverage around selected point; web retrieval of raw endpoints failed or was unreadable during this research.
2. Verify CRS, vertical datum, units, NoData, license, attribution, and public release. Never use nonpublic/classified sources or infer finer source resolution from interpolation. Kartverket rules: https://www.kartverket.no/api-og-data/bestille-dybdedata
3. Prefer public local source with known coverage, retain existing point API fallback. Use WMS only for display, WCS for numeric rasters, WFS/OGC Features for vector geometry. Limit request size/cache.
4. For land casting verify official shoreline and distance <=60 m, retain restriction checks; no claim of access permission.
5. For cast optimization and 3D show sample positions, uncertainty, contour labels and depth profile, distinguish lure depth from seabed.
6. Validate live responses and regression tests before publication. No paid subscription; no national bulk downloads to Render.

Current code inspection: public/app.js uses wms.dybdedata2 already; server.js uses Kartverket point samples for 3D and EMODnet WCS for an existing raster route. The new sources above are not yet integrated.

# Tour Divide 2025 — Zwift `.zwo` Workouts

Structured ERG workouts for all 30 major passes of **Tour Divide 2025** (north-to-south from British Columbia to New Mexico), generated from the route's real elevation profile, OSM surface rolling resistance, and pass guidebook metadata.

Every workout begins with the real **2.0 km approach stretch** immediately preceding the climb as a progressive warmup (`45% -> 65% FTP`), followed by smoothed climb blocks with target cadences and on-screen `<textevent>` callouts, and finishes with a 5-minute summit cooldown.

## How to Import into Zwift (Mac & Cloud Sync to iPad / Apple TV)

1. Copy the `.zwo` files (or a subfolder such as `Tour Divide 2025/`) into your Mac's Zwift workouts folder:
   ```text
   ~/Documents/Zwift/Workouts/<YourZwiftID>/
   ```
   *(Replace `<YourZwiftID>` with the numeric folder corresponding to your Zwift account ID.)*
2. Launch **Zwift** on your Mac once and log in so Zwift automatically syncs the custom workouts to Zwift's cloud.
3. Open Zwift on your Mac, iPad, or Apple TV and go to **Workouts -> Custom** (or **Training -> Custom Workouts**). Your workouts appear in route order (`TD25 01 - Elk Pass (BC)` through `TD25 30 - Black Range / Gila Crest (NM)`).

## Customizing FTP, Rider + Bike Weight, or Warmup Distance

All `.zwo` files store power targets as relative **%FTP** so Zwift automatically scales resistance to whatever FTP is set in your Zwift profile. If you also want block **durations** tuned to your specific FTP and loaded bikepacking weight (default `250 W` and `90 kg`), regenerate inside Docker:

```bash
docker compose exec -T app python3 -m engine.cli.main zwift \
  --route tour-divide-2025 \
  --output-dir exports/zwift/tour-divide-2025 \
  --warmup-km 2.0 \
  --ftp 250 \
  --weight-kg 90
```

## Included Passes (30 Major Climbs)

| # | Pass Name | State | Climb km | Gain | Summit | Warmup (2 km) | Total Time | File |
|---:|---|---|---:|---:|---:|---:|---:|---|
| 1 | Elk Pass | BC | 4.1 km | +162 m | 1954 m | 10m 00s | 32m 29s | `01_elk-pass.zwo` |
| 2 | Crossing Creek Pass (Koko Claims) | BC | 8.9 km | +764 m | 2049 m | 5m 00s | 1h 03m | `02_crossing-creek-pass.zwo` |
| 3 | Flathead Pass | BC | 17.3 km | +587 m | 1706 m | 5m 00s | 1h 12m | `03_flathead-pass.zwo` |
| 4 | Galton Pass | BC | 14.2 km | +603 m | 1883 m | 6m 16s | 1h 11m | `04_galton-pass.zwo` |
| 5 | Whitefish Divide | MT | 22.9 km | +547 m | 1542 m | 7m 05s | 1h 27m | `05_whitefish-divide.zwo` |
| 6 | Red Meadow Pass | MT | 11.7 km | +353 m | 1715 m | 8m 47s | 56m 14s | `06_red-meadow-pass.zwo` |
| 7 | Richmond Peak Summit | MT | 10.6 km | +565 m | 2028 m | 5m 00s | 1h 00m | `07_richmond-peak-summit.zwo` |
| 8 | Stemple Pass | MT | 23.2 km | +696 m | 2084 m | 5m 03s | 1h 33m | `08_stemple-pass.zwo` |
| 9 | Marsh Creek Pass | MT | 18.0 km | +579 m | 1994 m | 5m 00s | 1h 17m | `09_marsh-creek-pass.zwo` |
| 10 | Lava Mountain Summit | MT | 10.3 km | +265 m | 2243 m | 5m 00s | 48m 15s | `10_lava-mountain-summit.zwo` |
| 11 | Fleecer Ridge Summit | MT | 19.0 km | +579 m | 2313 m | 5m 00s | 1h 18m | `11_fleecer-ridge-summit.zwo` |
| 12 | Pioneer Mountains Scenic Crest | MT | 25.0 km | +428 m | 2393 m | 5m 03s | 1h 18m | `12_pioneer-mountains-crest.zwo` |
| 13 | Medicine Lodge Pass | MT | 7.3 km | +225 m | 2407 m | 8m 14s | 39m 23s | `13_medicine-lodge-pass.zwo` |
| 14 | Togwotee Pass Overlook | WY | 6.4 km | +140 m | 2899 m | 6m 29s | 31m 33s | `14_togwotee-pass-overlook.zwo` |
| 15 | Union Pass | WY | 7.4 km | +326 m | 2972 m | 5m 00s | 41m 16s | `15_union-pass.zwo` |
| 16 | South Pass | WY | 3.8 km | +114 m | 2491 m | 5m 12s | 23m 47s | `16_south-pass.zwo` |
| 17 | Battle Pass / Sierra Madre Crest | CO | 3.7 km | +193 m | 2625 m | 6m 53s | 29m 13s | `17_battle-pass-sierra-madre.zwo` |
| 18 | Sandstone Rim | CO | 5.1 km | +331 m | 2511 m | 5m 00s | 36m 45s | `18_sandstone-rim.zwo` |
| 19 | Lynx Pass | CO | 3.2 km | +91 m | 2783 m | 7m 41s | 23m 46s | `19_lynx-pass.zwo` |
| 20 | Ute Pass | CO | 3.7 km | +164 m | 2921 m | 10m 00s | 30m 00s | `20_ute-pass.zwo` |
| 21 | Boreas Pass | CO | 22.6 km | +678 m | 3497 m | 5m 39s | 1h 26m | `21_boreas-pass.zwo` |
| 22 | Marshall Pass | CO | 5.5 km | +250 m | 3308 m | 10m 00s | 38m 35s | `22_marshall-pass.zwo` |
| 23 | Carnero Pass | CO | 17.7 km | +601 m | 3098 m | 5m 00s | 1h 16m | `23_carnero-pass.zwo` |
| 24 | Indiana Pass (Course High Point) | CO | 28.9 km | +1149 m | 3631 m | 5m 00s | 2h 02m | `24_indiana-pass.zwo` |
| 25 | Stunner Pass | CO | 5.1 km | +246 m | 3220 m | 5m 00s | 32m 16s | `25_stunner-pass.zwo` |
| 26 | La Manga Pass | CO | 9.6 km | +481 m | 3119 m | 5m 00s | 51m 32s | `26_la-manga-pass.zwo` |
| 27 | Brazos Ridge Overlook | NM | 5.1 km | +223 m | 3334 m | 5m 00s | 31m 30s | `27_brazos-ridge-overlook.zwo` |
| 28 | Cruces Basin / Carson Rim | NM | 5.0 km | +168 m | 3204 m | 5m 00s | 30m 13s | `28_cruces-basin-rim.zwo` |
| 29 | Polvadera Mesa Summit | NM | 20.2 km | +779 m | 3148 m | 5m 00s | 1h 31m | `29_polvadera-mesa-summit.zwo` |
| 30 | Black Range / Gila Crest | NM | 12.6 km | +411 m | 2300 m | 5m 00s | 57m 31s | `30_black-range-crest.zwo` |

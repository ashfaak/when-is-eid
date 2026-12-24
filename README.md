# When is Eid

**When is Eid** (`when-is-eid`) is a static web application (built for GitHub Pages) that estimates the probability of the next upcoming Eid (and Ramadan) falling on specific calendar days using **280 empirical South African naked-eye crescent observations** (`1419–1448 AH` / `1999–2026 CE`) cross-checked across **5 independent archives**.

## How It Works
**When is Eid** computes continuous topocentric probabilities in the browser via `astronomy-engine` at viewport resolution, pairs every forecast with historical South African analogs at the same visibility size, and maps global moonsighting jurisdictions.

## Key Features
- **Empirical Eid Day Probabilities & Past-Year Historic Sightings:** Evaluates the 29th evening across South Africa's regional observation hubs (`Signal Hill`, `Three Anchor Bay`, `Laudium`, `Durban`, `Gqeberha`) and computes calibrated `P(Day 1)` vs `P(Day 2)` probabilities backed by historical analogs at the same crescent visibility size (`W`, `ARCV`, `q`), plus a past-year historic sightings view in the Target Event selector.
- **Yallop, Flat Bands & Continuous Visibility Maps:** Defaults to Yallop (A–E) contour bands, with discrete `Flat Bands` and continuous empirical probability surface modes.
- **Dedicated History Archive:** Browse all `280` stored South African decisions (`1419–1448 AH`) with filters, `(W, ARCV)` scatter plot, source provenance, and historical evening horizon maps.
- **Country & City Type-Ahead Search:** Type any country or city (e.g., `South Africa`, `Cape Town`, `Durban`, `Johannesburg`, `Rabat`, `London`, `Jakarta`, `Türkiye`) to zoom in and inspect accurate IANA local sunset, moonset, lag, crescent width, and historical station data.
- **Global Moonsighting Jurisdictions ("Zones"):** Optional choropleth mapping which countries practice local sighting, follow Saudi Arabia, follow Türkiye/ECFR (`5° / 8°`), use MABIMS/regional criteria, or have split communities—with optional follower arcs.
- **Automated Monthly Refresh:** GitHub Actions dynamically generates upcoming Ramadan and Eid windows in the browser and refreshes live South African decision archives (`wifaq.org.za`, `hilalwatch.org.za`, and recent `astronomycenter.net/icop`) on a monthly schedule.

## Modular Multi-Source Archive & Takedown Resilience
Every independent source is isolated in its own cache under `data/sources/`:

| Source ID | Cache File | Archive | Coverage |
| --- | --- | --- | --- |
| `wifaq_sa` | `data/sources/wifaq_sa.json` | [Wifaqul Ulama South Africa](https://wifaq.org.za/) | 76 months (1442–1448+ AH) |
| `hilalwatch_za` | `data/sources/hilalwatch_za.json` | [HilalWatchZA](https://hilalwatch.org.za/) | 36 confirmed months + 25 GPS reports |
| `icop` | `data/sources/icop_sa.json` | [IAC / ICOP](https://www.astronomycenter.net/icop/) | 181 months (1419–1445 AH) |
| `mcw` | `data/sources/mcw_sa.json` | [Moonsighting.com / MCW](https://www.moonsighting.com/) | 153 months (1429–1445 AH) |
| `icouk` | `data/sources/icouk_sa.json` | [Moon Sighting UK (ICOUK)](https://www.moonsighting.org.uk/) | 2 months (1438–1439 AH) |

If any single source requests removal of its data, rebuild cleanly without it in one command:
```bash
python scripts/fetch_sa_history.py --rebuild-from-cache --exclude-source <source_id>
npm run build:data
npm run build
```

Verified Leave-One-Source-Out (LOSO) archive coverage:
- **All 5 sources:** `280` resolved months (`1419-12` to `1448-07`), `136/280` corroborated by ≥2 sources
- **Without `mcw`:** `223` resolved months (`1419-12` to `1448-07`), `38/223` multi-source
- **Without `icop`:** `188` resolved months (`1430-10` to `1448-07`), `55/188` multi-source
- **Without `wifaq_sa`:** `273` resolved months (`1419-12` to `1448-06`), `91/273` multi-source
- **Without `hilalwatch_za`:** `280` resolved months (`1419-12` to `1448-07`), `108/280` multi-source
- **Without `icouk`:** `280` resolved months (`1419-12` to `1448-07`), `136/280` multi-source

## Acknowledgements & Data Sources
- [Crescent Observers Society of South Africa (COSSA)](https://www.cossa.co.za/)
- [Wifaqul Ulama South Africa](https://wifaq.org.za/)
- [HilalWatchZA](https://hilalwatch.org.za/)
- [International Astronomical Center — ICOP](https://www.astronomycenter.net/icop/)
- [Moonsighting.com / Moonsighting Committee Worldwide (MCW)](https://www.moonsighting.com/)
- [Moon Sighting UK (ICOUK)](https://www.moonsighting.org.uk/)
- [Muslim Judicial Council (MJC)](https://mjc.org.za/) & United Ulama Council of South Africa (UUCSA)
- [Jamiatul Ulama KwaZulu-Natal](https://jamiat.org.za/) & [Voice of the Cape (VOC)](https://vocfm.co.za/)
- [astronomy-engine](https://github.com/cosinekitty/astronomy), [Leaflet](https://leafletjs.com/), [OpenStreetMap](https://www.openstreetmap.org/), and [world-atlas](https://github.com/topojson/world-atlas)

## Local Development & Data Pipeline
```bash
npm install
npm run dev       # Start Vite dev server
npm run build     # Build static site into dist/
```

To refresh live South African sighting archives and recalibrate the empirical logistic model:
```bash
python scripts/fetch_sa_history.py --live-only
npm run build:data
```

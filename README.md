# SnowTracker (APEX)

An open-data mountain snow forecasting web application built for near feature parity with OpenSnow — using **100% free public meteorological, telemetry, and avalanche APIs** with zero API keys required.

## Features

- **APEX Multi-Model Blend & Dynamic SLR Engine** (`server/services/snowEngine.ts`):
  - Blends **5 weather models** via Open-Meteo (`HRRR / Best Match`, `ECMWF Euro`, `NOAA GFS`, `GEM Canadian`, `ICON`) queried at exact mountain elevations.
  - Computes a **Kuchera-inspired dynamic Snow-to-Liquid Ratio (SLR)** based on hourly elevation temperature and wind compaction instead of naive 10:1 ratios.
  - Produces **min–max model ranges**, **model agreement confidence** (`High` / `Medium` / `Low`), **AM / PM / Night splits**, and **Powder Quality scores** (*Blower Pow*, *Cold Dry Powder*, *Creamy Powder*, *Dense / Sierra Cement*, *Wind-Affected*, *Wet / Mixed*).
- **Storm Chase Dashboard**:
  - 35 North American ski resorts across Utah, Colorado, Tahoe/Sierra, Northern Rockies, PNW, Southwest, Northeast, and Canada/Alaska.
  - Region, Pass (`Ikon` / `Epic` / `Indy` / `Independent`), and Favorites filters; sortable by 24h, 5-day, 10-day, SNOTEL base depth, % of normal snowpack, and powder quality.
  - **Custom Backcountry / Any Peak Search**: Search any global peak or town via Open-Meteo Geocoding for an instant elevation-adjusted APEX forecast.
  - **Configurable Powder Alerts**: Persisted favorites + customizable 48h and 5-day storm alert thresholds.
- **Resort Detail View**:
  - **Base / Mid-Mountain / Summit** elevation switcher that re-queries forecasts at exact mountain elevations.
  - **10-Day Forecast Strip** + **72-Hour Interactive Charts** (hourly snow & cumulative storm total, snow level vs. resort base/summit elevation lines, ridge wind & gusts).
  - **Compare Models**: Side-by-side 10-day model matrix and cumulative spaghetti chart across APEX, Euro, GFS, HRRR/Best Match, GEM, and ICON.
  - **Live USDA NRCS SNOTEL Snowpack**: Real-time automated station Snow Depth, 24h/72h deltas, Snow Water Equivalent (SWE), **% of 30-Year Median Normal**, typical peak/meltout dates, and a 30-day interactive history chart.
  - **Active NOAA NWS Weather Warnings / Advisories** banner for each US resort.
- **Daily Snow Regional Forecaster Reports**:
  - Live **NOAA NWS Area Forecast Discussions (AFDs)** from 7 mountain weather offices (`KSLC`, `KBOU`, `KGJT`, `KREV`, `KRIW`, `KSEW`, `KBTV`), parsed into highlighted storm takeaways and structured discussion sections.
- **Interactive Snow, Animated Radar & Avalanche Map**:
  - Dark Leaflet map plotting all resorts with switchable snowfall/base pins, live animated **RainViewer** radar playback, and toggleable **Avalanche.org** danger zone polygons.
- **Avalanche Center Hub**:
  - Live US backcountry forecast zones from **Avalanche.org / National Avalanche Center (NAC)** filterable by state and danger level with official bulletin attribution links.

## Free Data Sources Used

| Feature | Source |
| :--- | :--- |
| Multi-model mountain weather & geocoding | [Open-Meteo API](https://open-meteo.com/) |
| Mountain snowpack depth, SWE & % normal | [USDA NRCS AWDB / SNOTEL REST API](https://wcc.sc.egov.usda.gov/awdbRestApi/swagger-ui.html) |
| Daily Snow discussions & winter alerts | [NOAA National Weather Service API](https://www.weather.gov/documentation/services-web-api) |
| US backcountry avalanche danger & polygons | [Avalanche.org / National Avalanche Center Public API](https://avalanche.org/) |
| Animated precipitation radar tiles | [RainViewer Public API](https://www.rainviewer.com/api.html) |

## Running Locally

```bash
npm install

# Development (API on :3001 + Vite HMR on :5173)
npm run dev

# Production build & single-port server (http://localhost:3001)
npm run build
npm start
```

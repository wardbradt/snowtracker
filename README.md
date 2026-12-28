# SnowTracker (APEX)

An open-data mountain snow forecasting web application built for near feature parity with OpenSnow — using **100% free public meteorological, telemetry, and avalanche APIs** with zero API keys required.

## Features

- **APEX Multi-Model Blend & Dynamic SLR Engine** (`server/services/snowEngine.ts`):
  - Resort pages blend **5 weather models** via Open-Meteo at the chosen elevation. North America: NBM, ECMWF, GFS, GEM and ICON. Europe and Japan use their own high-resolution models. The resort list uses three models (NBM, ECMWF and GFS in North America) and daily values, so its totals differ slightly from the resort page.
  - Measured against SNOTEL stations in [docs/backtest.md](docs/backtest.md).
  - Computes a **Kuchera-inspired dynamic Snow-to-Liquid Ratio (SLR)** based on hourly elevation temperature and wind compaction instead of naive 10:1 ratios.
  - Produces **min–max model ranges**, **model agreement confidence** (`High` / `Medium` / `Low`), **splits by time of day**, and **Powder Quality scores** (*Blower Pow*, *Cold Dry Powder*, *Creamy Powder*, *Dense / Sierra Cement*, *Wind-Affected*, *Wet / Mixed*, *Little New Snow*).
- **Storm Chase Dashboard**:
  - [183 ski destinations](docs/resort-coverage.md) in North America, Europe and Japan.
  - **Snow reports** ranks resorts by 24-hour, 48-hour, 72-hour, 7-day or 15-day totals. Where the resort files its own morning report, that report supplies the days it covers, and the app keeps those days. Current SNOTEL daily estimates use the midnight boundary. Other reports use the app's own blend of Open-Meteo models, in complete windows ending at the most recent local 6 AM. Missing totals display a dash. Season totals remain separate.
  - **Compare** aligns resort-local calendar dates across up to four locations. Choose past or future dates and mid-mountain or estimated summit snow.
  - Region, Pass (`Ikon` / `Epic` / `Indy` / `Independent`), and Favorites filters; sortable by 24h, 5-day, 10-day, SNOTEL base depth, % of normal snowpack, and powder quality. Totals ahead start at the current hour, so snow that already fell today is not counted.
  - **Custom Backcountry / Any Peak Search**: Search any global peak or town via Open-Meteo Geocoding for an instant elevation-adjusted APEX forecast.
  - **Configurable Powder Alerts**: Persisted favorites + customizable 48h and 5-day storm alert thresholds. They are checked while the app is open. There is no push server.
  - **Light and dark mode**: Dark is the default. The sun or moon button in the header switches the page, its charts and its maps, and the choice is kept in the browser. Colors are in [`src/index.css`](src/index.css).
- **Resort Detail View**
  - **History** displays daily weather and expandable hourly rows for the past 15 complete days or a completed month since January 2000. At the 59 resorts with a SNOTEL station within 10 miles, daily snow, liquid and temperatures come from the station. Elsewhere they are modeled estimates from [Open-Meteo](https://open-meteo.com/en/docs/historical-weather-api), whose snowfall usually runs low, and the page says so. Gusts and hourly rows are always modeled.
  - **Compare models** shows 12-hour, daily and selected storm totals for snowfall or liquid precipitation. [Previous forecast data](https://open-meteo.com/en/docs/previous-runs-api) compares additional 24- and 48-hour lead times. Model coverage varies. Incomplete periods are marked with a dash.
  - **Hourly** covers the remaining hours of the 10-day forecast. Liquid equivalent includes rain and melted snow.
  - **Base / Mid-Mountain / Summit** elevation switcher that re-queries forecasts at exact mountain elevations.
  - **10-Day Forecast Strip** + **72-Hour Interactive Charts** (hourly snow & cumulative storm total, snow level vs. resort base/summit elevation lines, ridge wind & gusts).
  - **Compare Models**: Side-by-side 10-day model matrix and cumulative spaghetti chart across APEX and the models of the region.
  - **Live USDA NRCS SNOTEL Snowpack**: Real-time automated station Snow Depth, 24h/72h deltas, Snow Water Equivalent (SWE), **% of 30-Year Median Normal**, typical peak/meltout dates, and a 30-day interactive history chart.
  - **Active NOAA NWS Weather Warnings / Advisories** banner for each US resort.
- **Daily Snow Regional Forecaster Reports**:
  - Live **NOAA NWS Area Forecast Discussions (AFDs)** from 31 weather offices, parsed into highlighted storm takeaways and structured discussion sections.
- **Interactive Snow, Animated Radar & Avalanche Map**:
  - Dark MapLibre map plotting all resorts with switchable snowfall/base pins, live animated **RainViewer** radar playback, 3D terrain, and avalanche danger zones.
- **Avalanche Center Hub**:
  - Danger ratings from **Avalanche.org** (US), **Avalanche Canada**, **SLF** (Switzerland) and **avalanche.report** (Tyrol, South Tyrol, Trentino), filterable by region and danger level, with links to the official bulletins. France, Andorra and Japan have links only. A feed that is down is named on the page.

## Free Data Sources Used

| Feature | Source |
| :--- | :--- |
| Multi-model mountain weather & geocoding | [Open-Meteo API](https://open-meteo.com/) |
| Mountain snowpack depth, SWE & % normal | [USDA NRCS AWDB / SNOTEL REST API](https://wcc.sc.egov.usda.gov/awdbRestApi/swagger-ui.html) |
| Resort snow reports, lifts & trails | The websites of 62 resorts (listed in `server/services/resortReports.ts`), [Ski Utah](https://www.skiutah.com/) and [SnoCountry](https://www.snocountry.com/) |
| Daily Snow discussions & winter alerts | [NOAA National Weather Service API](https://www.weather.gov/documentation/services-web-api) |
| US avalanche danger & polygons | [Avalanche.org / National Avalanche Center Public API](https://avalanche.org/) |
| Canadian avalanche danger | [Avalanche Canada](https://avalanche.ca/) |
| Alpine avalanche danger | [SLF](https://www.slf.ch/), [avalanche.report](https://avalanche.report/) |
| Chain controls & road cameras in California | [Caltrans CWWP2](https://cwwp2.dot.ca.gov/) |
| Animated precipitation radar tiles | [RainViewer Public API](https://www.rainviewer.com/api.html) |

## Running Locally

```bash
npm install

# Regression tests
npm test

# Compare archived forecasts with SNOTEL stations (docs/backtest.md)
npm run backtest

# Development (API on :3001 + Vite HMR on :5173)
npm run dev

# Production build & single-port server (http://localhost:3001)
npm run build
npm start
```

## Deployment settings

| Variable | Needed | Purpose |
| :--- | :--- | :--- |
| `CRON_SECRET` | For scheduled refreshes | `/api/cron/refresh` only runs when the `X-Cron-Secret` header matches it. Without it the endpoint answers 503 and pages refresh on demand instead. |
| `GCS_CACHE_BUCKET` | No | Shares saved forecasts between server instances. |
| `SNOW_CACHE_DIR` | No | Folder for saved forecasts without a bucket. Default: `.cache`. |
| `SNOCOUNTRY_API_KEY` | No | SnoCountry reports beyond the first three resorts of each state, for resorts whose own website is not read. |

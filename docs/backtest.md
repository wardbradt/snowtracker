# Forecast backtest

```bash
npm run backtest
```

```bash
npm run backtest -- --northeast
```

This compares archived forecasts with snowfall estimated from 13 SNOTEL stations next to US resorts. It runs the
app's own forecast code (`buildApexForecast` for resort pages, `extractDailySnowBlend` for the resort list) on
what each model said 1, 2, 3, 5 and 7 days ahead. The first run downloads for about six minutes, later runs take
seconds. `npm run backtest -- --held-out` scores the season that was kept aside. It was scored once, on
2026-12-24, after the decision below was made. Don't tune against it.

The second command does the same with snowfall measured by observers at eight Northeast stations.

- Tuning season: 2024-12-13 to 2025-04-30. The archive has no NBM or GFS snowfall before December 2024.
- Held-out season: 2025-11-15 to 2026-04-30.

## What it shows

1. **The blend beats every single model up to three days ahead.** Held-out error at one day is 1.00" a day, against
   1.15" for the best single model and 1.13" for a plain average. At seven days the plain average is slightly
   better (1.78" against 1.85").
2. **The gain comes from the snow ratio step, not from the weights.** Equal weights with the app's snow ratios do
   as well as the app's weights in both seasons (1.00" and 0.99" at one day).
3. **Forecast water is close to unbiased**, within 0.03" a day of the gauges at every lead time. Forecast snow is 0.3"
   to 0.5" a day below the station estimate, but that estimate runs high (see the limits), so this is no reason
   to raise the forecasts.
4. **Big storms are underestimated.** On days with 3" or more observed or forecast, the blend is 2" too low one day
   ahead and 3" to 3.5" too low from three days on. Part of this is the high station estimate and part is that
   averaging models flattens storms.
5. **The resort list is slightly worse than resort pages** (0.05" a day), mostly in the Pacific Northwest, where it
   was 0.6" a day too high in the held-out season. It uses one mean temperature per day, which misses rain
   during warm hours. The next section describes the change that came out of this.

## Decision: a cap for days with rain and snow in the resort list

A day at 45°F with rain and frost at night has a mean near freezing, so the list counted much of the rain as snow.
Since 2026-12-24, a North American day with a high above 35°F gets at most the larger of two amounts: the model's
own snowfall, and half of what falls as snow when the day's precipitation is spread evenly from its low to its high.
Four variants were scored on the tuning season, and only this one was then scored on the held-out season, once.

| Change in mean absolute error, inches a day (95% interval) | Tuning season | Held-out season |
| :--- | ---: | ---: |
| Northeast, 8 stations (7 in the held-out season) | -0.020 (-0.037 to -0.006) | -0.029 (-0.057 to -0.009) |
| West, 13 stations | -0.004 (-0.013 to +0.005) | -0.020 (-0.033 to -0.011) |
| Pacific Northwest, the western region with the largest change in the held-out season | +0.002 | -0.085 |

No western region got worse in the held-out season. The errors there, before and after:

| Held-out season | 1 d | 2 d | 3 d | 5 d | 7 d |
| :--- | ---: | ---: | ---: | ---: | ---: |
| Resort list before, West | 1.04 | 1.11 | 1.25 | 1.53 | 1.87 |
| Resort list now, West | 1.03 | 1.09 | 1.23 | 1.51 | 1.85 |
| Resort page, West | 1.00 | 1.07 | 1.19 | 1.48 | 1.85 |
| Resort list before, Northeast | 0.58 | — | 0.65 | 1.01 | — |
| Resort list now, Northeast | 0.55 | — | 0.63 | 0.98 | — |
| Resort page, Northeast | 0.53 | — | 0.61 | 0.96 | — |

The gain is small on average, because few days have both rain and snow. On those days the held-out error in the
Northeast fell from 1.33" to 1.10". Europe and Japan are unchanged, because nothing was measured there. The tables
below were made before this change.

## Decision: days 11 to 15 use the app's own snow scale

Days 11 to 15 come mostly from the global ensemble, whose own snowfall is 7" per inch of water. Days 1 to 10 use the app's
snow ratios, which make 1.7 to 1.9 times as much of the same models. Since 2026-12-26, the ensemble is scaled by what the
forecast makes of its first ten days at the same resort (at most 3 times, and 1.9 when it has under 1.5" to compare).

Ensembles are not archived, so the Euro seven days ahead stands in for it. Sums over five days at 13 western stations, mean
error (bias) in inches. The limits were set before the held-out season was scored, once, on 2026-12-26: bias nearer zero overall
and in at least four of six regions, no larger error overall, and no region more than 10% worse.

| Five-day sums | Tuning, before | Tuning, now | Held out, before | Held out, now |
| :--- | ---: | ---: | ---: | ---: |
| All (observed 11.9 and 9.2) | 8.20 (-6.17) | 7.86 (-4.11) | 6.43 (-4.34) | 6.11 (-2.66) |
| Utah / Wasatch | 11.59 (-10.71) | 10.31 (-9.08) | 7.83 (-6.56) | 7.31 (-5.26) |
| Colorado | 5.43 (-3.41) | 5.36 (-1.86) | 3.42 (-2.16) | 3.20 (-1.29) |
| Tahoe & Sierra | 6.97 (-4.68) | 7.49 (-1.35) | 9.17 (-4.62) | 9.09 (-2.42) |
| WY / MT / ID | 10.68 (-10.02) | 9.51 (-8.05) | 8.03 (-7.37) | 6.91 (-5.72) |
| Pacific Northwest | 9.23 (-3.79) | 9.73 (-0.98) | 6.14 (-2.00) | 6.55 (+1.49) |
| Southwest | 2.70 (-1.59) | 2.54 (-0.87) | 3.72 (-3.01) | 3.60 (-2.73) |

The bias shrank in every region in both seasons. The smaller error is not certain (held out -0.32", 95% interval -0.77 to
+0.11), and in the Pacific Northwest single forecasts are 5% to 7% worse. An earlier limit of 5% per region, set before the
tuning season was scored, had ruled this out. It was relaxed because a total that is always too low misleads more than a
slightly larger error. Europe and Japan are unchanged, because nothing was measured there.

## Decision: IFS 9 km, AIFS (AI), 3D frozen-phase recovery, and lead-time weights (2026-12-28)

Live probes of Open-Meteo across Zermatt, Niseko, Snowbird, Whistler, Alyeska, and Tremblant showed that every
non-NBM model (`ecmwf_ifs`, `ecmwf_ifs025`, `ecmwf_aifs025_single`, `gfs_seamless`, `gem_seamless`, `icon_seamless`,
`meteoswiss_icon_seamless`, `meteofrance_seamless`, `jma_seamless`) returns `snowfall` at a flat `7:1` ratio of
frozen water (`0.7 cm` per `mm` SWE). Only NOAA NBM exports its own meteorological snow ratio. Previously the app
mixed `45%` to `65%` of that `7:1` output directly into snowfall, diluting cold powder while relying on surface
wet-bulb alone for phase.

The app now:

1. **Upgrades ECMWF from 0.25° (`ecmwf_ifs025`) to 9 km (`ecmwf_ifs`)** in every region (same model count).
2. **Adds ECMWF AIFS (`ecmwf_aifs025_single`) in North America**, replacing `icon_seamless` in the 5-model detail
   blend (`ncep_nbm_conus`, `ecmwf_ifs`, `ecmwf_aifs025_single`, `gfs_seamless`, `gem_seamless`) and `gfs_seamless`
   in the 3-model leaderboard blend (`ncep_nbm_conus` 0.40, `ecmwf_ifs` 0.35, `ecmwf_aifs025_single` 0.25) so the
   Open-Meteo request budget stays unchanged.
3. **Separates phase from snow ratio** for non-NBM models via `min(wetBulbFrac, native / (7 * precip))` multiplied
   by the dynamic wet-bulb SLR (keeping NBM at `85%` native + `15%` SLR, and fixing the tiny discontinuity at 9°F).
   This removes `7:1` dilution on cold storms while catching warm-nose freezing-rain and sleet hours.
4. **Interpolates North American weights with lead time** from hour 24 to 120 (NBM `0.34 → 0.18`, IFS 9 km
   `0.26 → 0.32`, AIFS `0.14 → 0.28`, GFS `0.13 → 0.11`, GEM `0.13 → 0.11`), tapers any model over its final 6 valid
   hours before it drops out, blends cloud cover / freezing level / circular wind direction instead of taking only
   the first model, and ramps days 11–15 ensemble weight smoothly (`0.50, 0.65, 0.75, 0.75, 0.75`) when deterministic
   runs are present.
5. **Uses `mountainPoint` for forecasts** (Park City, Steamboat, Jackson Hole) and **projects the hourly forecast**
   across base/mid/summit on days 1–10 instead of scaling from a daily-mean blend.

Because `ecmwf_ifs` and `ecmwf_aifs025_single` are not archived in winter 2024–25, phase/SLR and lead-time weights
were explored on the tuning season (`2024-12-13` to `2025-04-30`), the new models were screened on early `2026–27`
(`2026-11-01` to `2026-12-26`), and the finished rule was confirmed **once** on the held-out `2025–26` season
(`2025-11-15` to `2026-04-30`) across matched station-days where all models were present (`n = 8,424` West across
leads 1, 2, 3, 5, 7 d; `n = 2,507` Northeast across leads 1, 3, 5 d). Pre-registered pass rule: lower snow MAE in
both West and Northeast and lower water MAE in West for the new 5-model blend, and lower snow MAE in both for the
new 3-model leaderboard blend. **Passed on every metric and all six western regions.**

| Held-out 2025–26 (matched days) | Before | After | Diff (95% block CI) |
| :--- | ---: | ---: | ---: |
| West detail blend, snow MAE (bias) | 1.361 (-0.386) | 1.282 (-0.327) | -0.079 (-0.114 to -0.045) |
| West old 5 models + new phase/decay only | 1.361 (-0.386) | 1.343 (-0.407) | -0.017 (-0.036 to -0.001) |
| West detail blend, water MAE (bias) | 0.1222 (+0.008) | 0.1182 (+0.004) | -0.004 (-0.007 to -0.002) |
| West resort list (3 daily models), snow MAE | 1.391 (-0.303) | 1.325 (-0.168) | -0.065 (-0.106 to -0.026) |
| Northeast detail blend, snow MAE (bias) | 0.750 (-0.210) | 0.703 (-0.108) | -0.047 (-0.082 to -0.005) |
| Northeast detail blend, water MAE (bias) | 0.0856 (+0.000) | 0.0783 (-0.002) | -0.007 (-0.011 to -0.004) |
| Northeast resort list (3 daily models), snow MAE | 0.775 (-0.164) | 0.755 (-0.035) | -0.019 (-0.052 to +0.020) |

Every western region improved (Tahoe & Sierra `1.407 → 1.268`, PNW `1.707 → 1.605`, WY/MT/ID `1.753 → 1.665`,
Utah/Wasatch `1.622 → 1.548`, Southwest `0.653 → 0.613`, Colorado `0.807 → 0.777`), and every lead time improved
(West `1.03/1.12/1.25/1.54/1.89 → 1.00/1.08/1.19/1.41/1.75`; NE `0.56/0.67/1.02 → 0.53/0.63/0.95`). In the archive,
`ecmwf_aifs025_single` lacks archived `snowfall` and falls back to wet-bulb phase; in the live forecast API it
provides full `snowfall`. Europe and Japan model rosters and weights are unchanged (aside from upgrading
`ecmwf_ifs025 → ecmwf_ifs` and removing the `7:1` dilution verified on live European/Japanese output) because no
local station benchmark exists there yet.

`npm run backtest` now also reports non-circular SNOTEL SWE gain MAE/bias, heavy-snow days (6"+), and 72-hour
rolling snowfall totals, while continuing to score the legacy 5-model roster (`LEGACY_MODELS`) on the 2024–25
archive.

## Decision: weights unchanged

On the tuning season, the best of 1,001 weight sets lowered the error by 0.02" a day (1.5%). Snow error favored
dropping the Euro and water error favored giving it 60%. That is not a clear improvement, so no new weights were
tried on the held-out season. Nothing here says anything about the European or Japanese weights.

## Held-out results

Snow in inches per day. 1989 station-days at 1d, 2067 station-days at 2d, 2067 station-days at 3d, 1989 station-days at 5d, 2041 station-days at 7d.
Mean observed: 1.79.

### Mean absolute error (bias) by days ahead

| Forecast | 1 d | 2 d | 3 d | 5 d | 7 d |
| :--- | ---: | ---: | ---: | ---: | ---: |
| Resort page blend | 1.00 (-0.29) | 1.07 (-0.37) | 1.19 (-0.48) | 1.48 (-0.46) | 1.85 (-0.34) |
| Resort list blend | 1.04 (-0.11) | 1.11 (-0.26) | 1.25 (-0.33) | 1.53 (-0.36) | 1.87 (-0.30) |
| Plain average of the models | 1.13 (-0.84) | 1.21 (-0.84) | 1.29 (-0.95) | 1.50 (-0.92) | 1.78 (-0.73) |
| Plain average with app snow ratios | 0.99 (-0.48) | 1.06 (-0.45) | 1.16 (-0.57) | 1.46 (-0.57) | 1.83 (-0.43) |
| NBM 2.5km, own snowfall | 1.15 (+0.14) | 1.16 (-0.17) | 1.30 (-0.32) | 1.58 (-0.28) | 1.94 (-0.15) |
| Euro, own snowfall | 1.30 (-1.06) | 1.31 (-1.03) | 1.34 (-1.02) | 1.53 (-1.07) | 1.76 (-1.08) |
| GFS, own snowfall | 1.27 (-0.98) | 1.32 (-1.10) | 1.38 (-1.09) | — | — |
| GEM, own snowfall | 1.23 (-0.91) | 1.40 (-0.58) | 1.39 (-0.97) | 1.58 (-0.98) | 1.86 (-0.96) |
| ICON, own snowfall | 1.47 (-1.37) | 1.44 (-1.32) | 1.47 (-1.34) | 1.67 (-1.34) | — |

### Rain and melted snow against the precipitation gauge: mean absolute error (bias), inches of water

| Forecast | 1 d | 2 d | 3 d | 5 d | 7 d |
| :--- | ---: | ---: | ---: | ---: | ---: |
| Resort page weights | 0.092 (+0.02) | 0.097 (+0.02) | 0.106 (+0.00) | 0.131 (+0.00) | 0.155 (-0.01) |
| Plain average of the models | 0.087 (+0.01) | 0.099 (+0.02) | 0.105 (+0.01) | 0.134 (+0.01) | 0.161 (-0.01) |
| NBM 2.5km | 0.110 (+0.04) | 0.103 (+0.02) | 0.113 (+0.01) | 0.139 (+0.01) | 0.161 (+0.00) |
| Euro | 0.101 (-0.02) | 0.107 (-0.02) | 0.112 (-0.02) | 0.139 (-0.02) | 0.164 (-0.03) |
| GFS | 0.113 (+0.03) | 0.117 (+0.02) | 0.129 (+0.02) | — | — |
| GEM | 0.093 (+0.00) | 0.147 (+0.05) | 0.123 (+0.02) | 0.161 (+0.01) | 0.201 (+0.01) |
| ICON | 0.105 (+0.00) | 0.118 (+0.01) | 0.121 (+0.01) | 0.166 (+0.02) | — |

### Snow error (bias) on snowy days (3 inches or more observed or in the plain average)

| Forecast | 1 d | 2 d | 3 d | 5 d | 7 d |
| :--- | ---: | ---: | ---: | ---: | ---: |
| Resort page blend | 3.69 (-1.99) | 3.94 (-2.58) | 4.41 (-3.28) | 4.98 (-3.51) | 5.57 (-3.28) |
| Resort list blend | 3.74 (-1.33) | 3.97 (-2.20) | 4.44 (-2.82) | 4.99 (-3.22) | 5.59 (-3.17) |
| Plain average of the models | 4.66 (-4.19) | 4.97 (-4.37) | 5.36 (-4.97) | 5.65 (-4.93) | 5.88 (-4.26) |
| Plain average with app snow ratios | 3.79 (-2.81) | 4.02 (-2.86) | 4.43 (-3.55) | 5.07 (-3.84) | 5.66 (-3.45) |
| NBM 2.5km, own snowfall | 4.17 (-0.19) | 4.10 (-1.84) | 4.60 (-2.85) | 5.08 (-3.08) | 5.58 (-2.93) |
| Euro, own snowfall | 5.51 (-5.16) | 5.53 (-5.08) | 5.65 (-5.21) | 5.95 (-5.28) | 6.26 (-5.08) |
| GFS, own snowfall | 5.29 (-4.72) | 5.68 (-5.32) | 5.87 (-5.45) | — | — |
| GEM, own snowfall | 5.06 (-4.57) | 5.63 (-3.40) | 5.84 (-4.99) | 6.15 (-5.06) | 6.43 (-4.77) |
| ICON, own snowfall | 6.46 (-6.33) | 6.39 (-6.18) | 6.57 (-6.37) | 6.79 (-6.30) | — |

### Mean absolute error (bias) by region, all lead times

| Region | Observed | Resort page blend | Resort list blend | Plain average of the models | Plain average with app snow ratios |
| :--- | ---: | ---: | ---: | ---: | ---: |
| Utah / Wasatch | 2.07 | 1.61 (-0.70) | 1.60 (-0.63) | 1.74 (-1.23) | 1.62 (-0.87) |
| Colorado | 1.00 | 0.81 (-0.22) | 0.81 (-0.20) | 0.84 (-0.47) | 0.80 (-0.24) |
| Tahoe & Sierra | 2.24 | 1.43 (-0.35) | 1.44 (-0.16) | 1.57 (-0.98) | 1.41 (-0.57) |
| WY / MT / ID | 2.21 | 1.61 (-0.79) | 1.62 (-0.80) | 1.76 (-1.28) | 1.63 (-0.82) |
| Pacific Northwest | 2.06 | 1.55 (+0.16) | 1.79 (+0.61) | 1.43 (-0.50) | 1.44 (-0.07) |
| Southwest | 0.86 | 0.76 (-0.33) | 0.75 (-0.32) | 0.79 (-0.53) | 0.76 (-0.41) |

### Resort page blend against others: difference in mean absolute error (95% interval over 5-day blocks)

| Compared with | 1 d | 2 d | 3 d | 5 d | 7 d |
| :--- | ---: | ---: | ---: | ---: | ---: |
| Resort list blend | -0.05 (-0.07 to -0.02) | -0.04 (-0.07 to -0.01) | -0.05 (-0.09 to -0.02) | -0.05 (-0.08 to -0.02) | -0.02 (-0.05 to +0.01) |
| Plain average of the models | -0.13 (-0.24 to -0.05) | -0.14 (-0.24 to -0.05) | -0.09 (-0.18 to -0.02) | -0.02 (-0.08 to +0.04) | +0.06 (+0.01 to +0.12) |
| Plain average with app snow ratios | +0.00 (-0.03 to +0.03) | +0.01 (-0.02 to +0.03) | +0.03 (+0.01 to +0.05) | +0.02 (-0.01 to +0.05) | +0.02 (-0.02 to +0.05) |
| NBM 2.5km, own snowfall | -0.15 (-0.26 to -0.07) | -0.09 (-0.15 to -0.04) | -0.10 (-0.14 to -0.07) | -0.10 (-0.14 to -0.06) | -0.09 (-0.14 to -0.04) |
| Euro, own snowfall | -0.30 (-0.47 to -0.16) | -0.24 (-0.38 to -0.12) | -0.15 (-0.27 to -0.06) | -0.04 (-0.14 to +0.05) | +0.09 (-0.02 to +0.20) |
| GFS, own snowfall | -0.27 (-0.45 to -0.14) | -0.25 (-0.42 to -0.10) | -0.19 (-0.32 to -0.08) | — | — |
| GEM, own snowfall | -0.23 (-0.41 to -0.09) | -0.33 (-0.46 to -0.22) | -0.20 (-0.30 to -0.10) | -0.10 (-0.19 to -0.02) | -0.01 (-0.15 to +0.12) |
| ICON, own snowfall | -0.47 (-0.67 to -0.29) | -0.37 (-0.54 to -0.20) | -0.28 (-0.42 to -0.14) | -0.19 (-0.34 to -0.05) | — |

## Rules checked against stations alone

These use the two winters before the held-out season.

### Change with elevation, 125 pairs of neighboring stations

| Per 1,000 ft higher | Observed median (middle half) | App |
| :--- | ---: | ---: |
| Estimated snowfall | 50 (30 to 73)% | +14% (past days and days 11–15) |
| Estimated snowfall, days at 26°F or colder | 30 (13 to 51)% | |
| Snowpack water gained | 40 (24 to 60)% | |
| Precipitation gauge | 27 (15 to 41)% | +8% |
| Cooling on snowy days, °F | 2.9 (2.2 to 3.7) | 3.3 |

Snow grows faster with height between stations than the app assumes for summits. The app's numbers were left alone:
the stations stand in sheltered clearings below tree line, often in different valleys, and say little about windy
summits. The app's summit totals are more likely too low than too high.

### Snow ratio

| Day mean temperature | Days | Observed depth gain ÷ water gain | App ratio |
| :--- | ---: | ---: | ---: |
| below 10°F | 54 | 7.1 (5.0 to 10.0) | 18.1 |
| 10–15°F | 138 | 7.7 (5.0 to 10.0) | 17.9 |
| 15–20°F | 379 | 7.5 (5.3 to 10.0) | 16.1 |
| 20–25°F | 701 | 6.3 (4.4 to 8.3) | 13.9 |
| 25–30°F | 977 | 6.0 (4.2 to 8.0) | 11.5 |
| 30–36°F | 726 | 4.4 (2.4 to 6.3) | 8.5 |

A day's depth gain includes the settling of fresh and old snow, so the observed column is a lower limit and not
the ratio of falling snow. It confirms that the ratio falls as it gets warmer. It cannot confirm the level.

The resort list also assumes 78% humidity. Forecast humidity during precipitation was 85% (middle half 79% to
90%), which moves the wet-bulb temperature by less than 1°F.

## Limits

- **SNOTEL snowfall is an estimate**, computed from snow water and temperature with the app's own snow ratio
  formula. Errors in that formula partly cancel out in the snow scores. The water table does not have this
  problem, but gauges miss some snow in wind.
- The estimate runs high: it counts gains and ignores losses, and it uses the temperature at the end of the day,
  which on storm days is 2°F colder than the day's mean and makes the ratio about 8% too high.
- **Stations are not at resort elevation.** Forecasts are made for the station's position and height, so the scores
  test the method and not the forecast for a particular lift or summit.
- 13 stations and two seasons in the western US, and eight in the Northeast. No Alaska, Canada, Europe or Japan.
- Northeast observers read once a day, and snow that melts before the reading is missing. Four of the eight stations are in
  the White Mountains, and all are below the upper half of the ski areas near them.
- The archive has no Euro snowfall. It is rebuilt as 7:1 snow below freezing, which is how Open-Meteo derives
  it, but hours near freezing differ.
- GFS is left out at 5 and 7 days. The archive holds about a third of its precipitation after 120 hours. The live
  feed does not have this fault.
- One storm covers many stations and days, so the intervals resample 5-day blocks.

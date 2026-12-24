# Auto-improve log

Branch `auto/improve`. Read this and `git log` first after any context reset.

Priorities: (1) never show missing, stale or invented data as real, (2) measured forecast
accuracy, (3) reliability and speed, (4) usability, (5) features.

## Baseline (commit 7d808c2, 2026-12-24)

| Check | Result |
| :--- | :--- |
| Typecheck | pass |
| Tests | 7 pass, 0 fail |
| Build | pass, with a chunk size warning |
| Main JS | 2,043.60 kB, 559.54 kB gzip, one chunk |
| CSS | 150.24 kB, 22.93 kB gzip |
| `/api/leaderboard` | 255 kB sent uncompressed, 5.0 s cold |
| `/api/avalanche` | 588 kB sent uncompressed |
| `/api/resort/snowbird` | 116 kB sent uncompressed, 2.9 s cold |

Screenshots of the five main screens at 390 px and 1440 px were taken for comparison. They are not committed.

## Backlog, ranked

Safety and honesty
1. ~~Road status~~ done
2. Avalanche: failed regional feeds vanish; unrated zones labeled off-season
3. Data age: `generatedAt` is response time; offline data is not labeled
4. Missing weather becomes 0", 26°F, 10 mph; overnight snow is today × 0.65
5. Invented forecast ranges (±30%, ±25%)
6. NWS alert feed failure reads as "no alerts"

Accuracy
7. Leaderboard 24h/48h totals include hours already past
8. Backtest model weights, snow ratios and summit multipliers

Reliability and speed
9. `/api/cron/refresh` is unauthenticated
10. Main bundle size; uncompressed API responses
11. "PWA Push Notifications" only fire while the app is open

Found while reading, not yet confirmed
- Summit 5-day total can be lower than mid-mountain (Snowbird, 2026-12-24: 5.3" vs 5.5")
- Server-written sentences use inches, °F and mph for metric users

## Done

(newest last)

- **Road status.** Before: with Caltrans down, the card said "Live Caltrans sensors show R-0". A missing
  status became R-0, a missing avalanche rating became clear, and all four Sierra resorts showed Donner
  Pass. On 2026-12-24 Mammoth had active R-1 controls on US-395 at Crestview that the app did not show.
  After: each resort lists its own roads. Failed, stale (over 60 minutes), out-of-service or missing
  readings show as unknown. Every sensor at a location counts, not only the first. The Little Cottonwood
  card says it is an estimate. Tests: `tests/roads.test.ts`. `tests/` is now typechecked.

## Decisions

- `npm` in the default shell is a broken lazy-load function, so checks call Node 26 directly.

## Rejected ideas

## Questions and actions for Ward

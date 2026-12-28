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

## Final checks (commit d1246f7, 2026-12-25)

| Check | Baseline | Now |
| :--- | :--- | :--- |
| Typecheck, build | pass | pass, also from a clean checkout |
| Tests | 7 pass | 201 pass, 0 fail |
| First script | 2,043.60 kB, 559.54 kB gzip | 362.75 kB, 106.76 kB gzip. Charts (109 kB gzip) and maps (311 kB gzip) load when needed |
| CSS | 150.24 kB, 22.93 kB gzip | 151.87 kB, 23.20 kB gzip |
| `/api/leaderboard` | 255 kB sent | 29 kB sent |
| `/api/avalanche` | 588 kB sent | 168 kB sent |
| `/api/resort/snowbird` | 116 kB sent | 21 kB sent |
| Map, last picture at 1440 px, two runs | 5.4 s and 2.7 s | 3.2 s and 2.1 s |

The five main screens were compared at 390 px and 1440 px, with live data. No sideways overflow and no script errors.

## Production (2026-12-28)

- wardsnow.com runs revision `snowtracker-00043-fug`: commit `85501e9` plus light mode. **Light mode is still not committed.** It is only in the worktree
  `.claude/worktrees/light-mode`. A deployment from this branch alone would remove it from the site. To restore the previous revision, run
  `gcloud run services update-traffic snowtracker --to-revisions=snowtracker-00041-cut=100 --region=us-west1 --project=snowtracker-apex-2026`.
  After that, a new deployment gets no traffic until `--to-latest` is set again.
- Checked on `snowtracker-00043-fug` before routing traffic (canary) and on `wardsnow.com`: 183 resorts, 59 station depths (`snotelDepthIn`), 73 official morning reports, all 5d/15d/past-15d totals complete, Yellowstone Club detail matched leaderboard (`2.2"` 5d, Lone Mountain SNOTEL 2.4 mi, GNFAC Northern Madison Range, `TFX`, link-preview title verified), and light-mode assets (`index-C3iftCZm.js`, `index-BE9YQQLF.css`) served. Combined build passed 242 tests and `tsc --noEmit`.
- The secret `snowtracker-cron-secret` in Secret Manager is `CRON_SECRET` in the service and the `X-Cron-Secret` header of the scheduler job
  `snowtracker-cache-refresh`, which runs every 30 minutes.
- **Before giving a revision traffic, check that `/api/leaderboard` has station depths** (`snotelDepthIn`, 59 resorts). Some server instances cannot
  connect to USDA for hours. On Dec 27 two of three new instances could not, and their resorts showed model estimates. Deploying the same image again
  gives another instance.
- Open one uncached resort page at a time when checking. Eight at once made Open-Meteo refuse requests, and the live site paused for a minute.
- **Known and left:** when saving a file to the bucket times out, `persistentCache.ts` reads nothing from it for a minute. That happens
  about hourly to large files, probably because Cloud Run slows the server down between requests. A California page first built
  in that minute has no road cameras, and stays cached like that for up to 15 minutes. Seen on both revisions. A likely fix is to
  let only failed reads start the pause.

## Backlog, ranked

Safety and honesty
1. ~~Road status~~ done
2. ~~Avalanche~~ done
3. ~~Data age~~ done
4. ~~Missing weather becomes 0", 26°F, 10 mph; overnight snow is today × 0.65~~ done
5. ~~Invented forecast ranges (±30%, ±25%)~~ done
6. ~~NWS alert feed failure reads as "no alerts"~~ done

Accuracy
7. ~~Leaderboard 24h/48h totals include hours already past~~ done
8. ~~Backtest model weights, snow ratios and summit multipliers~~ done, see docs/backtest.md

Reliability and speed
9. ~~`/api/cron/refresh` is unauthenticated~~ done, also in production
10. ~~Main bundle is about 2 MB and nothing is compressed~~ done
11. ~~"PWA Push Notifications" only fire while the app is open~~ now says so; real push is a proposal

Found while reading
- ~~Server-written sentences use inches, °F and mph for metric users~~ done
- ~~Map pins look like resorts~~ done

## Done

(newest last)

- **Road status.** Before: with Caltrans down, the card said "Live Caltrans sensors show R-0". A missing
  status became R-0, a missing avalanche rating became clear, and all four Sierra resorts showed Donner
  Pass. On 2026-12-24 Mammoth had active R-1 controls on US-395 at Crestview that the app did not show.
  After: each resort lists its own roads. Failed, stale (over 60 minutes), out-of-service or missing
  readings show as unknown. Every sensor at a location counts, not only the first. The Little Cottonwood
  card says it is an estimate. Tests: `tests/roads.test.ts`. `tests/` is now typechecked.
- **Data age.** Before: `generatedAt` was the response time, so 24-hour-old data looked current, and the
  service worker served offline copies silently. After: a 20-hour-old snapshot with Open-Meteo down shows
  "Updated Dec 23, 8:48 PM EST · 20 hours old" in amber. With the server unreachable a banner says the data
  is saved. Failures are never cached as empty data. Tests: `tests/cache.test.ts`, `tests/sw.test.ts`.
- **Avalanche.** Before: a failed feed's zones vanished; unrated Canadian and Alpine zones said
  "off-season"; danger 4 was shown as an issued warning; Canadian bulletins always showed their first day
  (Waterton: Tuesday's rating on Thursday); US times were read as local instead of UTC; expired bulletins
  kept their rating. Worst, Colorado zone ids were hard-coded although CAIC renumbers its zones daily: on
  2026-12-24 five of nine Colorado resorts showed another area's rating and three showed none. After: zones
  are found by the resort's position, which also gives Whistler, Revelstoke, Banff Sunshine and custom pins a
  rating. Failed and stale feeds are named on the avalanche page, the map and the resort page. Resorts
  outside the nearest zone say so with the distance. Tests: `tests/avalanche.test.ts`.
- **Daily Snow and avalanche pages** showed an empty page when loading failed, and Daily Snow retried in an
  endless loop. Both now show the error with Try again.
- **Missing weather, ranges and the 24h/48h totals.** Before: hours and days without data became 0", 25°F and
  10 mph; missing current conditions became 26°F; "overnight" was today's snow × 0.65; ranges were ±25% or
  ±30% when too few models had data; the leaderboard's 24h and 48h totals started at midnight. After: missing
  values stay empty and show "—", a range needs two models, overnight is the 16 hours from 4 PM to 8 AM, and
  the totals start at the current hour. Alerts ignore missing totals. Measured on all 83 resorts on
  2026-12-24: the 24h total moved by 3.7" on average and the 48h total by 1.8"; the 5-day total by 0.08".
  Crystal Mountain at 2 PM went from 17.1" to 3.1" for the next 24 hours: GFS and ECMWF had 10 to 11" of the
  old figure falling before 2 PM. The base/mid/summit rows now scale from one forecast, so Snowbird's summit
  (6.3") is no longer below mid-mountain (5.6"). Tests: `tests/missing-weather.test.ts`.
- **NWS alerts.** Before: the leaderboard gave a resort every alert whose text mentioned its state, left out
  alerts that had been updated, and read a failed feed as "no alerts". Compared with NWS point lookups on
  2026-12-24: Schweitzer's Winter Storm Warning was missing; Kirkwood, Heavenly, Palisades, Mt. Baker and
  Crystal showed a lesser advisory instead of their Winter Storm Warning; ten Vermont resorts, Jackson Hole,
  Grand Targhee and Big Sky showed alerts for other places. These also set off powder alerts. After: alerts
  are matched to each resort's NWS zone, or to the warning's polygon, and agree with the point lookups for all
  48 US resorts. Snow warnings outrank wind. The powder alert setting now does what its label says (snow
  warnings only). A failed check is shown, and resorts abroad link to their own weather service. Tests:
  `tests/nws-alerts.test.ts`.
- **Hidden source failures.** Before: SNOTEL, radar, webcams, resort reports, blogs, elevation and place
  search turned a failure into an empty result and cached it for up to 24 hours. An unknown elevation became
  7,500, 8,000 or 8,500 ft, a place without one 1,500 m, an undated blog post "now", and `/custom` without
  coordinates a forecast for 0°, 0°. Resorts with unknown status read "Early Season". After: failures are
  errors, retried after 30 seconds, and shown as failures on the SNOTEL tab, map, search and custom pins.
  A resort report more than a day old is amber and says so (Arapahoe Basin's 24h figure on 2026-12-24 was
  from the morning before). Radar reloads every 10 minutes while the map is open. Tests:
  `tests/upstream-failures.test.ts`.
- **Cron endpoint.** `/api/cron/refresh` needs `X-Cron-Secret` to match `CRON_SECRET`, answers 401 otherwise,
  and 503 when no secret is set. Test: `tests/cron.test.ts`.
- **Notifications and pages left open.** Before: on phones `new Notification()` throws, and the error blanked
  the whole app as soon as a powder alert fired (reproduced in a simulated phone browser: empty page). The
  board loaded once per visit, so an open tab never checked again, and an alert could fire from a board saved
  days earlier. The setting promised "Push Notifications". After: alerts go through the service worker, a
  failure is reported by the Test button, the board and resort pages reload after 30 minutes and when the
  phone wakes up, and the setting says it only works while the app is open. Alert text and per-resort limits
  follow the metric setting. A failed refresh or elevation switch keeps the last forecast on screen, labeled
  with its own elevation. Tests: `tests/notifications.test.ts`, `tests/sw.test.ts`.
- **First load on a slow phone connection.** 1.6 Mbit/s with 150 ms latency, 390 px, warm server: the resort
  list appears in 2.9 s, before 13.5 s (two runs each). The server compressed nothing, so the 2,053 kB script
  went out whole. Now the first script is 352 kB, 103 kB on the wire, and `/api/leaderboard` is 30 kB instead
  of 254 kB. The map library (1,110 kB) loads only with a map. The other pages are fetched in the background
  once the list is up, so they open at once and work offline (checked). A page whose code cannot be loaded, or
  that crashes, shows a message with Reload instead of a blank screen. A missing script answers 404; before it
  got the home page with status 200. Test: `tests/server.test.ts`.
- **Station snowfall was shown one day early.** Found by the backtest: station water gains matched the forecast
  for the following day (correlation 0.86 at Snowbird, 0.24 for the same day). SNOTEL stamps a daily value with
  the day it closes; on 51 of 51 station-days it equals the hourly reading at the next midnight. The app read
  it as the midnight before. Crystal Mountain's 33.6" of December 20 was shown on the 19th. For the same reason
  the 24-hour report waited for a value that does not exist yet and never used a station: now 24 of 83 resorts
  use theirs, before 0. A station more than 10 miles away no longer stands in for the resort's snowfall
  (Mammoth 32 mi, Whitefish 20, Aspen Snowmass 14, Mt. Bachelor 12). Tests: `tests/weather.test.ts`.
- **Phantom station snow on dry days.** A snow pillow drifts by 0.1", which the app turned into about 1.2" of new
  snow. In the tuning season 54 of 103 small gains on days when every model was dry had no support from the
  station's gauge or depth sensor (11 of 145 on days when every model was wet). Such gains now count as zero:
  100 of 787 snow days go away and the season sum drops 3%. Test: `tests/weather.test.ts`.
- **Feed text in map popups.** Avalanche zone names, advice and links from outside feeds went into the page as
  HTML, so a bad feed could run script. They are escaped now and only web links work. Tried with an injected
  feed in the running app. Test: `tests/html.test.ts`.
- **Backtest.** `npm run backtest` compares archived forecasts with 13 SNOTEL stations. Held-out error of the resort
  page blend one day ahead: 1.00" a day, best single model 1.15", plain average 1.13". Equal weights with the
  app's snow ratios tie. Results and limits: `docs/backtest.md`. Test: `tests/backtest.test.ts`.
- **Map pins.** A pin showed "Base 7,500 ft → Summit 10,500 ft (3,000 ft vert)", lift wind holds and a webcam card,
  all invented, and every pin was labeled US. Now it shows its own height, "1,500 ft lower" and "1,500 ft higher",
  and no lift or webcam cards. A pin in the Alps links to MeteoAlarm. Where no avalanche bulletin applies, the page
  says so and that this does not mean low danger; when a feed that may cover the pin is down, it says that.
- **Pin names leaked between visitors.** The cached forecast kept the first visitor's name for a spot and showed it
  to everyone who opened the same coordinates. The name is part of the cache key now.
- **Morning briefing snow level.** The "Tomorrow 9:00 AM" card showed the snow level of the current hour (853 m at
  Mt. Baker while its own text said 518 m). Both use 9 AM now.
- **Metric sentences.** The forecaster briefing, powder and surface notes convert inches, °F, mph and feet. Quotes from
  NWS forecasters stay as written. Tests: `tests/pins.test.ts`, `tests/units.test.ts`.
- **Accessibility.** With a keyboard or a screen reader you could not open a resort from the list or star one in the
  table, and focus stayed behind open dialogs. Resort names and stars are buttons now, dialogs take focus, keep it
  and give it back, and the day bars work with Enter. Small gray text measured 3.6:1 to 4.2:1 on hundreds of labels and
  white on the yellow, orange and green danger badges as low as 2.1:1. Both now reach 4.5:1 on the six screens measured.
  Not tested with a real screen reader. The compact day bars in the list still read as loose numbers.
- **Rate limits.** When Open-Meteo answered 429 the app asked twice more within 4 seconds, which uses up the same limit.
  Now it leaves that host alone for a minute (10 minutes for hourly and daily limits), serves the last forecast if
  there is one, and otherwise says when to try again. Found because my own checks hit the limit. A resort page with a
  missing part is asked for again after 2 minutes instead of 15. Tests: `tests/openMeteoFetch.test.ts`.
- **Missing NWS offices.** An office that failed vanished from the Daily Snow page. The page names it now.
- **Request volume of the resort list.** Open-Meteo's free plan allows 600 calls a minute and 10,000 a day, and long
  periods count as several calls. By its published rule one refresh cost 270 to 570 calls (the page does not say
  whether models count), so 48 refreshes a day came to 13,000 to 27,000. Past snowfall and the ensemble are now
  fetched every 6 hours and the forecast every hour: 3,200 to 7,600 a day. The split requests return the same 1,989
  values as the old one. Actual use in production was not visible to me.
- **My own mistake, fixed.** Commit db648cf renamed the saved list for the scheduled refresh only, so that refresh wrote
  a file that no page read. One function names the file now. Test: `tests/leaderboard.test.ts`.
- **Summaries claimed more than the data shows.** The surface note "Cold winter snowpack holds well across all aspects"
  came from temperature alone and reads like a stability rating; it now says it is not one. Wind-loaded slopes were
  only praised for soft snow; the note now says avalanches are more likely there. "Expect sunny" ignored the cloud
  forecast, "all-snow accumulation" was shown for a dry 80°F pin, and 1.6" overnight was called dry.
  Tests: `tests/summaries.test.ts`.
- **Hanging connections.** With a signal too weak to answer, opening the app waited for the network although a copy was
  saved. It now opens from the saved copy after 4 seconds (4.3 s with a frozen server in Chrome; before, not within
  20 s in the test). Requests give up after 45 seconds with a clear message instead of loading forever.
- **Remaining defaults.** A SNOTEL station without a median showed "Peak ~Apr · Melt ~Jun" and a short red bar for its
  share of normal; both are dashes now. The 15-day total for the base used mid-mountain snow for days 11 to 15
  (Mt. Baker base 52.1" → 50.1", Cortina base 16.2" → 15.6").
- **Road and mountain cameras.** Caltrans cameras showed the day they were set up (2023-07-14 at Mammoth) under a picture
  that was two minutes old, and nothing would have shown that a camera froze. Each camera now has the time its picture
  was taken, from the image server, and says how old the picture is after two hours. Distances follow the unit setting.
  The picture enlarges in a proper dialog. Metric chart axes no longer cut "100cm" to "0cm". Test: `tests/camera-pictures.test.ts`.
- **Header on tablets and small phones.** Between 768 and about 1,180 px the header was wider than the screen (1,095 px at
  768), so search, units and alerts were cut off with no way to scroll to them. Below 384 px the alerts button was cut
  too. Tablets now get short tab names and the search button of the phone layout. Measured from 320 to 1440 px.
- **Saved pins.** Saving a 13th pin silently deleted the oldest one. There is no limit now.
- **Camera message.** When Ski Utah failed, Snowbird's page still said Utah cameras "are live". It now says no picture is
  available. Screens viewed with most side feeds down: table, comparison, resort page and conditions at 1440 px; alerts,
  avalanche, map, conditions and Daily Snow at 390 px; and a page whose script is gone after an update.
- **Model comparison dates.** Its column headers read "12/NaN AM" because a time was passed where a date was expected (in
  the code since before this branch). They now read "12/24 AM". Test in `tests/units.test.ts`.
- **Avalanche text.** A rated zone without travel advice would have read "No active danger rating issued". No zone was
  affected on Dec 24 (107 rated zones, all with advice). It now points to the full bulletin.
- **Search for more, second round.** Every `catch` and default value was read again. Totals, ranges, dates and texts of all
  83 resorts in the list and 12 full pages from every region were compared by script: no disagreements. Known limit:
  Open-Meteo keeps today's clock offset for the whole forecast, so for up to two weeks before a clock change, hours after
  the change are labeled one hour off. Every day still has 24 hours, so totals are not affected.
- **Independent review of the whole branch.** A second reviewer read all changes since the baseline and confirmed eight
  defects, seven of them older than this branch. They are the next entries.
- **Old roads and warnings inside a saved page.** When the forecast could not be refreshed, the whole saved resort page was
  served for up to 2 h 15 min, with its road status and warnings. Simulated for Mammoth: R-2 and a Blizzard Warning came
  in, and the page still said "No chain controls" and showed no warning. Roads and warnings are now asked for on every
  request, with their own limits of 60 and 20 minutes. Test: `tests/stale-page.test.ts`.
- **Base, Mid and Summit rows.** With Base selected on a storm that is rain at the base, mid-mountain and summit could show
  0" (caused by my commit d7cfa56). The rows cannot be exact without tripling the forecast requests, because Open-Meteo
  uses another grid cell for each height. Three rules were compared on ten resorts, each row against that height's own page:

  | Mean difference over 10 days | before | now |
  | :--- | ---: | ---: |
  | Base page, mid row | 11.9" | 6.0" |
  | Base page, summit row | 14.5" | 7.6" |
  | Mid page, base row | 9.6" | 8.1" |
  | Mid page, summit row | 4.9" | 4.9" |
  | Base page, summit bars of the chart | 18.5" | 11.1" |

  The card now says that the other two heights are estimates. This compares the app with itself on one stormy day, so it
  shows consistency, not accuracy. The resort list and the backtest do not use this code. Test: `tests/elevation.test.ts`.
- **Wind hold times.** The card named the first calm hour, even before the wind started ("ease around 2 AM" for gusts from
  8 AM to 4 PM). It now names the start and the end, and no longer says "favorable all day" when gusts come after 12 hours.
- **Cut-off NWS discussions.** Text stopped at the first capital Z, as in "12Z" or "VTZ001". On Dec 24 Burlington's page
  lost a Winter Weather Advisory for New York and Riverton 1,912 characters. Tests: `tests/wind-and-text.test.ts`.
- **Avalanche ratings on a page left open.** The avalanche page and map loaded once per visit, so an open page kept a rating
  past its expiry, and a page opened again later said no newer bulletin was found without having asked. Ratings now expire
  while the page is open, and both pages and Daily Snow reload after 30 minutes and when the phone wakes up. Tried in Chrome
  with the clock 30 hours ahead: 110 of 135 ratings became "Expired", with a notice when the reload failed.
- **Saved-data banner.** Any live answer removed it, so on the map live radar hid that the avalanche zones were a saved copy.
  It now follows the sources of the screen shown. Test: `tests/saved-data.test.ts`.
- **Season and base from distant stations.** Mammoth (32 mi), Whitefish (20), Aspen Snowmass (14) and Mt. Bachelor (12) showed
  another place's base depth and season total as their own in the list, comparison and summary. They show a dash now. The
  station is still on the resort's SNOTEL tab, with its name and distance. Test: `tests/saved-data.test.ts`.
- **Failed map tiles looked like safe terrain.** When an elevation tile failed, slope-angle shading drew nothing, the same as
  terrain under 27°. A failed radar tile looked dry. Such tiles now count as failed, and both maps name the layer with Try
  again (slope, radar, snow depth, snow probability). The legend says what no color means. Tried in Chrome with tiles
  blocked and unblocked, and with all layers on without a false notice. There is no automated test: it needs a browser map.
- **Slope map: wrong when zoomed far out or far in.** A second independent review found both. Zoomed out, elevation pixels
  are so wide that steep faces average out: in a calculation with 38° faces, 30% got no color at map zoom 9 and 8% at 11.
  Below zoom 11 the legend now says "Zoom in. Steep slopes are missing at this scale." Zoomed in past the last elevation
  tile, smoothing the encoded heights invented "50°+" bands (an even 20° slope read 13° to 88°). The finished colors are
  enlarged instead. "Next 24h" pins were colored for 2.5 times their snow and now match the legend.
- **A saved resort list kept old warnings.** The fix for resort pages (c24e360) had missed the list: with Open-Meteo down,
  a new Blizzard Warning stayed off it for up to 24 hours. Warnings are now added on every request, waiting 4 s at most.
- **Base and Summit pages contradicted themselves.** With Base selected, the days 11 to 15 cards showed mid-mountain snow
  (Whistler: 6.7" on the cards, 1.0" in the page's total). With Summit selected, the chart could show more than the
  day card (Mt. Baker: 7.9" and 7.3"). Both now use the page's own forecast.
- **SNOTEL "48-Hour" chart held 3 hours.** Hourly requests count `beginDate=-2` in hours, not days, so "4p→now" was blank
  most of the day as well. Now 49 readings. The 24h change ends at the depth shown, and a drop reads −3.0" instead of 0".
- **Smaller:** an hour with rain and snow shows both; the wind chart is titled with its elevation instead of "Ridge"; the
  tapped day follows a refresh or another elevation; metric bracket totals are no longer rounded to inches first.
  Four new tests were shown to fail on the old code. The map, table, title and tapped-day changes were checked in Chrome only.
- **Briefing sentences checked against live answers of eight resorts.** The five-day headline named the best day of the whole week
  (Mammoth: "17.5" over 5 days (peak on Wed)", where Wednesday was day 7). Rain at mid-mountain read "lower elevations may
  see wet mix" even at Stowe with 47°F and the snow level above the summit; it now says how high the rain reaches. Blog
  titles showed codes such as `&#8211;`. The units, ranges and time spans of the weather and SNOTEL answers were compared
  with what the code assumes, and nothing else was off.
- **Every kind of sentence read on 19 resort pages** (127 patterns). Only the snow level was too exact ("about 3,196 ft") and
  is now rounded to 100 ft. The run hit Open-Meteo's rate limit because I sent it too fast.
- **Known limit: half-hour time zones.** In India, Nepal, Iran or Newfoundland, Open-Meteo labels each hour 30 to 45 minutes early
  (00:30 in Kashmir reads 00:00). Only custom places are affected, so it was left alone.
- **Resort search needed exact accents and dots.** "mt baker", "val d'isere", "st anton", "kitzbuhel" and "solden" found no
  resort. Accents, punctuation, spaces and Mt./Mount no longer matter. Test in `tests/search.test.ts`, tried at both widths.
- **Avalanche filters that match nothing** left a blank page. It now says so, and that unlisted zones are not necessarily safe.

- **Totals ahead without snow that already fell.** "Next 5 days" and the 10 and 15 day totals counted all of today.
  At 3 PM Crystal Mountain showed 28", of which 16" was already down; it now shows 12". Kitzbühel, late in the evening,
  goes down by 8.6". This also drives the default sort, the "5-Day Storm Leader", the headline, storm odds and the
  5-day alert. Day cards and bars still show whole days, and today's card says how much is left.

- **Rain and night on the resort page.** "Right Now" said "All Mountain Snow" at Sugarloaf while it rained at 45°F, because
  the snow level was averaged over the snowy hours of the next 36. It is now this hour's level. The morning briefing and
  the surface note left out rain (3" of it that night) and now name it. The snow level of a day is the one during its rain
  and snow, not the mean with dry, cold hours: Sugarloaf's Friday rain fell at 7,400 ft, and the sentence said 1,900.
  "Night" on a day card was mostly the night before. It is now "Before 6a" and "After 6p", and the parts add up to the day.

- **Summit bars in the 30-day chart.** They used the mean temperature of a day, so rain ahead of a cold front became
  summit snow: Sugarloaf showed 28" at the summit over five days in the chart, 15" on the summit card and 13" on the
  summit's own page. The chart now scales like the card. Over 13 resorts its distance from the summit pages fell from
  5.8" to 2.0" over five days.

- **Modeled snow reports match the bars beside them.** For resorts without a station the report averaged the models' raw
  snowfall, while the bars use the app's blend. Over 59 resorts the 15-day reports added up to 828" and the bars to
  1,249"; now 1,254" and 1,249". The backtest had already measured that raw average at 0.84" a day too low, against
  0.29" for the blend. The Snow reports table and the 24h report alert use these figures. One more past day is
  requested, so the 15-day report is also there between midnight and 6 AM.

- **Comparing resorts a day apart, and typing alert limits.** Between Colorado and Japan the default dates covered a day
  that each resort lacks, so every total was a dash. They now start with the shared days (Snowbird 35", Niseko 59").
  Per-resort alert limits applied their minimum on each key, so typing 12 gave 22. They are now saved on leaving the
  field, which also stops the 2 of "20" from sending alerts. Checked with typed keys in Chrome, in inches and cm.
- **A total inside its own range.** Alpine models end after two to five days and count in the blend only that long, so
  six pages showed a 5-day total below every full model (Andermatt 6.5" beside 8.8"–10.8"). The range now includes the
  blend.

- **Wind hold pills.** A pill covered 12 hours without saying so, beside a 24 hour peak: 47 of 251 lifts were rated below
  the peak shown next to them, and 10 read "Low" with a peak above the lift's own limit. Pills now use the 24 hours.
  Gusts were also multiplied by an elevation factor, although the models give one wind for all elevations of a resort,
  so the same lift was "Likely Hold" on the Base page and "Low" on the Summit page.

- **Missing forecaster text.** Sections with lowercase or wrapped headings were dropped without notice. Boulder's main
  discussion (Breckenridge, A-Basin, Winter Park) and all of Anchorage's text for Alyeska were missing. Checked against
  the raw text of the 14 offices: those two are complete now, and the others changed only by losing number tables.

- **Storm odds.** One factor from ten whole days scaled the odds for both windows, so they could contradict the total
  above them: Snowbird showed 29.8" for ten days and a "top 10%" of 24". Each window is now centered on its own total.
  Over 114 recorded pages, totals outside their own P10 to P90 went from 17 of 223 to 0, and the mean gap between total
  and odds from 2.6" to 0.3". The scale stops at 3 times the ensemble; where the forecast then lies outside the range,
  the card says so. This makes the numbers agree. It does not show that the odds are well calibrated.
- **Summit bars** are left out when the daily request fails. A rough guess took its place (Niseko 75" for ten days, the
  summit's own page 50"), while the elevation cards already showed a dash.
- **Wet storms** (23 of 114 pages, most in the Northeast) were headlined "Active powder window". They now read "Wet storm
  ahead". Surface notes no longer say that little will change when 2" or more of snow is due.

- **Requests that hang.** One optional request without an answer held a resort page for 40 s, because it was given 12 s
  three times. My earlier checks missed it: the fault tool failed at once instead of waiting. Waits are now capped. A part
  that is late counts as failed, is labeled so, and is asked for again after 2 minutes.
- **My own mistake, fixed.** The first version of these caps (6c6c0be) made the whole page fail when a side service was
  slow: the time limit of a finished Open-Meteo answer ran out before its body was read. A review found it with real
  connections, which my fault tool did not use. Measured that way, Snowbird now: nothing slow 0.8 s; SNOTEL at 6 s 6.8 s
  (failed after 6.2 s with 6c6c0be); ensemble at 6 s 6.8 s; ensemble hanging 8.5 s without odds (failed after 40 s before
  today); all small services hanging 13 s; the forecast itself hanging: an error after 20 s.
- **History and model comparison** get one patient try of 25 s, down from 64 s in total. Archived runs can take 12 s or more,
  and Open-Meteo keeps working on a request that is given up, then refuses new ones ("Too many concurrent requests").
  That refusal now pauses requests for 1 minute, not 10.
- **Snowpack below normal** was green in the table, the season leader and the compare dialog, now red or amber as on the
  cards. The history month can be typed in browsers without a month picker. The history tab says why its snowfall
  differs from the Snow report (Whistler, same 15 days: 28.6" against 67.5"). Which is closer to the truth is not known.
- **Known limit:** "Chain controls possible" uses the snow forecast for the selected elevation, so it can differ between
  tabs. The card names the elevation. A fixed road elevation would need one more weather request per page.

- **List without past snow.** On a server with nothing saved, for example right after a deployment with a new cache name,
  a failed request for past snow alone meant no list at all (500). The list now opens with dashes for past snow: all 83
  resorts have their forecast, and the 24 with a nearby station keep their past.

- **Answers saved by the old version.** Phones keep the last answers for bad connections, and the new app would have read
  those saved by the version on main. Tried with the baseline's answers: the map page was a blank screen, and other
  pages showed values the old version had made up. The store has a new name, so old answers are deleted. Any crash
  now shows a message with a Reload button. **Change `API_CACHE` in public/sw.js whenever the answers change format.**

- **Refresh showed old answers.** Browsers could keep an answer for 3 minutes and use it once more for up to 15, so the
  Refresh button and even a reload kept "warnings could not be checked" after the server had them. Tried with NWS
  answering after 6 s: the first Refresh now brings all 16 resorts with alerts. An unchanged answer costs 0 bytes (304).
- **Blocked or full browser storage** kept the whole app from opening. Settings are then only kept for the visit.
- **Radar after a phone wakes up** stayed hours old for up to 10 minutes. It reloads on waking and when back online, and
  a newest picture more than 30 minutes old is named as such.

- **"Best ski window" named the snowiest day**, even one with 1" of rain and 84 mph gusts (Loon, Wildcat). It now says
  "Snowiest of the next 7 days", which is what the code computes. My first wording, "Snowiest day", was wrong on 20 of
  83 pages, where day 8, 9 or 10 has more snow. The sixth review found that.
- **Light snow in the hourly table** was shown as 0" or a dash: 1,955 of 8,406 snowy hours on recorded pages. It now reads
  <0.1" or <0.3cm, and small amounts of water 0.4mm or <0.01".
- **Map keys.** NOAA's snow depth and probability lines had no key, next to a scale that belonged to the pins, and red
  lines beside avalanche zones invite a wrong reading. Keys with NOAA's own colors and limits, marked "US only", appear
  with the layer. "Base" pins have their own scale. A pin on a zoomed-out map gets a valid longitude.

- **A good page that is 16 minutes old** was held back for 20 s while Open-Meteo hung. After 4 s the visitor now gets it,
  with its real update time, and the refresh goes on in the background. Limits on how old an answer may be are unchanged.

- **Elevation card with almost no snow.** The other heights are scaled by a ratio of daily values, which are rounded to
  0.1". A pin near Bariloche with 0.9" in 5 days got 25.2" for 1,500 ft higher, but 7" for 10 days. Below 1" the
  difference is now added instead: 3.6", 4" and 4.6". On 128 recorded pairs of cards and pages nothing else moved.
- **Weather icons that contradict the amounts.** The icon came from one model. Of 1,135 recorded days, 37 had a snowflake
  without snow and 10 a rain cloud without rain, for example the dry Sunday after a storm at Palisades. Now 3 and 0. The
  model still decides about sky, fog, freezing rain and thunder.
- **Compare on phones.** The button for a single resort was hidden below 640 px, so phones could only compare the first
  four favorites. It now sits at the top right of each card.
- **After a lost connection** the saved copy and its "could not be reached" banner stayed for up to 30 minutes. A saved
  copy is now replaced as soon as the phone is back online. Tried by stopping and starting the server under an open page.

- **Avalanche ratings that vanished without a word.** Canada's zone shapes come from their own address. When only that one
  failed, the feed counted as loaded, but 24 zones (21 rated) were missing from the map, and Whistler's page dropped its
  "considerable" rating without a notice. The last known shapes are now used. Without any, the map gives the number
  of zones it cannot draw, and the resort page says that the rating is unknown. Tyrol works the same way.

- **Slope map called slopes flat while it was loading.** The legend said "No color: under 27°" before any shading had
  arrived, up to 20 s on a slow phone, on faces of 35° to 50°. It now says "Loading. Areas without color can be steep."
  until every tile is there. Both maps also waited for the last tile of every server before they showed anything: with the
  elevation tiles hanging, the map had 0 of 83 pins and no avalanche zones, without a notice. Now 83 and all zones.
  Known limit: when the ski trail server hangs, the slope shading waits too, because the map loads 16 pictures at a time.
- **"Compare models" repeated the current run as "+24h" and "+48h".** An earlier forecast with that lead exists only for
  the next 24 and 48 hours. In 90 recorded series the values differ up to 24 and 48 hours ahead and are identical after
  that (except one). NBM's 79" / 79" / 78" for a storm at Palisades looked like three runs that agree. Now a dash. The
  backtest is not affected, because it only uses past dates.
- **Slope advice south of the equator** named the shady side the wrong way round (Portillo: "N/NE aspects preserve the
  driest snow"). North and south are now swapped there.
- **Smaller:** the wind axis cut "120 km/h" to "20 km/h"; blog texts of the Utah resorts showed raw HTML; a browser
  without WebGL2 now gets the real reason; the snow chart no longer jumps back when a favorite or the units change;
  a tapped day on a custom pin no longer lists a summit that the pin does not have.

- **Every data source failed once, alone.** 21 sources, each with an error, an empty answer and a maintenance page, and the
  answers for 11 pages compared with the normal ones. Alerts, roads, stations, radar and Canadian or US avalanche feeds
  already said so when they were missing. Three cases did not: a maintenance page of the ensemble service took down whole
  resort pages; the Swiss and Tyrolean avalanche feeds counted as fine when they answered without zones, and Zermatt's
  rating disappeared without a word; discussions and blogs without content replaced good ones. All fixed. The same test on Open-Meteo's own requests
  showed that an empty answer turned the list into 0 resorts and replaced the last good one. It now counts as failed too.
  One test mock (`tests/pins.test.ts`) used empty lists for "answers, but has no zone nearby". An empty list now counts as
  failed, so the mock has zones far away instead. Its assertions are unchanged.

- **The same failures on screen.** With Open-Meteo, avalanche, discussion, blog and radar answers all empty, every main screen
  says what could not be loaded, at 390 and 1440 px. Zermatt with an empty Swiss bulletin says "the danger is unknown" in the
  Forecasters tab. Commit `99ec61a` went in while its own new test failed, because of a wrong date in the test. `edec90b`
  fixes the date. The test passes now and fails on the code before `99ec61a`.
- **Known and left alone.** The 72-hour total can be 0.1" above the 5-day total (10 of 175 recorded pages), because daily
  values are rounded before they are summed.

- **Wind and rain in the quality labels (eighth review).** A windy storm of 9" or more was called "Cold Dry Powder" or
  "Blower Pow" (55 of 187 recorded windy, dry periods), because more snow raised the score above the limit for the wind
  label. Above 35 mph it now always says "Wind-Affected". A week of rain was called "Dry / No Snow" and "Mostly dry
  pattern". It now says "Rain / No Snow" and "Rain instead of snow". Tried and dropped: counting only the part of today's
  rain that is still to come. The list has no hourly rain, and both estimates agreed with the resort pages on "wet or not"
  at 16 of 26 resorts, against 24 with the whole day.

- **Slope legend after a failure (eighth review).** The map counts failed tiles as loaded, so with no shading at all the legend
  said "No color: under 27°". It now says "Not fully loaded. Areas without color can be steep." Checked with blocked elevation
  tiles at 390 and 1440 px on the resort map, and by code on the main map, which uses the same legend.
- **List settings are kept (eighth review).** Region, pass, sorting and view were lost after opening a resort and going back.
  Japan sorted by 10-day snow still shows its 15 resorts after Back, and after a visit to the map.
- **Alert limits follow the general ones again (eighth review).** Switching a resort off and on copied all limits into its own
  rule, so later changes of the general limits did not reach it. Only what was changed is stored now. Rules saved earlier
  stay as they are, because a copied limit looks the same as a chosen one.

- **Low odds beside snow (eighth review).** "Chance 0%" stood beside 1.4" to 2.8" of snow on 19 of 840 recorded snowy days,
  mostly at base elevation, because the odds come from another ensemble than the amount. The row is now called "Snow odds",
  and a note names those days: "few of the 82 ensemble runs have any at this elevation. It may rain instead or stay dry."

- **Back closes an open dialog (eighth review).** On a phone, Back with the alerts or compare dialog open changed the page
  under it and left the dialog open. Now it closes the dialog, and the page and its scroll position stay. Checked at 390 and
  1440 px, also with Forward. When the dialog was opened on the very first page, Back still leaves the app.

- **Ninth review: five findings, all fixed.** Two came from changes made earlier the same day.
  - Back with an open dialog loaded a custom pin's page again and reset its elevation, tab and scroll position. My own check
    had only covered resort pages. Now nothing under the dialog changes, for pins too.
  - The new note about doubtful days spoke of rain at 14°F. It now gives the number of ensemble runs, mentions rain only when
    the day has rain or is warmer than 34°F, and leaves out today.
  - A Blizzard Warning that came after a snow alert for the same resort was held back for up to 6 hours. The pause now belongs
    to the kinds of reasons, so it came at the next refresh, 30 minutes later. Moving a limit slider no longer sends
    alerts for values passed on the way. A second alert makes a sound again (`renotify`), which was not tried on a real phone.
  - "Compare models" named ICON-CH for Grandvalira and pins in Norway or Scotland, where it has no data. The text now follows
    the models that answered, and the French and German cards name both of their model ranges.
  - Hourly rows in History showed light snow as 0" (80 of 191 snowy hours at Snowbird in February 2025). They now show it.
  Clean in this review: clock changes in March 2027, five dates in October, the share links, History, Compare models and metric units.

- **The first resort opens 0.3 s faster.** React keeps a loading screen for at least 300 ms, also when the code of the page is
  already there, and the page asked for its data only after that. Views loaded in the background are now shown directly.
  Median of 10 clicks from the list to the finished page: 372 ms before, 82 ms after (local server, answer already cached).

- **Rain and snow on one day in the resort list: choice made on the tuning season (2024-12-13 to 2025-04-30).** The list decides
  rain or snow from the day's mean temperature. A day with rain at 45°F and frost at night counted as all snow, and the list
  showed up to 5" more than the resort page for five days in New Hampshire and Maine. SNOTEL has no stations there, so eight
  stations with snowfall measured by observers (NOAA daily summaries) were added. Station rule, set before any score: 1,700 ft
  or higher, at least 105 days, four states. Change in daily error against the list as it is, 95% interval:

  | Variant | Northeast | Largest increase in a western region |
  | :--- | ---: | ---: |
  | Spread the day's precipitation over its temperature range | +0.005" (-0.001 to +0.011) | +0.003" |
  | Mean of that and today's rule | +0.003" (-0.000 to +0.006) | +0.002" |
  | Cap: with a high above 35°F, at most the larger of the model's own snowfall and half of the spread value | -0.020" (-0.037 to -0.006) | +0.002" |
  | The model's own frozen share | -0.032" (-0.055 to -0.012) | +0.026" |

  Rule, set before the Northeast scores were seen but after the western ones: better in the Northeast with an interval below
  zero, and at most 0.02" worse in any western region. Only the cap passes. It is confirmed once on the held-out season with
  the same rule: better in the Northeast, not worse in the West overall, no region more than 0.02" worse.
  **Result on the held-out season: passed.** Northeast -0.029" (-0.057 to -0.009), West -0.020" (-0.033 to -0.011), no western
  region worse. The app's code gave the same numbers as the scored variant on all 11,862 station-days of the tuning season.
  On the evening of Dec 24 the list was 2.56" above the pages of 26 resorts on average (20 in the Northeast, 6 in the northern Rockies), and is 0.90"
  above them now (Sugarloaf 13.3" to 8.7", page 8.1"; Hunter 16.4" to 13.1", page 8.5"). `npm run backtest -- --northeast`
  repeats the Northeast scores.
- **Check against the Weather Service (Dec 24, 48 hours, 16 US resorts):** the list agrees with the gridded NWS snowfall within
  5" at 15. At Palisades it says 38.5", NWS 24" for a point 1,500 ft lower, the resort page 31". Water is similar
  (2.7" and 2.4"). The list is high because of its one temperature per day (known, see the proposal about hourly data).

- **Tenth review (three skier journeys): six findings, all fixed.** Each was reproduced in the browser by the reviewer, and the
  same scripts were run again on the fixed version.
  - The resort list left out flood warnings, while resort pages showed them. On the evening of Dec 24, 14 Northeast resorts were
    affected: seven showed no alert at all and seven only "Wind Advisory" during a Flash Flood Warning. The list now includes
    floods, and a warning comes before a watch of the same severity. The filter was my own (74a0401), and its test had
    recorded the omission. Powder alerts still react to snow warnings only.
  - After an update that arrived halfway, the installed app was blank until the phone was online again. The new page is now
    saved only when all its files are. Before: empty after a cut script and after a page that took 6 s. Now: the app opens
    offline in both cases, with the old or the new version.
  - An answer that broke off or stalled halfway deleted the good saved copy and showed an error. Now the saved copy is shown
    with its banner and is kept. The 8 s limit counts again from each part that arrives, up to 30 s in all, so a slow but
    working connection still gets the new forecast.
  - While Google Fonts hung, nothing was shown (no paint after 38 s). The fonts no longer block: first paint after 40 ms. Until
    the script has loaded, the page says "Loading WardSnow…" instead of staying blank.
  - A page saved the day before still showed "R-0 · No chain controls are in effect at this time" in green. Road readings, and
    estimates on a saved page, now count as unknown after an hour, the same limit as on the server. The old value stays
    readable as "It was R-0 then."
  - The briefing on a saved page said "Tomorrow" for the current day. It now names the date: "Tomorrow (Fri 12/25)".

- **The list counted far too much snow for Europe from day 8 on.** Its blend has four models for Europe, but the request named
  only three (since 2252cd6, before this work). ICON ends after about a week, so days 8 to 10 were the Euro alone, while
  resort pages and their charts also use GFS. On the same data, days 8 to 10 of the 17 European resorts added up to 435" in
  the list and 306" on the pages; with GFS it is 322". Chamonix went from 69" to 54" for ten days (page 50") and from 7th to
  10th place, Zermatt from 30" to 22" (page 22"). The request now names the models of the blend itself. It adds about 370
  Open-Meteo calls a day at most, to roughly 8,000 of 10,000. This makes the list agree with the pages. It does not show
  that either is right in Europe, where nothing was measured. Found by comparing the list with the pages day by day.
- **Eleventh review (newest commits, calendar, old caches): three findings and one weak spot, all fixed.** No regression in
  the five commits before it.
  - A pin in a US zone without a current rating quoted the zone's last bulletin without a date: "If you see blowing snow
    today …" from Dec 19 on Dec 24 (20 of 94 zones have no rating now). Expired text without dates is left out.
  - When one NWS office failed, resort pages could quote its last discussion however old it was. It is now kept for a day.
    After that, the Daily Snow page names the missing office.
  - Reloading did not help when the script of an update got stuck: Chrome waited for the unfinished download (seven reloads
    in 62 s). Now the first reload starts again. This was so before the service worker change, too.
  - My new road check used the time of sensors that had been rejected as too old, which could have hidden an active R-2. No
    such case was in the recorded data.
  - A Swiss or Tyrolean resort whose region is missing from an otherwise good bulletin is "unknown" and not "not covered".
  Clean: old caches of 2 and 14 days, clock change in March, New Year, off-season answers made by hand, first visit and
  update offline, refused storage. Not reached: the clock change in November and real off-season answers.

- **Gusts are the strongest of any model, and the page did not say so.** For 48 hours at 16 US resorts they were 36% above
  the NWS grid. Compared with ten mountain weather stations (NOAA global-hourly data, daily peak, Jan 1 to Feb 14, 2025, 389
  station-days), the rule being fixed before any result was seen:

  | Combination | Bias (mph) | Mean error (mph) | Days with 45+ mph caught | False among its 45+ days |
  | --- | --- | --- | --- | --- |
  | Strongest of any model (app) | +6.5 | 10.4 | 91% | 44% |
  | Weighted mean | -5.8 | 8.3 | 49% | 6% |
  | NBM alone | -4.5 | 7.4 | 58% | 10% |
  | Mean of the strongest and the weighted mean | 0.0 | 7.7 | 77% | 22% |

  The rule allowed a change only if it did not miss clearly more windy days, and every other combination does. So the numbers
  stay, and the lift card and the wind chart now say what they show and that actual gusts are often weaker. Limits: these are
  forecasts for the same day, some stations report only once an hour and miss peaks, and most stand on passes, not at lifts.
  Feb 15 to Mar 31 was not looked at and remains free for a later test. The table is input for your choice, see Questions.

- **Twelfth review (commits up to c2e9f33, clock changes, rate limits, date line).** The snow cap held up on the archived
  seasons: on the 597 changed station-days the snow error fell from 0.63" to 0.35" and the bias from +0.57" to +0.11",
  compared with the resort pages' hourly calculation. Fixed:
  - During an outage of all NWS offices, the briefing on resort pages quoted a discussion ("tonight") up to 48 hours old
    without a date. My fix above covered only single offices. The quote now ends after 24 hours. The card that shows the
    issue time stays.
  - **My own regression from 274d1ca.** A file counted as stuck 3 seconds after its start, even while data arrived. At
    15 kB/s, one reload during an update doubled the wait: 14.8 s in Chrome, now 7.6 s with one download instead of two. A file
    is stuck now when nothing has arrived for 3 seconds, and a download that is really stuck still starts again.
  - SNOTEL stations report in Pacific Standard Time (Alaska's in Alaska) in every state, checked for all 29. The app took
    that for local time. In the Rockies readings looked an hour older than they were, and "since 4 PM" began at 5 PM.
    Hours are on the resort's clock now: Snowbird's newest reading went from 18:00 to 19:00 at 21:00 there.
  - The weather history hid the server's reason, for example that requests are limited for 10 minutes.
  - "WardSnow could not be reached" also appeared when the server had answered with an error. It now says that new data
    could not be loaded.
  Known and left: if the rate limit starts in the middle of loading a page, a complete older page is replaced by a newer one
  with dashes for past days and other heights. Nothing false is shown, and it should be rare. In Compare, the 5, 10 and
  15 day totals start on each resort's own today. Clean: clock changes in both hemispheres, ten pages at once while limited.
- **My own pass over defaults and catch blocks** in the final code found nothing that hides a failure.

- **Search after the twelfth review.** Three passes over the final code. Mine found nothing: 83 pages without contradictions
  (two differ by 0.1" from rounding), and 48 replayed outages (24 sources, empty or maintenance answers), none of which ends in
  a false all-clear. The thirteenth review (three users, offline next morning, the newest commits) found no defect in the
  newest commits and these:
  - **"Wind-Affected" in the list, "Blower Pow" on the page** (Breckenridge, Mt. Bachelor, Cervinia, Grandvalira). The list
    rates the strongest model, the page rated the blend. Compared with ten mountain stations (day's strongest sustained wind,
    2025, method chosen on Jan 1 to Feb 14 and confirmed once on Feb 15 to Mar 31):

    | Method | Mean error (mph) | Bias (mph) | Days above 35 mph caught | False |
    | --- | --- | --- | --- | --- |
    | Page before, blend of 5 models | 11.2, confirmed 11.0 | -11.0 | 26%, confirmed 27% | 0% |
    | List, strongest of 3 models | 5.4, confirmed 5.3 | -3.0 | 54%, confirmed 62% | 7%, confirmed 11% |

    The page now rates the strongest model, too. Both show the same label for 52 of 83 resorts (44 before). Eleven of 830 days are
    marked now, none before. No snow total changed: the hourly wind that sets the snow ratio is still the blend, which the
    backtest covers. The wind chart and "Right now" therefore still show the blend and are probably low on ridges.
    The chart's legend says so now.
  - The Daily Snow page did not say when the blogs could not be loaded.
- **Days 11 to 15 are probably too low, not changed.** They come mostly from the ensemble's own snowfall (7" of snow per inch
  of water). Days 1 to 10 use the app's snow ratios, which raise the same two global models by a factor of 1.7 to 1.9. On the
  tuning season, with the Euro 7 days ahead in place of the ensemble (not archived), 338 five-day sums at 13 stations:

  | Formula | Mean error | Bias (observed 11.9") | Tahoe error | Pacific Northwest error |
  | --- | --- | --- | --- | --- |
  | Now | 8.20" | -6.17" | 6.97" | 9.23" |
  | With the snow ratio of the global models | 7.87" | -3.24" | 8.01" | 10.18" |
  | Scaled to the app's own first ten days | 7.86" | -4.11" | 7.49" | 9.73" |

  The rule set beforehand allowed no region to get more than 5% worse, and both fail it in Tahoe and the Pacific Northwest.
  The held-out season was not used for this. See Questions.

- **Map pins were hard to read exactly where the most snow is.** White numbers on bright blue and purple had a contrast of 2.1:1 to
  2.8:1, on 76 of 83 pins. They choose dark or white text now, with the function of the danger badges, and every pin and
  badge reaches 4.5:1. The 40"+ base color is one shade darker, on the pins and in the legend. Found by repeating the
  accessibility check, which had not covered the map before.

- **An avalanche warning stood below every other alert.** The NWS passes the alerts of avalanche centers on with severity
  "Unknown" (all 7 in the week before), and unknown sorted last, even below a minor advisory. The list shows only the first alert
  and powder alerts read only that one, so on December 20 Schweitzer's Avalanche Warning would have been hidden behind a
  Winter Storm Warning. Avalanche warnings now rank first, watches like severe alerts, advisories like moderate ones.
  Test: `tests/nws-alerts.test.ts`. Found by the fourteenth review.

- **Map pins on a phone** (fourteenth review, all confirmed on the version before):
  - The radar bar, on by default, covered the lower part of a pin's popup, or the map's edge cut it off. On 390x664, 17 of
    25 pins had no reachable "Full Forecast" button and 12 hid the 5-day amount. Popups lie above the bar now, and the map
    moves up when one would be cut off. MapLibre also gives the popup the focus, which made the browser scroll the map and
    hid the overflow from the measurement; that is undone first. Measured with one pin at 15 heights, two metrics and three
    phone heights: every pin that can be tapped shows its button.
  - Tapping a resort also tapped the map under it: a second popup for the avalanche zone (36 of 83 resorts), or a stray pin
    in "Pin Anywhere". The tap counts once now. A tap on the zone beside the pin still opens the zone.
  - Back from a forecast put the map on the western US and "5-Day" again. It returns to the same place, zoom and metric.
  - Checked in Chrome at 390 and 1440 px, not on a real phone. There is no automatic test, because the map needs WebGL.

- **Search after the fourteenth review: a server that runs for days.** One process, its clock moved ahead by 7 hours to 11 days, once
  with sources that keep answering with old data and once with all sources down. Clean:
  - All sources down: list and bulletins keep the time of their last update and are gone after a day, resort pages after
    3 hours, forecaster texts after two days. Everything comes back when the sources do.
  - Old answers: bulletins and forecaster texts keep their own dates, and the Little Cottonwood road becomes "Risk unknown"
    once its bulletin has expired.
  - Midnight in the eastern US on December 25: pages and list moved to the new day without a contradiction.
  - A dead SNOTEL sensor would leave its last reading as the current one. In 87 station winters (2023 to 2026) snow depth
    was never silent for more than 3 days and snow water on 0.2% of days. Grand Targhee's temperature was silent for 164 days,
    but the app does not show it. Not changed.
- **Fourteenth review, clean:** 45 odd or hostile requests, powder alerts from threshold to notification, memory with 1,000 pins
  (600 cached entries, about 40 MB), all seven pin metrics against the list. Known and left: a pin in Davos is told that no
  bulletin covers it (the app loads nine Swiss regions), unknown `/api` addresses answer with the app's page, and in a total
  outage failed lookups are only trimmed after the next success.

- **Fifteenth review (map after the last changes, avalanche screen, place search, browser history).** Ten findings, nine fixed, all
  reproduced first:
  - **Search showed "-32,805 ft"** for Tromsø, Svolvær and others. That is the geocoder's mark for an unknown height. It is a dash now,
    and the forecast looks the height up (Tromsø 46 ft).
  - **Everest was forecast at 20,000 ft**, 5.9°F, without saying so. The limit is 30,000 ft now: -24.5°F at 29,029 ft.
  - **"Mt Rainier", "Mt Hood" and "St Moritz" found nothing.** The search tries "Mount", "St." and "Saint".
  - **Replaced NWS alerts looked active.** The feed of active alerts keeps some for days, marked as past (3 of 200 that night). One at
    a pin in Idaho had been replaced 31 hours before. They are dropped.
  - **All 11 Colorado avalanche zones were named "CAIC zone"**, on one night between low and considerable. They carry the resorts inside
    them now, or the distance to the nearest one. An expired zone with a warning no longer sorts to the top.
  - **Map:** popups were cut off by up to 85 px at the sides of a phone (my change for the lower edge did not cover the sides). Measured
    after the fix at 360, 390 and 1440 px, 12 positions each: 0 px. "3D Trails" goes to the resort on the first press (zoom
    13.2, before 8). Pins open with Enter and tell screen readers the resort.
  - **"Back to Resorts" lost the place in a list of 30,000 px.** It returns there (6,888 px before and after), and still leads to the
    list when the page was opened from a link.
  - Left: every page has the same title, because the unfinished `server/linkPreview.ts` already sets titles. See Questions.
  - Known and left: a chosen height band is not in the address, a fifth resort in Compare replaces the first, invalid
    links show the list without a word, distances in Colorado zone names are in miles for everyone.

- **Sixteenth review (fresh eyes on the state after the fifteenth).** No regression. Fixed, all reproduced first:
  - **Cold air alone earned the best powder label.** 12 of 83 resorts with less than 3" in five days were called "Blower Pow", "Cold Dry
    Powder" or "Creamy Powder", and sorted by powder quality Vail (2.7") stood above Palisades Tahoe (42"). Below 3" the label is "Little
    New Snow" now, with a score of at most 10 points per inch. The best 40 held 7 such resorts, now none. The limit of 3" is
    my choice, not a measurement. The wind warning still comes first, whatever the amount.
  - **"None of the bulletins this app reads covers it"** was untrue for a pin in Tyrol: the bulletin the app had loaded rates that
    region high (4), but the app keeps only 7 of its 90 regions and 9 of 149 Swiss ones. The text says so now. Proposal: look pins
    up in all regions, which needs their shapes in the saved report (it would grow several times).
  - **Pins were told about lifts, groomed runs and trees**, for example "expect upper lift delays and stick to tree runs" on a glacier. The
    briefing of a pin has its own words now. A resort without new snow gets "Wind Watch", not "Storm Skiing".
  - **Compare on phones:** the names of the rows scrolled out of view and left bare numbers. They stay now.
  - **Pin Anywhere:** a second tap before the first height arrived caused an error, and a popup closed early opened again. The
    hint covered a zoom button on small phones.
  - "Mt St Helens" is found, too.
  - Known and left: on a phone held sideways the top of a popup can lie above the map (it can be dragged), "mt blanc" does not find
    Mont Blanc, and an NWS alert can stay up to 15 minutes past its end.
- **My own search on the same state** was clean: clean checkout with 178 tests, 83 pages, list against pages, and the 48 outages again.

- **My search on the state after the sixteenth review:** every generated sentence, label and total of 75 to 83 resort pages checked against the
  hours beside it, and one example of each of 153 kinds of sentence read.
  - Fixed: quotes from NWS forecasters could start with a heading ("CHRISTMAS WEEKEND AND BEYOND:") or "Issued at 408 PM MST". It
    affected 4 of 14 offices. Test: `tests/wind-and-text.test.ts`.
  - Left: on 4 of about 1,500 days, all 7 to 9 days ahead, 0.6" to 0.9" of snow stand beside 0.01" of water, because the US blend brings
    its own snow amount.
  - My mistake: the first run of this check went to the real service after my recordings had expired, and hit Open-Meteo's
    limit per minute. The app paused and said so, as intended. I repeated it with recorded data only.

- **Seventeenth review (parity with the baseline, first visit, slow network, phones held sideways).** All 83 resorts, routes, buttons and
  old saved data of the baseline still work. No fault in the newest commits. Two older gaps:
  - **Fixed: nothing was saved on a first visit.** The page asks for its data before the service worker is ready. Someone who looked once in
    the evening got "You are offline and this page has not been saved yet" the next morning. The page now asks again once the worker is ready,
    and the browser answers from its own cache: the number of requests at the server is the same (1 to 3). Checked for the list, the
    avalanche page, Daily Snow and a resort page. Test: `tests/sw.test.ts`.
  - **Rain that only some models expect was not mentioned.** Snow is worked out for each model and averaged, rain only once from the averaged
    temperature. On Monday, Dec 28 the Euro has 1.7" of plain rain at Stratton, while the page showed 7.7" of snow and no rain.
    - Working out rain for each model too is **not used**. On the tuning season it was neutral. My rule before the single held-out run was to
      keep it unless the error clearly rises in a region, and in the West it did, at every lead time (1 day: 0.0396" to 0.0409", 95%
      interval +0.0006 to +0.0022). The share of dry days shown as wet there rose from 4.1% to 5.9%. One limit of that test: rain that
      stays in the snowpack does not count as rain at SNOTEL stations.
    - Instead, a day without rain in the blend now says how many models have 0.1" or more ("Rain 1/5 models"). No number of the forecast
      changed. It appears on 1.4% to 3.7% of such days in the tuning season. In the Northeast, rain was measured on 36% to 38% of them,
      against 7% to 9% of the other days. In the West it was 20% to 38% against 12%. Test: `tests/weather.test.ts`.
  - Left: at 200% page zoom on a phone most of the Alerts button is outside the screen (the baseline was worse), and the hourly tab's
    total for today includes the current hour while the day card's "left" does not.
- **My own search on the same state** was clean: clean checkout with 181 tests, and the 48 outages again, none of which leads to an all-clear.

- **Eighteenth review (update from the baseline, old pins, History by month, pin pages, Compare models, 3D Trails).** The newest commits are
  clean for new visitors, slow and broken connections and several tabs. Fixed, all replayed with the real baseline build:
  - **The visit that installs this update deleted all offline data and saved nothing new.** Everyone who already uses the app would have
    seen "You are offline and this page has not been saved yet" the next morning. The page now asks again whenever a new worker takes over, not only on
    a first visit. After the update the list and the page that was open are there offline. Other saved pages must be opened once more, because
    the new version cannot read the old format.
  - The new worker could save the old page again when the browser still had it (up to an hour). It now asks the server.
  - **Pins saved by the baseline** kept two false values: Tromsø at "-32,805 ft" and "US" for every map pin, in Japan too. They are cleaned when
    read. Heights of 7,500 or 8,000 ft that the baseline stored when a height lookup failed cannot be told from real ones.
  - "Snow days" in History counted days shown as 0" (Palisades, November 2026: 15 instead of 11). It counts from 0.1" now.
  - Left: the Euro has no earlier runs in the archive, so its +24h and +48h rows in Compare models are always "—". 3D Trails explains only the
    mouse controls.
- **My own search on the same state** was clean: list against pages, sentences against numbers, and the 48 outages.

- **My own search, the deployment.** I rebuilt the folder of the production image (`npm ci --omit=dev`, only `dist`, `server` and `shared`) and ran
  it in production mode on Node 23, the closest version installed here to the image's Node 22. All routes answer, nothing needs a
  development package, all tests pass there too, and the scheduled refresh refuses calls while `CRON_SECRET` is missing. Not tested: the
  image itself (Docker is not running) and the real Cloud Storage.
  - Fixed with a stand-in for Cloud Storage: when storage hangs, the first list after a cold start took 33 s, because each snapshot waited
    for its own read and write. After one timeout nothing is asked of it for a minute: 7 s now. Without an access token
    18 s became 5.5 s. Test: `tests/cache.test.ts`.
  - `.cache` (18 MB, mostly downloads of the backtest) is kept out of local Docker builds.

- **Nineteenth review (three journeys, repeated updates, every `catch` and default value).** The newest commits and all three journeys are clean. Fixed:
  - **Aspen Snowmass showed Aspen Mountain's report as its own official one** (71 of 104 runs, 6 of 8 lifts, base 28"), because names counted
    as equal when one contained the other. They must be equal now, apart from words like "Ski Area". Aspen Snowmass shows the labeled
    estimate. The other six resorts in the feed that match keep their report. With a paid key, a resort that the feed names
    differently falls back to the estimate too.
  - **Base depth of a range:** Alyeska reports 18" to 104" and the page said "Base Depth 104"". It shows the range now.
  - Test for both: `tests/upstream-failures.test.ts`.
  - Left: favorites changed in two open tabs at once (the last one wins), and the time of an NWS discussion has no time zone.

- **My own search, fixed assignments.** All 28 stations (name, position, height), the heights of all 83 resorts and the NWS offices match the official
  sources. Kirkwood uses the Reno discussion although it belongs to Sacramento, because Reno writes about the Tahoe Sierra.
- **Twentieth review (data of another place, one pass on a phone).** The newest commits and the phone pass are clean. Fixed, each confirmed at the source first:
  - **Jackson Hole, Steamboat and Park City showed the weather alerts of the valley.** Their position is the base, in a valley zone of the NWS. In
    the archive since October 2023, 62% to 81% of the hours with a snow warning on the mountain had none in the zone the app used, and the
    empty space reads as "no warning". They have a `mountainPoint` among the lifts now, for alerts and for avalanche areas (Steamboat and Park
    City no longer claim to be 1 mi outside theirs). The forecast still uses the old position, so no snow amount changed. I compared the
    zone outlines for all 48 US resorts: no other one lies in a valley zone below its lifts. Tests: `tests/nws-alerts.test.ts`,
    `tests/avalanche.test.ts`.
  - **Sölden showed the avalanche rating of the neighboring region.** The town and four lift areas lie in AT-07-20, the app used AT-07-21. In 14
    weekly bulletins of last winter the two differed twice, once with the app too low (2 instead of 3).
  - **Dead or wrong links to official warnings:** Environment Canada (404, and the only source of warnings on Canadian pages), Andorra (404),
    Météo-France for five resorts (snow cover instead of avalanche risk), and Rusutsu (a page about Niseko only).
  - **18 of 81 webcam links were dead.** 17 have a working page now. Jay Peak has no camera page any more, so its button is gone.
  - **Ski passes:** Smugglers' Notch is on the Indy Pass since this season, Zao Onsen on the Ikon Pass. The pass filter had left both out.
  - Left: ski areas that span two avalanche regions show the one that carries the resort's name. St. Anton's Galzig, Andermatt's
    Gemsstock and Zermatt's Gornergrat lie in the neighboring region. The Swiss pairs have equal ratings today. St. Anton's
    differed on 2 of 14 dates, with the app on the higher side.

- **My own search on the state after the twentieth review** was clean: clean checkout with 190 tests, all 83 pages, list against pages, sentences
  against numbers, the 48 outages, and all other links a visitor can click. During a storm I compared the road panel with the raw
  Caltrans feed: all 18 checkpoints are found and show the right status, also when only one direction has a control.
  Known and left: a truck screening ("TS") would be worded as "R-2 or stricter". Caltrans uses it at separate stations that the panel does not show.
- **Mistake of mine:** a check of the terrain heights around the resorts sent Open-Meteo too many coordinates and got a 429. I stopped it and used the
  zone outlines of the NWS instead.

- **Twenty-first review (newest commits, a page left open, sorting, Compare, SNOTEL and Daily).** The newest commits are clean, and so are 40 combinations of
  sort and filter. Fixed, both on pages that stay open:
  - **An old road camera picture got a new time.** An open page reloads its data, but the address of a Caltrans picture never changed, so the
    browser kept the old one. After 8 hours the caption said "Image from 11:16 AM" under a picture from 3:16 AM. The address now holds the time
    of the picture: 6 new pictures instead of 0. Test: `tests/camera-pictures.test.ts`.
  - **"Refresh Cams" removed every camera of the Utah resorts.** I found this while checking the fix. Ski Utah answers 404 to any extra
    parameter but its own `_ts`. At Snowbird one press took the pictures from 6 to 0, now they stay. The same test covers it.
  - **After a bad connection the cameras stayed away.** A picture that had failed was never tried again, and without pictures the refresh button
    was gone too. The card now says that the pictures could not be loaded and keeps the button.
  - **"Compare models" and "History" never reloaded on an open page,** while the header showed a new time. They load again with the page now. Tried
    in the browser with the clock moved ahead by 13 and 14 hours. There is no automatic test, because the tests have no browser.
  - **On the last evening of a month, History offered that month to US visitors** and filled its last hours with forecasts. A month now counts as
    over once it has ended in every time zone. Test: `tests/explorer.test.ts`.

- **Mistake of mine:** I wrote a new test over the existing `tests/webcams.test.ts`. The total was one test short, which gave it away before the commit.
  The old test is back. Across the whole branch no other test was lost: two were renamed and extended, one was replaced by a stricter one.
- **My own search: every button, menu and field outside the map,** each pressed from a fresh page at 390 and 1440 px, about 200 in all. No errors, no broken
  pictures, no overflow. One fault: a day pressed in the 30-day timeline showed its amounts only below 768 px. On tablets, phones held
  sideways and with a keyboard the bar lit up and nothing was explained. The line now shows at every width, tried at 390, 844, 820 and
  1440 px and with Enter.

- **Twenty-second review (newest commits and the map).** The newest commits are clean apart from one small thing. The map had not been looked at this
  closely before, and it had five faults, three of them in the radar that is on by default. All were reproduced before and tried again after the fix.
  - **Heavy snow on the radar looked like light snow** (`0588640`). The app asked RainViewer for separate snow colors, which the map's scale does not
    know, so snow at 40 dBZ was drawn like rain at 20 dBZ. Two tiles over the Sierra held about 2,800 such pixels. The tiles now come in one
    scale. Test: `tests/map-layers.test.ts`.
  - **Play went over RainViewer's limit** (`de9e483`). On a desktop it asked for 585 tiles in 9 seconds, and from the 301st the service refused, which
    left holes that look like dry weather. Tiles of 512 px and frames that wait for each other bring this to 169 in 24 seconds with none refused,
    measured against a stand-in with the same limits.
  - **Nothing said that a layer was still loading** (`de9e483`). With slow tiles the bar showed the new time over an empty map. The old frame now stays
    with its own time until the next one is there, and the radar and both NOAA layers say "Loading".
  - **The NOAA layers had no date and never reloaded** (`de9e483`). After 14 hours "day 1" was still yesterday's. The keys now show the period or date that
    NOAA gives, and the pictures load again every hour and when a phone wakes up.
  - **The heatmap added up neighbors** (`04b3523`). Around Snowbird five resorts with about 5" looked hotter than Mt. Baker with 28". Each resort now has a
    spot in the color of its own pin, which the key on the map explains.
  - **A failed reload replaced the History table by an error** (`8a3c492`), a side effect of my own `9215241`. The table stays, with a line that it could
    not be updated.
  - The loading, playing and reloading was tried in a browser at 390 and 1440 px. It has no automatic tests, because the tests have no browser.
  - One test of the reviewer sent about 750 requests to the real RainViewer, more than it allows in that time. All later runs used the stand-in.
  - Known and left: a place typed in or pinned outside radar coverage looks dry there without a word. All 83 resorts are covered.

- **My own search on the state after the map fixes** (`de9e483`): 83 pages without a contradiction to the list, 48 outages without an all-clear, all dates
  correct across the change of the year. Then live, without recordings: 83 resorts in 3.5 s, no gap, no refused request.
  - **The list is a little higher than the resort page.** In 11 pages checked live, 5-day totals were 0 to 25% higher in the list
    (Palisades 57.8" and 51.6", Stowe 12.9" and 11.9", Kitzbühel 9.7" and 7.9"). The list averages fewer models from daily values, the page has hourly ones.
    Every list total was inside the range that the page shows, and in the backtest both have nearly the same error. Left as it is; the way to
    remove it is the proposal of hourly data for the list.

- **Twenty-third review (the map fixes and the rest of the map).** Eight findings, all reproduced, all fixed and tried again with the reviewer's own steps.
  - **A regression of mine from `de9e483`** (`4ebcf94`). Phones take the graphics away from pages in the background. When the data came back before the
    graphics, the map turned into "This page could not be opened" or its radar stopped for good. Four runs with a crashed graphics process now recover,
    and so does the trail map on a resort page.
  - **Pins with less snow covered pins with more** (`8d12c47`). On the opening view on a phone 7 of 18 pins were covered, all by a smaller amount, for example
    Grand Targhee 11" under Jackson Hole 6.8". Now none is.
  - **The region buttons missed most of a region on a phone** (`8d12c47`): US West showed 9 of 28 resorts, Europe 8 of 17. Now every resort of the five
    regions is in view at 390x664, 390x844 and 1440x900. Only Alyeska in Alaska is left out.
  - **Pin popups on short screens could lose their buttons** (`8d12c47`). Now all 17 tested heights work, and so do all popups of 97 pins at two sizes.
  - **A 404 from NOAA showed nothing at all, and a week-old layer looked current** (`605d6b1`). Both are said now.
  - **Found while checking that: half of NOAA's snow depth requests fail at the moment.** In 24 requests every second one got error 500, at both tile sizes,
    and the next try worked. The app now asks up to five times within three seconds. Live, the layer came up complete at both widths.
  - **"Could not be loaded" stayed after everything had loaded, and moved the map up and down during Play** (`605d6b1`). It now follows the tiles in view.
  - Tests: order of the pins, regions, dates, retries and the text for an old layer in `tests/map-layers.test.ts`. The rest was tried in the browser only.
  - Not tested: how often real phones drop the graphics.

- **My own search after the map repairs** was clean: every control on the map pressed from a fresh page, 96 at 390 px and 98 at 1440 px.
- **Twenty-fourth review (the map repairs, and a weekend planned on a slow phone in inches and in metric).** The planning found nothing new. Two gaps in my
  repairs, both reproduced and fixed:
  - **Losing the graphics during Play could still break the map** (`7a0466c`). An effect of the last render ran on a map that was already empty: the radar
    stayed at "Loading" for good, or the map became an error page. A script that loses the graphics at exactly that moment did it every time. Now it
    recovers at four different moments, in 14 runs with 3D and the NOAA layers on, and on the trail map.
  - **"Japan" hid 6 to 7 of 15 resorts behind the radar bar on phones** (`839f2c6`), among them the two with the most snow. My check in the review before
    had counted them as in view. Now no resort of the five regions is behind the bar at six screen sizes, one of them a phone held sideways.

- **My own search: Safari's engine and Firefox.** Until now everything had been tried in Chrome only. All main screens and resort tabs open in macOS's WebKit
  and in Firefox 160 at 390 and 1440 px, without script errors and without anything wider than the screen. Not tested: a real iPhone, touch, and
  the service worker there.
  - **Fixed: the time axes of the charts were unreadable on phones** (`942553a`), in every browser. Each chart drew a fixed number of labels. At 390 px
    5 of 6 overlapped on the 72-hour storm timeline, which is the chart that says when the snow comes, and on the snow level, wind and snow stake
    charts, and 3 of 8 on the storm odds. Now none overlaps at 320, 390, 820 and 1440 px. Test: `tests/weather.test.ts`.
- **Twenty-fifth review (the whole app away from the map, eight resorts read down to the source).** Nothing that would change a decision. From its remarks:
  - The two default sliders in Powder Alerts have a name for screen readers now (`9f584b3`).
  - **After midnight the snow report switched to the model estimate until the station's new value arrived** (`529ebed`), next to bars that still used the
    station: Alta showed 21.5" in 15 days beside bars that add up to 58". Live, all 24 resorts with a station had the new value by 2:49 to 4:49 AM local time, so
    this lasted a few hours each night. The last station report stays until then now, and until 6 AM at most. Test: `tests/weather.test.ts`.
  - Checked and fine: an extreme cold warning does not hide a winter storm warning. The NWS gives both the same severity (24 of 25 and 22 of 25 recent ones), and
    then the app puts snow first.

- **My own search on that state** was clean, apart from what is named here: every control pressed in WebKit at 390 and 1440 px and in Firefox at 390 px, the
  48 outages again without an all-clear, all 83 recorded pages without a contradiction to the list, and ten resorts live, without gaps or refused requests.
- **Twenty-sixth review (the newest commits, and whether the app does what its words say).** No findings. One remark was worth a sentence: on storm days the Cottonwood
  Canyons card named the traction law only for 4WD and AWD. By UDOT's page, 2WD cars may go up too, with 3PMSF tires or traction devices. The
  card says so now.
  - Left: if a station's daily value is still missing after 6 AM, the report switches to the model estimate and can be far from the bars. Not seen live.

- **First test on Cloud Run: Caltrans refuses most Google addresses** (`3279638`). 7 of 8 test instances got no connection. There the old version shows
  "Clear / Normal, R-0", even on a day with R-2 on every Tahoe approach, and the new one said "unknown" after up to 11 seconds. The feed is open to browsers, so
  the page now reads it itself when the server has no reading, only when the roads tab is open (229 kB for Tahoe). Both use the same rules in
  `shared/roadStatus.ts`. The server waits 2 seconds, then remembers the failure for 5 minutes. The camera list is saved in the bucket for up to 30 days, and the browser
  reads the picture times. Tests: `tests/roads.test.ts`, `tests/webcams.test.ts`. Checked with the server cut off, with both cut off, and on Cloud Run.
- **Rate limits in production** (`f850b6a`). Ten new resort pages at once plus a list refresh made Open-Meteo answer 429 on a test instance. The app paused for a
  minute and said so. A page costs about 11 calls of the limit (10 before) and a usual list refresh about 290 (480 before). The server now logs the reason.

- **History showed about half of the real snowfall (2026-12-27).** It used the weather model's own snowfall. From October 1, 2024 to
  January 18, 2025, that came to 47% (median) of what 41 resorts reported, and to 30% of the snow measured at Alta over ten months
  (61" instead of 229" in March 2023). At the 58 resorts with a station within 10 miles, History now shows the station's days. For the same
  dates, the median of 25 stations is 1.04 times the reported total (0.69 to 2.33), and Alta comes to 1.25 times. All other places say
  that the model runs low.
  - The estimate is the one of the snow reports, but limited by gauge, depth and temperature. Since 2000 it had days such as 121" at Alpental
    (rain soaked up by the snowpack) and 91" at Vail (a depth sensor back from 0). The limits are only used in History. On 2026-12-27
    they made its 15-day total up to 8.6" lower than the snow report at six stations. Tests: `tests/explorer.test.ts`.
- **The snow report ignored what resorts report (2026-12-27).** The owner compared Jackson Hole with OpenSnow: 4" against 1.5" in 24 hours. The
  resort's own page says 4" and 12" in 48 hours. The app's figure was right for its station, Phillips Bench, 6.4 miles away, which got less snow.
  Morning reports now supply the days they cover in the bars, totals, list, map and alerts, labeled "Reported". They are saved in
  `reported-snow-v1.json`, because a report covers two days only. Reports filed after 11 AM are left out: several resorts get zeros
  filled in then. On this day 20 of 32 reports were usable. Jackson Hole's report comes from the undocumented file behind its
  own page. When that fails, the station estimate returns. History still shows the station, by name.
- **The same for 61 more resorts (2026-12-27).** `resortReports.ts` reads the resorts' own websites: one reader for each shared system
  (mtnfeed 16 resorts, Boyne 9, Powdr 4, Resorts of the Canadian Rockies 4, Aspen 4) and a table of text patterns for 24 pages. With Ski Utah
  and SnoCountry about 80 of 132 US and Canadian resorts have a report. On this day 75 had days saved and 71 set the headline, up from 19.
  - Checked against what the feeds and pages said that morning. Copper's and SilverStar's 7-day totals equal their own (12" and 36 cm).
  - These sources are undocumented and can change at any time. A page that no longer matches is an error in the log ("Report of … failed")
    and the estimate returns. A report without its own date, or older than 14 days, is never used.
  - Powdr's 24 hours are counted back from now, so its older reports say 0. The app adds up the new snow of each report instead.
  - A report "updated" before 3 AM is left out: a lift that changes after midnight moves the time, not the figures.
  - Not read: Vail Resorts, Whiteface and Gore refuse programs. mtnfeed's newer address needs the resorts' own token. Telluride's "last updated" is the
    time the page was opened. The rest have no date, no 24-hour figure, or fill the page in with scripts. Mont-Sainte-Anne's file is from March 2022.
  - The scheduled refresh collects the reports every 30 minutes, so that no morning is missed. Tests: `tests/resort-reports.test.ts`.

- **Forecast model upgrade (2026-12-28).** Upgraded ECMWF from `ecmwf_ifs025` (25 km) to `ecmwf_ifs` (9 km) across all regions, added `ecmwf_aifs025_single` (AI) in North America (replacing `icon_seamless` in the 5-model detail blend and `gfs_seamless` in the 3-model list blend — zero extra Open-Meteo quota), replaced `45%`/`65%` mixing of Open-Meteo's flat `7:1` snowfall with recovered 3D frozen-water phase (`min(wetBulbFrac, native / (7 * precip))`) × dynamic SLR (plus continuous SLR at 9°F), added day-1-to-day-5 lead-time weight interpolation in North America and 6-hour dropout tapering across all profiles, blended cloud cover / freezing level / circular wind direction across models, switched forecasts to `mountainPoint` when present, projected hourly forecasts to base/mid/summit for days 1–10, smoothed the days 11–15 ensemble ramp, added compact 12-hourly `forecast-archive-v1.json` snapshotting (14 cycles) in `refreshAllSnapshots`, and extended `scripts/backtest.ts` with SNOTEL SWE gain, 6"+ days, and 72-hour rolling totals. Single-shot held-out 2025–26 verification improved West detail snow MAE `1.361 → 1.282` (`-0.079`, 95% CI `-0.114` to `-0.045`), West water MAE `0.1222 → 0.1182`, NE real-observer snow MAE `0.750 → 0.703`, NE water MAE `0.0856 → 0.0783`, and all six western regions (see `docs/backtest.md`). Bumped `resort-detail:v21`, `leaderboard-weather-v2.json`, and `leaderboard-past-v4.json`. Tests: `tests/weather.test.ts`, `tests/elevation.test.ts`, `tests/missing-weather.test.ts`, `tests/leaderboard.test.ts`.

## Decisions

- A resort outside every avalanche zone shows the nearest one within 35 km, labeled with its distance. This
  keeps the zones already chosen for Cannon, Bretton Woods and Gore. European zones must contain the resort
  or be named in `resorts.ts`, because only a few of them are loaded.
- A failed avalanche feed keeps its last zones for up to 48 hours, labeled with their age. Bulletins also
  lose their rating once they expire.

- The leaderboard's hourly split follows the models' own hourly snowfall, scaled to the daily blend, so the
  24h, 48h and 5-day figures agree with each other.
- A detail page needs data for the current hour and today. Without it the page shows an error with Try again.
- NWS zones are looked up weekly from each resort's position and saved, not written in `resorts.ts`: Colorado's
  avalanche zones showed how copied ids go wrong silently.
- SnoCountry runs on its public example key, which returns only the first three resorts of each state. A free or
  paid key would cover more, but that is an account for the owner to create.
- `npm` in the default shell is a broken lazy-load function, so checks call Node 26 directly.
- **Lift holds: "Likely Hold" follows the likely gust, "Elevated" the windiest model** (2026-12-26, the owner left the choice to
  me). The likely gust is halfway between the strongest model and the weighted mean. Limits set beforehand: at 45 mph at least 10
  points fewer false "likely" days, a smaller error of the peak, and at least 90% of windy days still flagged. Checked once on Feb 15
  to Mar 31, 2025 (nine US mountain stations, 328 days, 79 with 45 mph or more):

  | | Before | Now |
  | --- | --- | --- |
  | Mean error of the peak shown | 10.9 mph | 7.9 mph |
  | Days rated "Likely Hold" at a 45 mph limit | 128, of which 48% false | 83, of which 30% false |
  | Windy days rated "Likely Hold" | 67 of 79 | 58 of 79 |
  | Windy days with either warning | 76 of 79 | 76 of 79 |

  No lift that had a warning loses it, and the times are the same. The card shows both gusts. On 83 recorded pages, 31 of 251 lifts
  went from "Likely Hold" to "Elevated". Other gust figures on the page are still the windiest model. Tests: `tests/wind-and-text.test.ts`.
- **Days 11 to 15 count more snow in North America** (2026-12-26, also left to me). They now use the scale of days 1 to 10. The
  held-out season, scored once for this, has the five-day shortfall going from 4.3" to 2.7". Applied to 83 recorded pages, the
  mean of days 11 to 15 rises from 4.1" to 5.9" in North America and the order of the ten snowiest resorts stays. In Europe the
  same step would have gone past the full models (14.6" against 9.0") with nothing to check it, so Europe and Japan stay as they
  were. The odds on the page use the same scale. Table and limits: `docs/backtest.md`. Test: `tests/weather.test.ts`.
- **New dependency: `compression`** (Express's own middleware). The alternative is hand-written code for
  encodings, `Vary`, ETags and content types, which is easy to get subtly wrong.
- **Forecast weights stay as they are** (decided on the tuning season, before the held-out season was scored).
  The best of 1,001 weight sets lowers the tuning error by 0.02" a day (1.5%), and the two measures contradict
  each other: snow error is lowest without the Euro, water error with 60% Euro. See `docs/backtest.md`.

## Proposals

- **Real push notifications.** Alerts with the app closed need a push service: VAPID keys, a stored
  subscription per device, and a check after each scheduled refresh. That adds stored user data and secrets,
  so it needs the owner's decision.

- **Use hourly data for the resort list too.** The list turns daily means into snow and is 0.05" a day worse than
  resort pages, mostly near freezing in the Pacific Northwest. Needs four more variables for 83 resorts per
  refresh, so it costs more Open-Meteo quota.
- **Lower the snow ratio of station snowfall, and use the limits of History in the snow reports and season totals.** Alta's 2024-25 season comes
  to 690" with the station's water (48.9") against 537.5" measured from 47.9", so the ratio is too high there. Test it against measured
  totals of more places first.
- **Raise summit totals.** Station pairs gain about 30% snow per 1,000 ft on cold days, the app adds 14%. Resort
  measurements at mid-mountain and summit would be needed to set it.
- **Look map pins up in every loaded Alpine region.** The app loads bulletins for 90 Euregio and 149 Swiss regions but keeps only
  the 7 and 9 that hold a listed resort. Pins elsewhere say that no rating is available. Keeping all shapes would make the saved
  report several times larger.

## Rejected ideas

- **Rescale station snowfall for the colder closing temperature.** It would lower totals by 8%, but season totals
  already match five Utah resorts on average (133" from stations, 130" reported).
- **Work out rain for each model, like snow.** The rain error rose in the West in the held-out season. See the seventeenth review.
- **Triple the archived GFS precipitation after 120 hours.** Plausible, but a guess. GFS is left out there instead.

## Questions and actions for the owner

- **SnoCountry key.** Without `SNOCOUNTRY_API_KEY` the app uses the public sample key, which returns about three resorts per state. About 80 of 132
  resorts in the US and Canada have an official report, most from their own websites. A key would add others, such as Vail's resorts and Telluride.
- **Link previews.** `server/linkPreview.ts`, its test and two lines in `server/index.ts` were live since 2026-12-24 but not committed. I committed
  them unchanged (`6564155`), because the next deployment would have removed them.
- **Page titles.** `server/linkPreview.ts` gives each page its title in the first answer, but the app does not change the title when
  the user moves on, so a tab opened at Alta keeps "Alta" on the map. Fix: set `document.title` in `src/App.tsx` from the same list.

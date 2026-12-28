# Resort coverage survey

On December 26, 2026, the catalog grew from 83 to 182 forecast locations. The 99 additions cover 60 US ski areas, 21 Canadian ski areas, 15 European destinations and three Japanese resorts. Colorado grew from eight locations to 21. On December 28, 2026, Yellowstone Club (MT, private club tagged `Independent`) was added, bringing the catalog to 183.

## How we selected destinations

We checked every entry listed with at least 1,500 skiable acres in the [North American comparison table](https://en.wikipedia.org/wiki/Comparison_of_North_American_ski_resorts). That threshold gives a reproducible starting point for Western destinations. The table has gaps and acreage definitions vary.

We also checked the [2026–27 Ikon Pass directory](https://www.ikonpass.com/en/shop-passes/ikon-pass), [Epic destinations](https://www.epicpass.com/regions.aspx), [Epic partners](https://www.epicpass.com/regions/partner-resorts.aspx) and [Indy Pass directory](https://www.indyskipass.com/our-resorts). We included the primary North American Ikon destinations, filled regional gaps where acreage favors the West, and selected additional large or well-known ski areas in the Alps and Japan. The survey covers the app's existing continents and is selective outside the acreage screen. Bonus mountains and smaller local hills remain incomplete.

A location represents a forecast point. The four Aspen Snowmass mountains have separate forecasts, as do Alpental and the main Summit at Snoqualmie area. The existing Aspen Snowmass entry represents Snowmass. Search also understands group names such as SkiBig3 and Big Bear. Each location has one filter tag. Independent is the app's catch-all for destinations outside the three named passes. Check the pass operator for access dates and restrictions.

## Additions

| Region | Added | New forecast locations |
| --- | ---: | --- |
| Colorado | 13 | Copper Mountain, Keystone, Beaver Creek, Loveland, Eldora, Purgatory, Wolf Creek, Monarch, Silverton, Powderhorn, Aspen Mountain, Aspen Highlands, Buttermilk |
| Utah | 5 | Deer Valley, Snowbasin, Solitude, Sundance, Brian Head |
| Tahoe and Sierra | 6 | Northstar, Sugar Bowl, Sierra-at-Tahoe, Mt. Rose, June Mountain, Bear Valley |
| Southern California | 3 | Bear Mountain, Snow Summit, Snow Valley |
| Northern Rockies | 8 | Bogus Basin, Brundage, Silver Mountain, Discovery, Bridger Bowl, Lost Trail, Red Lodge, Great Divide |
| Pacific Northwest | 9 | Stevens Pass, Summit at Snoqualmie, Alpental, 49 Degrees North, Mission Ridge, Mt. Spokane, White Pass, Mt. Hood Meadows, Timberline Lodge |
| Southwest | 2 | Arizona Snowbowl, Ski Santa Fe |
| Northeast | 5 | Pico, Attitash, Mount Sunapee, Crotched Mountain, Holiday Valley |
| Mid-Atlantic | 4 | Snowshoe, Blue Mountain (PA), Camelback, Seven Springs |
| Midwest | 5 | Boyne Mountain, The Highlands, Snowriver, Granite Peak, Lutsen |
| Canada | 21 | Lake Louise, Mt. Norquay, Castle Mountain, Nakiska, Marmot Basin, Sun Peaks, RED Mountain, Kicking Horse, SilverStar, Panorama, Big White, Fernie, Kimberley, Mt. Washington, Whitewater, Cypress, Blue Mountain (ON), Mont Tremblant, Le Massif, Mont-Sainte-Anne, Stoneham |
| Europe | 15 | Méribel, Megève, Les Arcs, La Plagne, Avoriaz, Alpe d'Huez, Les Deux Alpes, Davos Klosters, Grindelwald–Wengen, Flims Laax Falera, Crans-Montana, Saalbach Hinterglemm, Mayrhofen, Val Gardena, Courmayeur |
| Japan | 3 | Madarao, Nekoma Mountain, Mt. T |

## Forecast and station data

- Coordinates and mapped terrain elevations come from [OpenSkiStats](https://openskistats.org/ski-areas/) via [OpenSkiMap](https://openskimap.org/) and [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The source [ski area data](https://openskistats.org/data/ski-areas.json) and derived location data are available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The catalog is in [shared/resorts.ts](../shared/resorts.ts).
- North American elevation bands also use the comparison table and operator statistics, including [Copper Mountain](https://www.coppercolorado.com/the-mountain/mountain-safety-stats/winter-mountain-stats/) and [Keystone](https://www.keystoneresort.com/the-mountain/about-the-mountain/mountain-info.aspx). The new midpoints are estimated halfway between base and summit, rounded to 50 ft. Mapped terrain and lift-served elevations can differ.
- We checked new US coordinates with the [National Weather Service points API](https://www.weather.gov/documentation/services-web-api). The Daily Snow office lists now follow the resort assignments automatically. Nearby [NRCS SNOTEL stations](https://wcc.sc.egov.usda.gov/awdbRestApi/swagger-ui.html) are attached to 34 additions. Station measurements describe the station site. In particular, Keystone uses Grizzly Peak, about 6.2 miles away. Locations without nearby stations use modeled snow.
- The new Swiss zone codes follow the polygons in the [SLF bulletin](https://aws.slf.ch/api/bulletin/caaml/en/geojson). Mayrhofen uses the [Tyrol region boundaries](https://gitlab.com/eaws/eaws-regions). Live avalanche ratings, lift reports and camera feeds vary by location.

## Request budget

[Open-Meteo](https://open-meteo.com/en/pricing) limits free use to 600 weighted calls per minute and 10,000 per day. The [request calculation](https://github.com/open-meteo/open-meteo/blob/main/Sources/App/Helper/Writer/ForecastApiResult.swift) counts locations, variables and days. The [forecast controller](https://github.com/open-meteo/open-meteo/blob/main/Sources/App/Controllers/ForecastapiController.swift) also counts model members.

| List data | Approximate weight per refresh | Minimum interval |
| --- | ---: | ---: |
| Forecast and current conditions | 598 | 2 hours |
| Snow history | 423 | 12 hours |
| North American ensemble | 471 | 12 hours |
| European and Japanese ensemble | 177 | 12 hours |

The list alone uses an estimated 9,314 calls per day at these intervals. Retries, concurrent instances, individual resort pages and custom forecasts can still hit rate limits. The first request with an empty cache loads forecasts for every location. Subsequent visits or scheduled checks fill in history and ensemble data one group at a time, at least a minute apart. Until then, some past totals are unavailable and the long-range forecast uses the daily blend. The list recalculates rolling totals from saved weather between model refreshes. Resort detail requests keep their own schedule.

Before adding more locations, check the weighted request sizes in [the leaderboard test](../tests/leaderboard.test.ts). The forecast group is 2.4 calls below the 600/minute limit, so another addition will require splitting or trimming the forecast refresh. Change the snapshot keys when changing the catalog so older snapshots cannot hide new destinations.

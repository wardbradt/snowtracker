import type {
  AspectGuidance,
  FirstChairBrief,
  HourlyForecastPoint,
  LiftZoneWindHold,
  Resort,
  SnotelData,
} from '../../shared/types.ts';
import { completeSum } from '../../shared/weatherExplorer.ts';
import { getDayName, round1 } from './snowEngine.ts';

function compassFromDeg(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

function oppositeCompass(deg: number): string {
  return compassFromDeg((deg + 180) % 360);
}

/**
 * Computes the skier's 5:30 AM First Chair Briefing:
 * Specifically tracks 4:00 PM -> 8:00 AM overnight refill + 9:00 AM first-chair conditions.
 */
export function computeFirstChairBrief(params: {
  hourly: HourlyForecastPoint[];
  nowIndex: number;
  resort: Resort;
  snotel: SnotelData | null;
}): FirstChairBrief | null {
  const { hourly, nowIndex, resort, snotel } = params;
  const current = hourly[nowIndex] ?? hourly[0];
  const currentHour = Number(current.time.slice(11, 13));

  // Find next 9:00 AM (today if before 9 AM, else tomorrow 9 AM)
  let firstChairIdx = nowIndex;
  for (let i = nowIndex; i < Math.min(hourly.length, nowIndex + 36); i++) {
    const h = Number(hourly[i].time.slice(11, 13));
    if (h === 9 && (i > nowIndex || currentHour < 9)) {
      firstChairIdx = i;
      break;
    }
  }
  const fc = hourly[firstChairIdx] ?? current;
  const date = fc.time.slice(0, 10);
  const isToday = date === current.time.slice(0, 10);

  // 4 PM to 8 AM. Snowfall is stamped at the end of its hour, so that is the 16 stamps up to 08:00.
  const overnight = completeSum(
    hourly.slice(Math.max(0, firstChairIdx - 16), firstChairIdx).map((h) => h.snowIn),
    16
  );
  if (overnight === null) return null;
  const overnightSnow = round1(overnight);
  const night = hourly.slice(Math.max(0, firstChairIdx - 16), firstChairIdx);
  const overnightRain = night.reduce((sum, h) => sum + h.rainIn, 0);

  let visibilityLabel: FirstChairBrief['visibilityLabel'] = 'Partly Cloudy';
  if (fc.snowIn >= 0.2 || (fc.weatherCode ?? 0) >= 71) visibilityLabel = 'Storm / Low Vis';
  else if (fc.cloudCoverPct === null) visibilityLabel = 'Visibility unknown';
  else if (fc.cloudCoverPct >= 80) visibilityLabel = 'Flat Light / Overcast';
  else if (fc.cloudCoverPct <= 30) visibilityLabel = 'Bluebird / Clear';

  // A map pin has no lifts, groomed runs or known trees.
  const isPin = Boolean(resort.isCustom);
  const at9 = isPin ? 'at 9 AM' : 'at first chair';
  let verdict: FirstChairBrief['verdict'] = !isPin
    ? 'Cruiser / Groomer Day'
    : overnightSnow < 0.1
      ? 'No New Snow'
      : 'Little New Snow';
  let verdictColor = '#60a5fa';
  let summary = '';

  if (fc.snowLevelFt > resort.midElevationFt + 400 && fc.rainIn > 0.02) {
    verdict = 'Warm / Watch Snow Line';
    verdictColor = '#f97316';
    summary = isPin
      ? `Rain at 9 AM, with the snow line near ${fc.snowLevelFt.toLocaleString()} ft.`
      : fc.snowLevelFt > resort.summitElevationFt
        ? `Rain up to the summit at 9 AM, with the snow line near ${fc.snowLevelFt.toLocaleString()} ft.`
        : `Snow line near ${fc.snowLevelFt.toLocaleString()} ft — stay high above mid-mountain for best snow.`;
  } else if (overnightRain >= 0.1 && overnightRain * 10 >= overnightSnow) {
    // More water falls as rain than as snow.
    verdict = 'Warm / Watch Snow Line';
    verdictColor = '#f97316';
    summary = `${overnightSnow < 0.1 ? 'No new snow' : `${overnightSnow}" of snow`} overnight, ${Math.round(fc.tempF)}°F and gusts to ${Math.round(fc.windGustMph)} mph ${at9}.`;
  } else if (overnightSnow >= 6 && fc.windGustMph < 45) {
    verdict = 'Powder Alert — Early Alarm';
    verdictColor = '#22d3ee';
    summary = `${overnightSnow}" overnight refill expected by 8 AM with ${Math.round(fc.tempF)}°F temps ${at9}.`;
  } else if (fc.windGustMph >= 45 || (overnightSnow >= 4 && fc.windGustMph >= 38)) {
    verdict = isPin || overnightSnow < 1 ? 'Wind Watch' : 'Storm Skiing / Wind Watch';
    verdictColor = '#eab308';
    summary = `Gusty morning (${Math.round(fc.windGustMph)} mph gusts) with ${overnightSnow < 0.1 ? 'no new snow' : `${overnightSnow}"`} overnight${isPin ? '' : ' — expect upper lift delays and stick to tree runs'}.`;
  } else if (overnightSnow >= 2) {
    verdict = 'Great Refill Day';
    verdictColor = '#38bdf8';
    summary = `Fresh ${overnightSnow}" soft surface overnight; ${visibilityLabel.toLowerCase()} with ${Math.round(fc.tempF)}°F at 9 AM.`;
  } else {
    summary = `${overnightSnow < 0.1 ? (overnightRain >= 0.02 ? 'Light rain overnight' : 'Dry overnight') : `${overnightSnow}" of snow overnight`}, ${visibilityLabel.toLowerCase()}, ${Math.round(fc.tempF)}°F and ${Math.round(fc.windMph)} mph winds ${at9}.`;
  }
  if (overnightRain >= 0.1) {
    summary += ` ${overnightRain.toFixed(1)}" of rain falls overnight too, so expect ${
      fc.tempF > 30 ? 'wet, heavy snow' : crustUnder(afterRain(night))
    }.`;
  }

  return {
    // The date is needed on a page that was saved the day before.
    targetLabel: `${isToday ? 'Today' : 'Tomorrow'} (${getDayName(date)} ${Number(date.slice(5, 7))}/${Number(date.slice(8))}) · 9:00 AM`,
    overnightWindowLabel: '4 PM → 8 AM',
    overnightForecastSnowIn: overnightSnow,
    overnightActualSnotelIn: snotel?.overnightGainIn ?? null,
    firstChairTempF: Math.round(fc.tempF),
    firstChairWindMph: Math.round(fc.windMph),
    firstChairGustMph: Math.round(fc.windGustMph),
    firstChairSnowLevelFt: fc.snowLevelFt,
    visibilityLabel,
    verdict,
    verdictColor,
    summary,
  };
}

interface LiftZoneSpec {
  zoneName: string;
  elevationFt: number;
  lifts: string;
  holdThresholdMph: number;
  elevationScale: number; // Wind multiplier relative to queried elevation
}

const NAMED_LIFT_ZONES: Record<string, LiftZoneSpec[]> = {
  snowbird: [
    { zoneName: 'Hidden Peak & Aerial Tram', elevationFt: 11000, lifts: 'Aerial Tram, Little Cloud', holdThresholdMph: 45, elevationScale: 1.25 },
    { zoneName: 'Mineral Basin & Baldy', elevationFt: 10500, lifts: 'Mineral Basin Express, Baldy Express', holdThresholdMph: 48, elevationScale: 1.15 },
    { zoneName: 'Peruvian & Gad 2', elevationFt: 9600, lifts: 'Peruvian Express, Gad 2', holdThresholdMph: 52, elevationScale: 1.0 },
    { zoneName: 'Lower Protected (Creekside)', elevationFt: 8200, lifts: 'Gadzoom, Wilbere, Mid-Gad', holdThresholdMph: 58, elevationScale: 0.72 },
  ],
  alta: [
    { zoneName: 'High Rustler & Sugarloaf Ridge', elevationFt: 10550, lifts: 'Sugarloaf, Supreme, Collins upper', holdThresholdMph: 46, elevationScale: 1.2 },
    { zoneName: 'Collins & Wildcat Mid-Mtn', elevationFt: 9600, lifts: 'Collins, Wildcat', holdThresholdMph: 52, elevationScale: 1.0 },
    { zoneName: 'Albion & Sunnyside Base', elevationFt: 8600, lifts: 'Sunnyside, Albion', holdThresholdMph: 58, elevationScale: 0.75 },
  ],
  'palisades-tahoe': [
    { zoneName: 'Upper Ridge (Siberia & Granite)', elevationFt: 8900, lifts: 'Siberia Express, Granite Chief, Summit (Alpine)', holdThresholdMph: 42, elevationScale: 1.28 },
    { zoneName: 'KT-22 & Headwall', elevationFt: 8200, lifts: 'KT-22 Express, Headwall, Gold Coast Funitel', holdThresholdMph: 46, elevationScale: 1.12 },
    { zoneName: 'Base-to-Base Gondola', elevationFt: 8000, lifts: 'Base to Base Gondola (Olympic ↔ Alpine)', holdThresholdMph: 40, elevationScale: 1.1 },
    { zoneName: 'Lower Protected (Olympic Valley)', elevationFt: 6700, lifts: 'Red Dog, Resort Chair, Treeline Cirque', holdThresholdMph: 55, elevationScale: 0.72 },
  ],
  mammoth: [
    { zoneName: 'Summit Panorama Gondola', elevationFt: 11053, lifts: 'Panorama Upper Gondola, Chair 23', holdThresholdMph: 42, elevationScale: 1.3 },
    { zoneName: 'Cloud Nine & Chair 5 Ridge', elevationFt: 9800, lifts: 'Cloud Nine Express, High 5, Chair 22', holdThresholdMph: 48, elevationScale: 1.08 },
    { zoneName: 'Canyon & Eagle Protected Trees', elevationFt: 8200, lifts: 'Roller Coaster, Canyon Express, Chair 16', holdThresholdMph: 56, elevationScale: 0.72 },
  ],
  kirkwood: [
    { zoneName: 'The Wall & Cornice Crest', elevationFt: 9800, lifts: 'The Wall (Chair 10), Cornice Express (Chair 6)', holdThresholdMph: 44, elevationScale: 1.24 },
    { zoneName: 'Backside & Sunrise Bowl', elevationFt: 9100, lifts: 'Sunrise (Chair 4), Reut (Chair 11)', holdThresholdMph: 48, elevationScale: 1.05 },
    { zoneName: 'Lower Timber Creek Trees', elevationFt: 7900, lifts: 'Solitude (Chair 5), TC Express (Chair 7)', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
  vail: [
    { zoneName: 'Back Bowls & Blue Sky Basin', elevationFt: 11450, lifts: 'Orient Express, High Noon, Pete’s Express', holdThresholdMph: 46, elevationScale: 1.2 },
    { zoneName: 'Frontside Ridge & Gondolas', elevationFt: 10300, lifts: 'Gondola One, Eagle Bahn, Mountaintop Express', holdThresholdMph: 45, elevationScale: 1.0 },
    { zoneName: 'Lower Protected Frontside', elevationFt: 8600, lifts: 'Avanti, Born Free, Riva Bahn', holdThresholdMph: 56, elevationScale: 0.75 },
  ],
  breckenridge: [
    { zoneName: 'Imperial & Peak 6 Alpine', elevationFt: 12840, lifts: 'Imperial SuperChair, Kensho, T-Bar', holdThresholdMph: 42, elevationScale: 1.3 },
    { zoneName: 'Peak 8 & Peak 9 Mid-Mtn', elevationFt: 11200, lifts: 'Colorado SuperChair, Falcon, Independence', holdThresholdMph: 48, elevationScale: 1.0 },
    { zoneName: 'Lower Tree Runs & Quicksilver', elevationFt: 9800, lifts: 'Beaver Run, Quicksilver, Snowflake', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
  'a-basin': [
    { zoneName: 'Montezuma Bowl & Summit Ridge', elevationFt: 13050, lifts: 'Zuma Lift, Lenawee Express, Beavers', holdThresholdMph: 44, elevationScale: 1.26 },
    { zoneName: 'Pallavicini & Black Mountain', elevationFt: 11800, lifts: 'Pallavicini, Black Mountain Express', holdThresholdMph: 50, elevationScale: 1.0 },
    { zoneName: 'Lower Base & Molly Hogan', elevationFt: 10600, lifts: 'Molly Hogan, Lower BMX', holdThresholdMph: 58, elevationScale: 0.78 },
  ],
  'jackson-hole': [
    { zoneName: 'Rendezvous Peak & Aerial Tram', elevationFt: 10450, lifts: 'Aerial Tram, Sublette Quad', holdThresholdMph: 42, elevationScale: 1.28 },
    { zoneName: 'Bridger Gondola & Thunder', elevationFt: 9000, lifts: 'Bridger Gondola, Thunder, Teton Lift', holdThresholdMph: 46, elevationScale: 1.05 },
    { zoneName: 'Apres Vous & Lower Trees', elevationFt: 7200, lifts: 'Apres Vous, Teewinot, Sweetwater', holdThresholdMph: 56, elevationScale: 0.72 },
  ],
  'big-sky': [
    { zoneName: 'Lone Peak Tram & Exposed Bowls', elevationFt: 11166, lifts: 'Lone Peak Tram, Shedhorn, Dakota', holdThresholdMph: 42, elevationScale: 1.3 },
    { zoneName: 'Challenger & Swift Current', elevationFt: 9300, lifts: 'Challenger, Swift Current 6, Ramcharger 8', holdThresholdMph: 48, elevationScale: 1.04 },
    { zoneName: 'Madison & Lower Protected', elevationFt: 7700, lifts: 'Six Shooter, Southern Comfort, Explorer', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
  'mt-bachelor': [
    { zoneName: 'Summit Express & Exposed Cone', elevationFt: 9065, lifts: 'Summit Express, Outback', holdThresholdMph: 38, elevationScale: 1.32 },
    { zoneName: 'Northwest & Cloudchaser', elevationFt: 7500, lifts: 'Northwest Express, Pine Marten, Skyliner', holdThresholdMph: 46, elevationScale: 1.02 },
    { zoneName: 'Lower Protected Base', elevationFt: 6000, lifts: 'Sunrise, Red Chair, Little Pine', holdThresholdMph: 56, elevationScale: 0.72 },
  ],
  whistler: [
    { zoneName: 'Alpine Peak & 7th Heaven', elevationFt: 7494, lifts: 'Peak Express, 7th Heaven, Harmony, Symphony', holdThresholdMph: 42, elevationScale: 1.26 },
    { zoneName: 'PEAK 2 PEAK Gondola', elevationFt: 6000, lifts: 'PEAK 2 PEAK Gondola, Whistler/Blackcomb Gondolas', holdThresholdMph: 45, elevationScale: 1.05 },
    { zoneName: 'Mid-to-Lower Protected Trees', elevationFt: 3800, lifts: 'Emerald 6, Garbanzo, Excelerator', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
  // NORTHEAST NAMED LIFT ZONES
  'jay-peak': [
    { zoneName: 'Jay Peak Aerial Tram & Summit', elevationFt: 3968, lifts: 'Aerial Tram, Flyer Express Quad', holdThresholdMph: 38, elevationScale: 1.3 },
    { zoneName: 'Bonnie & Jet Triple', elevationFt: 3000, lifts: 'Bonaventure Quad, Jet Triple', holdThresholdMph: 48, elevationScale: 1.02 },
    { zoneName: 'Stateside & Lower Glades', elevationFt: 2000, lifts: 'Metro Quad, Taxi Quad, Village Double', holdThresholdMph: 56, elevationScale: 0.72 },
  ],
  stowe: [
    { zoneName: 'Mt. Mansfield Summit & Gondola', elevationFt: 3719, lifts: 'FourRunner Quad, Over Easy & Mansfield Gondola', holdThresholdMph: 40, elevationScale: 1.26 },
    { zoneName: 'Sensation & Lookout', elevationFt: 2800, lifts: 'Sensation Quad, Lookout Double, Sunrise Six', holdThresholdMph: 48, elevationScale: 1.0 },
    { zoneName: 'Spruce Peak & Lower Protected', elevationFt: 1800, lifts: 'Sunny Spruce, Toll House, Mountain Triple', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
  killington: [
    { zoneName: 'Killington Peak & K-1 Gondola', elevationFt: 4241, lifts: 'K-1 Express Gondola, Canyon Quad', holdThresholdMph: 40, elevationScale: 1.26 },
    { zoneName: 'Superstar & Skye Peak', elevationFt: 3600, lifts: 'Superstar Express, Skye Peak Express, Bear Mtn', holdThresholdMph: 48, elevationScale: 1.04 },
    { zoneName: 'Snowdon & Ramshead Trees', elevationFt: 2400, lifts: 'Snowdon Six, Ramshead Express, Needle’s Eye', holdThresholdMph: 56, elevationScale: 0.76 },
  ],
  sugarloaf: [
    { zoneName: 'Timberline & Snowfields Crest', elevationFt: 4237, lifts: 'Timberline Quad, King Pine', holdThresholdMph: 36, elevationScale: 1.34 },
    { zoneName: 'SuperQuad & Skyline', elevationFt: 3100, lifts: 'SuperQuad, Skyline, Spillway', holdThresholdMph: 44, elevationScale: 1.06 },
    { zoneName: 'Whiffletree & West Mountain', elevationFt: 1800, lifts: 'Whiffletree, West Mountain, Snubber', holdThresholdMph: 56, elevationScale: 0.72 },
  ],
  sugarbush: [
    { zoneName: "Heaven's Gate & Castlerock", elevationFt: 4083, lifts: "Heaven's Gate Triple, Castlerock Double, Summit Quad", holdThresholdMph: 40, elevationScale: 1.26 },
    { zoneName: 'Super Bravo & North Lynx', elevationFt: 2900, lifts: 'Super Bravo Express, North Lynx, Slide Brook', holdThresholdMph: 48, elevationScale: 1.0 },
    { zoneName: 'Gate House & Mt. Ellen Base', elevationFt: 1800, lifts: 'Gate House, Valley House, Green Mountain Express', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
  'cannon-mountain': [
    { zoneName: 'Cannon Aerial Tram & Summit', elevationFt: 4080, lifts: 'Aerial Tramway, Cannonball Quad', holdThresholdMph: 38, elevationScale: 1.3 },
    { zoneName: 'Peabody & Mittersill', elevationFt: 3000, lifts: 'Peabody Express, Mittersill Double', holdThresholdMph: 48, elevationScale: 1.0 },
    { zoneName: 'Zoomer & Lower Front Five', elevationFt: 2100, lifts: 'Zoomer Triple, Eagle Cliff, Tuckerbrook', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
  'wildcat-mountain': [
    { zoneName: 'Wildcat Express (Mount Washington Notch)', elevationFt: 4062, lifts: 'Wildcat Express Quad', holdThresholdMph: 38, elevationScale: 1.32 },
    { zoneName: 'Tomcat & Mid-Mountain', elevationFt: 3000, lifts: 'Tomcat Triple, Bobcat Triple', holdThresholdMph: 50, elevationScale: 0.96 },
    { zoneName: 'Snowcat & Base', elevationFt: 2100, lifts: 'Snowcat Triple', holdThresholdMph: 58, elevationScale: 0.72 },
  ],
  whiteface: [
    { zoneName: 'Summit Quad & The Slides', elevationFt: 4650, lifts: 'Summit Quad, Cloudsplitter Gondola', holdThresholdMph: 38, elevationScale: 1.3 },
    { zoneName: 'Little Whiteface & Mid-Station', elevationFt: 3100, lifts: 'Freeway, Lookout Mountain Triple', holdThresholdMph: 48, elevationScale: 1.02 },
    { zoneName: 'Face Lift & Bear Den Base', elevationFt: 1600, lifts: 'Face Lift, Legacy, Bear', holdThresholdMph: 56, elevationScale: 0.72 },
  ],
  'sunday-river': [
    { zoneName: 'Jordan Bowl & Aurora Peak', elevationFt: 3140, lifts: 'Jordan 8, Aurora Peak, Oz', holdThresholdMph: 42, elevationScale: 1.22 },
    { zoneName: 'Barker & Locke Mountain', elevationFt: 2300, lifts: 'Barker 6, Locke Mountain, Spruce Peak', holdThresholdMph: 50, elevationScale: 1.0 },
    { zoneName: 'South Ridge & Chondola', elevationFt: 1200, lifts: 'Chondola, South Ridge, White Cap', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
  saddleback: [
    { zoneName: 'Kennebago & Upper Ridge', elevationFt: 4120, lifts: 'Kennebago Quad', holdThresholdMph: 38, elevationScale: 1.3 },
    { zoneName: 'Rangeley Detachable', elevationFt: 3100, lifts: 'Rangeley Detachable Quad', holdThresholdMph: 46, elevationScale: 1.02 },
    { zoneName: 'South Branch & Base', elevationFt: 2300, lifts: 'South Branch Quad, Sandy', holdThresholdMph: 56, elevationScale: 0.76 },
  ],
  // EUROPE NAMED LIFT ZONES
  chamonix: [
    { zoneName: 'Aiguille du Midi & Grands Montets', elevationFt: 10810, lifts: 'Aiguille du Midi Cable Car, Lognan / Bochard', holdThresholdMph: 38, elevationScale: 1.32 },
    { zoneName: 'Brévent – Flégère Ridge', elevationFt: 8200, lifts: 'Brévent Cable Car, Index, Flégère Gondola', holdThresholdMph: 44, elevationScale: 1.08 },
    { zoneName: 'Les Houches & Balme Trees', elevationFt: 5600, lifts: 'Prarion, Bellevue, Charamillon', holdThresholdMph: 55, elevationScale: 0.74 },
  ],
  zermatt: [
    { zoneName: 'Matterhorn Glacier Paradise', elevationFt: 12792, lifts: '3S Glacier Ride, Klein Matterhorn, Furggsattel', holdThresholdMph: 40, elevationScale: 1.3 },
    { zoneName: 'Gornergrat & Hohtälli / Rothorn', elevationFt: 10200, lifts: 'Gornergrat Railway, Hohtälli, Rothorn Cable Car', holdThresholdMph: 46, elevationScale: 1.08 },
    { zoneName: 'Sunnegga & Riffelberg Protected', elevationFt: 7500, lifts: 'Sunnegga Funicular, Findeln, Furi', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
  verbier: [
    { zoneName: 'Mont Fort & Jumbo Cable Car', elevationFt: 10925, lifts: 'Mont Fort, Jumbo, Gentianes', holdThresholdMph: 40, elevationScale: 1.28 },
    { zoneName: 'Attelas & Lac des Vaux', elevationFt: 8900, lifts: 'Funispace, Attelas, Chassoure', holdThresholdMph: 46, elevationScale: 1.06 },
    { zoneName: 'Médran & Savoleyres Trees', elevationFt: 6200, lifts: 'Médran Gondola, Savoleyres, Le Rouge', holdThresholdMph: 55, elevationScale: 0.74 },
  ],
  'val-thorens': [
    { zoneName: 'Cime Caron & Glacier', elevationFt: 10597, lifts: 'Cime Caron Cable Car, Funitel de Thorens', holdThresholdMph: 40, elevationScale: 1.26 },
    { zoneName: 'Funitel de Péclet & Boismint', elevationFt: 9200, lifts: 'Funitel de Péclet, Grand Fond, Boismint', holdThresholdMph: 48, elevationScale: 1.04 },
    { zoneName: 'Village & Plein Sud Lower', elevationFt: 7800, lifts: 'Cascades, Plein Sud, Pionniers', holdThresholdMph: 56, elevationScale: 0.78 },
  ],
  'val-disere': [
    { zoneName: 'Pissaillas Glacier & Solaise Crest', elevationFt: 11339, lifts: 'Cascade Express, Glacier, Olympique Cable Car', holdThresholdMph: 42, elevationScale: 1.26 },
    { zoneName: 'Bellevarde & Le Fornet', elevationFt: 8800, lifts: 'Borsat, Vallon de l’Iseran, Solaise Gondola', holdThresholdMph: 48, elevationScale: 1.04 },
    { zoneName: 'La Daille & Village Protected', elevationFt: 6500, lifts: 'Funival Funicular, Rogoney, Etroits', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
  'st-anton': [
    { zoneName: 'Valluga & Schindlergrat', elevationFt: 9222, lifts: 'Vallugabahn I & II, Schindlergratbahn', holdThresholdMph: 40, elevationScale: 1.28 },
    { zoneName: 'Galzig & Kapall', elevationFt: 7200, lifts: 'Galzigbahn, Kapallbahn, St. Christoph', holdThresholdMph: 48, elevationScale: 1.04 },
    { zoneName: 'Rendl & Nasserein Trees', elevationFt: 5400, lifts: 'Rendlbahn, Nassereinbahn, Gampen', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
  andermatt: [
    { zoneName: 'Gemsstock Peak & Bernhard Russi', elevationFt: 9715, lifts: 'Gemsstock Cable Car I & II, Gurschen', holdThresholdMph: 38, elevationScale: 1.3 },
    { zoneName: 'Gütsch & Schneehüenerstock', elevationFt: 8200, lifts: 'Gütsch-Express, Schneehüenerstock-Express', holdThresholdMph: 46, elevationScale: 1.06 },
    { zoneName: 'Oberalp & Sedrun Protected', elevationFt: 6000, lifts: 'Cuolm Val, Milez, Nätschen', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
  engelberg: [
    { zoneName: 'Titlis Rotair & Ice Flyer', elevationFt: 9908, lifts: 'Titlis Rotair, Ice Flyer, Stand', holdThresholdMph: 40, elevationScale: 1.28 },
    { zoneName: 'Jochpass & Laub', elevationFt: 7200, lifts: 'Jochpass, Engstlenalp, Titlis Xpress', holdThresholdMph: 48, elevationScale: 1.04 },
    { zoneName: 'Trübsee & Brunni Lower', elevationFt: 5200, lifts: 'Trübsee Hopper, Gerschnialp, Brunni', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
  ischgl: [
    { zoneName: 'Greitspitz & Palinkopf', elevationFt: 9423, lifts: 'Greitspitzbahn, Palinkopfbahn, Flimjoch', holdThresholdMph: 42, elevationScale: 1.24 },
    { zoneName: 'Idalp & Silvretta', elevationFt: 7600, lifts: 'Silvrettabahn, Fimbabahn, Pardatschgrat', holdThresholdMph: 48, elevationScale: 1.02 },
    { zoneName: 'Lower Valley & Samnaun', elevationFt: 5600, lifts: 'Twinliner, Vellil, Paznauner Thaya', holdThresholdMph: 56, elevationScale: 0.76 },
  ],
  solden: [
    { zoneName: 'Tiefenbach & Rettenbach Glaciers', elevationFt: 10958, lifts: 'Schwarze Schneid, Tiefenbachbahn, Gaislachkogl II', holdThresholdMph: 40, elevationScale: 1.28 },
    { zoneName: 'Giggijoch & Hainbachkar', elevationFt: 7800, lifts: 'Giggijochbahn, Silberbrünnl, Einzeiger', holdThresholdMph: 48, elevationScale: 1.04 },
    { zoneName: 'Innerwald & Valley Trees', elevationFt: 5400, lifts: 'Gaislachkogl I, Hochsölden, Zentrum', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
  cortina: [
    { zoneName: 'Ra Valles & Bus de Tofana', elevationFt: 9613, lifts: 'Freccia nel Cielo, Bus de Tofana, Forcella Staunies', holdThresholdMph: 42, elevationScale: 1.26 },
    { zoneName: 'Tofana – Pomedes & Faloria', elevationFt: 7200, lifts: 'Duca d’Aosta, Pomedes, Faloria Cable Car', holdThresholdMph: 48, elevationScale: 1.02 },
    { zoneName: 'Socrepes & Cinque Torri Trees', elevationFt: 5200, lifts: 'Socrepes, Cinque Torri, Cortina Skyline', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
  // JAPAN NAMED LIFT ZONES
  niseko: [
    { zoneName: 'Peak Gates & King #4 / Ace #4', elevationFt: 3937, lifts: 'King Hooded Quad #4, Ace Quad #4, Annupuri Jumbo #4', holdThresholdMph: 36, elevationScale: 1.3 },
    { zoneName: 'Hirafu, Hanazono & Village Gondolas', elevationFt: 2500, lifts: 'Ace Gondola, Hirafu Gondola, Hanazono Symphony', holdThresholdMph: 45, elevationScale: 1.04 },
    { zoneName: 'Lower Birch Trees & Base', elevationFt: 1200, lifts: 'Ace Family, Hanazono Hooded #1, Annupuri Dream #1', holdThresholdMph: 56, elevationScale: 0.72 },
  ],
  hakuba: [
    { zoneName: 'Happo-One Alpine & Grat Quad', elevationFt: 6007, lifts: 'Grat Quad, Kurobishi Quad, Alpen Quad', holdThresholdMph: 38, elevationScale: 1.28 },
    { zoneName: 'Adam Gondola & Usagidaira', elevationFt: 4500, lifts: 'Happo Gondola (Adam), Panorama Pair, Skyline', holdThresholdMph: 46, elevationScale: 1.04 },
    { zoneName: 'Sakka & Nakiyama Protected Base', elevationFt: 2800, lifts: 'Sakka Kitaone, Nakiyama, Kokusai', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
  rusutsu: [
    { zoneName: 'Mt. Isola & East Mt. Summit', elevationFt: 3261, lifts: 'Isola Gondola, Isola #1/#2, East Gondola #2', holdThresholdMph: 40, elevationScale: 1.24 },
    { zoneName: 'East Mt. Mid & Across', elevationFt: 2300, lifts: 'East Gondola #1, East Quad #1/#2', holdThresholdMph: 48, elevationScale: 1.0 },
    { zoneName: 'West Mt. Protected Trees', elevationFt: 1600, lifts: 'West #1/#2 Quads, Tiger Pair', holdThresholdMph: 56, elevationScale: 0.74 },
  ],
};

function getLiftZonesForResort(resort: Resort): LiftZoneSpec[] {
  const named = NAMED_LIFT_ZONES[resort.id];
  if (named) return named;

  return [
    {
      zoneName: 'Summit & Exposed Bowls',
      elevationFt: resort.summitElevationFt,
      lifts: 'Upper summit & ridge lifts',
      holdThresholdMph: 45,
      elevationScale: 1.22,
    },
    {
      zoneName: 'Mid-Mountain',
      elevationFt: resort.midElevationFt,
      lifts: 'Main mid-mountain chairs',
      holdThresholdMph: 50,
      elevationScale: 1.0,
    },
    {
      zoneName: 'Lower Protected / Base',
      elevationFt: resort.baseElevationFt,
      lifts: 'Base & sheltered tree chairs',
      holdThresholdMph: 58,
      elevationScale: 0.72,
    },
  ];
}

export function computeLiftWindHolds(params: {
  resort: Resort;
  hourly: HourlyForecastPoint[];
  nowIndex: number;
}): LiftZoneWindHold[] {
  const { resort, hourly, nowIndex } = params;
  const zones = getLiftZonesForResort(resort);
  const next24 = hourly.slice(nowIndex, nowIndex + 24);
  const cur = next24[0] ?? hourly[0];

  // Only the likely gust makes a hold likely. One windy model is enough for a warning.
  const classify = (likely: number, strongest: number, threshold: number): 'Low' | 'Elevated' | 'Likely Hold' => {
    if (likely >= threshold) return 'Likely Hold';
    if (strongest >= threshold * 0.78) return 'Elevated';
    return 'Low';
  };

  return zones.map((z) => {
    // The models give the same wind for every elevation of a resort, so only the zone scales it.
    const scale = z.elevationScale;
    const riskOf = (h: HourlyForecastPoint) =>
      classify(Math.round(h.windGustLikelyMph * scale), Math.round(h.windGustMph * scale), z.holdThresholdMph);
    const peak = (field: 'windGustLikelyMph' | 'windGustMph') =>
      Math.round(Math.max(...[cur, ...next24].map((h) => h[field] * scale)));
    const peakGust24hMph = peak('windGustLikelyMph');
    const strongestGust24hMph = peak('windGustMph');

    const currentRisk = riskOf(cur);
    const next24hRisk = classify(peakGust24hMph, strongestGust24hMph, z.holdThresholdMph);

    const gusty = next24.map((h) => riskOf(h) !== 'Low');
    const first = gusty.indexOf(true);
    const calmAgain = gusty.lastIndexOf(true) + 1;
    const clock = (index: number) => {
      const hr = Number(next24[index].time.slice(11, 13));
      return `${hr % 12 || 12} ${hr < 12 ? 'AM' : 'PM'}`;
    };
    let clearingWindow: string;
    if (first === -1) clearingWindow = 'Winds favorable all day';
    else if (calmAgain === next24.length) {
      clearingWindow =
        first <= 1 ? 'Elevated ridge gusts persist through next 24h' : `Gusts pick up around ${clock(first)}`;
    } else {
      clearingWindow = `Gusts ${first <= 1 ? '' : `pick up around ${clock(first)} and `}ease around ${clock(calmAgain)}`;
    }

    return {
      zoneName: z.zoneName,
      elevationFt: z.elevationFt,
      lifts: z.lifts,
      currentRisk,
      next24hRisk,
      peakGust24hMph,
      strongestGust24hMph,
      holdThresholdMph: z.holdThresholdMph,
      clearingWindow,
    };
  });
}

const afterRain = (hours: HourlyForecastPoint[]) =>
  hours.slice(hours.map((h) => h.rainIn >= 0.01).lastIndexOf(true) + 1);

function crustUnder(hoursAfterRain: HourlyForecastPoint[]): string {
  const newSnow = round1(hoursAfterRain.reduce((sum, h) => sum + h.snowIn, 0));
  return newSnow >= 1 ? `${newSnow}" of new snow on a refrozen crust` : 'a refrozen crust';
}

export function computeAspectGuidance(params: {
  resort: Resort;
  hourly: HourlyForecastPoint[];
  nowIndex: number;
}): AspectGuidance | null {
  const { resort, hourly, nowIndex } = params;
  const slice = hourly.slice(nowIndex, nowIndex + 36);
  const snowyHours = slice.filter((h) => h.snowIn >= 0.05);
  const target = (snowyHours.length > 0 ? snowyHours : slice.slice(0, 12)).filter((h) => h.windDirDeg !== null);
  if (target.length === 0) return null;

  // Average wind vector
  let sinSum = 0;
  let cosSum = 0;
  for (const h of target) {
    const rad = (h.windDirDeg! * Math.PI) / 180;
    sinSum += Math.sin(rad);
    cosSum += Math.cos(rad);
  }
  const avgDeg = ((Math.atan2(sinSum, cosSum) * 180) / Math.PI + 360) % 360;

  const prevailingWindDir = compassFromDeg(avgDeg);
  const loadedAspects = oppositeCompass(avgDeg);
  const scouredAspects = prevailingWindDir;

  // Shown under "Right now", so it is the level of this hour.
  const snowLevelNow = hourly[nowIndex].snowLevelFt;
  let snowLineStatus: AspectGuidance['snowLineStatus'] = 'All Mountain Snow';
  if (snowLevelNow > resort.summitElevationFt) {
    snowLineStatus = 'Too Warm to Snow';
  } else if (snowLevelNow > resort.midElevationFt + 300) {
    snowLineStatus = 'Summit Only / Base Rain';
  } else if (snowLevelNow > resort.baseElevationFt + 300) {
    snowLineStatus = 'Mid-to-Summit Snow';
  }

  const maxTemp = Math.max(...slice.map((h) => h.tempF));
  const minTemp = Math.min(...slice.map((h) => h.tempF));
  const rainIn = slice.reduce((sum, h) => sum + h.rainIn, 0);
  const newSnow = round1(slice.reduce((sum, h) => sum + h.snowIn, 0));
  const firstFreeze = slice.findIndex((h) => h.tempF <= 28);
  const thawsAgain = firstFreeze >= 0 && slice.slice(firstFreeze).some((h) => h.tempF >= 36);
  const dry = afterRain(slice);
  const coldest = Math.min(...dry.map((h) => h.tempF));

  const south = resort.lat < 0;
  let surfaceNote: string;
  if (rainIn >= 0.1) {
    surfaceNote = `${rainIn.toFixed(1)}" of rain is forecast at this elevation in the next 36 hours. Expect wet snow${
      dry.length > 0 && coldest <= 28 ? `, then ${crustUnder(dry)} once it cools to ${Math.round(coldest)}°F` : ''
    }.`;
  } else if (snowyHours.length >= 4 && Math.max(...snowyHours.map((h) => h.tempF)) <= 31) {
    surfaceNote = `Cold storm winds from the ${prevailingWindDir} will drift snow onto ${loadedAspects}-facing slopes. It is softest there, and avalanches are more likely.`;
  } else if (newSnow >= 2) {
    const warmest = Math.round(Math.max(...snowyHours.map((h) => h.tempF)));
    surfaceNote = `${newSnow}" of new snow is forecast at this elevation in the next 36 hours${
      warmest > 31 ? `. Some of it falls wet and heavy, at up to ${warmest}°F` : ''
    }.`;
  } else if (maxTemp >= 36 && minTemp <= 28 && !thawsAgain) {
    surfaceNote = `Cooling from ${Math.round(maxTemp)}°F to ${Math.round(minTemp)}°F, so wet snow freezes hard where no new snow covers it.`;
  } else if (maxTemp >= 36 && minTemp <= 28) {
    surfaceNote = `Diurnal freeze-thaw cycle (${Math.round(minTemp)}°–${Math.round(maxTemp)}°F): firm/crusty early on ${south ? 'N/NE' : 'S/SE'} slopes; follow the sun mid-morning or stay on ${south ? 'S' : 'N'}-facing chalk.`;
  } else if (maxTemp >= 35) {
    surfaceNote = `Mild temps near ${Math.round(maxTemp)}°F — higher ${south ? 'S/SE' : 'N/NE'} aspects preserve the driest snow.`;
  } else {
    surfaceNote = `Temperatures stay below ${Math.ceil(maxTemp + 0.01)}°F, so surfaces should change little. This says nothing about avalanche danger.`;
  }

  return {
    prevailingWindDir,
    loadedAspects,
    scouredAspects,
    surfaceNote,
    snowLineStatus,
  };
}

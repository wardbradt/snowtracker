import type {
  AspectGuidance,
  AvalancheForecasterBrief,
  FirstChairBrief,
  HourlyForecastPoint,
  LiftZoneWindHold,
  NwsAlert,
  Resort,
  RoadAccessStatus,
  RoadCheckpoint,
  SnotelData,
} from '../../shared/types.ts';
import { cache } from './cache.ts';
import { round1 } from './snowEngine.ts';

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
}): FirstChairBrief {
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
  const isToday = fc.time.slice(0, 10) === current.time.slice(0, 10);

  // Overnight window: 4 PM (16:00) prior to firstChairIdx through 8 AM (08:00)
  const start4pmIdx = Math.max(0, firstChairIdx - 17);
  const end8amIdx = Math.max(start4pmIdx, firstChairIdx - 1);
  let overnightSnow = 0;
  for (let i = start4pmIdx; i <= end8amIdx; i++) {
    overnightSnow += hourly[i]?.snowIn ?? 0;
  }
  overnightSnow = round1(overnightSnow);

  let visibilityLabel: FirstChairBrief['visibilityLabel'] = 'Partly Cloudy';
  if (fc.snowIn >= 0.2 || fc.weatherCode >= 71) visibilityLabel = 'Storm / Low Vis';
  else if (fc.cloudCoverPct >= 80) visibilityLabel = 'Flat Light / Overcast';
  else if (fc.cloudCoverPct <= 30) visibilityLabel = 'Bluebird / Clear';

  let verdict: FirstChairBrief['verdict'] = 'Cruiser / Groomer Day';
  let verdictColor = '#60a5fa';
  let summary = '';

  if (fc.snowLevelFt > resort.midElevationFt + 400 && fc.rainIn > 0.02) {
    verdict = 'Warm / Watch Snow Line';
    verdictColor = '#f97316';
    summary = `Snow line near ${fc.snowLevelFt.toLocaleString()} ft — stay high above mid-mountain for best snow.`;
  } else if (overnightSnow >= 6 && fc.windGustMph < 45) {
    verdict = 'Powder Alert — Early Alarm';
    verdictColor = '#22d3ee';
    summary = `${overnightSnow}" overnight refill expected by 8 AM with ${Math.round(fc.tempF)}°F temps at first chair.`;
  } else if (fc.windGustMph >= 45 || (overnightSnow >= 4 && fc.windGustMph >= 38)) {
    verdict = 'Storm Skiing / Wind Watch';
    verdictColor = '#eab308';
    summary = `Gusty morning (${Math.round(fc.windGustMph)} mph gusts) with ${overnightSnow}" overnight — expect upper lift delays and stick to tree runs.`;
  } else if (overnightSnow >= 2) {
    verdict = 'Great Refill Day';
    verdictColor = '#38bdf8';
    summary = `Fresh ${overnightSnow}" soft surface overnight; ${visibilityLabel.toLowerCase()} with ${Math.round(fc.tempF)}°F at 9 AM.`;
  } else {
    summary = `Dry overnight (${overnightSnow}"), ${visibilityLabel.toLowerCase()}, ${Math.round(fc.tempF)}°F and ${Math.round(fc.windMph)} mph winds at first chair.`;
  }

  return {
    targetLabel: isToday ? 'Today · 9:00 AM' : 'Tomorrow · 9:00 AM',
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
  queriedElevationFt: number;
}): LiftZoneWindHold[] {
  const { resort, hourly, nowIndex, queriedElevationFt } = params;
  const zones = getLiftZonesForResort(resort);
  const next24 = hourly.slice(nowIndex, nowIndex + 24);
  const next12 = hourly.slice(nowIndex, nowIndex + 12);
  const cur = next24[0] ?? hourly[0];

  // Normalize multiplier if user already queried summit or base
  const midRatio = resort.midElevationFt / Math.max(1000, queriedElevationFt);
  const baseFactor = Math.max(0.82, Math.min(1.18, midRatio));

  const classify = (gust: number, threshold: number): 'Low' | 'Elevated' | 'Likely Hold' => {
    if (gust >= threshold) return 'Likely Hold';
    if (gust >= threshold * 0.78) return 'Elevated';
    return 'Low';
  };

  return zones.map((z) => {
    const scale = z.elevationScale * baseFactor;
    const curGust = Math.round(cur.windGustMph * scale);
    const max12 = Math.round(
      Math.max(...next12.map((h) => h.windGustMph * scale), curGust)
    );
    const max24 = Math.round(
      Math.max(...next24.map((h) => h.windGustMph * scale), curGust)
    );

    const currentRisk = classify(curGust, z.holdThresholdMph);
    const next12hRisk = classify(max12, z.holdThresholdMph);

    let clearingWindow = 'Winds favorable all day';
    if (next12hRisk !== 'Low') {
      const clearPt = next24.find(
        (h, idx) => idx > 1 && h.windGustMph * scale < z.holdThresholdMph * 0.75
      );
      if (clearPt) {
        const hr = Number(clearPt.time.slice(11, 13));
        const label = hr === 0 ? '12 AM' : hr === 12 ? '12 PM' : hr > 12 ? `${hr - 12} PM` : `${hr} AM`;
        clearingWindow = `Gusts ease below threshold around ${label}`;
      } else {
        clearingWindow = 'Elevated ridge gusts persist through next 24h';
      }
    }

    return {
      zoneName: z.zoneName,
      elevationFt: z.elevationFt,
      lifts: z.lifts,
      currentRisk,
      next12hRisk,
      peakGust24hMph: max24,
      holdThresholdMph: z.holdThresholdMph,
      clearingWindow,
    };
  });
}

export function computeAspectGuidance(params: {
  resort: Resort;
  hourly: HourlyForecastPoint[];
  nowIndex: number;
}): AspectGuidance {
  const { resort, hourly, nowIndex } = params;
  const slice = hourly.slice(nowIndex, nowIndex + 36);
  const snowyHours = slice.filter((h) => h.snowIn >= 0.05);
  const target = snowyHours.length > 0 ? snowyHours : slice.slice(0, 12);

  // Average wind vector
  let sinSum = 0;
  let cosSum = 0;
  let maxTemp = -99;
  let minTemp = 99;
  let avgSnowLvl = 0;
  for (const h of target) {
    const rad = (h.windDirDeg * Math.PI) / 180;
    sinSum += Math.sin(rad);
    cosSum += Math.cos(rad);
    if (h.tempF > maxTemp) maxTemp = h.tempF;
    if (h.tempF < minTemp) minTemp = h.tempF;
    avgSnowLvl += h.snowLevelFt;
  }
  const avgDeg = ((Math.atan2(sinSum, cosSum) * 180) / Math.PI + 360) % 360;
  avgSnowLvl = Math.round(avgSnowLvl / Math.max(1, target.length));

  const prevailingWindDir = compassFromDeg(avgDeg);
  const loadedAspects = oppositeCompass(avgDeg);
  const scouredAspects = prevailingWindDir;

  let snowLineStatus: AspectGuidance['snowLineStatus'] = 'All Mountain Snow';
  if (avgSnowLvl > resort.midElevationFt + 300) {
    snowLineStatus = 'Summit Only / Base Rain';
  } else if (avgSnowLvl > resort.baseElevationFt + 300) {
    snowLineStatus = 'Mid-to-Summit Snow';
  }

  let surfaceNote: string;
  if (snowyHours.length >= 4 && maxTemp <= 31) {
    surfaceNote = `Cold storm winds from the ${prevailingWindDir} will fill in leeward ${loadedAspects}-facing bowls & chutes with soft drifts.`;
  } else if (maxTemp >= 36 && minTemp <= 28) {
    surfaceNote = `Diurnal freeze-thaw cycle (${Math.round(minTemp)}°–${Math.round(maxTemp)}°F): firm/crusty early on S/SE slopes; follow the sun mid-morning or stay on N-facing chalk.`;
  } else if (maxTemp >= 35) {
    surfaceNote = `Mild temps near ${Math.round(maxTemp)}°F — higher N/NE aspects preserve the driest snow.`;
  } else {
    surfaceNote = `Cold winter snowpack holds well across all aspects; sheltered ${loadedAspects} trees stay softest.`;
  }

  return {
    prevailingWindDir,
    loadedAspects,
    scouredAspects,
    surfaceNote,
    snowLineStatus,
  };
}

interface CaltransCcEntry {
  cc?: {
    recordTimestamp?: { recordDate?: string; recordTime?: string };
    location?: {
      route?: string;
      locationName?: string;
      direction?: string;
    };
    statusData?: {
      status?: string;
      statusDescription?: string;
    };
  };
}

async function fetchCaltransTahoeRoadStatus(
  hourly: HourlyForecastPoint[],
  nowIndex: number
): Promise<RoadAccessStatus> {
  const keyCheckpoints = await cache.getOrSet(
    'road:caltrans-d3-tahoe',
    5 * 60 * 1000,
    async (): Promise<{ checkpoints: RoadCheckpoint[]; updatedAt: string }> => {
      try {
        const res = await fetch('https://cwwp2.dot.ca.gov/data/d3/cc/ccStatusD03.json', {
          headers: { 'User-Agent': 'SnowTracker/1.0' },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return { checkpoints: [], updatedAt: new Date().toISOString() };
        const json = (await res.json()) as { data?: CaltransCcEntry[] };
        const entries = json.data ?? [];

        const interestingNames = [
          { route: 'SR-89', match: /Olympic Valley/i, label: 'SR-89 · Olympic Valley (Palisades)' },
          { route: 'SR-89', match: /Tahoe City/i, label: 'SR-89 · Tahoe City' },
          { route: 'I-80', match: /DLI|Donner Lake/i, label: 'I-80 · Donner Lake Interchange' },
          { route: 'I-80', match: /Kingvale/i, label: 'I-80 · Kingvale (Donner Summit W)' },
          { route: 'I-80', match: /Truckee/i, label: 'I-80 · Truckee' },
        ];

        const checkpoints: RoadCheckpoint[] = [];
        let latestTs = new Date().toISOString();

        for (const target of interestingNames) {
          const found = entries.find(
            (e) =>
              e.cc?.location?.route === target.route &&
              target.match.test(e.cc?.location?.locationName ?? '')
          );
          if (found?.cc) {
            const st = found.cc.statusData?.status ?? 'R-0';
            const desc = found.cc.statusData?.statusDescription ?? 'No chain controls';
            const severity: RoadCheckpoint['severity'] =
              st === 'R-0' ? 'clear' : st === 'R-1' ? 'caution' : 'restricted';
            if (found.cc.recordTimestamp?.recordDate && found.cc.recordTimestamp?.recordTime) {
              latestTs = `${found.cc.recordTimestamp.recordDate} ${found.cc.recordTimestamp.recordTime} PT`;
            }
            checkpoints.push({
              route: target.route,
              location: target.label,
              direction: found.cc.location?.direction,
              status: st,
              description: desc,
              severity,
            });
          }
        }
        return { checkpoints, updatedAt: latestTs };
      } catch {
        return { checkpoints: [], updatedAt: new Date().toISOString() };
      }
    }
  );

  const next12 = hourly.slice(nowIndex, nowIndex + 12);
  const peakSnowRate = Math.max(...next12.map((h) => h.snowIn), 0);
  const hasRestricted = keyCheckpoints.checkpoints.some((c) => c.severity === 'restricted');
  const hasCaution = keyCheckpoints.checkpoints.some((c) => c.severity === 'caution');

  let overallStatus: RoadAccessStatus['overallStatus'] = 'Clear / Normal';
  let severity: RoadAccessStatus['severity'] = 'clear';
  let summary = 'Live Caltrans sensors show R-0 (no active chain controls) on I-80 Donner Pass and SR-89 Olympic Valley.';

  if (hasRestricted) {
    overallStatus = 'High Closure / Delay Risk';
    severity = 'restricted';
    summary = 'Active R-2/R-3 chain controls or hold reported by Caltrans on I-80 / SR-89. Carry chains & expect Donner Pass delays.';
  } else if (hasCaution || peakSnowRate >= 0.8) {
    overallStatus = 'Traction / Chain Controls';
    severity = 'caution';
    summary = hasCaution
      ? 'Caltrans R-1 chain requirements active on Tahoe approaches.'
      : `Currently R-0, but forecast snowfall rates up to ${peakSnowRate.toFixed(1)}"/hr over the next 12h make I-80 Donner Pass chain controls likely.`;
  }

  return {
    corridorName: 'I-80 Donner Pass & CA-89 Olympic Valley',
    overallStatus,
    severity,
    summary,
    checkpoints: keyCheckpoints.checkpoints,
    officialLinks: [
      { label: 'Caltrans QuickMap Live Cams', url: 'https://quickmap.dot.ca.gov/' },
      { label: 'Palisades Mountain Cams', url: 'https://www.palisadestahoe.com/mountain-information/webcams' },
      { label: 'CHP Truckee Traffic', url: 'https://cad.chp.ca.gov/' },
    ],
    sourceLabel: 'Live Caltrans District 3 Chain Control Feed',
    updatedAt: keyCheckpoints.updatedAt,
  };
}

function buildLittleCottonwoodRoadStatus(params: {
  hourly: HourlyForecastPoint[];
  nowIndex: number;
  alerts: NwsAlert[];
  avyBrief: AvalancheForecasterBrief | null;
}): RoadAccessStatus {
  const { hourly, nowIndex, alerts, avyBrief } = params;
  const next12 = hourly.slice(nowIndex, nowIndex + 12);
  const snow12h = round1(next12.reduce((a, h) => a + h.snowIn, 0));
  const peakRate = Math.max(...next12.map((h) => h.snowIn), 0);
  const peakGust = Math.max(...next12.map((h) => h.windGustMph), 0);
  const hasWinterWarning = alerts.some((a) => /winter storm|blizzard|avalanche/i.test(a.event));
  const highAvy = (avyBrief?.dangerLevel ?? 0) >= 3;

  let overallStatus: RoadAccessStatus['overallStatus'] = 'Clear / Normal';
  let severity: RoadAccessStatus['severity'] = 'clear';
  let summary = 'Low storm intensity in Little Cottonwood Canyon — normal SR-210 travel expected (always verify UDOT traction law before departing).';

  if (peakRate >= 1.2 || snow12h >= 8 || (hasWinterWarning && highAvy)) {
    overallStatus = 'High Closure / Delay Risk';
    severity = 'restricted';
    summary = `Heavy canyon snow rates (up to ${peakRate.toFixed(1)}"/hr, ${snow12h}" / 12h) + ${
      highAvy ? 'elevated UAC avy danger' : 'winter storm conditions'
    }. High risk of UDOT traction law, avalanche mitigation closure, or Interlodge.`;
  } else if (peakRate >= 0.35 || snow12h >= 2.5 || alerts.length > 0) {
    overallStatus = 'Traction / Chain Controls';
    severity = 'caution';
    summary = `Snow accumulating in LCC (${snow12h}" next 12h). Expect UDOT Traction Law (4WD/AWD w/ M+S or 3PMSF tires) and red-snake canyon delays.`;
  }

  const checkpoints: RoadCheckpoint[] = [
    {
      route: 'SR-210',
      location: 'Little Cottonwood Canyon Mouth → Snowbird',
      status: severity === 'clear' ? 'Standard' : severity === 'caution' ? 'Traction Risk' : 'Closure Risk',
      description: `Next 12h forecast: ${snow12h}" snow (peak ${peakRate.toFixed(1)}"/hr), ridge gusts ${Math.round(peakGust)} mph.`,
      severity,
    },
    {
      route: 'UAC',
      location: 'Canyon Slide Path Hazard (Salt Lake Zone)',
      status: avyBrief ? avyBrief.danger.toUpperCase() : 'Check UAC',
      description: avyBrief?.bottomLine?.slice(0, 140) || 'Check UDOT Cottonwood Canyons for live avalanche mitigation updates.',
      severity: (avyBrief?.dangerLevel ?? 0) >= 3 ? 'restricted' : (avyBrief?.dangerLevel ?? 0) === 2 ? 'caution' : 'clear',
    },
  ];

  return {
    corridorName: 'SR-210 Little Cottonwood Canyon (LCC)',
    overallStatus,
    severity,
    summary,
    checkpoints,
    officialLinks: [
      { label: 'UDOT Cottonwood Canyons Live', url: 'https://cottonwoodcanyons.udot.utah.gov/' },
      { label: 'UDOT SR-210 Cameras', url: 'https://www.udottraffic.utah.gov/' },
      { label: 'Snowbird Live Cams', url: 'https://www.snowbird.com/the-mountain/mountain-report/webcams/' },
    ],
    sourceLabel: 'APEX Canyon Risk Model (NWS + UAC + Snow Rate)',
    updatedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  };
}

export async function fetchRoadAccessForResort(params: {
  resort: Resort;
  hourly: HourlyForecastPoint[];
  nowIndex: number;
  alerts: NwsAlert[];
  avyBrief: AvalancheForecasterBrief | null;
}): Promise<RoadAccessStatus | null> {
  const { resort, hourly, nowIndex, alerts, avyBrief } = params;
  if (resort.region === 'tahoe-sierra') {
    return fetchCaltransTahoeRoadStatus(hourly, nowIndex);
  }
  if (resort.id === 'snowbird' || resort.id === 'alta') {
    return buildLittleCottonwoodRoadStatus({ hourly, nowIndex, alerts, avyBrief });
  }
  return null;
}

export interface GeoPoint {
  lat: number;
  lon: number;
  label: string;
}

const CACHE_KEY = 'kinfold-geocode-cache-v1';

// Built-in offline gazetteer for instant rendering of common cities, regions, US states, and countries
const BUILTIN_PLACES: Record<string, [number, number]> = {
  // North America
  'united states': [39.8, -98.6],
  usa: [39.8, -98.6],
  canada: [56.1, -106.3],
  mexico: [23.6, -102.5],
  'new york': [40.71, -74.01],
  'new york city': [40.71, -74.01],
  nyc: [40.71, -74.01],
  brooklyn: [40.68, -73.94],
  boston: [42.36, -71.06],
  philadelphia: [39.95, -75.17],
  baltimore: [39.29, -76.61],
  washington: [38.91, -77.04],
  chicago: [41.88, -87.63],
  detroit: [42.33, -83.05],
  cleveland: [41.5, -81.69],
  pittsburgh: [40.44, -79.99],
  atlanta: [33.75, -84.39],
  charleston: [32.78, -79.93],
  savannah: [32.08, -81.09],
  miami: [25.76, -80.19],
  'new orleans': [29.95, -90.07],
  memphis: [35.15, -90.05],
  nashville: [36.16, -86.78],
  stlouis: [38.63, -90.2],
  'st louis': [38.63, -90.2],
  'saint louis': [38.63, -90.2],
  'kansas city': [39.1, -94.58],
  dallas: [32.78, -96.8],
  houston: [29.76, -95.37],
  austin: [30.27, -97.74],
  denver: [39.74, -104.99],
  'salt lake city': [40.76, -111.89],
  phoenix: [33.45, -112.07],
  'los angeles': [34.05, -118.24],
  'san francisco': [37.77, -122.42],
  'san diego': [32.72, -117.16],
  seattle: [47.61, -122.33],
  portland: [45.52, -122.68],
  maine: [45.25, -69.45],
  massachusetts: [42.4, -71.38],
  vermont: [44.56, -72.58],
  'new hampshire': [43.19, -71.57],
  connecticut: [41.6, -73.09],
  'rhode island': [41.58, -71.48],
  pennsylvania: [41.2, -77.19],
  'new jersey': [40.06, -74.41],
  virginia: [37.43, -78.66],
  maryland: [39.05, -76.64],
  'north carolina': [35.76, -79.02],
  'south carolina': [33.84, -81.16],
  georgia: [32.16, -82.9],
  florida: [27.66, -81.52],
  alabama: [32.32, -86.9],
  mississippi: [32.35, -89.4],
  louisiana: [30.98, -91.96],
  tennessee: [35.52, -86.58],
  kentucky: [37.84, -84.27],
  ohio: [40.42, -82.91],
  michigan: [44.31, -85.6],
  indiana: [40.27, -86.13],
  illinois: [40.63, -89.4],
  wisconsin: [43.78, -88.79],
  minnesota: [46.73, -94.69],
  iowa: [41.88, -93.1],
  missouri: [37.96, -91.83],
  arkansas: [35.2, -91.83],
  texas: [31.97, -99.9],
  oklahoma: [35.47, -97.52],
  kansas: [39.01, -98.48],
  nebraska: [41.49, -99.9],
  colorado: [39.55, -105.78],
  utah: [39.32, -111.09],
  arizona: [34.05, -111.09],
  california: [36.78, -119.42],
  oregon: [43.8, -120.55],
  montana: [46.88, -110.36],
  idaho: [44.07, -114.74],
  alaska: [64.2, -149.49],
  hawaii: [19.9, -155.58],
  toronto: [43.65, -79.38],
  montreal: [45.5, -73.57],
  vancouver: [49.28, -123.12],
  halifax: [44.65, -63.57],
  quebec: [46.81, -71.21],
  'nova scotia': [44.68, -63.74],
  ontario: [51.25, -85.32],
  // British Isles & Europe
  england: [52.35, -1.17],
  'united kingdom': [54.0, -2.5],
  uk: [54.0, -2.5],
  britain: [54.0, -2.5],
  london: [51.51, -0.13],
  manchester: [53.48, -2.24],
  liverpool: [53.41, -2.99],
  birmingham: [52.49, -1.9],
  bristol: [51.45, -2.59],
  york: [53.96, -1.08],
  yorkshire: [53.96, -1.3],
  cornwall: [50.27, -5.05],
  devon: [50.72, -3.53],
  scotland: [56.49, -4.2],
  edinburgh: [55.95, -3.19],
  glasgow: [55.86, -4.25],
  aberdeen: [57.15, -2.09],
  wales: [52.13, -3.78],
  cardiff: [51.48, -3.18],
  ireland: [53.41, -8.24],
  dublin: [53.35, -6.26],
  cork: [51.9, -8.47],
  belfast: [54.6, -5.93],
  galway: [53.27, -9.05],
  france: [46.23, 2.21],
  paris: [48.86, 2.35],
  lyon: [45.76, 4.84],
  marseille: [43.3, 5.37],
  normandy: [49.18, -0.37],
  brittany: [48.2, -2.93],
  germany: [51.17, 10.45],
  berlin: [52.52, 13.4],
  munich: [48.14, 11.58],
  hamburg: [53.55, 9.99],
  frankfurt: [50.11, 8.68],
  cologne: [50.94, 6.96],
  bavaria: [48.79, 11.5],
  prussia: [52.52, 13.4],
  austria: [47.52, 14.55],
  vienna: [48.21, 16.37],
  switzerland: [46.82, 8.23],
  zurich: [47.38, 8.54],
  geneva: [46.2, 6.14],
  italy: [41.87, 12.57],
  rome: [41.9, 12.5],
  naples: [40.85, 14.27],
  milan: [45.46, 9.19],
  florence: [43.77, 11.25],
  venice: [45.44, 12.32],
  sicily: [37.6, 14.02],
  palermo: [38.12, 13.36],
  spain: [40.46, -3.75],
  madrid: [40.42, -3.7],
  barcelona: [41.39, 2.17],
  portugal: [39.4, -8.22],
  lisbon: [38.72, -9.14],
  netherlands: [52.13, 5.29],
  holland: [52.13, 5.29],
  amsterdam: [52.37, 4.9],
  belgium: [50.5, 4.47],
  brussels: [50.85, 4.35],
  denmark: [56.26, 9.5],
  copenhagen: [55.68, 12.57],
  norway: [60.47, 8.47],
  oslo: [59.91, 10.75],
  bergen: [60.39, 5.32],
  sweden: [60.13, 18.64],
  stockholm: [59.33, 18.07],
  gothenburg: [57.71, 11.97],
  finland: [61.92, 25.75],
  helsinki: [60.17, 24.94],
  poland: [51.92, 19.15],
  warsaw: [52.23, 21.01],
  krakow: [50.06, 19.94],
  gdansk: [54.35, 18.65],
  czech: [49.82, 15.47],
  bohemia: [49.82, 15.47],
  prague: [50.08, 14.44],
  hungary: [47.16, 19.5],
  budapest: [47.5, 19.04],
  ukraine: [48.38, 31.17],
  kyiv: [50.45, 30.52],
  russia: [55.75, 37.62],
  moscow: [55.75, 37.62],
  greece: [39.07, 21.82],
  athens: [37.98, 23.73],
  // Rest of World
  israel: [31.05, 34.85],
  turkey: [38.96, 35.24],
  egypt: [26.82, 30.8],
  nigeria: [9.08, 8.68],
  ghana: [7.95, -1.02],
  kenya: [-0.02, 37.91],
  'south africa': [-30.56, 22.94],
  india: [20.59, 78.96],
  china: [35.86, 104.2],
  japan: [36.2, 138.25],
  tokyo: [35.68, 139.65],
  korea: [35.91, 127.77],
  seoul: [37.57, 126.98],
  philippines: [12.88, 121.77],
  australia: [-25.27, 133.78],
  sydney: [-33.87, 151.21],
  melbourne: [-37.81, 144.96],
  'new zealand': [-40.9, 174.89],
  brazil: [-14.24, -51.93],
  argentina: [-38.42, -63.62],
  cuba: [21.52, -77.78],
  jamaica: [18.11, -77.3],
  'puerto rico': [18.22, -66.59],
  barbados: [13.19, -59.54],
};

function normalizePlace(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9,\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function loadCache(): Record<string, GeoPoint | null> {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveCache(cache: Record<string, GeoPoint | null>): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore quota errors
  }
}

export function resolveBuiltinPlace(rawPlace: string): GeoPoint | null {
  const cleaned = normalizePlace(rawPlace);
  if (!cleaned) return null;

  if (BUILTIN_PLACES[cleaned]) {
    const [lat, lon] = BUILTIN_PLACES[cleaned];
    return { lat, lon, label: rawPlace.trim() };
  }

  // Try comma-separated segments from most specific (city) to least specific (country)
  const parts = cleaned
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  for (const part of parts) {
    if (BUILTIN_PLACES[part]) {
      const [lat, lon] = BUILTIN_PLACES[part];
      return { lat, lon, label: rawPlace.trim() };
    }
  }

  // Substring match for longer keys (e.g., "County Cork, Munster" -> "cork")
  const keys = Object.keys(BUILTIN_PLACES).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    if (key.length < 4) continue;
    const regex = new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (regex.test(cleaned)) {
      const [lat, lon] = BUILTIN_PLACES[key];
      return { lat, lon, label: rawPlace.trim() };
    }
  }

  return null;
}

/**
 * Resolves a list of place strings using built-in gazetteer first,
 * falling back to cached OpenStreetMap Nominatim lookups for unknown towns.
 */
export async function geocodePlaces(
  places: string[]
): Promise<Map<string, GeoPoint>> {
  const unique = Array.from(new Set(places.map((p) => p.trim()).filter(Boolean)));
  const cache = loadCache();
  const result = new Map<string, GeoPoint>();
  const toFetch: string[] = [];

  for (const place of unique) {
    const key = normalizePlace(place);
    if (!key) continue;

    if (cache[key]) {
      result.set(place, cache[key]!);
      continue;
    }

    const builtin = resolveBuiltinPlace(place);
    if (builtin) {
      result.set(place, builtin);
      cache[key] = builtin;
      continue;
    }

    if (cache[key] === undefined) {
      toFetch.push(place);
    }
  }

  // Limit remote lookups per load so map stays fast and polite to Nominatim
  const batch = toFetch.slice(0, 8);
  for (const place of batch) {
    const key = normalizePlace(place);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(
          place
        )}`,
        {
          headers: { Accept: 'application/json' },
        }
      );
      if (res.ok) {
        const data = (await res.json()) as Array<{ lat: string; lon: string }>;
        if (Array.isArray(data) && data[0]) {
          const pt: GeoPoint = {
            lat: parseFloat(data[0].lat),
            lon: parseFloat(data[0].lon),
            label: place,
          };
          result.set(place, pt);
          cache[key] = pt;
          continue;
        }
      }
      cache[key] = null;
    } catch {
      // Network error; leave uncached so a retry can succeed later
    }
  }

  saveCache(cache);
  return result;
}

// Worldwide International Genealogy Taxonomy, Multilingual Name Preservation,
// Multi-Calendar Normalization & Historical Boundary Cross-Referencing

export type WorldRegionId =
  | 'us_territories'
  | 'canada'
  | 'uk_ireland'
  | 'europe'
  | 'africa'
  | 'caribbean'
  | 'central_south_america'
  | 'asia'
  | 'middle_east'
  | 'australia_new_zealand';

export type InstitutionType =
  | 'government_archive'
  | 'public_library'
  | 'national_archive'
  | 'historical_society'
  | 'open_collection';

export type CalendarSystem =
  | 'gregorian'
  | 'julian_os'
  | 'french_republican'
  | 'hebrew'
  | 'islamic_hijri'
  | 'japanese_era'
  | 'lunar_other';

export interface WorldRegionDefinition {
  id: WorldRegionId;
  label: string;
  shortLabel: string;
  description: string;
  countries: string[];
  historicalTerritories: string[];
  languages: string[];
  calendars: CalendarSystem[];
}

export const WORLD_REGIONS: WorldRegionDefinition[] = [
  {
    id: 'us_territories',
    label: 'United States and territories',
    shortLabel: 'United States',
    description: 'Federal states, District of Columbia, colonial charters, Puerto Rico, U.S. Virgin Islands, Guam, American Samoa, and territorial archives.',
    countries: ['United States', 'Puerto Rico', 'U.S. Virgin Islands', 'Guam', 'American Samoa', 'Northern Mariana Islands'],
    historicalTerritories: ['Thirteen Colonies', 'Northwest Territory', 'Louisiana Purchase', 'Indian Territory', 'Hawaii Territory', 'Dakota Territory'],
    languages: ['English', 'Spanish', 'French', 'German', 'Hawaiian'],
    calendars: ['gregorian', 'julian_os'],
  },
  {
    id: 'canada',
    label: 'Canada',
    shortLabel: 'Canada',
    description: 'All Canadian provinces and territories plus pre-Confederation colonies, Acadian parishes, and Hudson’s Bay Company jurisdictions.',
    countries: ['Canada'],
    historicalTerritories: ['Upper Canada', 'Lower Canada', 'New France', 'Acadia', 'Dominion of Newfoundland', "Rupert's Land", 'Province of Canada'],
    languages: ['English', 'French', 'Scottish Gaelic', 'Latin'],
    calendars: ['gregorian', 'julian_os'],
  },
  {
    id: 'uk_ireland',
    label: 'United Kingdom and Ireland',
    shortLabel: 'UK & Ireland',
    description: 'England, Scotland, Wales, Northern Ireland, Republic of Ireland, Channel Islands, and the Isle of Man, including pre-1752 Old Style registers.',
    countries: ['United Kingdom', 'England', 'Scotland', 'Wales', 'Northern Ireland', 'Ireland', 'Channel Islands', 'Isle of Man'],
    historicalTerritories: ['Kingdom of England', 'Kingdom of Scotland', 'Kingdom of Ireland', 'Irish Free State', 'Great Britain'],
    languages: ['English', 'Irish', 'Scottish Gaelic', 'Welsh', 'Latin', 'Scots'],
    calendars: ['gregorian', 'julian_os'],
  },
  {
    id: 'europe',
    label: 'Europe',
    shortLabel: 'Europe',
    description: 'Continental European civil registries, church metrical books, and historical empires across shifting 18th–20th century borders.',
    countries: [
      'Germany', 'France', 'Italy', 'Spain', 'Portugal', 'Poland', 'Netherlands', 'Belgium',
      'Switzerland', 'Sweden', 'Norway', 'Denmark', 'Finland', 'Austria', 'Czech Republic',
      'Slovakia', 'Hungary', 'Ukraine', 'Russia', 'Greece', 'Romania', 'Lithuania', 'Latvia', 'Estonia', 'Croatia',
    ],
    historicalTerritories: [
      'Prussia', 'Kingdom of Prussia', 'Austria-Hungary', 'Galicia', 'Russian Empire', 'Congress Poland',
      'Bavaria', 'Württemberg', 'Alsace-Lorraine', 'Bohemia', 'Moravia', 'Pomerania', 'Silesia',
      'Yugoslavia', 'Czechoslovakia', 'Ottoman Balkans',
    ],
    languages: ['German', 'French', 'Italian', 'Spanish', 'Portuguese', 'Polish', 'Dutch', 'Swedish', 'Norwegian', 'Danish', 'Russian', 'Ukrainian', 'Czech', 'Hungarian', 'Greek', 'Latin'],
    calendars: ['gregorian', 'julian_os', 'french_republican'],
  },
  {
    id: 'africa',
    label: 'Africa',
    shortLabel: 'Africa',
    description: 'African national archives, colonial civil registers, probate estates, oral and mission collections across North, West, East, and Southern Africa.',
    countries: [
      'South Africa', 'Nigeria', 'Ghana', 'Kenya', 'Egypt', 'Ethiopia', 'Morocco', 'Algeria',
      'Tunisia', 'Senegal', 'Sierra Leone', 'Liberia', 'Tanzania', 'Zimbabwe', 'Namibia', 'Mauritius',
    ],
    historicalTerritories: ['Cape Colony', 'Natal Colony', 'Transvaal', 'Orange Free State', 'Gold Coast', 'Rhodesia', 'French West Africa', 'Anglo-Egyptian Sudan'],
    languages: ['English', 'French', 'Arabic', 'Afrikaans', 'Dutch', 'Portuguese', 'Swahili', 'Amharic'],
    calendars: ['gregorian', 'islamic_hijri', 'julian_os'],
  },
  {
    id: 'caribbean',
    label: 'Caribbean',
    shortLabel: 'Caribbean',
    description: 'Island civil registrations, parish baptisms, estate & manumission schedules, shipping manifests, and regional digital libraries.',
    countries: [
      'Jamaica', 'Barbados', 'Bahamas', 'Trinidad and Tobago', 'Cuba', 'Dominican Republic',
      'Haiti', 'Saint Lucia', 'Grenada', 'Saint Kitts and Nevis', 'Antigua and Barbuda', 'Curaçao',
    ],
    historicalTerritories: ['British West Indies', 'French West Indies', 'Spanish Caribbean', 'Danish West Indies', 'Leeward Islands', 'Windward Islands'],
    languages: ['English', 'Spanish', 'French', 'Dutch', 'Haitian Creole'],
    calendars: ['gregorian', 'julian_os'],
  },
  {
    id: 'central_south_america',
    label: 'Central and South America',
    shortLabel: 'Central & South America',
    description: 'Latin American national archives, diocesan sacramental books, notary deeds, immigration ports, and historic press collections.',
    countries: [
      'Mexico', 'Guatemala', 'Honduras', 'El Salvador', 'Nicaragua', 'Costa Rica', 'Panama',
      'Colombia', 'Venezuela', 'Brazil', 'Argentina', 'Chile', 'Peru', 'Ecuador', 'Bolivia', 'Uruguay', 'Paraguay',
    ],
    historicalTerritories: ['New Spain', 'Viceroyalty of Peru', 'Viceroyalty of the Rio de la Plata', 'New Granada', 'Empire of Brazil', 'Captaincy General of Guatemala'],
    languages: ['Spanish', 'Portuguese', 'Latin', 'Italian', 'German'],
    calendars: ['gregorian'],
  },
  {
    id: 'asia',
    label: 'Asia',
    shortLabel: 'Asia',
    description: 'South, East, and Southeast Asian civil, colonial presidency, passport, military, and lineage archives across multiple scripts and eras.',
    countries: [
      'India', 'Pakistan', 'Bangladesh', 'Sri Lanka', 'China', 'Japan', 'South Korea',
      'Taiwan', 'Philippines', 'Vietnam', 'Indonesia', 'Thailand', 'Malaysia', 'Singapore',
    ],
    historicalTerritories: ['British India', 'Bengal Presidency', 'Madras Presidency', 'Bombay Presidency', 'Empire of Japan', 'Formosa', 'Dutch East Indies', 'Straits Settlements', 'French Indochina', 'Ceylon'],
    languages: ['English', 'Hindi', 'Urdu', 'Bengali', 'Tamil', 'Japanese', 'Chinese', 'Korean', 'Malay', 'Dutch', 'Spanish'],
    calendars: ['gregorian', 'japanese_era', 'islamic_hijri', 'lunar_other'],
  },
  {
    id: 'middle_east',
    label: 'Middle East',
    shortLabel: 'Middle East',
    description: 'Ottoman population registers, Mandatory files, Gulf archival correspondence, community vital registers, and multi-calendar holdings.',
    countries: [
      'Israel', 'Palestine', 'Turkey', 'Lebanon', 'Syria', 'Jordan', 'Iraq',
      'Iran', 'Saudi Arabia', 'Yemen', 'United Arab Emirates', 'Qatar', 'Oman', 'Kuwait', 'Bahrain', 'Armenia', 'Cyprus',
    ],
    historicalTerritories: ['Ottoman Empire', 'Ottoman Syria', 'Mandatory Palestine', 'Transjordan', 'Persia', 'Mesopotamia', 'Persian Gulf Residencies'],
    languages: ['Arabic', 'Hebrew', 'Turkish', 'Persian', 'English', 'French', 'Armenian', 'Greek'],
    calendars: ['gregorian', 'islamic_hijri', 'hebrew', 'julian_os'],
  },
  {
    id: 'australia_new_zealand',
    label: 'Australia and New Zealand',
    shortLabel: 'Australia & NZ',
    description: 'Australian colonial & federal records, convict/free settler manifests, newspapers, New Zealand probates, Māori land records, and gazettes.',
    countries: ['Australia', 'New Zealand'],
    historicalTerritories: ['New South Wales Colony', 'Victoria Colony', "Van Diemen's Land", 'Queensland Colony', 'South Australia Colony', 'Colony of New Zealand'],
    languages: ['English', 'Māori'],
    calendars: ['gregorian'],
  },
];

export const WORLD_REGION_MAP = new Map<WorldRegionId, WorldRegionDefinition>(
  WORLD_REGIONS.map((r) => [r.id, r])
);

export const VALID_WORLD_REGION_SET = new Set<WorldRegionId>(WORLD_REGIONS.map((r) => r.id));

export const INSTITUTION_TYPES: Array<{ id: InstitutionType; label: string }> = [
  { id: 'national_archive', label: 'National Archive' },
  { id: 'government_archive', label: 'Government Archive' },
  { id: 'public_library', label: 'Public Library' },
  { id: 'historical_society', label: 'Historical Society' },
  { id: 'open_collection', label: 'Authorized Open Collection' },
];

export const VALID_INSTITUTION_TYPES = new Set<InstitutionType>(INSTITUTION_TYPES.map((i) => i.id));

interface HistoricalBoundaryEntry {
  key: string;
  canonicalJurisdiction: string;
  modernCountries: string[];
  worldRegion: WorldRegionId;
  aliases: string[];
}

// Historical empires, provinces, colonies, and former states mapped to modern countries & world regions
const HISTORICAL_BOUNDARIES: HistoricalBoundaryEntry[] = [
  { key: 'prussia', canonicalJurisdiction: 'Prussia', modernCountries: ['Germany', 'Poland', 'Russia'], worldRegion: 'europe', aliases: ['kingdom of prussia', 'preussen', 'east prussia', 'west prussia', 'ostpreussen', 'westpreussen', 'brandenburg'] },
  { key: 'pommern', canonicalJurisdiction: 'Pomerania (Pommern)', modernCountries: ['Germany', 'Poland'], worldRegion: 'europe', aliases: ['pomerania', 'pommern', 'pomorze', 'stettin', 'szczecin'] },
  { key: 'silesia', canonicalJurisdiction: 'Silesia (Schlesien)', modernCountries: ['Poland', 'Germany', 'Czech Republic'], worldRegion: 'europe', aliases: ['silesia', 'schlesien', 'slask', 'breslau', 'wroclaw'] },
  { key: 'galicia', canonicalJurisdiction: 'Galicia (Galizien)', modernCountries: ['Poland', 'Ukraine'], worldRegion: 'europe', aliases: ['galicia', 'galizien', 'kingdom of galicia', 'halychyna', 'lemberg', 'lviv', 'krakow'] },
  { key: 'austria-hungary', canonicalJurisdiction: 'Austria-Hungary', modernCountries: ['Austria', 'Hungary', 'Czech Republic', 'Slovakia', 'Croatia', 'Poland', 'Ukraine', 'Romania'], worldRegion: 'europe', aliases: ['austria hungary', 'austro hungarian empire', 'habsburg', 'k.u.k.'] },
  { key: 'bohemia', canonicalJurisdiction: 'Bohemia & Moravia', modernCountries: ['Czech Republic'], worldRegion: 'europe', aliases: ['bohemia', 'moravia', 'bohmen', 'mahren', 'cechy'] },
  { key: 'czechoslovakia', canonicalJurisdiction: 'Czechoslovakia', modernCountries: ['Czech Republic', 'Slovakia'], worldRegion: 'europe', aliases: ['czechoslovakia'] },
  { key: 'yugoslavia', canonicalJurisdiction: 'Yugoslavia', modernCountries: ['Croatia', 'Serbia', 'Slovenia', 'Bosnia and Herzegovina'], worldRegion: 'europe', aliases: ['yugoslavia', 'jugoslavija'] },
  { key: 'russian empire', canonicalJurisdiction: 'Russian Empire', modernCountries: ['Russia', 'Ukraine', 'Belarus', 'Poland', 'Lithuania', 'Latvia', 'Estonia', 'Finland'], worldRegion: 'europe', aliases: ['russian empire', 'imperial russia', 'congress poland', 'pale of settlement'] },
  { key: 'alsace-lorraine', canonicalJurisdiction: 'Alsace-Lorraine', modernCountries: ['France', 'Germany'], worldRegion: 'europe', aliases: ['alsace lorraine', 'elsass lothringen', 'alsace', 'lorraine'] },
  { key: 'bavaria', canonicalJurisdiction: 'Kingdom of Bavaria', modernCountries: ['Germany'], worldRegion: 'europe', aliases: ['bavaria', 'bayern', 'pfalz', 'palatinate', 'wurttemberg', 'baden', 'hanover', 'saxony'] },
  { key: 'upper canada', canonicalJurisdiction: 'Upper Canada', modernCountries: ['Canada'], worldRegion: 'canada', aliases: ['upper canada', 'canada west', 'ontario'] },
  { key: 'lower canada', canonicalJurisdiction: 'Lower Canada', modernCountries: ['Canada'], worldRegion: 'canada', aliases: ['lower canada', 'canada east', 'new france', 'quebec'] },
  { key: 'acadia', canonicalJurisdiction: 'Acadia', modernCountries: ['Canada'], worldRegion: 'canada', aliases: ['acadia', 'acadie', 'nova scotia', 'new brunswick'] },
  { key: 'ruperts land', canonicalJurisdiction: "Rupert's Land", modernCountries: ['Canada'], worldRegion: 'canada', aliases: ['ruperts land', "rupert's land", 'newfoundland colony', 'dominion of newfoundland'] },
  { key: 'british west indies', canonicalJurisdiction: 'British West Indies', modernCountries: ['Jamaica', 'Barbados', 'Trinidad and Tobago', 'Bahamas'], worldRegion: 'caribbean', aliases: ['british west indies', 'west indies', 'french west indies', 'danish west indies', 'colony of jamaica'] },
  { key: 'new spain', canonicalJurisdiction: 'New Spain', modernCountries: ['Mexico', 'Guatemala'], worldRegion: 'central_south_america', aliases: ['new spain', 'nueva espana', 'viceroyalty of peru', 'new granada', 'rio de la plata', 'empire of brazil'] },
  { key: 'cape colony', canonicalJurisdiction: 'Cape Colony', modernCountries: ['South Africa'], worldRegion: 'africa', aliases: ['cape colony', 'natal colony', 'transvaal', 'orange free state'] },
  { key: 'gold coast', canonicalJurisdiction: 'Gold Coast', modernCountries: ['Ghana'], worldRegion: 'africa', aliases: ['gold coast', 'rhodesia'] },
  { key: 'ottoman empire', canonicalJurisdiction: 'Ottoman Empire', modernCountries: ['Turkey', 'Syria', 'Lebanon', 'Iraq', 'Israel', 'Palestine', 'Jordan'], worldRegion: 'middle_east', aliases: ['ottoman empire', 'ottoman syria', 'sublime porte', 'anatolia'] },
  { key: 'mandatory palestine', canonicalJurisdiction: 'Mandatory Palestine', modernCountries: ['Israel', 'Palestine'], worldRegion: 'middle_east', aliases: ['mandatory palestine', 'british mandate of palestine', 'palestine'] },
  { key: 'persia', canonicalJurisdiction: 'Persia', modernCountries: ['Iran'], worldRegion: 'middle_east', aliases: ['persia'] },
  { key: 'british india', canonicalJurisdiction: 'British India', modernCountries: ['India', 'Pakistan', 'Bangladesh'], worldRegion: 'asia', aliases: ['british india', 'bengal presidency', 'madras presidency', 'bombay presidency'] },
  { key: 'ceylon', canonicalJurisdiction: 'Ceylon', modernCountries: ['Sri Lanka'], worldRegion: 'asia', aliases: ['ceylon'] },
  { key: 'dutch east indies', canonicalJurisdiction: 'Dutch East Indies', modernCountries: ['Indonesia'], worldRegion: 'asia', aliases: ['dutch east indies', 'netherlands east indies'] },
  { key: 'formosa', canonicalJurisdiction: 'Formosa (Taiwan)', modernCountries: ['Taiwan'], worldRegion: 'asia', aliases: ['formosa', 'empire of japan', 'straits settlements'] },
  { key: 'van diemens land', canonicalJurisdiction: "Van Diemen's Land", modernCountries: ['Australia'], worldRegion: 'australia_new_zealand', aliases: ['van diemens land', "van diemen's land", 'new south wales colony', 'victoria colony'] },
  { key: 'thirteen colonies', canonicalJurisdiction: 'Thirteen Colonies / Early U.S.', modernCountries: ['United States'], worldRegion: 'us_territories', aliases: ['thirteen colonies', 'indian territory', 'hawaii territory', 'louisiana purchase', 'northwest territory'] },
];

const CHAR_TRANSLIT_MAP: Record<string, string> = {
  ł: 'l', Ł: 'l',
  ø: 'o', Ø: 'o',
  æ: 'ae', Æ: 'ae',
  œ: 'oe', Œ: 'oe',
  ß: 'ss',
  þ: 'th', Þ: 'th',
  ð: 'd', Ð: 'd',
  đ: 'd', Đ: 'd',
};

const CYRILLIC_MAP: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh',
  з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts',
  ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu',
  я: 'ya', і: 'i', ї: 'yi', є: 'ye', ґ: 'g',
};

const GREEK_MAP: Record<string, string> = {
  α: 'a', β: 'b', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th',
  ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p',
  ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o',
};

export function transliterateToLatin(raw: string | undefined | null): string {
  const input = String(raw || '');
  if (!input) return '';
  let out = '';
  for (const ch of input) {
    if (CHAR_TRANSLIT_MAP[ch]) {
      out += CHAR_TRANSLIT_MAP[ch];
      continue;
    }
    const lower = ch.toLowerCase();
    if (CYRILLIC_MAP[lower] !== undefined) {
      out += CYRILLIC_MAP[lower];
      continue;
    }
    if (GREEK_MAP[lower] !== undefined) {
      out += GREEK_MAP[lower];
      continue;
    }
    out += ch;
  }
  return out;
}

export function normalizeInternationalText(raw: string | undefined | null): string {
  const translit = transliterateToLatin(raw);
  return translit
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function expandGermanicUmlauts(raw: string | undefined | null): string[] {
  const src = String(raw || '');
  if (!src) return [];
  const expanded = src
    .replace(/ä/gi, 'ae')
    .replace(/ö/gi, 'oe')
    .replace(/ü/gi, 'ue')
    .replace(/ß/g, 'ss');
  const normA = normalizeInternationalText(src);
  const normB = normalizeInternationalText(expanded);
  return Array.from(new Set([normA, normB].filter(Boolean)));
}

const SURNAME_PARTICLES = new Set([
  'van', 'von', 'zu', 'der', 'den', 'de', 'del', 'della', 'di', 'da', 'dos', 'das',
  'du', 'la', 'le', 'al', 'el', 'bin', 'ibn', 'ben', 'abu', 'ap',
]);

export function extractInternationalNameVariants(input: {
  fullName?: string | null;
  originalName?: string | null;
  firstName?: string | null;
  middleName?: string | null;
  surname?: string | null;
  maidenName?: string | null;
}): {
  originalName: string | null;
  normalizedName: string | null;
  variants: string[];
} {
  const rawOriginal = (input.originalName || input.fullName || '').trim() || null;
  const normalizedFull = normalizeInternationalText(rawOriginal) || null;
  const out = new Set<string>();

  if (rawOriginal) out.add(rawOriginal);
  if (normalizedFull) out.add(normalizedFull);

  for (const part of [input.firstName, input.middleName, input.surname, input.maidenName, rawOriginal]) {
    if (!part) continue;
    for (const v of expandGermanicUmlauts(part)) out.add(v);
  }

  // Strip surname nobiliary/patronymic particles (e.g. "van Beethoven" -> "beethoven")
  const normSur = normalizeInternationalText(input.surname);
  if (normSur) {
    const tokens = normSur.split(' ').filter(Boolean);
    if (tokens.length > 1) {
      const stripped = tokens.filter((t) => !SURNAME_PARTICLES.has(t)).join(' ');
      if (stripped) out.add(stripped);
      out.add(tokens.join(''));
    }
    // Common Polish/Slavic/Nordic/Celtic endings
    if (normSur.endsWith('owicz') || normSur.endsWith('ewicz')) {
      out.add(normSur.slice(0, -3) + 'its');
      out.add(normSur.slice(0, -2) + 'ch');
    }
    if (normSur.endsWith('ova')) out.add(normSur.slice(0, -1));
    if (normSur.endsWith('eva')) out.add(normSur.slice(0, -1));
    if (normSur.endsWith('dotter')) out.add(normSur.slice(0, -6) + 'son');
    if (normSur.endsWith('datter')) out.add(normSur.slice(0, -6) + 'sen');
  }

  return {
    originalName: rawOriginal,
    normalizedName: normalizedFull,
    variants: Array.from(out).slice(0, 28),
  };
}

const JAPANESE_ERA_BASES: Array<{ regex: RegExp; name: string; baseYear: number }> = [
  { regex: /\b(?:meiji|明治)\s*(\d{1,2})\b/i, name: 'Meiji', baseYear: 1867 },
  { regex: /\b(?:taisho|taishō|大正)\s*(\d{1,2})\b/i, name: 'Taishō', baseYear: 1911 },
  { regex: /\b(?:showa|shōwa|昭和)\s*(\d{1,2})\b/i, name: 'Shōwa', baseYear: 1925 },
  { regex: /\b(?:heisei|平成)\s*(\d{1,2})\b/i, name: 'Heisei', baseYear: 1988 },
  { regex: /\b(?:reiwa|令和)\s*(\d{1,2})\b/i, name: 'Reiwa', baseYear: 2018 },
];

const ROMAN_MAP: Record<string, number> = {
  I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12, XIII: 13, XIV: 14,
};

export interface NormalizedInternationalDate {
  originalDateText: string | null;
  calendarSystem: CalendarSystem;
  eventYear: number | null;
  yearStart: number | null;
  yearEnd: number | null;
  note: string | null;
}

export function normalizeInternationalDate(
  rawDate: string | number | null | undefined,
  calendarHint?: string | null
): NormalizedInternationalDate {
  const hintRaw = String(calendarHint || '').trim().toLowerCase();
  const validHint: CalendarSystem | null =
    hintRaw === 'julian_os' ||
    hintRaw === 'french_republican' ||
    hintRaw === 'hebrew' ||
    hintRaw === 'islamic_hijri' ||
    hintRaw === 'japanese_era' ||
    hintRaw === 'gregorian' ||
    hintRaw === 'lunar_other'
      ? (hintRaw as CalendarSystem)
      : null;

  if (rawDate === null || rawDate === undefined || String(rawDate).trim() === '') {
    return {
      originalDateText: null,
      calendarSystem: validHint || 'gregorian',
      eventYear: null,
      yearStart: null,
      yearEnd: null,
      note: null,
    };
  }

  if (typeof rawDate === 'number' && Number.isFinite(rawDate)) {
    const y = Math.trunc(rawDate);
    const valid = y >= 1000 && y <= 2100 ? y : null;
    return {
      originalDateText: String(rawDate),
      calendarSystem: validHint || 'gregorian',
      eventYear: valid,
      yearStart: valid,
      yearEnd: valid,
      note: null,
    };
  }

  const text = String(rawDate).trim();

  // 1. Julian Old Style double-dating: e.g. "12 Feb 1731/32", "1731/2 O.S."
  const doubleMatch = text.match(/\b(1[0-9]{3})\s*\/\s*([0-9]{1,4})\b/);
  if (doubleMatch) {
    const y1 = parseInt(doubleMatch[1], 10);
    const tail = doubleMatch[2];
    const y2 = tail.length === 4 ? parseInt(tail, 10) : parseInt(String(y1).slice(0, 4 - tail.length) + tail, 10);
    const yrEnd = Number.isFinite(y2) && y2 >= y1 ? y2 : y1 + 1;
    return {
      originalDateText: text,
      calendarSystem: 'julian_os',
      eventYear: yrEnd,
      yearStart: y1,
      yearEnd: yrEnd,
      note: `Julian Old Style double-date (${y1} O.S. / ${yrEnd} N.S.)`,
    };
  }

  if (/\b(?:o\.?\s*s\.?|julian)\b/i.test(text) || validHint === 'julian_os') {
    const ym = text.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
    const y = ym ? parseInt(ym[1], 10) : null;
    return {
      originalDateText: text,
      calendarSystem: 'julian_os',
      eventYear: y,
      yearStart: y,
      yearEnd: y,
      note: 'Julian (Old Style) calendar date',
    };
  }

  // 2. French Republican Calendar: e.g. "14 Vendemiaire An III", "An 9"
  const repMatch = text.match(/\bAn\s+(XIV|XIII|XII|XI|X|IX|VIII|VII|VI|V|IV|III|II|I|\d{1,2})\b/i)
    || (validHint === 'french_republican' ? text.match(/\b(\d{1,2})\b/) : null);
  if (repMatch || /\b(vendemiaire|brumaire|frimaire|nivose|pluviose|ventose|germinal|floreal|prairial|messidor|thermidor|fructidor)\b/i.test(normalizeInternationalText(text))) {
    if (repMatch) {
      const tok = repMatch[1].toUpperCase();
      const an = ROMAN_MAP[tok] || parseInt(tok, 10);
      if (Number.isFinite(an) && an >= 1 && an <= 14) {
        const startY = 1791 + an;
        const endY = startY + 1;
        return {
          originalDateText: text,
          calendarSystem: 'french_republican',
          eventYear: startY,
          yearStart: startY,
          yearEnd: endY,
          note: `French Republican Year ${tok} (spans ${startY}–${endY})`,
        };
      }
    }
  }

  // 3. Japanese Imperial Era: Meiji / Taisho / Showa / Heisei / Reiwa
  for (const era of JAPANESE_ERA_BASES) {
    const em = text.match(era.regex);
    if (em) {
      const n = parseInt(em[1], 10);
      if (Number.isFinite(n) && n >= 1 && n <= 70) {
        const greg = era.baseYear + n;
        return {
          originalDateText: text,
          calendarSystem: 'japanese_era',
          eventYear: greg,
          yearStart: greg,
          yearEnd: greg,
          note: `Japanese Imperial Era (${era.name} ${n} = ${greg} CE)`,
        };
      }
    }
  }

  // 4. Islamic Hijri Calendar: e.g. "1310 AH", "1342 H"
  const hijriMatch = text.match(/\b(1[0-4][0-9]{2}|[5-9][0-9]{2})\s*(?:A\.?\s*H\.?|H\b|Hijri)\b/i)
    || (validHint === 'islamic_hijri' ? text.match(/\b(\d{3,4})\b/) : null);
  if (hijriMatch) {
    const ah = parseInt(hijriMatch[1], 10);
    if (Number.isFinite(ah) && ah >= 500 && ah <= 1550) {
      const approx = Math.round(ah * 0.970224 + 621.5774);
      return {
        originalDateText: text,
        calendarSystem: 'islamic_hijri',
        eventYear: approx,
        yearStart: approx - 1,
        yearEnd: approx + 1,
        note: `Islamic Hijri year ${ah} AH (~${approx} CE)`,
      };
    }
  }

  // 5. Hebrew Calendar: e.g. "15 Tishrei 5640", "5682 AM"
  const hebrewMatch = text.match(/\b(5[0-9]{3})\b/)
    || (validHint === 'hebrew' ? text.match(/\b(\d{4})\b/) : null);
  if (hebrewMatch && (/\b(A\.?\s*M\.?|tishrei|cheshvan|kislev|tevet|shevat|adar|nisan|iyar|sivan|tammuz|av|elul|hebrew)\b/i.test(text) || parseInt(hebrewMatch[1], 10) >= 5000)) {
    const am = parseInt(hebrewMatch[1], 10);
    if (am >= 4800 && am <= 5900) {
      const gEnd = am - 3760;
      const gStart = gEnd - 1;
      return {
        originalDateText: text,
        calendarSystem: 'hebrew',
        eventYear: gEnd,
        yearStart: gStart,
        yearEnd: gEnd,
        note: `Hebrew year ${am} AM (spans ${gStart}–${gEnd} CE)`,
      };
    }
  }

  // 6. Standard Gregorian 4-digit year extraction
  const gMatch = text.match(/\b(1[0-9]{3}|20[0-9]{2}|2100)\b/);
  const gregYear = gMatch ? parseInt(gMatch[1], 10) : null;
  return {
    originalDateText: text,
    calendarSystem: validHint || 'gregorian',
    eventYear: gregYear,
    yearStart: gregYear,
    yearEnd: gregYear,
    note: null,
  };
}

export interface ResolvedHistoricalLocation {
  worldRegion: WorldRegionId | null;
  modernCountry: string | null;
  historicalJurisdiction: string | null;
  locationVariants: string[];
}

export function resolveHistoricalLocation(input: {
  country?: string | null;
  stateProvince?: string | null;
  county?: string | null;
  city?: string | null;
  eventLocation?: string | null;
  birthPlace?: string | null;
  deathPlace?: string | null;
  historicalJurisdiction?: string | null;
  modernCountry?: string | null;
  worldRegion?: string | null;
}): ResolvedHistoricalLocation {
  const combinedNorm = normalizeInternationalText(
    [
      input.historicalJurisdiction,
      input.modernCountry,
      input.country,
      input.stateProvince,
      input.county,
      input.city,
      input.eventLocation,
      input.birthPlace,
      input.deathPlace,
    ]
      .filter(Boolean)
      .join(' ')
  );

  let worldRegion: WorldRegionId | null =
    input.worldRegion && VALID_WORLD_REGION_SET.has(input.worldRegion as WorldRegionId)
      ? (input.worldRegion as WorldRegionId)
      : null;
  let historicalJurisdiction = input.historicalJurisdiction?.trim() || null;
  let modernCountry = input.modernCountry?.trim() || input.country?.trim() || null;
  const variants = new Set<string>();

  for (const field of [
    input.country,
    input.stateProvince,
    input.county,
    input.city,
    input.historicalJurisdiction,
    input.modernCountry,
  ]) {
    if (field && field.trim()) variants.add(field.trim());
  }

  // Match historical boundary rules
  for (const entry of HISTORICAL_BOUNDARIES) {
    const candidates = [entry.key, ...entry.aliases];
    const matched = candidates.some((al) => combinedNorm.includes(normalizeInternationalText(al)));
    if (matched) {
      if (!historicalJurisdiction) historicalJurisdiction = entry.canonicalJurisdiction;
      if (!worldRegion) worldRegion = entry.worldRegion;
      for (const mc of entry.modernCountries) variants.add(mc);
      for (const al of entry.aliases.slice(0, 4)) variants.add(al);
      if (!modernCountry && entry.modernCountries.length === 1) {
        modernCountry = entry.modernCountries[0];
      }
      break;
    }
  }

  // Infer region from modern country if still unset
  if (!worldRegion && combinedNorm) {
    for (const region of WORLD_REGIONS) {
      if (
        region.countries.some((c) => {
          const nc = normalizeInternationalText(c);
          return nc.length >= 4 && combinedNorm.includes(nc);
        })
      ) {
        worldRegion = region.id;
        if (!modernCountry) {
          const matchedCountry = region.countries.find((c) =>
            combinedNorm.includes(normalizeInternationalText(c))
          );
          if (matchedCountry) modernCountry = matchedCountry;
        }
        break;
      }
    }
    // Check common U.S. abbreviations or generic U.S. match
    if (!worldRegion && /\b(usa|u s a|united states)\b/.test(combinedNorm)) {
      worldRegion = 'us_territories';
      if (!modernCountry) modernCountry = 'United States';
    }
  }

  return {
    worldRegion,
    modernCountry: modernCountry || null,
    historicalJurisdiction: historicalJurisdiction || null,
    locationVariants: Array.from(variants).slice(0, 20),
  };
}

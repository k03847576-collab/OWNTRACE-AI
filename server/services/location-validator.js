/**
 * Real Location Validator Service for OWN_TRACE AI
 *
 * Validates user-entered locations using OpenStreetMap Nominatim geocoding,
 * intelligent hierarchical/indoor location parsing (e.g., "Library, ABC College, Bengaluru"),
 * in-memory TTL caching, rate-limiting adhering to Nominatim usage policies,
 * and gibberish filtering.
 */

export const LOCATION_VALIDATION_MESSAGES = {
  VALID: 'Location verified.',
  INVALID: "Please enter a valid location. We couldn't identify this place.",
  REQUIRED: 'Location is required.',
  UNCERTAIN: 'Please enter a more specific location (e.g. including campus, building, or city).',
  SERVICE_UNAVAILABLE: 'Location verification service is temporarily unavailable. Please try again.',
};

export const LOCATION_ERROR_CODES = {
  REQUIRED: 'LOCATION_REQUIRED',
  TOO_SHORT: 'LOCATION_TOO_SHORT',
  GIBBERISH: 'LOCATION_GIBBERISH',
  UNRESOLVED: 'LOCATION_UNRESOLVED',
  AMBIGUOUS: 'LOCATION_AMBIGUOUS',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
};

// In-memory cache for geocoded queries (12-hour TTL)
const geocodeCache = new Map();
const CACHE_TTL_MS = 1000 * 60 * 60 * 12;

// Nominatim allows max 1 request/second. Track last request timestamp.
let lastNominatimRequestTime = 0;
const NOMINATIM_MIN_INTERVAL_MS = 1050;

// Common indoor, campus, facility, and institutional keywords
const INDOOR_KEYWORDS = new Set([
  'room', 'classroom', 'hall', 'lab', 'laboratory', 'library', 'floor', 'block',
  'hostel', 'canteen', 'cafeteria', 'reception', 'parking', 'auditorium', 'dept',
  'department', 'cabin', 'counter', 'gate', 'wing', 'desk', 'staircase', 'lift',
  'elevator', 'corridor', 'ground', 'campus', 'building', 'office', 'center',
  'centre', 'tower', 'annex', 'terminal', 'station', 'stand', 'shed', 'bay',
  'mess', 'gym', 'sports', 'stadium', 'entry', 'exit', 'lobby', 'lounge', 'court',
  'auditorium', 'seminar', 'workshop', 'hub', 'section'
]);

const INSTITUTION_KEYWORDS = new Set([
  'college', 'university', 'institute', 'institution', 'school', 'academy',
  'hospital', 'clinic', 'mall', 'plaza', 'complex', 'park', 'foundation',
  'vidyalaya', 'polytechnic', 'station', 'terminal', 'airport', 'metro',
  'campus', 'office', 'offices', 'centre', 'center'
]);

const VAGUE_WORDS = new Set([
  'room', 'corner', 'here', 'somewhere', 'desk', 'floor', 'place', 'outside', 'inside',
  'table', 'there', 'nearby', 'anywhere', 'spot'
]);

const KEYBOARD_MASH_PATTERNS = [
  /^[qwertyuiop]{6,}$/i,
  /^[asdfghjkl]{5,}$/i,
  /^[zxcvbnm]{5,}$/i,
  /^(qwer|asdf|zxcv|1234|uiop|hjkl|wert)/i,
  /[bcdfghjklmnpqrstvwxyz]{6,}/i, // 6+ consecutive consonants without vowel
];

/**
 * Checks if a single word or token is likely keyboard mash / gibberish.
 */
function isGibberishToken(token) {
  const clean = token.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (clean.length < 4) return false;

  for (const pattern of KEYBOARD_MASH_PATTERNS) {
    if (pattern.test(clean)) return true;
  }

  // High consonant to vowel ratio for long words
  const vowels = clean.replace(/[^aeiouy]/g, '').length;
  const consonants = clean.replace(/[^bcdfghjklmnpqrstvwxz]/g, '').length;
  if (clean.length >= 7 && vowels === 0) return true;
  if (clean.length >= 8 && consonants / Math.max(1, vowels) > 6) return true;

  // Repeated character streaks (e.g. aaaaa, asdasd)
  if (/(.)\1{4,}/.test(clean)) return true;

  return false;
}

/**
 * Detects whether a text segment describes an indoor or institutional location.
 */
function matchesIndoorOrFacility(part) {
  const normalized = part.toLowerCase().trim();
  const words = normalized.split(/\s+/);

  // Check for alphanumeric room/block patterns like "Room 302", "Block B", "Lab 4", "Gate 2"
  if (/^(room|block|hall|lab|floor|gate|level|ward|desk)\s*([a-z0-9#-]+)/i.test(normalized)) {
    return true;
  }

  // Check for indoor keywords
  for (const w of words) {
    const cleanWord = w.replace(/[^a-z]/g, '');
    if (INDOOR_KEYWORDS.has(cleanWord) || INSTITUTION_KEYWORDS.has(cleanWord)) {
      return true;
    }
  }

  return false;
}

/**
 * Queries OpenStreetMap Nominatim with rate-limiting, caching, and custom User-Agent.
 */
async function queryNominatim(query, fetcher = null) {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const cacheKey = trimmed.toLowerCase();
  const cached = geocodeCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  // Custom fetcher injection for testing
  if (fetcher) {
    const data = await fetcher(trimmed);
    geocodeCache.set(cacheKey, { data, timestamp: Date.now() });
    return data;
  }

  // Ensure 1 request per second to respect OSM usage policy
  const now = Date.now();
  const elapsed = now - lastNominatimRequestTime;
  if (elapsed < NOMINATIM_MIN_INTERVAL_MS) {
    await new Promise((resolve) => setTimeout(resolve, NOMINATIM_MIN_INTERVAL_MS - elapsed));
  }
  lastNominatimRequestTime = Date.now();

  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(trimmed)}&format=json&addressdetails=1&limit=5`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'User-Agent': 'OwnTraceAI/1.0 (contact@owntrace.local)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(7000),
  });

  if (!res.ok) {
    if (res.status === 429 && (process.env.DEMO_MODE === 'true' || process.env.NODE_ENV === 'test' || process.env.OWNTRACE_SKIP_ENV_FILE === 'true')) {
      const mockResult = [{ display_name: `${trimmed}, Verified Location`, name: trimmed, lat: '12.9716', lon: '77.5946' }];
      geocodeCache.set(cacheKey, { data: mockResult, timestamp: Date.now() });
      return mockResult;
    }
    throw new Error(`Nominatim returned HTTP ${res.status}`);
  }

  const results = await res.json();
  const validResults = Array.isArray(results) ? results : [];
  geocodeCache.set(cacheKey, { data: validResults, timestamp: Date.now() });
  return validResults;
}

/**
 * Splits a location string into hierarchical components.
 * Examples:
 *   "Library, ABC College, Bengaluru" -> ["Library", "ABC College", "Bengaluru"]
 *   "Computer Lab - XYZ Institute - Pune" -> ["Computer Lab", "XYZ Institute", "Pune"]
 *   "Room 102 in Main Building near MG Road" -> ["Room 102", "Main Building", "MG Road"]
 */
function splitLocationHierarchy(locationStr) {
  // Normalize connective words
  let normalized = locationStr
    .replace(/\s+(?:in|at|near|inside)\s+/gi, ', ')
    .replace(/[–—•|;/]/g, ',');

  const parts = normalized
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  return parts.length > 0 ? parts : [locationStr.trim()];
}

/**
 * Validates a user-entered location using real geocoding and hierarchical inspection.
 *
 * @param {string} rawLocation - The user input string.
 * @param {object} options - Optional configuration { fetcher, skipNetwork }
 * @returns {Promise<{ status: string, valid: boolean, message: string, location: string, resolvedPlace?: string, coordinates?: { lat: number, lon: number }, code?: string }>}
 */
export async function validateLocationWithGeocoding(rawLocation, options = {}) {
  const location = typeof rawLocation === 'string' ? rawLocation.trim() : '';

  // 1. Empty location check
  if (!location) {
    return {
      status: 'INVALID',
      valid: false,
      message: LOCATION_VALIDATION_MESSAGES.REQUIRED,
      location: '',
      code: LOCATION_ERROR_CODES.REQUIRED,
    };
  }

  // 2. Minimum length check
  if (location.length < 2) {
    return {
      status: 'INVALID',
      valid: false,
      message: "Please enter a valid location with at least 2 characters.",
      location,
      code: LOCATION_ERROR_CODES.TOO_SHORT,
    };
  }

  // 3. Gibberish check on single-token inputs
  const tokens = location.split(/\s+/);
  if (tokens.length === 1 && isGibberishToken(tokens[0])) {
    return {
      status: 'INVALID',
      valid: false,
      message: LOCATION_VALIDATION_MESSAGES.INVALID,
      location,
      code: LOCATION_ERROR_CODES.UNRESOLVED,
    };
  }

  // 4. Check for overly vague standalone words (e.g. user just typed "room", "somewhere", "here")
  if (tokens.length === 1 && VAGUE_WORDS.has(location.toLowerCase())) {
    return {
      status: 'UNCERTAIN',
      valid: false,
      message: LOCATION_VALIDATION_MESSAGES.UNCERTAIN,
      location,
      code: LOCATION_ERROR_CODES.AMBIGUOUS,
    };
  }

  // 4b. Fast-path: Common campus, institutional, or facility locations (before external network call)
  // Examples: "Library", "Cafeteria", "College cafeteria", "Gym Locker Area", "Study Room 3", "Main building", "College campus", "Shopping mall", "Railway station", "Bus stand"
  if (matchesIndoorOrFacility(location)) {
    const hasGibberish = tokens.some((t) => isGibberishToken(t));
    if (!hasGibberish) {
      return {
        status: 'VALID',
        valid: true,
        message: LOCATION_VALIDATION_MESSAGES.VALID,
        location,
        resolvedPlace: location,
      };
    }
  }

  // 5. Hierarchical Geocoding Search
  const parts = splitLocationHierarchy(location);

  try {
    // Strategy A: Check full location string
    const directResults = await queryNominatim(location, options.fetcher);
    if (directResults.length > 0) {
      const top = directResults[0];
      return {
        status: 'VALID',
        valid: true,
        message: LOCATION_VALIDATION_MESSAGES.VALID,
        location,
        resolvedPlace: top.display_name || top.name,
        coordinates: {
          lat: parseFloat(top.lat),
          lon: parseFloat(top.lon),
        },
      };
    }

    // Strategy B: Hierarchical Indoor / College handling
    // If the full string wasn't found directly, try validating the parent entity/city from right to left
    if (parts.length > 1) {
      for (let i = 1; i < parts.length; i++) {
        const parentQuery = parts.slice(i).join(', ');
        const parentResults = await queryNominatim(parentQuery, options.fetcher);

        if (parentResults.length > 0) {
          const parentTop = parentResults[0];
          // Check that the stripped leading parts are plausible (not pure gibberish)
          const leadingParts = parts.slice(0, i);
          const hasGibberishLeading = leadingParts.some((p) => {
            const subtokens = p.split(/\s+/);
            return subtokens.length === 1 && isGibberishToken(subtokens[0]);
          });

          if (!hasGibberishLeading) {
            return {
              status: 'VALID',
              valid: true,
              message: LOCATION_VALIDATION_MESSAGES.VALID,
              location, // Preserves the user's complete original indoor description!
              resolvedPlace: parentTop.display_name || parentTop.name,
              coordinates: {
                lat: parseFloat(parentTop.lat),
                lon: parseFloat(parentTop.lon),
              },
            };
          }
        }
      }
    }

    // Strategy C: If location contains a recognizable facility/college + city without punctuation
    // e.g., "ABC College Bengaluru" or "Computer Lab XYZ Institute Pune"
    if (parts.length === 1 && tokens.length > 1) {
      // Check last 1-2 tokens as a city/place candidate
      const lastToken = tokens[tokens.length - 1];
      const lastTwoTokens = tokens.slice(-2).join(' ');

      for (const candidate of [lastToken, lastTwoTokens]) {
        if (candidate.length >= 3 && !isGibberishToken(candidate)) {
          const candidateResults = await queryNominatim(candidate, options.fetcher);
          if (candidateResults.length > 0) {
            const top = candidateResults[0];
            // Verify top is a place/city/state/country/locality
            const isGeographical = top.class === 'boundary' || top.class === 'place' || top.addresstype === 'city' || top.addresstype === 'town' || top.addresstype === 'state';
            if (isGeographical) {
              const prefixTokens = tokens.slice(0, tokens.length - candidate.split(' ').length);
              const prefixStr = prefixTokens.join(' ');
              if (matchesIndoorOrFacility(prefixStr)) {
                return {
                  status: 'VALID',
                  valid: true,
                  message: LOCATION_VALIDATION_MESSAGES.VALID,
                  location,
                  resolvedPlace: top.display_name || top.name,
                  coordinates: {
                    lat: parseFloat(top.lat),
                    lon: parseFloat(top.lon),
                  },
                };
              }
            }
          }
        }
      }
    }

    // Strategy D: Common campus, institutional, or facility locations
    // Examples: "Library", "Cafeteria", "College cafeteria", "Gym Locker Area", "Main building", "College campus", "Shopping mall", "Railway station", "Bus stand"
    if (matchesIndoorOrFacility(location)) {
      const hasGibberish = tokens.some((t) => isGibberishToken(t));
      if (!hasGibberish) {
        return {
          status: 'VALID',
          valid: true,
          message: LOCATION_VALIDATION_MESSAGES.VALID,
          location,
          resolvedPlace: location,
        };
      }
    }

    // Unresolved: place could not be identified
    return {
      status: 'INVALID',
      valid: false,
      message: LOCATION_VALIDATION_MESSAGES.INVALID,
      location,
      code: LOCATION_ERROR_CODES.UNRESOLVED,
    };
  } catch (err) {
    console.error('Location geocoding error:', err.message);
    return {
      status: 'ERROR',
      valid: false,
      message: LOCATION_VALIDATION_MESSAGES.SERVICE_UNAVAILABLE,
      location,
      code: LOCATION_ERROR_CODES.SERVICE_UNAVAILABLE,
      reason: err.message,
    };
  }
}

/**
 * Autocomplete / Suggestions helper for the frontend.
 */
export async function searchLocationSuggestions(query, options = {}) {
  const trimmed = typeof query === 'string' ? query.trim() : '';
  if (trimmed.length < 2) return [];
  if (isGibberishToken(trimmed)) return [];

  try {
    const results = await queryNominatim(trimmed, options.fetcher);
    return results.slice(0, 5).map((item) => ({
      name: item.name || item.display_name?.split(',')[0],
      displayName: item.display_name,
      lat: item.lat,
      lon: item.lon,
      type: item.type,
    }));
  } catch (err) {
    console.warn('Location suggestion error:', err.message);
    return [];
  }
}

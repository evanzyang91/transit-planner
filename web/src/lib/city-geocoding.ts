/**
 * City lookup for the "more cities" feature — shared by the browser
 * (the city search dropdown) and the server (Ask AI's jump_to_city tool), so
 * both sides build the same Mapbox request and read the answer the same way.
 * Safe to import on both sides: no React, no server-only code.
 *
 * Data source: Mapbox Geocoding v5, the `mapbox.places` endpoint — the same
 * API family TransitMap already uses for reverse geocoding, with the same
 * public NEXT_PUBLIC_MAPBOX_TOKEN. `types=place` limits results to cities and
 * towns (no streets, regions or countries).
 *
 * 📖 Learn: forward vs reverse geocoding — forward turns a NAME into
 * coordinates ("Montréal" → [-73.57, 45.50]); reverse turns coordinates into a
 * name (what the station-naming code in TransitMap does).
 */

/** One city or town as the app uses it. */
export interface CityPlace {
  /** Mapbox's feature id, e.g. "place.9017379" — stable, so it works as a React key. */
  id: string;
  /** Short name, e.g. "Montréal". */
  name: string;
  /** Where it is, e.g. "Quebec, Canada" ("" when Mapbox gave no context). */
  detail: string;
  /** Mapbox's full label, e.g. "Montréal, Quebec, Canada". */
  fullName: string;
  /** [longitude, latitude] of the city centre. */
  center: [number, number];
  /** [west, south, east, north] of the city, when Mapbox has one. */
  bbox?: [number, number, number, number];
}

export const CITY_SEARCH_LIMITS = {
  /** Fewer letters than this match half the planet — don't send a request. */
  minQueryChars: 2,
  /** Mapbox rejects queries over 256 characters; a city name never needs more than this. */
  maxQueryChars: 80,
  /** How many suggestions the dropdown shows. */
  maxResults: 6,
} as const;

const GEOCODING_BASE_URL = "https://api.mapbox.com/geocoding/v5/mapbox.places";

/** Trimmed, single-spaced, length-capped query; "" when nothing usable is left. */
export function cleanCityQuery(raw: string): string {
  return (
    raw
      // In Geocoding v5 a ";" starts a second query (a "batch" request), so it never belongs in a name.
      .replace(/;/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, CITY_SEARCH_LIMITS.maxQueryChars)
  );
}

/**
 * The Mapbox URL for a city search.
 *
 * `autocomplete` — true while the user is typing ("Mont" should already
 * suggest Montréal); false when the full name is known (the AI tool), so
 * Mapbox matches the whole word instead of guessing from a prefix.
 */
export function buildCitySearchUrl(
  query: string,
  token: string,
  options: { autocomplete: boolean; limit?: number },
): string {
  // 📖 Learn: encodeURIComponent turns "São Paulo" into "S%C3%A3o%20Paulo", so
  // spaces, accents and "/" can't break the URL path.
  const path = `${GEOCODING_BASE_URL}/${encodeURIComponent(cleanCityQuery(query))}.json`;
  const params = new URLSearchParams({
    types: "place",
    autocomplete: options.autocomplete ? "true" : "false",
    limit: String(options.limit ?? CITY_SEARCH_LIMITS.maxResults),
    language: "en",
    access_token: token,
  });
  return `${path}?${params.toString()}`;
}

// ── Reading Mapbox's answer ───────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function asLngLat(raw: unknown): [number, number] | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const [lng, lat] = raw as unknown[];
  if (!isFiniteNumber(lng) || !isFiniteNumber(lat)) return null;
  if (Math.abs(lng) > 180 || Math.abs(lat) > 90) return null;
  return [lng, lat];
}

function asBBox(raw: unknown): [number, number, number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const [west, south, east, north] = raw as unknown[];
  if (!isFiniteNumber(west) || !isFiniteNumber(south) || !isFiniteNumber(east) || !isFiniteNumber(north)) return null;
  return [west, south, east, north];
}

/** "Quebec, Canada" — the region and country names from a feature's `context` list. */
function contextDetail(context: unknown): string {
  if (!Array.isArray(context)) return "";
  const parts: string[] = [];
  for (const item of context) {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.text !== "string") continue;
    // Context ids look like "region.123" or "country.456"; districts and postcodes are noise here.
    if (item.id.startsWith("region.") || item.id.startsWith("country.")) parts.push(item.text);
  }
  return parts.join(", ");
}

/**
 * Mapbox's JSON → CityPlace[]. The response comes over the network, so every
 * field is checked; a feature with a missing name or a broken coordinate is
 * skipped instead of crashing the caller.
 */
export function parseCitySearchResponse(json: unknown): CityPlace[] {
  if (!isRecord(json) || !Array.isArray(json.features)) return [];
  const places: CityPlace[] = [];
  for (const feature of json.features) {
    if (!isRecord(feature)) continue;
    const center = asLngLat(feature.center);
    const name = typeof feature.text === "string" ? feature.text.trim() : "";
    if (!center || name === "") continue;
    const fullName = typeof feature.place_name === "string" && feature.place_name.trim() ? feature.place_name.trim() : name;
    // Fall back to the label minus its first part ("Montréal, Quebec, Canada" → "Quebec, Canada").
    const detail = contextDetail(feature.context) || fullName.split(", ").slice(1).join(", ");
    const place: CityPlace = {
      id: typeof feature.id === "string" ? feature.id : `${name}@${center.join(",")}`,
      name,
      detail,
      fullName,
      center,
    };
    const bbox = asBBox(feature.bbox);
    if (bbox) place.bbox = bbox;
    places.push(place);
  }
  return places;
}

/**
 * Look up cities matching `query`. Returns [] for a too-short query without
 * making a request; throws when the request fails (network error, bad token,
 * rate limit) so the caller can tell "no such city" apart from "lookup broke".
 */
export async function searchCities(
  query: string,
  options: {
    token: string;
    autocomplete: boolean;
    limit?: number;
    /** Cancels the request — e.g. the user typed another letter, or the AI request ended. */
    signal?: AbortSignal;
    /** Injectable for tests. */
    fetchImpl?: typeof fetch;
  },
): Promise<CityPlace[]> {
  const cleaned = cleanCityQuery(query);
  if (cleaned.length < CITY_SEARCH_LIMITS.minQueryChars) return [];
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = buildCitySearchUrl(cleaned, options.token, { autocomplete: options.autocomplete, limit: options.limit });
  const response = await fetchImpl(url, { signal: options.signal });
  if (!response.ok) throw new Error(`City search failed (HTTP ${response.status}).`);
  return parseCitySearchResponse(await response.json());
}

// ── Where to put the camera ───────────────────────────────────────────────────

/**
 * Wider or taller than this (degrees) and a city's bbox is not "the city" any
 * more: some places officially include islands hundreds of km away (Tokyo's
 * bbox reaches the Ogasawara Islands), which would zoom the map out to an
 * ocean. Then the centre + a fixed zoom is the better view.
 */
export const MAX_CITY_SPAN_DEGREES = 2;
/** Zoom used when there is no usable bbox — about the whole-city view the app opens with. */
export const CITY_FALLBACK_ZOOM = 10.5;
/** Never zoom in further than this for a city (a tiny town's bbox would otherwise fill the screen). */
export const CITY_MAX_ZOOM = 12;

export type CityCamera =
  | { kind: "bounds"; bounds: [[number, number], [number, number]] }
  | { kind: "center"; center: [number, number]; zoom: number };

/**
 * Decide how to frame a city: fit its bbox when it is city-sized, otherwise
 * centre on it at a fixed zoom. Pure (no map needed), so it is unit-tested.
 */
export function cityCamera(place: Pick<CityPlace, "center" | "bbox">): CityCamera {
  const bbox = place.bbox;
  if (bbox) {
    const [west, south, east, north] = bbox;
    const width = east - west;
    const height = north - south;
    // width <= 0 means the bbox crosses the ±180° line (e.g. a Fijian town): use the centre.
    const citySized = width > 0 && height > 0 && width <= MAX_CITY_SPAN_DEGREES && height <= MAX_CITY_SPAN_DEGREES;
    if (citySized) return { kind: "bounds", bounds: [[west, south], [east, north]] };
  }
  return { kind: "center", center: place.center, zoom: CITY_FALLBACK_ZOOM };
}

import { describe, expect, it, vi } from "vitest";

import {
  CITY_FALLBACK_ZOOM,
  CITY_SEARCH_LIMITS,
  buildCitySearchUrl,
  cityCamera,
  cleanCityQuery,
  parseCitySearchResponse,
  searchCities,
} from "./city-geocoding";

/**
 * The fixtures copy the shape of a real Mapbox Geocoding v5 answer
 * (types=place), trimmed to the fields the app reads. No test touches the network.
 */

const MONTREAL = {
  id: "place.9017379",
  type: "Feature",
  place_type: ["place"],
  text: "Montréal",
  place_name: "Montréal, Quebec, Canada",
  center: [-73.5674, 45.5019],
  bbox: [-73.9742, 45.41, -73.4743, 45.7048],
  context: [
    { id: "district.1", text: "Montréal" },
    { id: "region.2", short_code: "CA-QC", text: "Quebec" },
    { id: "country.3", short_code: "ca", text: "Canada" },
  ],
};

const LONDON_ON = {
  id: "place.42",
  text: "London",
  place_name: "London, Ontario, Canada",
  center: [-81.2453, 42.9849],
  // no bbox, no context — both are optional in Mapbox's answers
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("cleanCityQuery", () => {
  it("trims, collapses whitespace and removes ';' (Mapbox's batch separator)", () => {
    expect(cleanCityQuery("  Mont;real \n QC ")).toBe("Mont real QC");
  });

  it("caps the length", () => {
    expect(cleanCityQuery("x".repeat(500))).toHaveLength(CITY_SEARCH_LIMITS.maxQueryChars);
  });
});

describe("buildCitySearchUrl", () => {
  it("asks Geocoding v5 for places only, in English, with the token", () => {
    const url = new URL(buildCitySearchUrl("Montréal", "pk.test", { autocomplete: true }));
    expect(url.origin + url.pathname).toBe("https://api.mapbox.com/geocoding/v5/mapbox.places/Montr%C3%A9al.json");
    expect(url.searchParams.get("types")).toBe("place");
    expect(url.searchParams.get("autocomplete")).toBe("true");
    expect(url.searchParams.get("limit")).toBe(String(CITY_SEARCH_LIMITS.maxResults));
    expect(url.searchParams.get("language")).toBe("en");
    expect(url.searchParams.get("access_token")).toBe("pk.test");
  });

  it("encodes characters that would break the URL path, and passes autocomplete=false through", () => {
    const url = buildCitySearchUrl("São Paulo/BR?", "pk.test", { autocomplete: false, limit: 3 });
    expect(url).toContain("/S%C3%A3o%20Paulo%2FBR%3F.json?");
    expect(new URL(url).searchParams.get("autocomplete")).toBe("false");
    expect(new URL(url).searchParams.get("limit")).toBe("3");
  });
});

describe("parseCitySearchResponse", () => {
  it("reads name, region/country, centre and bbox", () => {
    expect(parseCitySearchResponse({ features: [MONTREAL] })).toEqual([
      {
        id: "place.9017379",
        name: "Montréal",
        detail: "Quebec, Canada",
        fullName: "Montréal, Quebec, Canada",
        center: [-73.5674, 45.5019],
        bbox: [-73.9742, 45.41, -73.4743, 45.7048],
      },
    ]);
  });

  it("works without bbox or context (detail falls back to the label)", () => {
    const [london] = parseCitySearchResponse({ features: [LONDON_ON] });
    expect(london).toEqual({
      id: "place.42",
      name: "London",
      detail: "Ontario, Canada",
      fullName: "London, Ontario, Canada",
      center: [-81.2453, 42.9849],
    });
    expect(london).not.toHaveProperty("bbox");
  });

  it("skips broken features instead of throwing", () => {
    const broken = [
      null,
      "Montréal",
      { text: "No centre" },
      { text: "Bad centre", center: ["a", "b"] },
      { text: "Off the planet", center: [10, 95] },
      { text: "", center: [1, 1] },
      { ...MONTREAL, bbox: [1, 2, 3] }, // a 3-number bbox is dropped, the city kept
    ];
    const places = parseCitySearchResponse({ features: broken });
    expect(places.map((p) => p.name)).toEqual(["Montréal"]);
    expect(places[0]).not.toHaveProperty("bbox");
  });

  it("returns [] for anything that isn't a feature collection", () => {
    expect(parseCitySearchResponse(null)).toEqual([]);
    expect(parseCitySearchResponse({ message: "Not Authorized - Invalid Token" })).toEqual([]);
  });
});

describe("searchCities", () => {
  it("does not send a request for a too-short query", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    expect(await searchCities(" m ", { token: "pk.test", autocomplete: true, fetchImpl })).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns parsed places and passes the abort signal through", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ features: [MONTREAL, LONDON_ON] }));
    const controller = new AbortController();
    const places = await searchCities("Mont", { token: "pk.test", autocomplete: true, signal: controller.signal, fetchImpl });
    expect(places.map((p) => p.fullName)).toEqual(["Montréal, Quebec, Canada", "London, Ontario, Canada"]);
    expect(fetchImpl.mock.calls[0]?.[1]).toEqual({ signal: controller.signal });
  });

  it("throws on an HTTP error, so callers can tell 'lookup broke' from 'no such city'", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ message: "Not Authorized" }, 401));
    await expect(searchCities("Paris", { token: "bad", autocomplete: false, fetchImpl })).rejects.toThrow("HTTP 401");
  });
});

describe("cityCamera", () => {
  it("fits a city-sized bbox", () => {
    expect(cityCamera({ center: [-73.5674, 45.5019], bbox: [-73.9742, 45.41, -73.4743, 45.7048] })).toEqual({
      kind: "bounds",
      bounds: [
        [-73.9742, 45.41],
        [-73.4743, 45.7048],
      ],
    });
  });

  it("centres instead when the bbox is far bigger than a city (e.g. Tokyo's remote islands)", () => {
    expect(cityCamera({ center: [139.69, 35.69], bbox: [136.07, 20.42, 153.99, 35.9] })).toEqual({
      kind: "center",
      center: [139.69, 35.69],
      zoom: CITY_FALLBACK_ZOOM,
    });
  });

  it("centres when there is no bbox, or it crosses the ±180° line", () => {
    expect(cityCamera({ center: [-81.2, 43] }).kind).toBe("center");
    expect(cityCamera({ center: [179.9, -16.5], bbox: [179.5, -17, -179.8, -16] }).kind).toBe("center");
  });
});

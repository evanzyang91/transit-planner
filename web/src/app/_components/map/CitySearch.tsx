"use client";

/**
 * "Jump to a city" — the search box of the "more cities" feature. It
 * is only rendered when useMoreCitiesFlag() is on (see that file for how to
 * switch it on).
 *
 * A globe button (top of the bottom-right map controls, above bird's-eye and
 * zoom) opens a small popover with a combobox: type a city, pick a
 * suggestion with the mouse or the keyboard, and the map flies there. The
 * camera move (flyMapToCity) is shared with Ask AI's jump_to_city action, so
 * a city is framed the same way however you got there.
 *
 * Data: Mapbox Geocoding, called from the browser with the public token —
 * like TransitMap's reverse geocoding. Request + parsing live in
 * ~/lib/city-geocoding.ts, shared with the server.
 *
 * 📖 Learn: the combobox pattern (an input that controls a listbox of
 * suggestions) — https://www.w3.org/WAI/ARIA/apg/patterns/combobox/
 */

import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import type { LngLatLike, Map as MapboxMap } from "mapbox-gl";

import {
  CITY_FALLBACK_ZOOM,
  CITY_MAX_ZOOM,
  CITY_SEARCH_LIMITS,
  cityCamera,
  cleanCityQuery,
  searchCities,
  type CityPlace,
} from "~/lib/city-geocoding";

/** Wait this long after the last keystroke before asking Mapbox (one request per pause, not per letter). */
const DEBOUNCE_MS = 250;
/** Room kept around a city's bbox when the map frames it. */
const CITY_PADDING_PX = 60;

// ── The camera move (also used by TransitMap for Ask AI's jump_to_city) ─────

/**
 * Fly the map to a city: fit its bbox when it is city-sized, otherwise centre
 * on it at a fixed zoom (the decision is cityCamera, which is unit-tested).
 * The user's current tilt and rotation are kept.
 */
export function flyMapToCity(map: MapboxMap, place: Pick<CityPlace, "center" | "bbox">): void {
  const camera = cityCamera(place);
  // Defaults: the city centre at the whole-city zoom.
  let center: LngLatLike = place.center;
  let zoom = CITY_FALLBACK_ZOOM;

  if (camera.kind === "center") {
    center = camera.center;
    zoom = camera.zoom;
  } else {
    // cameraForBounds works out which centre + zoom fit the bbox on THIS
    // screen, at the current tilt and rotation. It returns nothing when the
    // bbox can't fit (e.g. a tiny map) — then the defaults above are used.
    const fitted = map.cameraForBounds(camera.bounds, {
      padding: CITY_PADDING_PX,
      maxZoom: CITY_MAX_ZOOM,
      bearing: map.getBearing(),
      pitch: map.getPitch(),
    });
    if (fitted?.center !== undefined && typeof fitted.zoom === "number") {
      center = fitted.center;
      zoom = Math.min(fitted.zoom, CITY_MAX_ZOOM);
    }
  }

  // 📖 Learn: flyTo animates a zoom-out → pan → zoom-in "flight". Without
  // `essential: true`, Mapbox skips the animation for users whose system
  // asks for reduced motion — which is what we want.
  map.flyTo({ center, zoom });
}

// ── The search box ───────────────────────────────────────────────────────────

type SearchStatus = "idle" | "loading" | "done" | "error";

interface CitySearchProps {
  /** The public Mapbox token (NEXT_PUBLIC_MAPBOX_TOKEN). Empty → the box explains search is unavailable. */
  token: string;
  /** Called with the city the user picked. TransitMap flies the map there. */
  onPick: (place: CityPlace) => void;
}

export function CitySearch({ token, onPick }: CitySearchProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CityPlace[]>([]);
  const [status, setStatus] = useState<SearchStatus>("idle");
  /** Which suggestion the arrow keys point at (-1 = none). */
  const [activeIndex, setActiveIndex] = useState(-1);

  const buttonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // 📖 Learn: useId gives ids that are unique per component instance and the
  // same on server and client — needed because ARIA attributes point at ids.
  const baseId = useId();
  const popoverId = `${baseId}-popover`;
  const listboxId = `${baseId}-listbox`;
  const optionId = (index: number) => `${baseId}-option-${index}`;

  const cleanedQuery = cleanCityQuery(query);
  const queryTooShort = cleanedQuery.length < CITY_SEARCH_LIMITS.minQueryChars;
  // Derived instead of stored: old results are hidden the moment the query gets too short.
  const visibleResults = queryTooShort ? [] : results;
  const listVisible = open && visibleResults.length > 0;

  // Focus the input whenever the popover opens.
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // Debounced search. Every keystroke re-runs this effect; React first runs the
  // previous run's cleanup, which cancels its timer (so only the last pause
  // triggers a request) and aborts its request if one is still in flight (so a
  // slow answer for "Mon" can't overwrite the newer answer for "Montr").
  // 📖 Learn: debouncing — https://developer.mozilla.org/en-US/docs/Glossary/Debounce
  // 📖 Learn: AbortController — https://developer.mozilla.org/en-US/docs/Web/API/AbortController
  useEffect(() => {
    if (!open || queryTooShort || !token) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setStatus("loading");
      searchCities(cleanedQuery, { token, autocomplete: true, signal: controller.signal })
        .then((places) => {
          setResults(places);
          // Pre-select the best match, so Enter right away takes it.
          setActiveIndex(places.length > 0 ? 0 : -1);
          setStatus("done");
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return; // replaced by a newer search — not an error
          console.warn("[city-search] lookup failed:", error);
          setResults([]);
          setActiveIndex(-1);
          setStatus("error");
        });
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, cleanedQuery, queryTooShort, token]);

  function closePopover(returnFocus: boolean) {
    setOpen(false);
    setQuery("");
    setResults([]);
    setActiveIndex(-1);
    setStatus("idle");
    if (returnFocus) buttonRef.current?.focus();
  }

  function pick(place: CityPlace) {
    onPick(place);
    closePopover(true);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const count = visibleResults.length;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault(); // stop the cursor jumping to the end of the text
        if (count > 0) setActiveIndex((index) => (index + 1) % count); // wraps to the top
        break;
      case "ArrowUp":
        event.preventDefault();
        if (count > 0) setActiveIndex((index) => (index <= 0 ? count - 1 : index - 1)); // wraps to the bottom
        break;
      case "Enter": {
        event.preventDefault();
        const place = visibleResults[activeIndex] ?? visibleResults[0];
        if (place) pick(place);
        break;
      }
      case "Escape":
        event.preventDefault();
        // First Escape clears the text (and so the list); the second closes the popover.
        if (query !== "") {
          setQuery("");
          setActiveIndex(-1);
        } else {
          closePopover(true);
        }
        break;
    }
  }

  // Close when focus leaves the whole widget (Tab away, or a click on the map).
  // relatedTarget is the element receiving focus; null = something unfocusable.
  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    if (open) closePopover(false);
  }

  // One line under the input that says what is going on.
  let statusText = "";
  if (!token) statusText = "City search isn't available (no Mapbox token).";
  else if (queryTooShort) statusText = `Type at least ${CITY_SEARCH_LIMITS.minQueryChars} letters.`;
  else if (status === "loading" && visibleResults.length === 0) statusText = "Searching…";
  else if (status === "error") statusText = "City search isn't responding. Try again in a moment.";
  else if (status === "done" && visibleResults.length === 0) statusText = `No cities match "${cleanedQuery}".`;

  // Read out by screen readers when it changes (the list itself isn't announced).
  const liveText =
    status === "done" && visibleResults.length > 0
      ? `${visibleResults.length} ${visibleResults.length === 1 ? "city" : "cities"} found. Use the up and down arrows to choose.`
      : statusText;

  const activeOptionId = listVisible && activeIndex >= 0 ? optionId(activeIndex) : undefined;

  return (
    <div className="pointer-events-auto relative" onBlur={handleBlur}>
      <button
        ref={buttonRef}
        type="button"
        // Keep focus where it is on a mouse click: Safari never focuses a clicked
        // button, so the input's blur would close the popover and this click
        // would reopen it. Keyboard Enter/Space still work as normal.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => (open ? closePopover(false) : setOpen(true))}
        // Same look as its neighbours in the bottom-right map controls (bird's-eye, zoom):
        // 38 px, white, rounded-xl, dark when active.
        className={`flex h-9.5 w-9.5 items-center justify-center rounded-xl shadow transition-all ${
          open ? "bg-stone-800 text-white" : "bg-white text-stone-600 hover:bg-stone-50"
        }`}
        aria-label="Jump to a city"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        title="Jump to a city"
      >
        {/* Globe */}
        <svg viewBox="0 0 24 24" fill="none" className="h-4.5 w-4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18" />
          <path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z" />
        </svg>
      </button>

      {open && (
        <div
          id={popoverId}
          // A click anywhere in the popover except the input itself (a suggestion,
          // the header, the footer) must not take focus away from the input, or
          // the blur handler would close the popover before the click lands.
          onMouseDown={(event) => {
            if (event.target !== inputRef.current) event.preventDefault();
          }}
          // Opens to the LEFT of the button, bottom edges aligned (the button sits
          // in the bottom-right corner, so there is no room below or to the right).
          className="absolute bottom-0 right-full z-30 mr-2 w-72 overflow-hidden rounded-xl border border-[#D7D7D7] bg-white shadow-lg"
        >
          <div className="flex items-center justify-between px-4 pt-3 pb-2">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-stone-300">Jump to a city</p>
            {/* Indigo = app chrome (teal is reserved for AI surfaces). */}
            <span className="rounded-full bg-indigo-50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-indigo-500">
              preview
            </span>
          </div>

          <div className="relative mx-3 mb-2">
            {/* Magnifier */}
            <svg viewBox="0 0 16 16" fill="none" className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
              <circle cx="7" cy="7" r="4.5" />
              <path d="M10.5 10.5L14 14" />
            </svg>
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-label="Search for a city"
              aria-autocomplete="list"
              aria-expanded={listVisible}
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId}
              autoComplete="off"
              spellCheck={false}
              placeholder="Search for a city…"
              value={query}
              maxLength={CITY_SEARCH_LIMITS.maxQueryChars}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(-1);
                // Forget the last search's outcome, so "No cities match" isn't shown for text not searched yet.
                setStatus("idle");
              }}
              onKeyDown={handleKeyDown}
              className="h-10 w-full rounded-lg border border-stone-200 bg-white pl-8 pr-3 text-sm text-stone-800 outline-none placeholder:text-stone-400 focus:border-indigo-400"
            />
          </div>

          {/* Fixed height: the popover is anchored at its BOTTOM edge, so if it grew
              as results arrived, the input you are typing in would jump upwards. */}
          <div className="h-66 overflow-y-auto">
            {/* The listbox is always in the DOM (possibly empty) so aria-controls always points at something. */}
            <ul id={listboxId} role="listbox" aria-label="Cities">
              {visibleResults.map((place, index) => {
                const active = index === activeIndex;
                return (
                  <li
                    key={place.id}
                    id={optionId(index)}
                    role="option"
                    aria-selected={active}
                    onClick={() => pick(place)}
                    onMouseEnter={() => setActiveIndex(index)}
                    className={`flex cursor-pointer items-center gap-2.5 px-4 py-2 transition-colors ${active ? "bg-stone-100" : ""}`}
                  >
                    {/* Map pin */}
                    <svg viewBox="0 0 16 16" fill="none" className={`h-3.5 w-3.5 shrink-0 ${active ? "text-indigo-500" : "text-stone-300"}`} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M8 14s4.5-4.2 4.5-7.5a4.5 4.5 0 0 0-9 0C3.5 9.8 8 14 8 14z" />
                      <circle cx="8" cy="6.5" r="1.5" />
                    </svg>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-stone-800">{place.name}</span>
                      {place.detail && <span className="block truncate text-xs text-stone-400">{place.detail}</span>}
                    </span>
                  </li>
                );
              })}
            </ul>

            {statusText && <p className="px-4 py-2 text-xs text-stone-400">{statusText}</p>}
          </div>

          <p className="border-t border-stone-100 px-4 py-2 text-[11px] leading-snug text-stone-400">
            Map only for now: population, ridership and gap data cover Toronto.
          </p>

          {/* 📖 Learn: an aria-live region — screen readers announce its text whenever it changes. */}
          <p className="sr-only" aria-live="polite">
            {liveText}
          </p>
        </div>
      )}
    </div>
  );
}

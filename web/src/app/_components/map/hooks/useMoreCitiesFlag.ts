// The "more cities" feature flag: city search + Ask AI's jump_to_city.
//
// ON by default for everyone. The flag is kept (rather than deleted) so the
// feature can be hidden again by changing one line: DEFAULT_ON below.
// To switch it off for one browser, run this in the devtools console on the
// map page and reload:
//     localStorage.setItem("t_moreCities", "0")
// and to go back to the default:
//     localStorage.removeItem("t_moreCities")
//
// Why localStorage only (no ?cities=0 URL switch): use-page-view-tracker
// strips every query parameter from the address bar on load, before the map
// mounts, so the map never sees it. A URL switch would have to live in that
// tracker or in the inline script in app/layout.tsx (like ?m → skip_tracking).

import { useEffect, useState } from "react";

/** localStorage key — the same "t_" prefix as the other map toggles in TransitMap. */
export const MORE_CITIES_STORAGE_KEY = "t_moreCities";

/** Whether the feature is on when a browser has stored nothing. Set to false to hide it again. */
export const DEFAULT_ON = true;

/**
 * Read the flag from storage. "0" turns it off and "1" turns it on; anything
 * else (missing, or storage that throws because it is blocked in private
 * browsing / strict cookie settings) falls back to DEFAULT_ON. Takes the
 * storage as a parameter so it is unit-testable.
 */
export function readMoreCitiesFlag(storage: Pick<Storage, "getItem">): boolean {
  try {
    const stored = storage.getItem(MORE_CITIES_STORAGE_KEY);
    if (stored === "0") return false;
    if (stored === "1") return true;
    return DEFAULT_ON;
  } catch {
    return DEFAULT_ON;
  }
}

export function useMoreCitiesFlag(): boolean {
  // Starts at DEFAULT_ON: the server-rendered HTML and the first browser render
  // must match, and localStorage only exists in the browser — so a stored
  // override is read after mount, like TransitMap's other "Restore toggles
  // from localStorage" effect. Starting at the default (not false) means the
  // globe button is there from the first paint instead of popping in.
  // 📖 Learn: hydration mismatch — https://react.dev/reference/react-dom/client/hydrateRoot#handling-different-client-and-server-content
  const [enabled, setEnabled] = useState(DEFAULT_ON);

  useEffect(() => {
    setEnabled(readMoreCitiesFlag(window.localStorage));
  }, []);

  return enabled;
}

import { describe, expect, it } from "vitest";

import { DEFAULT_ON, MORE_CITIES_STORAGE_KEY, readMoreCitiesFlag } from "./useMoreCitiesFlag";

/** A stand-in for localStorage holding at most the one key the flag reads. */
function storageWith(value: string | null): Pick<Storage, "getItem"> {
  return { getItem: (key) => (key === MORE_CITIES_STORAGE_KEY ? value : null) };
}

describe("readMoreCitiesFlag", () => {
  it("is ON by default (nothing stored)", () => {
    expect(DEFAULT_ON).toBe(true);
    expect(readMoreCitiesFlag(storageWith(null))).toBe(true);
  });

  it('is OFF only for exactly "0" under t_moreCities', () => {
    expect(MORE_CITIES_STORAGE_KEY).toBe("t_moreCities");
    expect(readMoreCitiesFlag(storageWith("0"))).toBe(false);
    expect(readMoreCitiesFlag(storageWith("1"))).toBe(true);
    // Anything unrecognised falls back to the default rather than switching it off
    expect(readMoreCitiesFlag(storageWith("false"))).toBe(DEFAULT_ON);
  });

  it("falls back to the default when storage is blocked and throws", () => {
    const blocked: Pick<Storage, "getItem"> = {
      getItem: () => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    };
    expect(readMoreCitiesFlag(blocked)).toBe(DEFAULT_ON);
  });
});

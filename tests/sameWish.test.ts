import { describe, expect, it } from "vitest";
import { demoSameCount, glowLevel, isPopular, POPULAR_MIN } from "../src/services/sameWish";

describe("같은 소원", () => {
  it("기준 개수부터 흐름에 오르고, 많을수록 더 밝다 (최대 1)", () => {
    expect(isPopular(POPULAR_MIN - 1)).toBe(false);
    expect(isPopular(POPULAR_MIN)).toBe(true);
    expect(glowLevel(POPULAR_MIN - 1)).toBe(0);
    expect(glowLevel(POPULAR_MIN)).toBeGreaterThan(0);
    expect(glowLevel(20)).toBeGreaterThan(glowLevel(10));
    expect(glowLevel(1000)).toBe(1);
  });

  it("예시 개수는 개발 모드에서만, 같은 소원이면 항상 같은 값", () => {
    expect(demoSameCount("seed-dal-3", false)).toBe(0);
    expect(demoSameCount("seed-dal-3", true)).toBe(demoSameCount("seed-dal-3", true));
    const ids = Array.from({ length: 200 }, (_, i) => `seed-x-${i}`);
    const popular = ids.filter((id) => isPopular(demoSameCount(id, true))).length;
    expect(popular).toBeGreaterThan(20);
    expect(popular).toBeLessThan(120);
  });
});

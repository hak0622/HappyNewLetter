import { describe, expect, it } from "vitest";
import { demoSameCount, isPopular, POPULAR_MIN } from "../src/services/sameWish";

describe("같은 소원", () => {
  it("기준 개수부터 인기 소원이다", () => {
    expect(isPopular(POPULAR_MIN - 1)).toBe(false);
    expect(isPopular(POPULAR_MIN)).toBe(true);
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

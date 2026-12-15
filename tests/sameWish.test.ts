import { describe, expect, it } from "vitest";
import { isPopular, POPULAR_MIN } from "../src/services/sameWish";

describe("같은 소원", () => {
  it("기준 개수부터 인기 소원이다", () => {
    expect(isPopular(POPULAR_MIN - 1)).toBe(false);
    expect(isPopular(POPULAR_MIN)).toBe(true);
  });
});

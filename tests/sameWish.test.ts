import { describe, expect, it } from "vitest";
import { demoSameCount, glowLevel, isPopular, POPULAR_MIN } from "../src/services/sameWish";
import { LANE_SIZE, laneItems, type SkyItem } from "../src/services/skyItems";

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

describe("함께 비는 소원 레인", () => {
  const item = (id: string, seed: boolean, mine = false): SkyItem => ({ id, nickname: "n", wish: id, character: "dal", seed, mine });
  const seeds = Array.from({ length: 12 }, (_, i) => item(`seed-dal-${i}`, true));

  it("같은 소원이 없으면 준비한 소원으로만 채우고 숫자는 0", () => {
    const lane = laneItems([...seeds, item("real-1", false)], () => 0);
    expect(lane).toHaveLength(LANE_SIZE);
    expect(lane.every((x) => x.item.seed && x.same === 0)).toBe(true);
  });

  it("같은 소원을 받은 소원이 많은 순으로 먼저, 나머지만 준비한 소원", () => {
    const counts: Record<string, number> = { "real-1": 2, "real-2": 7, "seed-dal-3": 1 };
    const lane = laneItems([...seeds, item("real-1", false), item("real-2", false)], (id) => counts[id] ?? 0);
    expect(lane.slice(0, 3).map((x) => [x.item.id, x.same])).toEqual([["real-2", 7], ["real-1", 2], ["seed-dal-3", 1]]);
    expect(lane.slice(3).every((x) => x.item.seed && x.same === 0)).toBe(true);
    expect(lane).toHaveLength(LANE_SIZE);
  });

  it("진짜 소원이 가득 차면 준비한 소원은 빠지고, 내 소원은 오르지 않는다", () => {
    const reals = Array.from({ length: 10 }, (_, i) => item(`real-${i}`, false));
    const lane = laneItems([item("mine", false, true), ...reals, ...seeds], (id) => (id.startsWith("seed") ? 0 : 3));
    expect(lane).toHaveLength(LANE_SIZE);
    expect(lane.some((x) => x.item.seed || x.item.mine)).toBe(false);
  });
});

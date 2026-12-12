import { describe, expect, it } from "vitest";
import { JUMP_MAX_DISTANCE, JUMP_MAX_HEIGHT } from "../src/game/constants";
import { COURSE, isOverGround, sizeOf } from "../src/game/course";
import { SEED_WISHES } from "../src/data/seedWishes";
import { checkWish } from "../src/services/filter";

/** 레벨 설계 규칙: 넘을 수 없는 장애물·건널 수 없는 구덩이가 없어야 한다 */
describe("코스 설계 규칙", () => {
  const pits = COURSE.ground.slice(1).map((seg, i) => [COURSE.ground[i][1], seg[0]] as const);

  it("장애물 높이는 점프 최대 높이의 60% 이하", () => {
    for (const o of COURSE.obstacles) {
      const height = o.keys.reduce((sum, k) => sum + sizeOf(k).h - 6, 0);
      expect(height, `x=${o.x}`).toBeLessThanOrEqual(JUMP_MAX_HEIGHT * 0.6);
    }
  });

  it("구덩이는 발판을 거쳐 한 번에 건널 수 있는 간격 (최대 거리의 75% 이하)", () => {
    for (const [a, b] of pits) {
      const stops = COURSE.platforms
        .filter((p) => p.x >= a && p.x <= b)
        .flatMap((p) => [p.x, p.x + sizeOf(p.key).w]);
      const points = [a, ...stops, b];
      for (let i = 0; i < points.length; i += 2) {
        expect(points[i + 1] - points[i], `구덩이 ${a}-${b}`).toBeLessThanOrEqual(JUMP_MAX_DISTANCE * 0.75);
      }
    }
  });

  it("발판 높이는 점프로 올라갈 수 있는 높이 (최대 높이의 75% 이하, 직전 단보다)", () => {
    let prevRise = 0;
    for (const p of [...COURSE.platforms].sort((x, y) => x.x - y.x)) {
      expect(p.rise - Math.min(prevRise, p.rise), `x=${p.x}`).toBeLessThanOrEqual(JUMP_MAX_HEIGHT * 0.75);
      prevRise = p.rise;
    }
  });

  it("모든 구덩이 앞 700px 안에 체크포인트가 있다", () => {
    for (const [a] of pits) {
      const cp = COURSE.checkpoints.filter((c) => c <= a).pop()!;
      expect(a - cp, `구덩이 ${a}`).toBeLessThanOrEqual(700);
    }
  });

  it("장식·장애물·체크포인트·홍살문은 바닥 위에 있다", () => {
    for (const d of COURSE.decor) expect(isOverGround(COURSE, d.x), `${d.key} x=${d.x}`).toBe(true);
    for (const o of COURSE.obstacles) expect(isOverGround(COURSE, o.x), `x=${o.x}`).toBe(true);
    for (const c of COURSE.checkpoints) expect(isOverGround(COURSE, c), `cp x=${c}`).toBe(true);
    expect(isOverGround(COURSE, COURSE.gateX)).toBe(true);
  });
});

describe("씨앗 소원", () => {
  it("150개 안팎이고 모두 입력 규칙을 통과", () => {
    expect(SEED_WISHES.length).toBeGreaterThanOrEqual(150);
    for (const w of SEED_WISHES) expect(checkWish(w.wish), w.wish).toEqual({ ok: true });
    expect(new Set(SEED_WISHES.map((w) => w.wish)).size).toBe(SEED_WISHES.length);
  });
});

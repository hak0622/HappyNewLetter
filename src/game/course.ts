import { GROUND_Y } from "./constants";

/** 오브젝트 원본 크기(px). 게임에서도 1배로 그린다 */
export const OBJECT_SIZES = {
  berry_bush_round: [139, 104],
  berry_bush_wide: [131, 96],
  candy_cane: [66, 131],
  christmas_tree: [258, 340],
  cottage_large_wreath: [335, 309],
  cottage_medium: [239, 238],
  cottage_small: [313, 275],
  gift_blue: [59, 64],
  gift_green: [60, 62],
  gift_red: [64, 60],
  gift_sack: [71, 94],
  hanging_lantern_post: [100, 159],
  korean_hongsalmun_gate: [271, 250],
  lamppost_bow_short: [73, 259],
  lamppost_bow_tall: [67, 307],
  rock_snow_clump: [72, 60],
  snow_mound_large: [165, 81],
  snow_pine_large: [190, 275],
  snow_pine_small: [150, 190],
  snow_shrub_berry: [105, 58],
  snow_shrub_small: [124, 47],
  snowman: [143, 180],
  stone_platform_long: [528, 98],
  stone_platform_medium: [191, 96],
  stone_platform_short: [195, 92],
  stone_platform_slope: [135, 96],
  stone_platform_tiny: [115, 64],
  village_shop: [256, 249],
  wood_fence_long: [277, 82],
  wood_fence_short: [200, 75],
  wood_signpost: [47, 124],
} as const satisfies Record<string, readonly [number, number]>;

export type ObjectKey = keyof typeof OBJECT_SIZES;
export type PlatformKey = Extract<ObjectKey, `stone_platform_${string}`>;

/** 발판 그림 위쪽 눈 부분 두께. 이 아래가 밟는 면이다 */
export const PLATFORM_SURFACE_OFFSET = 12;

export interface Obstacle {
  /** 아래에서 위로 쌓는다 (예: 선물 두 개) */
  keys: ObjectKey[];
  x: number;
}

export interface Platform {
  key: PlatformKey;
  /** 왼쪽 끝 x */
  x: number;
  /** 밟는 면 높이 (GROUND_Y 기준 위로 얼마나) */
  rise: number;
}

export interface Decor {
  key: ObjectKey;
  x: number;
}

export interface Section {
  name: string;
  from: number;
}

export interface Course {
  length: number;
  /** 홍살문 중심 x (도착 지점) */
  gateX: number;
  /** 바닥 조각 [시작, 끝]. 조각 사이가 구덩이 */
  ground: [number, number][];
  platforms: Platform[];
  obstacles: Obstacle[];
  decor: Decor[];
  /** 출발 위치 x. 이보다 왼쪽으로는 못 간다 (화면 왼쪽 이동 버튼에 캐릭터가 가리지 않게) */
  startX: number;
  minX: number;
  /** 체크포인트(등불 기둥) x. 첫 번째는 출발점 */
  checkpoints: number[];
  sections: Section[];
}

/**
 * 손으로 짠 고정 맵. 출발 밤길 → 크리스마스 마을 → 눈 숲길 → 해돋이 도착.
 * 난이도: 밤길(장애물만) → 마을(작은 구덩이) → 숲길(발판 구덩이) → 해돋이(쉬운 마무리)
 */
export const COURSE: Course = {
  length: 15400,
  gateX: 14800,
  startX: 620,
  minX: 440,
  sections: [
    { name: "출발 밤길", from: 0 },
    { name: "크리스마스 마을", from: 3600 },
    { name: "눈 숲길", from: 8600 },
    { name: "해돋이 길", from: 13200 },
  ],
  ground: [
    [-400, 5650],
    [5850, 6950],
    [7400, 9700],
    [10450, 11250],
    [11470, 12500],
    [12950, 15800],
  ],
  platforms: [
    { key: "stone_platform_tiny", x: 7110, rise: 90 },
    { key: "stone_platform_short", x: 9800, rise: 120 },
    { key: "stone_platform_medium", x: 10140, rise: 190 },
    { key: "stone_platform_tiny", x: 12660, rise: 60 },
  ],
  obstacles: [
    // 출발 밤길: 장애물만 (연습)
    { keys: ["rock_snow_clump"], x: 900 },
    { keys: ["snow_shrub_small"], x: 1500 },
    { keys: ["rock_snow_clump"], x: 2100 },
    { keys: ["snow_mound_large"], x: 2700 },
    { keys: ["rock_snow_clump"], x: 3250 },
    // 크리스마스 마을
    { keys: ["gift_red"], x: 4000 },
    { keys: ["gift_blue", "gift_green"], x: 4600 },
    { keys: ["gift_sack"], x: 5100 },
    { keys: ["gift_green"], x: 6300 },
    { keys: ["gift_red", "gift_blue"], x: 7800 },
    { keys: ["gift_sack"], x: 8250 },
    // 눈 숲길
    { keys: ["snow_mound_large"], x: 8950 },
    { keys: ["rock_snow_clump"], x: 9300 },
    { keys: ["rock_snow_clump"], x: 10700 },
    { keys: ["snow_mound_large"], x: 10900 },
    { keys: ["rock_snow_clump"], x: 11800 },
    { keys: ["rock_snow_clump", "rock_snow_clump"], x: 12100 },
    { keys: ["snow_mound_large"], x: 13050 },
  ],
  checkpoints: [520, 5450, 6750, 9500, 11050, 12300, 13400],
  decor: [
    // 출발 밤길
    { key: "wood_signpost", x: 760 },
    { key: "lamppost_bow_tall", x: 300 },
    { key: "wood_fence_long", x: 1150 },
    { key: "lamppost_bow_short", x: 1300 },
    { key: "wood_fence_short", x: 1850 },
    { key: "lamppost_bow_tall", x: 2350 },
    { key: "snow_shrub_berry", x: 2520 },
    { key: "lamppost_bow_short", x: 3000 },
    { key: "wood_fence_long", x: 3450 },
    // 크리스마스 마을
    { key: "cottage_small", x: 3900 },
    { key: "christmas_tree", x: 4330 },
    { key: "candy_cane", x: 4480 },
    { key: "cottage_medium", x: 4880 },
    { key: "village_shop", x: 5300 },
    { key: "cottage_large_wreath", x: 6200 },
    { key: "candy_cane", x: 6520 },
    { key: "christmas_tree", x: 6800 },
    { key: "snowman", x: 7600 },
    { key: "cottage_small", x: 8020 },
    { key: "candy_cane", x: 8380 },
    { key: "wood_fence_short", x: 8520 },
    // 눈 숲길
    { key: "snow_pine_large", x: 8750 },
    { key: "berry_bush_round", x: 9120 },
    { key: "snow_pine_small", x: 9420 },
    { key: "snow_pine_large", x: 10580 },
    { key: "snow_shrub_berry", x: 10800 },
    { key: "berry_bush_wide", x: 11130 },
    { key: "snow_pine_small", x: 11650 },
    { key: "snow_pine_large", x: 11960 },
    { key: "berry_bush_round", x: 12230 },
    { key: "snow_pine_large", x: 13150 },
    // 해돋이 길
    { key: "snow_pine_small", x: 13560 },
    { key: "lamppost_bow_short", x: 13950 },
    { key: "snow_shrub_small", x: 14200 },
    { key: "lamppost_bow_short", x: 14480 },
    { key: "snow_pine_small", x: 15180 },
  ],
};

export function sizeOf(key: ObjectKey): { w: number; h: number } {
  const [w, h] = OBJECT_SIZES[key];
  return { w, h };
}

/** 발판 밟는 면의 y */
export function platformSurfaceY(p: Platform): number {
  return GROUND_Y - p.rise;
}

/** 가장 가까운 지난 체크포인트 */
export function lastCheckpointBefore(course: Course, x: number): number {
  let best = course.checkpoints[0];
  for (const cp of course.checkpoints) if (cp <= x) best = cp;
  return best;
}

export function isOverGround(course: Course, x: number): boolean {
  return course.ground.some(([a, b]) => x >= a && x <= b);
}

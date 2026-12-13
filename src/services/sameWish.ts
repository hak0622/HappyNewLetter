/**
 * "같은 소원" 개수.
 * 진짜 개수는 서버(2단계 Firebase)에서 센다. 지금은 내가 누른 것(이 기기)만 알 수 있어서,
 * 개발 모드에서만 화면 확인용 예시 개수를 더한다 (배포 빌드에서는 0).
 */

/** 이 개수 이상이면 인기 소원: 등불이 커지고 밝아지기 시작하고, 내 언덕에 "모두의 소원에서 빛나고 있어요"가 뜬다 */
export const POPULAR_MIN = 5;
/** 등불이 최대로 커지고 밝아지는 개수 */
const GLOW_MAX = 30;

export function demoSameCount(id: string, enabled: boolean): number {
  if (!enabled) return 0;
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  // 대략 4개 중 1개가 5개 이상이 되도록
  const r = h % 100;
  return r < 25 ? POPULAR_MIN + (h % 26) : h % POPULAR_MIN;
}

/** 0(보통) ~ 1(최대): 등불 크기·밝기에 쓴다 */
export function glowLevel(count: number): number {
  if (count < POPULAR_MIN) return 0;
  return 0.35 + 0.65 * Math.min(1, (count - POPULAR_MIN) / (GLOW_MAX - POPULAR_MIN));
}

export function isPopular(count: number): boolean {
  return count >= POPULAR_MIN;
}

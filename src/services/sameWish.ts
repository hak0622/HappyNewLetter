/** "같은 소원" 기준. 진짜 개수는 서버(same 컬렉션)에서 센다 */

/** 이 개수 이상이면 인기 소원: 내 우체통에 "모두의 소원에서 빛나고 있어요"가 뜬다 */
export const POPULAR_MIN = 5;

export function isPopular(count: number): boolean {
  return count >= POPULAR_MIN;
}

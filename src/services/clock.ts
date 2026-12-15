/**
 * 지금 시각. 편지가 열리는 시각(1월 1일 0시)과 비교할 때 쓴다.
 * 개발 중에는 주소에 ?time=2027-01-01T00:00:05%2B09:00 처럼 시각을 넣어 그때로 흉내 낼 수 있다 (출시 빌드에서는 늘 꺼져 있다).
 * 실제로 편지를 여는 것은 서버 시간(보안 규칙의 request.time)으로 막으니, 기기 시계를 바꿔도 미리 열 수는 없다.
 */
let offset = 0;

if (import.meta.env.DEV && typeof location !== "undefined") {
  const t = new URLSearchParams(location.search).get("time");
  const at = t ? Date.parse(t) : NaN;
  if (!Number.isNaN(at)) offset = at - Date.now();
}

export function now(): number {
  return Date.now() + offset;
}

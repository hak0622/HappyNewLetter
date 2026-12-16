import { Environment } from "@apps-in-toss/web-framework";

/** 토스 앱 웹뷰 안에서 열렸는지 (SDK도 같은 값으로 판단한다) */
export const inToss = typeof window !== "undefined" && (window as { ReactNativeWebView?: unknown }).ReactNativeWebView != null;

/**
 * 콘솔 테스트(테스트 푸시·QR, intoss-private)로 열렸는지.
 * 출시 앱은 <appName>.apps.tossmini.com, 테스트는 <appName>.private-apps.tossmini.com 에서 열린다
 * (앱인토스 debugger-client도 같은 규칙으로 판단한다).
 * 테스트 버전은 테스트 서버와 따로 된 기기 저장소를 써서, 출시 앱의 데이터를 건드리지 않는다
 */
export const isTestHost = inToss && typeof location !== "undefined" && location.hostname.endsWith(".private-apps.tossmini.com");

/**
 * 앱을 열 때 받은 값.
 *  - 브라우저: 주소의 ?hill=ID
 *  - 토스 앱: intoss://haemaji-wish?hill=ID 로 열렸으면 그 값.
 *    출시 전 테스트 링크(intoss-private://…&queryParams={"hill":"ID"})도 읽는다
 */
export const launchParams: URLSearchParams = readLaunchParams();

function readLaunchParams(): URLSearchParams {
  const out = new URLSearchParams(location.search);
  if (!inToss) return out;
  try {
    const url = new URL(Environment.initialURL);
    url.searchParams.forEach((v, k) => {
      if (k !== "queryParams" && !out.has(k)) out.set(k, v);
    });
    const extra = url.searchParams.get("queryParams");
    if (extra) {
      for (const [k, v] of Object.entries(JSON.parse(extra) as Record<string, unknown>)) {
        if (!out.has(k) && (typeof v === "string" || typeof v === "number")) out.set(k, String(v));
      }
    }
  } catch {
    // 시작 주소가 없거나 모양이 달라도 앱은 처음 화면으로 열면 된다
  }
  return out;
}

/**
 * 개발용 주소 값 (?visit, ?emu, ?prod, ?dev, ?safe, ?debug).
 * 개발 서버는 기본으로 이 기기에만 저장한다. 실제 서버는 ?prod 일 때만 (src/services/store.ts)
 * 출시 빌드에서는 늘 false. 공유 링크에 붙여 넣어도 켜지지 않는다
 */
export function devFlag(name: string): boolean {
  return import.meta.env.DEV && launchParams.has(name);
}

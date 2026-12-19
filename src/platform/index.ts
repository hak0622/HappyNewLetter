import { randomId } from "../services/id";
import type { JourneyEvent } from "../services/journey";
import { devFlag, inToss, launchParams } from "./launch";
import { createTossPlatform } from "./toss";

export { devFlag, launchParams } from "./launch";

/**
 * 앱인토스 SDK와 맞닿는 부분을 한곳에 모은 래퍼.
 *  - 토스 앱 안: @apps-in-toss/web-framework 구현 (toss.ts)
 *  - 그 밖(개발 중 브라우저): 아래 브라우저 구현
 */

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export type HapticKind = "light" | "medium" | "success";

/** 핵심 지표용 행동 이름 */
export type TrackEvent =
  | "hill_create" // 언덕을 만들었다 (대표 전환)
  | "hill_share" // 내 언덕 응원을 부탁하려고 공유했다
  | "cheer_send" // 다른 사람 언덕에 응원 등불을 달았다
  | "welcome_browse" // 소개 화면에서 언덕을 만들기 전에 모두의 소원부터 봤다
  | JourneyEvent; // 단계별 도착, 머문 시간, 실패

export interface Platform {
  readonly name: "browser" | "apps-in-toss";
  setPortrait(): Promise<void>;
  getSafeArea(): Insets;
  subscribeSafeArea(cb: (insets: Insets) => void): () => void;
  getUserKey(): Promise<string>;
  storage: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    remove(key: string): Promise<void>;
  };
  onBack(cb: () => void): () => void;
  close(): Promise<void>;
  haptic(kind: HapticKind): void;
  /**
   * 핵심 지표용 행동 기록 (콘솔 '분석 > 이벤트'와 '핵심 지표'에서 이 이름으로 본다).
   * 기록이 실패해도 앱 동작을 막지 않는다. 닉네임·소원 같은 개인 내용은 넣지 않는다
   */
  track(name: TrackEvent, params?: Record<string, string | number | boolean>): void;
  /** 공유하기. 공유 창을 띄웠으면 "shared", 링크를 복사했으면 "copied" */
  share(opts: { title: string; text: string; url: string }): Promise<"shared" | "copied" | "failed">;
  /** 친구가 내 언덕에 들어올 링크 (토스 앱에서는 토스 공유 링크) */
  hillLink(hillId: string): Promise<string>;
}

const STORAGE_PREFIX = "haemaji:";

/** ?safe=top,right,bottom,left (CSS px)로 가짜 Safe Area를 줄 수 있다 (개발용) */
function readSafeParam(): Insets | null {
  if (!devFlag("safe")) return null;
  const raw = launchParams.get("safe") ?? "";
  const [top = 0, right = 0, bottom = 0, left = 0] = raw.split(",").map((v) => Number(v) || 0);
  return { top, right, bottom, left };
}

function readCssEnvInsets(): Insets {
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:fixed;visibility:hidden;pointer-events:none;" +
    "padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  const insets = {
    top: parseFloat(cs.paddingTop) || 0,
    right: parseFloat(cs.paddingRight) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
    left: parseFloat(cs.paddingLeft) || 0,
  };
  probe.remove();
  return insets;
}

function createBrowserPlatform(): Platform {
  const fake = readSafeParam();
  return {
    name: "browser",
    async setPortrait() {
      // 브라우저에서는 화면 방향을 고정할 수 없다. 넓은 화면에서는 가운데에 폰 너비로 보여 준다(CSS).
    },
    getSafeArea() {
      return fake ?? readCssEnvInsets();
    },
    subscribeSafeArea(cb) {
      const handler = () => cb(fake ?? readCssEnvInsets());
      window.addEventListener("resize", handler);
      return () => window.removeEventListener("resize", handler);
    },
    async getUserKey() {
      // 개발용: ?visit 이면 탭마다 다른 사람으로 친다 (친구 응원 흉내)
      if (devFlag("visit")) {
        let k = sessionStorage.getItem(STORAGE_PREFIX + "visitKey");
        if (!k) {
          k = "visit-" + randomId();
          sessionStorage.setItem(STORAGE_PREFIX + "visitKey", k);
        }
        return k;
      }
      const key = STORAGE_PREFIX + "devUserKey";
      let v = localStorage.getItem(key);
      if (!v) {
        v = "dev-" + randomId();
        localStorage.setItem(key, v);
      }
      return v;
    },
    storage: {
      async get(key) {
        return localStorage.getItem(STORAGE_PREFIX + key);
      },
      async set(key, value) {
        localStorage.setItem(STORAGE_PREFIX + key, value);
      },
      async remove(key) {
        localStorage.removeItem(STORAGE_PREFIX + key);
      },
    },
    onBack(cb) {
      // 브라우저에서는 Esc 키를 안드로이드 뒤로가기 대신 쓴다
      const handler = (e: KeyboardEvent) => {
        if (e.key === "Escape") cb();
      };
      window.addEventListener("keydown", handler);
      return () => window.removeEventListener("keydown", handler);
    },
    async close() {
      window.dispatchEvent(new CustomEvent("platform:close-unsupported"));
    },
    async share(opts) {
      try {
        if (navigator.share) {
          await navigator.share(opts);
          return "shared";
        }
      } catch (e) {
        if ((e as Error).name === "AbortError") return "failed";
      }
      try {
        await navigator.clipboard.writeText(opts.url);
        return "copied";
      } catch {
        // http(내부망 주소)에서는 clipboard API가 없다 → 예전 방식으로 복사
        const ta = document.createElement("textarea");
        ta.value = opts.url;
        ta.style.cssText = "position:fixed;opacity:0";
        document.body.append(ta);
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        return ok ? "copied" : "failed";
      }
    },
    async hillLink(hillId) {
      // 개발 중에는 같은 브라우저의 다른 탭에서 친구처럼 열리게 visit를 붙인다 (탭마다 다른 사람)
      const dev = import.meta.env.DEV;
      const emu = devFlag("emu");
      // 친구 탭도 나와 같은 서버(흉내 / 에뮬레이터 / 실제)를 쓰게 한다
      const visit = dev ? "&visit" + (emu ? "&emu" : devFlag("prod") ? "&prod" : "") : "";
      // 맥에서 localhost로 열어 둔 상태면, 같은 와이파이의 폰에서도 열리게 맥의 와이파이 주소로 바꾼다
      // (에뮬레이터는 이 맥에서만 열리므로 그대로 둔다)
      const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
      const origin = dev && local && !emu && __DEV_LAN_HOST__ ? `${location.protocol}//${__DEV_LAN_HOST__}:${location.port}` : location.origin;
      return `${origin}${location.pathname}?hill=${encodeURIComponent(hillId)}${visit}`;
    },
    haptic(kind) {
      const ms = kind === "light" ? 8 : kind === "medium" ? 15 : 30;
      // 사용자가 화면을 한 번이라도 누른 뒤에만 (브라우저 정책)
      if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(ms);
    },
    track(name, params) {
      // 브라우저에서는 보내지 않고 개발용으로만 보여 준다
      console.debug("[track]", name, params ?? {});
    },
  };
}

export const platform: Platform = inToss ? createTossPlatform() : createBrowserPlatform();

/** 개발용: Safe Area와 프레임워크 X 버튼 위치를 화면에 표시 (?safe=... 또는 ?debug) */
export function shouldShowSafeAreaDebug(): boolean {
  return devFlag("safe") || devFlag("debug");
}

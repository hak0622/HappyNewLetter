import { randomId } from "../services/id";

/**
 * 앱인토스 SDK와 맞닿는 부분을 한곳에 모은 래퍼.
 * 지금은 브라우저 구현만 있다. 3단계에서 @apps-in-toss/web-framework 구현으로 바꾼다.
 * (Screen.setOrientation, share, SafeAreaInsets/SafeArea.subscribe, User.getAnonymousKey,
 *  Storage, graniteEvent backEvent, Screen.close, Device.triggerHaptic)
 */

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export type HapticKind = "light" | "medium" | "success";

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
  /** 공유하기. 공유 창을 띄웠으면 "shared", 링크를 복사했으면 "copied" */
  share(opts: { title: string; text: string; url: string }): Promise<"shared" | "copied" | "failed">;
  /** 친구가 내 언덕에 들어올 링크 */
  hillLink(hillId: string): string;
}

const STORAGE_PREFIX = "haemaji:";

/** ?safe=top,right,bottom,left (CSS px)로 가짜 Safe Area를 줄 수 있다 (개발용) */
function readSafeParam(): Insets | null {
  const raw = new URLSearchParams(location.search).get("safe");
  if (!raw) return null;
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
      if (new URLSearchParams(location.search).has("visit")) {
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
    hillLink(hillId) {
      // 개발 중에는 같은 브라우저의 다른 탭에서 친구처럼 열리게 visit를 붙인다 (탭마다 다른 사람)
      const dev = import.meta.env.DEV;
      const emu = new URLSearchParams(location.search).has("emu");
      const visit = dev ? "&visit" + (emu ? "&emu" : "") : "";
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
  };
}

export const platform: Platform = createBrowserPlatform();

/** 개발용: Safe Area와 프레임워크 X 버튼 위치를 화면에 표시 (?safe=... 또는 ?debug) */
export function shouldShowSafeAreaDebug(): boolean {
  const p = new URLSearchParams(location.search);
  return p.has("safe") || p.has("debug");
}

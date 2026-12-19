import { Analytics, generateHapticFeedback, graniteEvent, SafeArea, Screen, Share, Storage, type HapticFeedbackType } from "@apps-in-toss/web-framework";
import type { HapticKind, Insets, Platform } from "./index";
import { isTestHost } from "./launch";

/** 콘솔에 등록한 appName. apps-in-toss.config.ts와 같아야 한다 */
const APP_NAME = "haemaji-wish";
/** 공유 링크 미리보기 그림 (1200×600). og/ 폴더를 Firebase Hosting에 올린 주소다 */
const OG_IMAGE_URL = "https://haemaji-wishroad.web.app/og-image.jpg";
/** 테스트 버전은 저장소 이름을 따로 둔다. 토스 앱 저장소는 테스트·출시가 같이 써서, 섞이면 내 우체통·열쇠가 엉킨다 */
const STORAGE_PREFIX = isTestHost ? "haemaji-test:" : "haemaji:";

const HAPTIC: Record<HapticKind, HapticFeedbackType> = {
  light: "tickWeak",
  medium: "tap",
  success: "success",
};

/**
 * 비게임 미니앱은 흰 네비게이션 바가 위에 있고, 웹뷰는 그 바 아래에서 시작한다.
 * SafeArea의 top(상태 표시줄 높이)을 또 더하면 화면이 그만큼 아래로 밀린다 → top은 0
 */
function belowNavBar(i: Insets): Insets {
  return { top: 0, right: i.right, bottom: i.bottom, left: i.left };
}

/** 토스 앱 안에서 쓰는 구현 (@apps-in-toss/web-framework) */
export function createTossPlatform(): Platform {
  return {
    name: "apps-in-toss",
    async setPortrait() {
      // 비게임 미니앱은 세로 화면이 기본이다. 앱 전체 방향을 바꾸지 않는다
    },
    getSafeArea() {
      return belowNavBar(SafeArea.get());
    },
    subscribeSafeArea(cb) {
      return SafeArea.subscribe({ onEvent: (i) => cb(belowNavBar(i)) });
    },
    async getUserKey() {
      // Firebase를 쓰면 익명 로그인 uid로 사람을 구분한다. 이 값은 Firebase 설정이 없을 때만 쓴다
      const key = STORAGE_PREFIX + "deviceKey";
      let v = await Storage.getItem(key);
      if (!v) {
        v = "device-" + crypto.randomUUID();
        await Storage.setItem(key, v);
      }
      return v;
    },
    storage: {
      get: (key) => Storage.getItem(STORAGE_PREFIX + key),
      set: (key, value) => Storage.setItem(STORAGE_PREFIX + key, value),
      remove: (key) => Storage.removeItem(STORAGE_PREFIX + key),
    },
    onBack(cb) {
      // 구독하면 토스 기본 뒤로가기(바로 닫기)가 막히고 cb가 대신 불린다.
      // 첫 화면에서는 cb가 "나갈까요?" 확인 뒤 close()를 부른다
      return graniteEvent.addEventListener("backEvent", {
        onEvent: cb,
        onError: (e) => console.error(e),
      });
    },
    close() {
      return Screen.close();
    },
    async share(opts) {
      try {
        await Share.sendMessage({ message: `${opts.text}\n${opts.url}` });
        return "shared";
      } catch (e) {
        console.error(e);
        return "failed";
      }
    },
    async hillLink(hillId) {
      // 출시 전에는 intoss:// 링크가 열리지 않는다. 테스트는 콘솔 QR 링크에 queryParams를 붙여서 한다
      return Share.createLink({ path: `intoss://${APP_NAME}?hill=${encodeURIComponent(hillId)}`, ogImageUrl: OG_IMAGE_URL });
    },
    haptic(kind) {
      void generateHapticFeedback({ type: HAPTIC[kind] }).catch(() => {});
    },
    track(name, params) {
      // 콘솔 테스트 버전에서 누른 것이 출시 앱 숫자에 섞이지 않게 보내지 않는다
      if (isTestHost) return console.info("[기록]", name, params ?? {});
      try {
        void Analytics.log({ log_name: name, log_type: "event", params: params ?? {} })?.catch(() => {});
      } catch {
        // 지원하지 않는 토스 앱 버전이면 기록하지 않는다
      }
    },
  };
}

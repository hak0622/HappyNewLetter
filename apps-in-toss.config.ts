import { defineConfig } from "@apps-in-toss/web-framework/config";

export default defineConfig({
  // 앱인토스 콘솔에 등록한 appName과 같아야 업로드된다 (src/platform/toss.ts의 APP_NAME과도 같게)
  appName: "haemaji-wish",
  // 기기 권한은 쓰지 않는다 (공유는 토스 공유 시트로)
  permissions: [],
  navigationBar: {
    withBackButton: true,
    withHomeButton: false,
  },
  webView: {
    // 화면을 당겨서 새로고침하거나 튕기지 않게 (언덕 화면은 꽉 찬 그림)
    bounces: false,
    pullToRefreshEnabled: false,
    overScrollMode: "never",
  },
  // npm run build(vite)가 만든 폴더를 .ait로 묶는다
  webBundleDir: "dist",
});

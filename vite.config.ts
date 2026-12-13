import { networkInterfaces } from "node:os";
import { readRelayPublicKeys } from "@apps-in-toss/debugger/relay-keys";
import { defineConfig } from "vite";

/** 개발 중 폰에서 열 수 있는 이 컴퓨터의 와이파이 주소 (예: 192.168.0.10). 없으면 "" */
function lanAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === "IPv4" && !a.internal) return a.address;
    }
  }
  return "";
}

// 폰 원격 디버거 연결 코드는 AIT_DEBUG_BUILD=1 로 만든 디버그 빌드에만 넣는다 (검수·출시 번들에는 없음)
const debugBuild = process.env.AIT_DEBUG_BUILD === "1";

export default defineConfig(async ({ command }) => ({
  // 앱인토스 번들(.ait)은 상대 경로로 열리므로 상대 base를 쓴다
  base: "./",
  server: { host: true },
  define: {
    // 개발 서버에서만 넣는다 (출시 빌드에는 빈 값)
    __DEV_LAN_HOST__: JSON.stringify(command === "serve" ? lanAddress() : ""),
    __DEBUG_BUILD__: JSON.stringify(debugBuild),
    __AIT_RELAY_KEYS__: JSON.stringify(debugBuild ? await readRelayPublicKeys(process.cwd()) : []),
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 2000,
  },
}));

import { networkInterfaces } from "node:os";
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

export default defineConfig(({ command }) => ({
  // 앱인토스 번들(.ait)은 상대 경로로 열리므로 상대 base를 쓴다
  base: "./",
  server: { host: true },
  define: {
    // 개발 서버에서만 넣는다 (출시 빌드에는 빈 값)
    __DEV_LAN_HOST__: JSON.stringify(command === "serve" ? lanAddress() : ""),
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 2000,
  },
}));

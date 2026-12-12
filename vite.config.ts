import { defineConfig } from "vite";

export default defineConfig({
  // 앱인토스 번들(.ait)은 상대 경로로 열리므로 상대 base를 쓴다
  base: "./",
  server: { host: true },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 2000,
  },
});

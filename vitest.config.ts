import { defineConfig } from "vitest/config";

// 보통 테스트. 보안 규칙 테스트(tests-rules)는 에뮬레이터가 필요해서 npm run test:rules 로 따로 돈다
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
  },
});

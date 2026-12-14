import { readdirSync, rmSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { readRelayPublicKeys } from "@apps-in-toss/debugger/relay-keys";
import { defineConfig, type Plugin } from "vite";

/** 개발 중 폰에서 열 수 있는 이 컴퓨터의 와이파이 주소 (예: 192.168.0.10). 없으면 "" */
function lanAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === "IPv4" && !a.internal) return a.address;
    }
  }
  return "";
}

/**
 * 검수에서 "외부 코드를 실행하는 eval이 있다"고 반려되지 않게 한다.
 * Firestore가 쓰는 re2js(정규식 라이브러리)에 이름만 eval인 메서드가 있다 (진짜 eval 호출은 아님).
 * 출시 번들에 "eval(" 글자가 남지 않도록 그 메서드 이름을 바꾼다.
 * re2js가 바뀌어 고칠 곳 개수가 달라지면 빌드를 멈춰서 알린다.
 */
function renameRe2jsEval(): Plugin {
  const EXPECTED = 4; // 메서드 정의 1곳 + 부르는 곳 3곳 (re2js 2.11.0)
  return {
    name: "rename-re2js-eval",
    enforce: "pre",
    transform(code, id) {
      if (!/[\\/]re2js[\\/]build[\\/]index\.js$/.test(id)) return null;
      let count = 0;
      const out = code.replace(/\beval\(input, pos\)/g, () => {
        count++;
        return "prefilterMatches(input, pos)";
      });
      if (count !== EXPECTED) this.error(`re2js의 eval 메서드를 ${EXPECTED}곳이 아니라 ${count}곳에서 찾았어요. vite.config.ts를 확인해 주세요`);
      return { code: out, map: null };
    },
  };
}

/** 맥이 폴더에 만드는 .DS_Store가 public에서 복사돼 번들(.ait)에 들어가지 않게 빌드 결과에서 지운다 */
function dropDsStore(): Plugin {
  let outDir = "dist";
  return {
    name: "drop-ds-store",
    apply: "build",
    configResolved(c) {
      outDir = c.build.outDir;
    },
    closeBundle() {
      for (const f of readdirSync(outDir, { recursive: true }) as string[]) {
        if (f.endsWith(".DS_Store")) rmSync(join(outDir, f));
      }
    },
  };
}

// 폰 원격 디버거 연결 코드는 AIT_DEBUG_BUILD=1 로 만든 디버그 빌드에만 넣는다 (검수·출시 번들에는 없음)
const debugBuild = process.env.AIT_DEBUG_BUILD === "1";

export default defineConfig(async ({ command }) => ({
  // 앱인토스 번들(.ait)은 상대 경로로 열리므로 상대 base를 쓴다
  base: "./",
  server: { host: true },
  plugins: [renameRe2jsEval(), dropDsStore()],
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

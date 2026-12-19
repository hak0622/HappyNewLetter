import { beforeEach, describe, expect, it, vi } from "vitest";

/** 토스 앱 저장소가 잠깐 읽히지 않을 때, 내 우체통 번호와 열쇠를 빈 값으로 덮어쓰지 않는지 */
const mem = new Map<string, string>();
let broken = 0;
vi.mock("../src/platform", () => ({
  devFlag: () => false,
  platform: {
    storage: {
      get: async (k: string) => {
        if (broken > 0) {
          broken--;
          throw new Error("연결 안 됨");
        }
        return mem.get(k) ?? null;
      },
      set: async (k: string, v: string) => void mem.set(k, v),
    },
  },
}));
const { loadPrefs } = await import("../src/services/prefs");
const { addSecret, secretsOf } = await import("../src/services/ownerKeys");

describe("저장소 읽기 실패", () => {
  beforeEach(() => {
    mem.clear();
    broken = 0;
    mem.set("prefs", JSON.stringify({ myHillId: "h1" }));
    mem.set("ownerKeys", JSON.stringify({ h1: ["열쇠"] }));
  });

  it("잠깐이면 다시 읽어서 내 우체통을 찾는다", async () => {
    broken = 2;
    expect((await loadPrefs()).myHillId).toBe("h1");
  });

  it("계속 안 되면 처음 온 사람으로 보지 않고 오류를 낸다", async () => {
    broken = 99;
    await expect(loadPrefs()).rejects.toThrow();
  });

  it("열쇠를 못 읽었을 때 새 열쇠를 저장해도 예전 열쇠를 지우지 않는다", async () => {
    broken = 99;
    await expect(addSecret("h2", "새 열쇠")).rejects.toThrow();
    broken = 0;
    expect(await secretsOf("h1")).toEqual(["열쇠"]);
  });

  it("저장된 값이 깨졌으면 처음부터 시작한다", async () => {
    mem.set("prefs", "{깨짐");
    expect((await loadPrefs()).myHillId).toBeNull();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

// 흉내 저장소가 쓰는 platform.storage를 메모리로 바꾼다
const mem = new Map<string, string>();
vi.mock("../src/platform", () => ({
  devFlag: () => false,
  platform: {
    storage: {
      get: async (k: string) => mem.get(k) ?? null,
      set: async (k: string, v: string) => void mem.set(k, v),
      remove: async (k: string) => void mem.delete(k),
    },
  },
}));

const { LocalHillStore, canSeeSunrise, goalReached, isOpened, progress, hasCheered } = await import("../src/services/hills");
const { buildSkyItems } = await import("../src/services/skyItems");
const { checkCheer } = await import("../src/services/filter");

const base = { ownerKey: "owner", nickname: "해맞이", character: "yangyang" as const, wish: "온 가족 건강", goal: 5 as const };

describe("내 해돋이 언덕", () => {
  let store: InstanceType<typeof LocalHillStore>;
  beforeEach(() => {
    mem.clear();
    let t = 1000;
    store = new LocalHillStore(() => t++);
  });

  it("응원이 쌓일수록 하늘이 밝아지고, 목표에 닿으면 해돋이 버튼이 생긴다", async () => {
    let hill = await store.create(base);
    expect(progress(hill)).toBe(0);
    for (let i = 0; i < 4; i++) hill = await store.addCheer(hill.id, { fromKey: `f${i}`, nickname: `친구${i}`, message: "화이팅" });
    expect(progress(hill)).toBeCloseTo(0.8);
    expect(canSeeSunrise(hill)).toBe(false);
    hill = await store.addCheer(hill.id, { fromKey: "f4", nickname: "친구4", message: "화이팅" });
    expect(goalReached(hill)).toBe(true);
    expect(canSeeSunrise(hill)).toBe(true);
    expect(isOpened(hill)).toBe(false);
  });

  it("해돋이를 본 뒤에는 응원이 열리고 버튼이 사라지며, 모두의 하늘에 올라간다", async () => {
    let hill = await store.create(base);
    expect(await store.listSky()).toHaveLength(0);
    hill = await store.markSunriseSeen(hill.id);
    expect(isOpened(hill)).toBe(true);
    expect(canSeeSunrise(hill)).toBe(false);
    expect((await store.listSky()).map((h) => h.id)).toEqual([hill.id]);
  });

  it("한 사람은 한 언덕에 한 번만, 주인은 자기 언덕에 응원할 수 없다", async () => {
    const hill = await store.create(base);
    await store.addCheer(hill.id, { fromKey: "f1", nickname: "친구", message: "화이팅" });
    await expect(store.addCheer(hill.id, { fromKey: "f1", nickname: "친구", message: "또" })).rejects.toThrow();
    await expect(store.addCheer(hill.id, { fromKey: "owner", nickname: "나", message: "셀프" })).rejects.toThrow();
    const after = (await store.get(hill.id))!;
    expect(after.cheers).toHaveLength(1);
    expect(hasCheered(after, "f1")).toBe(true);
  });

  it("숨긴 응원은 개수에서 빠지고, 신고한 언덕은 보이지 않는다", async () => {
    let hill = await store.create(base);
    hill = await store.addCheer(hill.id, { fromKey: "f1", nickname: "친구", message: "화이팅" });
    hill = await store.hideCheer(hill.id, hill.cheers[0].id);
    expect(progress(hill)).toBe(0);
    await store.report(hill.id);
    expect(await store.get(hill.id)).toBeNull();
  });
});

describe("모두의 하늘", () => {
  it("내 소원이 맨 앞에 오고 씨앗 소원으로 채운다", () => {
    const now = Date.now();
    const mine = { ...base, id: "m", createdAt: now, cheers: [], sunriseSeenAt: now };
    const other = { ...base, ownerKey: "x", id: "o", createdAt: now, cheers: [], sunriseSeenAt: now };
    const items = buildSkyItems([other, mine], "owner", () => 0.5);
    expect(items[0]).toMatchObject({ id: "m", mine: true });
    expect(items.some((i) => i.id === "o" && !i.seed)).toBe(true);
    expect(items.filter((i) => i.seed).length).toBeGreaterThan(10);
  });
});

describe("checkCheer", () => {
  it("30자까지, 욕설·연락처는 막는다", () => {
    expect(checkCheer("너라면 꼭 이룰 거야!").ok).toBe(true);
    expect(checkCheer("가".repeat(30)).ok).toBe(true);
    expect(checkCheer("가".repeat(31)).ok).toBe(false);
    expect(checkCheer("  ").ok).toBe(false);
    expect(checkCheer("카톡 주세요").ok).toBe(false);
  });
});

describe("비밀 열쇠로 내 언덕 되찾기 (흉내 서버)", () => {
  it("만든 기기는 로그인 정보가 바뀌어도 주인을 되찾는다", async () => {
    mem.clear();
    const store = new LocalHillStore();
    const hill = await store.create({ ownerKey: "old-me", nickname: "해달", character: "beom", wish: "합격", goal: 5 });
    const back = await store.claim(hill.id, "new-me");
    expect(back?.ownerKey).toBe("new-me");
  });
  it("열쇠가 없는 기기는 되찾지 못한다", async () => {
    mem.clear();
    const store = new LocalHillStore();
    const hill = await store.create({ ownerKey: "owner", nickname: "해달", character: "beom", wish: "합격", goal: 5 });
    mem.delete("ownerKeys"); // 다른 기기 (열쇠 없음)
    expect(await store.claim(hill.id, "thief")).toBeNull();
    expect((await store.get(hill.id))?.ownerKey).toBe("owner");
  });
});

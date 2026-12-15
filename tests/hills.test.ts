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

const { LocalHillStore, canSeeSunrise, goalReached, isOpened, progress, hasCheered, NEW_YEAR, OPEN_AT, untilOpen, countdown, shareText } = await import("../src/services/hills");
const BEFORE = Date.UTC(2026, 11, 15);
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

  it("예전 우체통: 목표에 닿으면 해돋이 버튼이 생긴다", async () => {
    let hill = await store.create(base);
    expect(progress(hill)).toBe(0);
    for (let i = 0; i < 4; i++) hill = await store.addCheer(hill.id, { fromKey: `f${i}`, nickname: `친구${i}`, message: "화이팅" });
    expect(progress(hill)).toBeCloseTo(0.8);
    expect(canSeeSunrise(hill, BEFORE)).toBe(false);
    hill = await store.addCheer(hill.id, { fromKey: "f4", nickname: "친구4", message: "화이팅" });
    expect(goalReached(hill)).toBe(true);
    expect(canSeeSunrise(hill, BEFORE)).toBe(true);
    expect(isOpened(hill)).toBe(false);
  });

  it("새 우체통: 개수 제한 없이 받고, 1월 1일 0시 전에는 열 수 없다", async () => {
    let hill = await store.create({ ...base, goal: NEW_YEAR });
    for (let i = 0; i < 40; i++) hill = await store.addCheer(hill.id, { fromKey: `f${i}`, nickname: `친구${i}`, message: "화이팅" });
    expect(hill.cheers).toHaveLength(40);
    expect(goalReached(hill)).toBe(false);
    expect(canSeeSunrise(hill, BEFORE)).toBe(false);
    expect(canSeeSunrise(hill, OPEN_AT)).toBe(true);
  });

  it("새해 뒤에 만든 우체통은 첫 편지가 오면 해돋이를 볼 수 있다", async () => {
    const late = new LocalHillStore(() => OPEN_AT + 1000);
    let hill = await late.create({ ...base, goal: NEW_YEAR });
    expect(canSeeSunrise(hill, OPEN_AT + 2000)).toBe(false);
    hill = await late.addCheer(hill.id, { fromKey: "f1", nickname: "친구", message: "화이팅" });
    expect(canSeeSunrise(hill, OPEN_AT + 2000)).toBe(true);
  });

  it("소원은 만들자마자 모두의 소원에 올라가고, 해돋이를 본 뒤에는 응원이 열린다", async () => {
    let hill = await store.create({ ...base, goal: NEW_YEAR });
    expect((await store.listSky()).map((h) => h.id)).toEqual([hill.id]);
    hill = await store.markSunriseSeen(hill.id);
    expect(isOpened(hill)).toBe(true);
    expect(canSeeSunrise(hill, OPEN_AT)).toBe(false);
  });

  it("남은 시간 표시", () => {
    expect(untilOpen(OPEN_AT - 16.5 * 86_400_000)).toBe("D-17");
    expect(untilOpen(OPEN_AT - 5 * 3_600_000)).toBe("5시간 뒤");
    expect(untilOpen(OPEN_AT)).toBe("");
    expect(countdown(OPEN_AT - (16 * 86_400 + 8 * 3_600 + 28 * 60 + 43) * 1000)).toBe("D-16 · 08:28:43");
    expect(countdown(OPEN_AT - 5_000)).toBe("00:00:05");
    expect(countdown(OPEN_AT - 1)).toBe("00:00:01");
    expect(countdown(OPEN_AT)).toBe("");
    const hl = { ...base, id: "s", createdAt: 0, cheers: [] };
    expect(shareText(hl, OPEN_AT - 16.5 * 86_400_000)).toBe('해맞이님의 소원 "온 가족 건강"에 응원 편지를 보내 주세요! 편지는 1월 1일 0시에 한꺼번에 열려요 (D-17)');
    expect(shareText(hl, OPEN_AT)).toBe('해맞이님의 소원 "온 가족 건강"에 응원 편지를 보내 주세요!');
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
    const toad = { ...base, ownerKey: "y", id: "t", character: "bokbok" as const, createdAt: now, cheers: [], sunriseSeenAt: now };
    const items = buildSkyItems([other, toad, mine], "owner", () => 0.5);
    expect(items[0]).toMatchObject({ id: "m", mine: true });
    expect(items.some((i) => i.id === "o" && !i.seed)).toBe(true);
    expect(items.filter((i) => i.seed)).toHaveLength(5);
    expect(items.some((i) => i.character === "bokbok")).toBe(false);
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

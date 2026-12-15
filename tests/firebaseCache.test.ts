import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 서버 읽기를 줄이는 캐시가 제대로 도는지: 진짜 Firestore 대신 가짜를 넣고 "몇 번 서버에 물었는지"를 센다
 */

const store = new Map<string, string>();
vi.mock("../src/platform", () => ({
  platform: {
    storage: {
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string) => void store.set(k, v),
      remove: async (k: string) => void store.delete(k),
    },
  },
}));
vi.mock("../src/services/ownerKeys", () => ({}));

class Ts {
  constructor(public ms: number) {}
  toMillis() {
    return this.ms;
  }
  static fromMillis(ms: number) {
    return new Ts(ms);
  }
}

type Q = { kind: "query"; parts: unknown[] };
let skyDocs: { id: string; at: number; reportCount?: number }[] = [];
let sameDocs: Record<string, number> = {};
type CheerDoc = { id: string; at: number; hidden?: boolean };
let serverCheers: CheerDoc[] = [];
let cachedCheers: CheerDoc[] | null = null;
const snapOf = (d: CheerDoc) => ({
  id: d.id,
  exists: () => true,
  get: (f: string) => (f === "createdAt" ? new Ts(d.at) : f === "hidden" ? !!d.hidden : undefined),
  data: () => ({ nickname: d.id, createdAt: new Ts(d.at), hidden: !!d.hidden }),
});
const calls: string[] = [];
const subs: { ref: { kind: string; path: string }; next: (s: unknown) => void; err: (e: unknown) => void }[] = [];

vi.mock("firebase/firestore", () => ({
  Timestamp: Ts,
  collection: (_db: unknown, ...path: string[]) => ({ kind: "col", path: path.join("/") }),
  doc: (_db: unknown, ...path: string[]) => ({ kind: "doc", path: path.join("/") }),
  documentId: () => "__id__",
  query: (col: { path: string }, ...parts: unknown[]): Q & { path: string } => ({ kind: "query", path: col.path, parts }),
  where: (field: string, op: string, value: unknown) => ({ where: [field, op, value] }),
  orderBy: () => ({}),
  limit: (n: number) => ({ limit: n }),
  getDocs: async (q: { path: string; parts?: { where?: [string, string, unknown] }[] }) => {
    const w = q.parts?.find((p) => p.where)?.where;
    if (q.path === "sky") {
      calls.push(w ? "sky-new" : "sky-all");
      const after = w ? (w[2] as Ts).ms : -1;
      const docs = skyDocs
        .filter((d) => d.at > after)
        .sort((a, b) => b.at - a.at)
        .map((d) => ({
          id: d.id,
          data: () => ({ ownerUid: "o-" + d.id, nickname: d.id, character: "dal", wish: "w", sunriseSeenAt: new Ts(d.at), reportCount: d.reportCount ?? 0 }),
        }));
      return { docs };
    }
    if (q.path === "same") {
      const ids = w![2] as string[];
      calls.push(`same:${ids.length}`);
      const found = ids.filter((id) => id in sameDocs).map((id) => ({ id, data: () => ({ count: sameDocs[id] }) }));
      return { forEach: (f: (d: unknown) => void) => found.forEach(f) };
    }
    if (q.path.endsWith("/cheers")) {
      calls.push(w ? "cheers-new" : "cheers-all");
      const after = w ? (w[2] as Ts).ms : -1;
      return { docs: serverCheers.filter((d) => d.at > after).map(snapOf) };
    }
    throw new Error("모르는 읽기 " + q.path);
  },
  getDocsFromCache: async () => {
    if (!cachedCheers) throw new Error("캐시 없음");
    return { size: cachedCheers.length, docs: cachedCheers.map(snapOf) };
  },
  getDocFromCache: async () => {
    throw new Error("캐시 없음");
  },
  onSnapshot: (ref: { kind: string; path: string }, next: (s: unknown) => void, err: (e: unknown) => void) => {
    subs.push({ ref, next, err });
    return () => {};
  },
  writeBatch: () => ({ set() {}, update() {}, delete() {}, commit: async () => {} }),
  increment: (n: number) => n,
  serverTimestamp: () => null,
}));

const { FirebaseHillStore } = await import("../src/services/firebaseHills");

describe("서버 읽기 캐시", () => {
  let now = 1_000_000;
  beforeEach(() => {
    store.clear();
    calls.length = 0;
    now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    skyDocs = Array.from({ length: 5 }, (_, i) => ({ id: "s" + i, at: 1000 + i }));
    sameDocs = { s1: 3 };
  });

  const make = () => new FirebaseHillStore({} as never, () => "me");

  it("모두의 소원: 5분 안에는 다시 읽지 않고, 그 뒤엔 새 소원만, 30분마다 전부", async () => {
    const a = make();
    expect(await a.listSky()).toHaveLength(5);
    expect(calls).toEqual(["sky-all"]);

    now += 60_000;
    await a.listSky();
    expect(calls).toEqual(["sky-all"]); // 1분 뒤: 서버에 안 묻는다

    // 앱을 껐다 켜도(새 객체) 저장해 둔 목록을 쓴다
    const b = make();
    await b.listSky();
    expect(calls).toEqual(["sky-all"]);

    skyDocs.push({ id: "s9", at: 5000 });
    now += 6 * 60_000;
    const list = await b.listSky();
    expect(calls).toEqual(["sky-all", "sky-new"]);
    expect(list[0].id).toBe("s9");
    expect(list).toHaveLength(6);

    // 신고로 숨겨지거나 지워진 소원은 30분마다 전부 읽을 때 빠진다
    skyDocs = skyDocs.filter((d) => d.id !== "s2");
    skyDocs[0].reportCount = 3;
    now += 31 * 60_000;
    const later = await b.listSky();
    expect(calls.at(-1)).toBe("sky-all");
    expect(later.map((h) => h.id)).not.toContain("s2");
    expect(later.map((h) => h.id)).not.toContain("s0");
  });

  it("같은 소원 개수: 저장해 두고 30분 안에는 다시 읽지 않는다", async () => {
    const a = make();
    expect(await a.sameCounts(["s0", "s1"])).toEqual({ s0: 0, s1: 3 });
    expect(calls).toEqual(["same:2"]);
    const b = make();
    now += 10 * 60_000;
    expect(await b.sameCounts(["s0", "s1", "s2"])).toEqual({ s0: 0, s1: 3, s2: 0 });
    expect(calls).toEqual(["same:2", "same:1"]); // 새로 본 s2만 읽는다
    now += 31 * 60_000;
    await b.sameCounts(["s1"]);
    expect(calls.at(-1)).toBe("same:1");
  });

  it("받은 편지 전체: 처음 한 번만 다 읽고, 다음엔 새 편지만. 개수가 어긋나면 다시 다 읽는다", async () => {
    serverCheers = Array.from({ length: 40 }, (_, i) => ({ id: "c" + i, at: 100 + i }));
    cachedCheers = null;
    const hill = (total: number) => ({ id: "h", ownerKey: "x", nickname: "n", character: "dal", wish: "w", goal: 0, createdAt: 1, cheers: [], cheerTotal: total });
    const a = make();
    const getSpy = vi.spyOn(a, "get");
    getSpy.mockResolvedValue(hill(40) as never);
    expect((await a.getAll("h")).cheers).toHaveLength(40);
    expect(calls).toEqual(["cheers-all"]);

    serverCheers.push({ id: "c40", at: 500 });
    getSpy.mockResolvedValue(hill(41) as never);
    expect((await a.getAll("h")).cheers).toHaveLength(41);
    expect(calls).toEqual(["cheers-all", "cheers-new"]);

    // 앱을 다시 켜도 기기에 남은 편지를 쓰고 새 편지만 읽는다
    cachedCheers = serverCheers.slice();
    const b = make();
    vi.spyOn(b, "get").mockResolvedValue(hill(41) as never);
    expect((await b.getAll("h")).cheers).toHaveLength(41);
    expect(calls.slice(2)).toEqual(["cheers-new"]);

    // 오래된 편지 하나가 취소되면 서버 개수(40)와 어긋난다 → 한 번 전부 다시 읽는다
    serverCheers = serverCheers.filter((d) => d.id !== "c3");
    const c = make();
    vi.spyOn(c, "get").mockResolvedValue(hill(40) as never);
    const got = await c.getAll("h");
    expect(calls.slice(3)).toEqual(["cheers-new", "cheers-all"]);
    expect(got.cheers.map((x) => x.id)).not.toContain("c3");
  });

  it("폰에 남은 예전 우체통이 먼저 떠도, 서버에서 지워졌으면 알린다", async () => {
    subs.length = 0;
    const a = make();
    const seen: string[] = [];
    let gone = 0;
    a.watch("h", (h) => seen.push(h.id), () => gone++);
    const hillSub = subs.find((x) => x.ref.kind === "doc" && x.ref.path === "hills/h")!;
    const cheerSub = subs.find((x) => x.ref.kind === "query")!;
    const mineSub = subs.find((x) => x.ref.kind === "doc" && x.ref.path === "me")!; // doc(cheers컬렉션, uid)
    // 1) 폰에 남은 값으로 먼저 뜬다
    hillSub.next({
      id: "h",
      exists: () => true,
      metadata: { fromCache: true },
      data: () => ({ ownerUid: "me", nickname: "n", character: "dal", wish: "w", goal: 0, createdAt: new Ts(1), cheerCount: 0, sunriseSeen: false }),
    });
    cheerSub.next({ docs: [], size: 0 });
    mineSub.next({ id: "me", exists: () => false });
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual(["h"]);
    // 2) 서버가 "없음(권한 없음)"이라고 답한다
    hillSub.err({ code: "permission-denied" });
    expect(gone).toBe(1);
  });
});

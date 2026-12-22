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
vi.mock("../src/services/ownerKeys", () => ({ newSecret: () => "s", addSecret: async () => {} }));

class Ts {
  ms: number;
  /** 가짜는 밀리초 하나로, 진짜처럼 (초, 나노초)로도 만든다 */
  constructor(a: number, n?: number) {
    this.ms = n === undefined ? a : a * 1000 + n / 1e6;
  }
  get seconds() {
    return Math.floor(this.ms / 1000);
  }
  get nanoseconds() {
    return (this.ms - this.seconds * 1000) * 1e6;
  }
  toMillis() {
    return this.ms;
  }
  static fromMillis(ms: number) {
    return new Ts(ms);
  }
}

type Q = { kind: "query"; parts: unknown[] };
/** at: 올린 시각, upd: 바뀐 시각 (예전 앱이 쓴 문서는 없다) */
let skyDocs: { id: string; at: number; upd?: number; nick?: string; reportCount?: number }[] = [];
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
/** 이만큼의 서버 읽기가 "인터넷 끊김"으로 실패한다 */
let offline = 0;
/** 쓰기(commit)를 부를 때마다 앞에서부터 하나씩 쓴다. 비면 성공 */
let commits: (() => Promise<void>)[] = [];
/** 묶음 쓰기에서 고친 내용 */
const updates: { path: string; data: unknown }[] = [];
/** 서버에 있는 편지 내용 (편지 id → 내용) */
let serverMsgs: Record<string, string> = {};
/** 서버 문서 하나 읽기의 답 (없으면 없는 문서) */
let serverDocs: Record<string, Record<string, unknown>> = {};
const subs: { ref: { kind: string; path: string }; next: (s: unknown) => void; err: (e: unknown) => void }[] = [];

vi.mock("firebase/firestore", () => ({
  Timestamp: Ts,
  collection: (_db: unknown, ...path: string[]) => ({ kind: "col", path: path.join("/") }),
  doc: (_db: unknown, ...path: string[]) => ({ kind: "doc", path: path.join("/") }),
  documentId: () => "__id__",
  query: (col: { path: string }, ...parts: unknown[]): Q & { path: string } => ({ kind: "query", path: col.path, parts }),
  where: (field: string, op: string, value: unknown) => ({ where: [field, op, value] }),
  orderBy: (field: string) => ({ orderBy: field }),
  limit: (n: number) => ({ limit: n }),
  getDocsFromServer: async (q: { path: string; parts?: { where?: [string, string, unknown]; orderBy?: string }[] }) => {
    if (offline > 0) {
      offline--;
      calls.push("offline");
      throw Object.assign(new Error("client is offline"), { code: "unavailable" });
    }
    const w = q.parts?.find((p) => p.where)?.where;
    if (q.path === "sky") {
      const byUpd = q.parts?.some((p) => p.orderBy === "updatedAt");
      calls.push(byUpd ? "sky-changed" : w ? "sky-new" : "sky-all");
      const after = w ? (w[2] as Ts).ms : -1;
      const key = (d: (typeof skyDocs)[number]) => (byUpd ? d.upd : d.at);
      const docs = skyDocs
        .filter((d) => key(d) !== undefined && key(d)! > after)
        .sort((a, b) => key(b)! - key(a)!)
        .map((d) => ({
          id: d.id,
          data: () => ({
            ownerUid: "o-" + d.id,
            nickname: d.nick ?? d.id,
            character: "dal",
            wish: "w",
            sunriseSeenAt: new Ts(d.at),
            ...(d.upd !== undefined ? { updatedAt: new Ts(d.upd) } : {}),
            reportCount: d.reportCount ?? 0,
          }),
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
    if (q.path.endsWith("/messages")) {
      const ids = w![2] as string[];
      calls.push(`messages:${ids.length}`);
      const found = ids.filter((id) => id in serverMsgs).map((id) => ({ id, data: () => ({ message: serverMsgs[id] }) }));
      return { forEach: (f: (d: unknown) => void) => found.forEach(f) };
    }
    throw new Error("모르는 읽기 " + q.path);
  },
  getDocsFromCache: async () => {
    if (!cachedCheers) throw new Error("캐시 없음");
    return { size: cachedCheers.length, docs: cachedCheers.map(snapOf) };
  },
  getDocFromServer: async (ref: { path: string }) => ({ exists: () => ref.path in serverDocs, data: () => serverDocs[ref.path] }),
  getDocFromCache: async () => {
    throw new Error("캐시 없음");
  },
  onSnapshot: (ref: { kind: string; path: string }, next: (s: unknown) => void, err: (e: unknown) => void) => {
    subs.push({ ref, next, err });
    return () => {};
  },
  writeBatch: () => ({ set() {}, update: (ref: { path: string }, data: unknown) => void updates.push({ path: ref.path, data }), delete() {}, commit: () => commits.shift()?.() ?? Promise.resolve() }),
  increment: (n: number) => n,
  serverTimestamp: () => null,
}));

const { FirebaseHillStore } = await import("../src/services/firebaseHills");

describe("서버 읽기 캐시", () => {
  let now = 1_000_000;
  beforeEach(() => {
    store.clear();
    calls.length = 0;
    offline = 0;
    commits = [];
    updates.length = 0;
    serverMsgs = {};
    serverDocs = {};
    now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    skyDocs = Array.from({ length: 5 }, (_, i) => ({ id: "s" + i, at: 1000 + i, upd: 1000 + i }));
    sameDocs = { s1: 3 };
  });

  const make = () => new FirebaseHillStore({} as never, () => "me");

  it("모두의 소원: 열 때마다 바뀐 것만 묻고(10초 안엔 안 묻는다), 하루에 한 번 전부", async () => {
    const a = make();
    expect(await a.listSky()).toHaveLength(5);
    expect(calls).toEqual(["sky-all"]);

    now += 5_000;
    await a.listSky();
    expect(calls).toEqual(["sky-all"]); // 10초 안에 다시 열면 서버에 안 묻는다

    // 다른 사람이 닉네임을 고쳤다 → 다시 열면 고친 것만 받아 바로 보인다
    skyDocs[1].nick = "새이름";
    skyDocs[1].upd = 6000;
    now += 60_000;
    let list = await a.listSky();
    expect(calls).toEqual(["sky-all", "sky-changed"]);
    expect(list.find((h) => h.id === "s1")?.nickname).toBe("새이름");

    // 앱을 껐다 켜도(새 객체) 저장해 둔 목록과 "어디까지 봤는지"를 이어서 쓴다 → 바뀐 게 없으면 묻기 한 번
    const b = make();
    now += 60_000;
    list = await b.listSky();
    expect(calls).toEqual(["sky-all", "sky-changed", "sky-changed"]);
    expect(list.find((h) => h.id === "s1")?.nickname).toBe("새이름");

    // 새 앱이 올린 새 소원, 신고로 숨겨질 소원도 같은 한 번에 잡힌다
    skyDocs.push({ id: "s9", at: 7000, upd: 7000 });
    skyDocs[0].reportCount = 3;
    skyDocs[0].upd = 7001;
    now += 60_000;
    list = await b.listSky();
    expect(calls.at(-1)).toBe("sky-changed");
    expect(list[0].id).toBe("s9");
    expect(list.map((h) => h.id)).not.toContain("s0");

    // 예전 앱이 올린 새 소원(바뀐 시각 없음)은 5분마다 올린 시각으로 따로 묻는다
    skyDocs.push({ id: "s8", at: 8000 });
    now += 6 * 60_000;
    list = await b.listSky();
    expect(calls.slice(-2)).toEqual(["sky-changed", "sky-new"]);
    expect(list[0].id).toBe("s8");

    // 서버에서 지운 소원은 하루에 한 번 전부 읽을 때 빠진다
    skyDocs = skyDocs.filter((d) => d.id !== "s2");
    now += 24 * 60 * 60_000;
    list = await b.listSky();
    expect(calls.at(-1)).toBe("sky-all");
    expect(list.map((h) => h.id)).not.toContain("s2");
  });

  it("같은 소원 개수: 저장해 두고 3시간 안에는 다시 읽지 않는다", async () => {
    const a = make();
    expect(await a.sameCounts(["s0", "s1"])).toEqual({ s0: 0, s1: 3 });
    expect(calls).toEqual(["same:2"]);
    const b = make();
    now += 10 * 60_000;
    expect(await b.sameCounts(["s0", "s1", "s2"])).toEqual({ s0: 0, s1: 3, s2: 0 });
    expect(calls).toEqual(["same:2", "same:1"]); // 새로 본 s2만 읽는다
    now += 60 * 60_000;
    await b.sameCounts(["s1"]);
    expect(calls).toHaveLength(2); // 1시간 뒤에도 다시 안 읽는다
    now += 3 * 60 * 60_000;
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

  const denied = () => Promise.reject(Object.assign(new Error("Missing or insufficient permissions."), { code: "permission-denied" }));
  const HILL = { id: "h", ownerKey: "other", nickname: "n", character: "dal", wish: "w", goal: 0, createdAt: 1, cheers: [], cheerTotal: 0 };

  it("인터넷이 끊겼을 때: 잠깐이면 다시 묻고, 계속이면 저장해 둔 목록을 보여 준다 (빈 목록을 저장하지 않는다)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const run = async <T>(p: Promise<T>) => {
        p.catch(() => {});
        await vi.advanceTimersByTimeAsync(2000);
        return p;
      };
      offline = 1; // 앱이 막 돌아온 순간
      const a = make();
      expect(await run(a.listSky())).toHaveLength(5);
      now += 31 * 60_000;
      offline = 2; // 계속 끊김
      expect(await run(a.listSky())).toHaveLength(5);
      // 저장해 둔 것도 없으면 빈 화면 대신 오류
      store.clear();
      offline = 2;
      await expect(run(make().listSky())).rejects.toThrow();
      expect(store.get("skyCache")).toBeUndefined();
      // 하트 수도 0으로 저장하지 않는다
      offline = 2;
      await run(a.sameCounts(["s1"]));
      expect(await run(a.sameCounts(["s1"]))).toEqual({ s1: 3 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("방금 만든 내 소원은 저장해 둔 목록이 있어도 모두의 소원에 바로 보인다", async () => {
    const a = make();
    await a.listSky();
    await a.create({ ownerKey: "me", nickname: "n", character: "dal", wish: "w", goal: 0 });
    skyDocs.push({ id: "mine", at: 9000 });
    expect((await a.listSky())[0].id).toBe("mine");
  });

  it("우체통 만들기가 시간 초과된 뒤 소원을 고쳐 다시 눌러도, 새로 만들지 않고 앞서 만든 것을 고친다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const a = make();
      vi.spyOn(a, "get").mockResolvedValue({ ...HILL, ownerKey: "me" } as never);
      const input = { ownerKey: "me", nickname: "나", character: "dal", wish: "처음 소원", goal: 0 } as const;
      let arrive = () => {};
      commits = [() => new Promise<void>((r) => (arrive = r))];
      const first = a.create(input);
      first.catch(() => {});
      await vi.advanceTimersByTimeAsync(13_000);
      await expect(first).rejects.toThrow("인터넷 연결이 불안정해요");
      arrive();
      const made = await a.create({ ...input, wish: "고친 소원" });
      expect(made.wish).toBe("고친 소원");
      expect(updates.map((u) => u.data)).toEqual([{ wish: "고친 소원" }]);
      // 다 끝난 뒤의 "새 소원 빌기"는 고치지 않고 새로 만든다
      await a.create({ ...input, wish: "새 소원" });
      expect(updates).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("편지 내용은 우체통을 열 때는 읽지 않고, 편지함을 열 때 한 번만 읽는다", async () => {
    subs.length = 0;
    serverMsgs = { c1: "힘내", c2: "복 많이 받아" };
    const a = make();
    const got = a.get("h");
    const cheers = [{ id: "c1", at: 1 }, { id: "c2", at: 2 }].map(snapOf);
    const data = { ownerUid: "me", nickname: "n", character: "dal", wish: "w", goal: 0, createdAt: new Ts(1), sunriseSeen: true, sunriseSeenAt: new Ts(2), cheerCount: 2 };
    subs[0].next({ id: "h", exists: () => true, metadata: {}, data: () => data });
    subs[1].next({ docs: cheers, size: 2 });
    subs[2].next({ id: "me", exists: () => false });
    expect((await got)!.cheers.map((c) => c.message)).toEqual(["", ""]);
    expect(calls).toEqual([]);
    expect((await a.getAll("h")).cheers.map((c) => c.message)).toEqual(["힘내", "복 많이 받아"]);
    await a.getAll("h");
    expect(calls).toEqual(["messages:2"]);
  });

  it("편지 보내기가 시간 초과된 뒤 다시 누르면, 새로 쓰지 않고 앞서 보낸 편지를 기다린다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const a = make();
      vi.spyOn(a, "get").mockResolvedValue(HILL as never);
      let arrive = () => {};
      let sent = 0;
      commits = [() => (sent++, new Promise<void>((r) => (arrive = r)))];
      const first = a.addCheer("h", { fromKey: "me", nickname: "나", message: "힘내" });
      first.catch(() => {});
      await vi.advanceTimersByTimeAsync(13_000);
      await expect(first).rejects.toThrow("인터넷 연결이 불안정해요");
      arrive();
      await expect(a.addCheer("h", { fromKey: "me", nickname: "나", message: "힘내" })).resolves.toBeTruthy();
      expect(sent).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("1월 1일 0시: 폰 시계가 몇 초 빨라 서버가 거절해도 조금 뒤 다시 보내 편지를 연다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const a = make();
      vi.spyOn(a, "get").mockResolvedValue({ ...HILL, ownerKey: "me" } as never);
      commits = [denied, denied];
      const ok = a.markSunriseSeen("h");
      await vi.advanceTimersByTimeAsync(5000);
      await expect(ok).resolves.toBeTruthy();
      // 정말 아직이면 "인터넷" 탓을 하지 않고 이유를 알려 준다
      commits = Array.from({ length: 5 }, () => denied);
      const no = a.markSunriseSeen("h");
      no.catch(() => {});
      await vi.advanceTimersByTimeAsync(9000);
      await expect(no).rejects.toThrow("아직 1월 1일 0시가 되지 않았어요");
    } finally {
      vi.useRealTimers();
    }
  });

  it("같은 소원: 서버가 이미 눌린 상태라 거절하면 성공으로 본다", async () => {
    const a = make();
    commits = [denied, denied];
    serverDocs["same/s1/by/me"] = {};
    await expect(a.setSame("s1", true)).resolves.toBeUndefined();
    delete serverDocs["same/s1/by/me"];
    await expect(a.setSame("s1", true)).rejects.toBeTruthy();
  });

  it("편지 내용을 못 받아 왔으면 한 통만 다시 읽고, 빈 내용은 오류로 알린다", async () => {
    const a = make();
    serverDocs["hills/h/messages/c1"] = { message: "새해 복 많이 받아" };
    expect(await a.readMessage("h", "c1")).toBe("새해 복 많이 받아");
    await expect(a.readMessage("h", "c2")).rejects.toThrow("편지 내용을 찾을 수 없어요");
  });
});

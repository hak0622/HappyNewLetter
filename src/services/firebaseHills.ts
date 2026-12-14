import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type DocumentSnapshot,
  type Firestore,
  type QuerySnapshot,
} from "firebase/firestore";
import { isCharacterId } from "../data/characters";
import { platform } from "../platform";
import { addSecret, hasSecret, keepOnly, newSecret, restoreSecrets, secretsOf } from "./ownerKeys";
import { GOAL_OPTIONS, hasCheered, type Cheer, type Goal, type Hill, type HillStore } from "./hills";

/**
 * Firestore에 저장하는 언덕. 규칙은 firestore.rules (주인만 메시지 읽기, 한 사람 한 번 응원 등).
 *
 *  hills/{id}                 언덕 (링크로 하나씩만 읽기)
 *  hills/{id}/cheers/{uid}    응원 등불: 닉네임 (공개)
 *  hills/{id}/messages/{uid}  응원 메시지 (주인이 해돋이를 본 뒤에만)
 *  sky/{id}                   모두의 소원에 올라간 소원
 *  same/{targetId}            같은 소원 개수,  same/{targetId}/by/{uid}
 *  reports/{targetId_uid}     신고
 *
 * 무료 플랜(하루 읽기 5만 번)에 맞춰 읽기를 아낀다.
 *  - 언덕 하나에 실시간 구독 하나만 두고, get/watch/응원/해돋이가 모두 그 구독의 최신 값을 같이 쓴다
 *  - 응원 메시지는 한 번 읽으면 기억해 두고, 새로 생긴 것만 읽는다 (메시지는 바뀌지 않는다)
 *  - 모두의 소원 목록과 같은 소원 개수는 몇 분 동안 기억해 두고 다시 쓴다
 */

const SKY_LIMIT = 60;
/** 신고가 이만큼 쌓인 소원은 모두의 소원에서 뺀다 */
const REPORT_HIDE = 3;
const REPORTED_KEY = "reported";
/** 모두의 소원 목록, 같은 소원 개수를 다시 쓰는 시간 */
const CACHE_MS = 5 * 60_000;
/** 화면에서 언덕이 사라진 뒤에도 구독을 잠깐 남겨 둔다 (하늘 → 언덕 → 하늘 왕복 때 다시 읽지 않게) */
const KEEP_MS = 60_000;
/** 언덕을 처음 불러올 때 이 시간 안에 답이 없으면 연결 실패로 본다 */
const GET_TIMEOUT_MS = 12_000;
/** 같은 소원 개수는 덤이라 오래 기다리지 않는다 */
const SAME_TIMEOUT_MS = 4_000;
/** Firestore "in" 조건에 한 번에 넣을 수 있는 개수 */
const IN_MAX = 30;

function millis(v: unknown): number {
  if (v && typeof v === "object" && "toMillis" in v) return (v as { toMillis(): number }).toMillis();
  return Date.now();
}

function toGoal(v: unknown): Goal {
  return (GOAL_OPTIONS as readonly number[]).includes(v as number) ? (v as Goal) : 5;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("서버에 연결하지 못했어요")), ms);
    p.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e)),
    );
  });
}

function isDenied(e: unknown): boolean {
  return (e as { code?: string })?.code === "permission-denied";
}

/** 언덕 하나의 실시간 구독 (언덕 문서 + 응원 목록) */
interface Live {
  hillSnap?: DocumentSnapshot<DocumentData>;
  cheerSnap?: QuerySnapshot<DocumentData>;
  /** undefined: 아직 모름, null: 없는 언덕 */
  hill?: Hill | null;
  listeners: Set<(hill: Hill) => void>;
  waiters: { resolve: (h: Hill | null) => void; reject: (e: unknown) => void }[];
  seq: number;
  stop: () => void;
  timer?: ReturnType<typeof setTimeout>;
}

export class FirebaseHillStore implements HillStore {
  private live = new Map<string, Live>();
  /** 언덕 id → (응원한 사람 uid → 메시지). 읽을 수 없거나 없는 메시지는 "" */
  private messages = new Map<string, Map<string, string>>();
  private sky?: { at: number; list: Hill[] };
  private same = new Map<string, { at: number; count: number }>();

  constructor(
    private db: Firestore,
    private uid: () => string,
  ) {}

  private hillRef(id: string) {
    return doc(this.db, "hills", id);
  }

  private toHill(snap: DocumentSnapshot<DocumentData>, cheers: Cheer[]): Hill {
    const d = snap.data({ serverTimestamps: "estimate" })!;
    return {
      id: snap.id,
      ownerKey: d.ownerUid,
      nickname: d.nickname,
      character: isCharacterId(d.character) ? d.character : "yangyang",
      wish: d.wish,
      goal: toGoal(d.goal),
      createdAt: millis(d.createdAt),
      sunriseSeenAt: d.sunriseSeen ? millis(d.sunriseSeenAt) : undefined,
      cheers,
    };
  }

  private toCheers(snap: QuerySnapshot<DocumentData>, messages: Map<string, string>): Cheer[] {
    return snap.docs
      .map((c): Cheer => {
        const d = c.data({ serverTimestamps: "estimate" });
        return {
          id: c.id,
          fromKey: c.id,
          nickname: d.nickname,
          message: messages.get(c.id) ?? "",
          createdAt: millis(d.createdAt),
          hidden: !!d.hidden,
        };
      })
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  /**
   * 읽을 수 있는 메시지만, 아직 안 읽은 것만 읽는다.
   * 주인은 해돋이 뒤에 전부, 응원한 사람은 자기 것.
   */
  private async readMessages(hillId: string, ownerUid: string, sunriseSeen: boolean, cheerIds: string[]): Promise<Map<string, string>> {
    let known = this.messages.get(hillId);
    if (!known) this.messages.set(hillId, (known = new Map()));
    const me = this.uid();
    const want = ownerUid === me && sunriseSeen ? cheerIds : cheerIds.includes(me) ? [me] : [];
    const missing = want.filter((id) => !known.has(id));
    await Promise.all(
      missing.map(async (id) => {
        try {
          const m = await getDoc(doc(this.db, "hills", hillId, "messages", id));
          known.set(id, m.exists() ? String(m.data().message ?? "") : "");
        } catch {
          // 해돋이를 막 눌러 서버에 아직 반영 전이면 막힐 수 있다 → 기억하지 않고 다음에 다시 읽는다
        }
      }),
    );
    return known;
  }

  /** 구독의 최신 값으로 언덕을 만든다 (메시지는 필요한 것만 새로 읽는다) */
  private async build(live: Live): Promise<Hill | null> {
    const hs = live.hillSnap!;
    if (!hs.exists()) return null;
    const cs = live.cheerSnap!;
    const d = hs.data();
    const messages = await this.readMessages(hs.id, d.ownerUid, !!d.sunriseSeen, cs.docs.map((c) => c.id));
    return this.toHill(hs, this.toCheers(cs, messages));
  }

  private async refresh(live: Live): Promise<Hill | null> {
    if (!live.hillSnap || !live.cheerSnap) return live.hill ?? null;
    const mine = ++live.seq;
    const hill = await this.build(live);
    if (mine !== live.seq) return hill; // 그사이 더 새 값이 왔다
    live.hill = hill;
    for (const w of live.waiters.splice(0)) w.resolve(hill);
    if (hill) for (const cb of live.listeners) cb(hill);
    return hill;
  }

  private close(hillId: string): void {
    const live = this.live.get(hillId);
    if (!live) return;
    clearTimeout(live.timer);
    live.stop();
    this.live.delete(hillId);
  }

  private fail(hillId: string, live: Live, e: unknown): void {
    // 없는 언덕이나 숨긴 언덕은 규칙에서 막혀 permission-denied가 온다
    for (const w of live.waiters.splice(0)) (isDenied(e) ? w.resolve(null) : w.reject(e));
    this.close(hillId);
  }

  /** 아무도 안 보고 있으면 잠깐 뒤에 구독을 끊는다 */
  private release(hillId: string): void {
    const live = this.live.get(hillId);
    if (!live || live.listeners.size > 0) return;
    clearTimeout(live.timer);
    live.timer = setTimeout(() => this.close(hillId), KEEP_MS);
  }

  private open(hillId: string): Live {
    const found = this.live.get(hillId);
    if (found) {
      clearTimeout(found.timer);
      return found;
    }
    const live: Live = { listeners: new Set(), waiters: [], seq: 0, stop: () => {} };
    this.live.set(hillId, live);
    const update = () => void this.refresh(live).catch((e) => this.fail(hillId, live, e));
    const off1 = onSnapshot(
      this.hillRef(hillId),
      (s) => {
        // 기기 저장소에 없어서 "없음"으로 온 값은 서버 답을 기다린다
        if (!s.exists() && s.metadata.fromCache) return;
        live.hillSnap = s;
        update();
      },
      (e) => this.fail(hillId, live, e),
    );
    const off2 = onSnapshot(
      collection(this.db, "hills", hillId, "cheers"),
      (s) => {
        live.cheerSnap = s;
        update();
      },
      (e) => this.fail(hillId, live, e),
    );
    live.stop = () => {
      off1();
      off2();
    };
    return live;
  }

  async get(id: string): Promise<Hill | null> {
    const live = this.open(id);
    try {
      if (live.hill !== undefined) return live.hill;
      // 인터넷이 끊겨 있으면 구독은 오류 없이 계속 기다리기만 한다 → 정해진 시간 안에 답이 없으면 실패로 본다
      return await new Promise<Hill | null>((resolve, reject) => {
        const waiter = {
          resolve: (h: Hill | null) => (clearTimeout(timer), resolve(h)),
          reject: (e: unknown) => (clearTimeout(timer), reject(e)),
        };
        const timer = setTimeout(() => {
          live.waiters = live.waiters.filter((w) => w !== waiter);
          reject(new Error("서버에 연결하지 못했어요"));
        }, GET_TIMEOUT_MS);
        live.waiters.push(waiter);
      });
    } finally {
      this.release(id);
    }
  }

  watch(hillId: string, cb: (hill: Hill) => void): () => void {
    const live = this.open(hillId);
    live.listeners.add(cb);
    // 이미 구독 중이던 언덕이면 새 변경을 기다리지 않고 지금 값을 바로 준다
    const known = live.hill;
    if (known) queueMicrotask(() => live.listeners.has(cb) && cb(known));
    return () => {
      live.listeners.delete(cb);
      this.release(hillId);
    };
  }

  /** 방금 쓴 내용을 반영한 언덕 (구독이 이미 받아 둔 값을 쓰고, 새로 읽지 않는다) */
  private async after(hillId: string): Promise<Hill> {
    const live = this.live.get(hillId);
    const hill = live ? await this.refresh(live) : await this.get(hillId);
    if (!hill) throw new Error("언덕을 찾을 수 없어요");
    return hill;
  }

  /** 시간 초과로 "실패"라고 알린 언덕 만들기. 쓰기는 기기에 남아 인터넷이 돌아오면 보내진다 */
  private pendingCreate: { key: string; id: string; done: Promise<void> } | null = null;

  async create(input: Omit<Hill, "id" | "createdAt" | "cheers">): Promise<Hill> {
    const key = JSON.stringify([input.nickname, input.character, input.wish, input.goal]);
    const made = (id: string): Hill => ({ ...input, ownerKey: this.uid(), id, createdAt: Date.now(), cheers: [] });
    // 같은 내용으로 다시 누르면 새로 쓰지 않고 앞서 보낸 쓰기를 기다린다 (안 그러면 언덕이 두 개 생긴다)
    const pending = this.pendingCreate;
    if (pending?.key === key) {
      await withTimeout(pending.done, GET_TIMEOUT_MS);
      this.pendingCreate = null;
      return made(pending.id);
    }
    const ref = doc(collection(this.db, "hills"));
    const batch = writeBatch(this.db);
    batch.set(ref, {
      ownerUid: this.uid(),
      nickname: input.nickname,
      character: input.character,
      wish: input.wish,
      goal: input.goal,
      createdAt: serverTimestamp(),
      cheerCount: 0,
      hidden: false,
      sunriseSeen: false,
    });
    // 비밀 열쇠: 로그인 정보가 지워져도 이 기기에서 주인을 되찾게 (서버에 쓰기 전에 기기에 먼저 둔다)
    const secret = newSecret();
    await addSecret(ref.id, secret);
    batch.set(this.keyRef(ref.id), { secret, by: this.uid() });
    // 인터넷이 끊겨 있으면 쓰기가 끝나지 않고 기다리기만 한다 → 정해진 시간 안에 답이 없으면 실패로 본다
    const done = batch.commit();
    this.pendingCreate = { key, id: ref.id, done };
    // 서버가 거절했으면 기다릴 쓰기가 없다 → 다음에 누르면 새로 쓴다
    done.catch(() => {
      if (this.pendingCreate?.id === ref.id) this.pendingCreate = null;
    });
    await withTimeout(done, GET_TIMEOUT_MS);
    this.pendingCreate = null;
    return made(ref.id);
  }

  async addCheer(hillId: string, cheer: Omit<Cheer, "id" | "createdAt">): Promise<Hill> {
    const me = this.uid();
    const current = await this.get(hillId);
    if (!current) throw new Error("언덕을 찾을 수 없어요");
    if (current.ownerKey === me) throw new Error("내 언덕에는 응원을 달 수 없어요");
    if (hasCheered(current, me)) throw new Error("이미 응원을 달았어요");
    const batch = writeBatch(this.db);
    batch.set(doc(this.db, "hills", hillId, "cheers", me), { nickname: cheer.nickname, createdAt: serverTimestamp(), hidden: false });
    batch.set(doc(this.db, "hills", hillId, "messages", me), { message: cheer.message });
    batch.update(this.hillRef(hillId), { cheerCount: increment(1) });
    try {
      // 인터넷이 끊겨 있으면 쓰기가 끝나지 않고 기다리기만 한다 → 정해진 시간 안에 답이 없으면 실패로 본다
      await withTimeout(batch.commit(), GET_TIMEOUT_MS);
    } catch (e) {
      if (isDenied(e)) throw new Error("응원을 달지 못했어요. 이미 단 응원이 있는지 확인해 주세요");
      throw e;
    }
    // 내가 쓴 메시지는 다시 읽지 않아도 안다
    const known = this.messages.get(hillId) ?? new Map<string, string>();
    known.set(me, cheer.message);
    this.messages.set(hillId, known);
    return this.after(hillId);
  }

  async removeCheer(hillId: string, fromKey: string): Promise<Hill> {
    const me = this.uid();
    if (fromKey !== me) throw new Error("내가 단 응원만 취소할 수 있어요");
    const batch = writeBatch(this.db);
    batch.delete(doc(this.db, "hills", hillId, "cheers", me));
    batch.delete(doc(this.db, "hills", hillId, "messages", me));
    batch.update(this.hillRef(hillId), { cheerCount: increment(-1) });
    try {
      await withTimeout(batch.commit(), GET_TIMEOUT_MS);
    } catch (e) {
      if (isDenied(e)) throw new Error("응원을 취소하지 못했어요");
      throw e;
    }
    this.messages.get(hillId)?.delete(me);
    return this.after(hillId);
  }

  private keyRef(hillId: string) {
    return doc(this.db, "hills", hillId, "private", "key");
  }

  async ensureKey(hillId: string): Promise<void> {
    if (await hasSecret(hillId)) return;
    const secret = newSecret();
    await addSecret(hillId, secret);
    // 이미 열쇠가 있으면(다른 기기에서 만든 경우) 규칙에서 막힌다 → 이 기기 열쇠는 쓸모없지만 해는 없다
    await withTimeout(setDoc(this.keyRef(hillId), { secret, by: this.uid() }), GET_TIMEOUT_MS).catch(() => {});
  }

  async claim(hillId: string, myKey: string): Promise<Hill | null> {
    const secrets = await secretsOf(hillId);
    if (secrets.length === 0) return null;
    const next = newSecret();
    // 새 열쇠를 먼저 기기에 둔다 (서버에 반영된 뒤 앱이 꺼져도 잃지 않게)
    await addSecret(hillId, next);
    // 가장 최근 열쇠부터 맞춰 본다
    for (const proof of [...secrets].reverse()) {
      const batch = writeBatch(this.db);
      batch.update(this.hillRef(hillId), { ownerUid: myKey });
      batch.update(this.keyRef(hillId), { secret: next, proof, by: myKey });
      try {
        await withTimeout(batch.commit(), GET_TIMEOUT_MS);
      } catch (e) {
        if (isDenied(e)) continue;
        // 인터넷 문제: 쓰기가 나중에 서버에 갈 수도 있으니 새 열쇠는 남겨 둔다
        throw e;
      }
      await keepOnly(hillId, next);
      this.messages.delete(hillId); // 이제 주인으로 메시지를 다시 읽는다
      // 모두의 소원에 올라간 소원이면 거기 주인도 바꾼다 ("내 소원" 표시). 없거나 실패해도 언덕은 이미 내 것
      await withTimeout(updateDoc(doc(this.db, "sky", hillId), { ownerUid: myKey }), GET_TIMEOUT_MS).catch(() => {});
      this.sky = undefined;
      return this.after(hillId);
    }
    await restoreSecrets(hillId, secrets);
    return null;
  }

  async markSunriseSeen(hillId: string): Promise<Hill> {
    const hill = await this.get(hillId);
    if (!hill) throw new Error("언덕을 찾을 수 없어요");
    if (hill.sunriseSeenAt) return hill;
    const batch = writeBatch(this.db);
    batch.update(this.hillRef(hillId), { sunriseSeen: true, sunriseSeenAt: serverTimestamp() });
    // 모두의 소원에 올린다
    batch.set(doc(this.db, "sky", hillId), {
      ownerUid: this.uid(),
      nickname: hill.nickname,
      character: hill.character,
      wish: hill.wish,
      sunriseSeenAt: serverTimestamp(),
      reportCount: 0,
    });
    await withTimeout(batch.commit(), GET_TIMEOUT_MS);
    this.sky = undefined; // 내 소원이 하늘에 바로 보이게
    // 서버에 반영됐으니 이제 메시지를 읽을 수 있다
    return this.after(hillId);
  }

  async listSky(): Promise<Hill[]> {
    const reported = await this.reportedIds();
    if (!this.sky || Date.now() - this.sky.at > CACHE_MS) {
      const snap = await withTimeout(getDocs(query(collection(this.db, "sky"), orderBy("sunriseSeenAt", "desc"), limit(SKY_LIMIT))), GET_TIMEOUT_MS);
      const list = snap.docs
        .filter((s) => (s.data().reportCount ?? 0) < REPORT_HIDE)
        .map((s): Hill => {
          const d = s.data({ serverTimestamps: "estimate" });
          return {
            id: s.id,
            ownerKey: d.ownerUid,
            nickname: d.nickname,
            character: isCharacterId(d.character) ? d.character : "yangyang",
            wish: d.wish,
            goal: 5,
            createdAt: millis(d.sunriseSeenAt),
            sunriseSeenAt: millis(d.sunriseSeenAt),
            // 모두의 소원 목록에는 응원 내용이 없다 (언덕을 열면 불러온다)
            cheers: [],
          };
        });
      this.sky = { at: Date.now(), list };
    }
    // 내가 신고한 소원은 이 기기에서 바로 뺀다 (다시 읽지 않고)
    return this.sky.list.filter((h) => !reported.has(h.id));
  }

  async report(hillId: string): Promise<void> {
    const me = this.uid();
    const reported = await this.reportedIds();
    reported.add(hillId);
    await platform.storage.set(REPORTED_KEY, JSON.stringify([...reported]));
    const batch = writeBatch(this.db);
    batch.set(doc(this.db, "reports", `${hillId}_${me}`), { targetId: hillId, kind: "hill", reporterUid: me, createdAt: serverTimestamp() });
    batch.update(doc(this.db, "sky", hillId), { reportCount: increment(1) });
    // 이미 신고했으면 규칙에서 막힌다 → 이 기기에서는 이미 숨겼으니 그대로 둔다
    await withTimeout(batch.commit(), GET_TIMEOUT_MS).catch(() => {});
  }

  async hideCheer(hillId: string, cheerId: string): Promise<Hill> {
    const me = this.uid();
    const batch = writeBatch(this.db);
    batch.update(doc(this.db, "hills", hillId, "cheers", cheerId), { hidden: true });
    batch.update(this.hillRef(hillId), { cheerCount: increment(-1) });
    batch.set(doc(this.db, "reports", `${hillId}~${cheerId}_${me}`), {
      targetId: `${hillId}~${cheerId}`,
      kind: "cheer",
      reporterUid: me,
      createdAt: serverTimestamp(),
    });
    await withTimeout(batch.commit(), GET_TIMEOUT_MS);
    return this.after(hillId);
  }

  /** 화면에 보이는 소원의 같은 소원 개수만, 최근에 안 읽은 것만 읽는다 */
  async sameCounts(ids?: readonly string[]): Promise<Record<string, number>> {
    const now = Date.now();
    if (ids) {
      const stale = [...new Set(ids)].filter((id) => {
        const c = this.same.get(id);
        return !c || now - c.at > CACHE_MS;
      });
      const chunks: string[][] = [];
      for (let i = 0; i < stale.length; i += IN_MAX) chunks.push(stale.slice(i, i + IN_MAX));
      // 같은 소원 개수는 없어도 화면은 열 수 있다 → 늦으면 기다리지 않고 0개로 둔다 (다음에 다시 읽는다)
      const snaps = await withTimeout(
        Promise.all(chunks.map((c) => getDocs(query(collection(this.db, "same"), where(documentId(), "in", c))))),
        SAME_TIMEOUT_MS,
      ).catch(() => null);
      if (!snaps) return Object.fromEntries((ids ?? []).map((id) => [id, this.same.get(id)?.count ?? 0]));
      // 문서가 없는 소원은 0개 (읽기 비용 없음)
      for (const id of stale) this.same.set(id, { at: now, count: 0 });
      for (const snap of snaps) snap.forEach((d) => this.same.set(d.id, { at: now, count: Number(d.data().count) || 0 }));
    } else {
      const snap = await getDocs(query(collection(this.db, "same"), orderBy("count", "desc"), limit(300)));
      snap.forEach((d) => this.same.set(d.id, { at: now, count: Number(d.data().count) || 0 }));
    }
    const out: Record<string, number> = {};
    for (const [id, c] of this.same) if (!ids || ids.includes(id)) out[id] = c.count;
    return out;
  }

  /** 미리 읽지 않고 바로 쓴다. 두 번 누르기 같은 잘못된 변경은 보안 규칙이 막는다 */
  async setSame(targetId: string, on: boolean): Promise<void> {
    const me = this.uid();
    const counter = doc(this.db, "same", targetId);
    const by = doc(this.db, "same", targetId, "by", me);
    const batch = writeBatch(this.db);
    if (on) {
      batch.set(by, {});
      // 문서가 없으면 count 1로 만들어지고, 있으면 1 늘어난다
      batch.set(counter, { count: increment(1) }, { merge: true });
    } else {
      batch.delete(by);
      batch.update(counter, { count: increment(-1) });
    }
    await withTimeout(batch.commit(), GET_TIMEOUT_MS);
    const c = this.same.get(targetId);
    if (c) c.count = Math.max(0, c.count + (on ? 1 : -1));
  }

  private async reportedIds(): Promise<Set<string>> {
    try {
      const raw = await platform.storage.get(REPORTED_KEY);
      return new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      return new Set();
    }
  }
}

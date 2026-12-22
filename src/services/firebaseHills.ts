import {
  collection,
  doc,
  documentId,
  getDocFromCache,
  getDocFromServer,
  getDocsFromCache,
  getDocsFromServer,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type Query,
  type QuerySnapshot,
} from "firebase/firestore";
import { isCharacterId } from "../data/characters";
import { platform } from "../platform";
import { addSecret, hasSecret, keepOnly, newSecret, restoreSecrets, secretsOf } from "./ownerKeys";
import { GOAL_OPTIONS, NEW_YEAR, RECENT_CHEERS, hasCheered, type Cheer, type Goal, type Hill, type HillEdit, type HillStore } from "./hills";

/**
 * Firestore에 저장하는 언덕. 규칙은 firestore.rules (주인만 메시지 읽기, 한 사람 한 번 응원 등).
 *
 *  hills/{id}                 언덕 (링크로 하나씩만 읽기)
 *  hills/{id}/cheers/{uid}    응원 등불: 닉네임 (공개)
 *  hills/{id}/messages/{uid}  응원 메시지 (주인이 해돋이를 본 뒤에만. 해돋이는 1월 1일 0시부터)
 *  sky/{id}                   모두의 소원에 올라간 소원 (우체통을 만들 때 함께 올린다)
 *  same/{targetId}            같은 소원 개수,  same/{targetId}/by/{uid}
 *  reports/{targetId_uid}     신고
 *
 * 무료 플랜(하루 읽기 5만 번)에 맞춰 읽기를 아낀다.
 *  - 언덕 하나에 실시간 구독 하나만 두고, get/watch/응원/해돋이가 모두 그 구독의 최신 값을 같이 쓴다
 *  - 편지 수에 제한이 없어서, 구독은 최근 응원 RECENT_CHEERS통과 내가 단 응원만 읽는다 (개수는 cheerCount).
 *    전체 목록은 "보낸 사람 보기"처럼 필요할 때만 getAll로 읽는다
 *  - 응원 메시지는 우체통 화면이 아니라 편지함을 열 때(getAll) 읽는다
 *  - 응원 메시지는 한 통씩 묻지 않고 30통씩 묶어서 한 번에 읽는다
 *  - 응원 메시지는 한 번 읽으면 기억해 두고, 새로 생긴 것만 읽는다 (메시지는 바뀌지 않는다)
 *  - 모두의 소원 목록과 같은 소원 개수는 이 기기에 저장해 두고, 앱을 다시 켜도 다시 쓴다
 *    (목록은 5분마다 새로 올라온 것만, 30분마다 한 번 전부 읽는다)
 *  - 받은 편지 전체 목록과 편지 내용은 기기에 남은 것(Firestore 캐시)을 먼저 쓰고, 새로 온 것만 서버에서 읽는다
 */

const SKY_LIMIT = 60;
/** 신고가 이만큼 쌓인 소원은 모두의 소원에서 뺀다 */
const REPORT_HIDE = 3;

/**
 * 기기에 저장해 두는 모두의 소원 목록.
 * at: 예전 앱이 올린 새 소원을 마지막으로 물어본 시각, full: 마지막으로 전부 읽은 시각, checked: 바뀐 것을 마지막으로 물어본 시각.
 * mark: 지금까지 받은 가장 늦은 "바뀐 시각"(서버 시각). 폰 시계가 틀려도 빠뜨리지 않게 서버 시각으로 기억한다
 */
type SkyCache = { at: number; full: number; checked?: number; mark?: { s: number; n: number }; list: Hill[] };

/** 서버의 "바뀐 시각"을 비교하기 쉬운 꼴로 (없으면 null) */
function markOf(v: unknown): { s: number; n: number } | null {
  return v instanceof Timestamp ? { s: v.seconds, n: v.nanoseconds } : null;
}
function later(a: { s: number; n: number } | null | undefined, b: { s: number; n: number } | null | undefined) {
  if (!a) return b ?? undefined;
  if (!b) return a;
  return a.s > b.s || (a.s === b.s && a.n > b.n) ? a : b;
}
const REPORTED_KEY = "reported";
/** 모두의 소원 목록을 이 기기에 저장해 두는 곳 (앱을 다시 켜도 60개를 또 읽지 않게) */
const SKY_KEY = "skyCache";
/**
 * 이 시간마다 한 번은 목록을 전부 다시 읽는다. 새 앱은 새 소원·고친 소원·신고를 "바뀐 시각"(updatedAt)으로
 * 바로 받아 오므로, 전부 읽기는 예전 앱이 바꾼 것과 서버에서 지운 소원을 위한 안전장치다
 */
const SKY_FULL_MS = 24 * 60 * 60_000;
/** 모두의 소원을 열 때마다 바뀐 것을 물어보되, 이 시간 안에 다시 열면 묻지 않는다 (빠르게 들락거려도 읽기가 쌓이지 않게) */
const SKY_CHECK_MS = 10_000;
/** 같은 소원(하트) 개수를 이 기기에 저장해 두는 곳과 다시 읽는 시간. 하트 수는 조금 늦어도 괜찮다 */
const SAME_KEY = "sameCache";
const SAME_MS = 3 * 60 * 60_000;
/** 모두의 소원 목록, 같은 소원 개수를 다시 쓰는 시간 */
const CACHE_MS = 5 * 60_000;
/** 화면에서 언덕이 사라진 뒤에도 구독을 잠깐 남겨 둔다 (하늘 → 언덕 → 하늘 왕복 때 다시 읽지 않게) */
const KEEP_MS = 60_000;
/** 언덕을 처음 불러올 때 이 시간 안에 답이 없으면 연결 실패로 본다 */
const GET_TIMEOUT_MS = 12_000;
/** 해돋이를 서버가 "아직"이라고 거절하면 이만큼 쉬었다가 몇 번 더 보낸다 */
const SUNRISE_RETRIES = 4;
const SUNRISE_RETRY_MS = 2_000;
/** 같은 소원 개수는 덤이라 오래 기다리지 않는다 */
const SAME_TIMEOUT_MS = 4_000;
/** Firestore "in" 조건에 한 번에 넣을 수 있는 개수 */
const IN_MAX = 30;

function millis(v: unknown): number {
  if (v && typeof v === "object" && "toMillis" in v) return (v as { toMillis(): number }).toMillis();
  return Date.now();
}

function toGoal(v: unknown): Goal {
  return (GOAL_OPTIONS as readonly number[]).includes(v as number) ? (v as Goal) : NEW_YEAR;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("인터넷 연결이 불안정해요. 잠시 후 다시 시도해 주세요")), ms);
    p.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e)),
    );
  });
}

function isDenied(e: unknown): boolean {
  return (e as { code?: string })?.code === "permission-denied";
}

/**
 * 서버에서 읽는다. 기본 읽기(getDocs)는 인터넷이 잠깐 끊긴 순간이면 실패하지 않고 "0개"를 돌려준다.
 * 그러면 모두의 소원이 텅 비어 보이고 편지가 빈 종이로 열려서, 꼭 서버 답만 받는다.
 * 앱이 뒤로 갔다 온 직후에는 연결을 새로 맺는 중이라 한 번은 조금 뒤 다시 묻는다
 */
async function retryOnce<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (e) {
    if ((e as { code?: string })?.code !== "unavailable") throw e;
    await new Promise((r) => setTimeout(r, 800));
    return read();
  }
}
const readDocs = (q: Query<DocumentData>) => withTimeout(retryOnce(() => getDocsFromServer(q)), GET_TIMEOUT_MS);
const readDoc = (ref: DocumentReference<DocumentData>) => withTimeout(retryOnce(() => getDocFromServer(ref)), GET_TIMEOUT_MS);

/** 언덕 하나의 실시간 구독 (언덕 문서 + 응원 목록) */
interface Live {
  hillSnap?: DocumentSnapshot<DocumentData>;
  /** 최근 응원 RECENT_CHEERS통 */
  cheerSnap?: QuerySnapshot<DocumentData>;
  /** 내가 단 응원 (최근 목록에 없어도 "이미 응원했어요"를 알아야 한다) */
  mineSnap?: DocumentSnapshot<DocumentData>;
  /** undefined: 아직 모름, null: 없는 언덕 */
  hill?: Hill | null;
  listeners: Set<(hill: Hill) => void>;
  /** 우체통이 서버에서 지워졌거나 숨겨졌을 때 */
  gone: Set<() => void>;
  waiters: { resolve: (h: Hill | null) => void; reject: (e: unknown) => void }[];
  stop: () => void;
  timer?: ReturnType<typeof setTimeout>;
}

export class FirebaseHillStore implements HillStore {
  private live = new Map<string, Live>();
  /** 언덕 id → (응원한 사람 uid → 메시지). 읽을 수 없거나 없는 메시지는 "" */
  private messages = new Map<string, Map<string, string>>();
  /** 언덕 id → 전체 응원 문서. 받은 편지함에서 한 번 다 읽은 뒤에는 새로 온 것만 더 읽는다 */
  private allCheers = new Map<string, Map<string, DocumentSnapshot<DocumentData>>>();
  /** 모두의 소원 목록 */
  private sky?: SkyCache;
  /** 내 소원을 올리거나 주인을 바꿔서 목록을 바로 다시 물어야 할 때 */
  private skyStale: "new" | "all" | null = null;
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
      cheerTotal: typeof d.cheerCount === "number" ? d.cheerCount : undefined,
    };
  }

  /** 응원 문서들 → 응원 목록 (오래된 순). 같은 문서가 두 번 와도 한 번만 */
  private toCheers(docs: DocumentSnapshot<DocumentData>[], messages: Map<string, string>): Cheer[] {
    const seen = new Set<string>();
    return docs
      .filter((c) => c.exists() && !seen.has(c.id) && (seen.add(c.id), true))
      .map((c): Cheer => {
        const d = c.data({ serverTimestamps: "estimate" })!;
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
   * 읽을 수 있는 메시지만, 아직 안 읽은 것만 읽는다 (주인이 해돋이를 본 뒤에만).
   * 응원한 사람의 화면에는 편지 내용이 나오지 않으므로 읽지 않는다
   */
  private async readMessages(hillId: string, ownerUid: string, sunriseSeen: boolean, cheerIds: string[]): Promise<Map<string, string>> {
    let known = this.messages.get(hillId);
    if (!known) this.messages.set(hillId, (known = new Map()));
    const me = this.uid();
    const opened = ownerUid === me && sunriseSeen;
    if (!opened) return known;
    let missing = cheerIds.filter((id) => !known.has(id));
    if (missing.length === 0) return known;
    const remember = (id: string, message: unknown) => known.set(id, String(message ?? ""));
    // 편지 내용은 바뀌지 않는다 → 앱을 다시 켜도 기기에 남아 있는 것은 서버에서 다시 읽지 않는다
    const cachedMsgs = await Promise.all(
      missing.map((id) => getDocFromCache(doc(this.db, "hills", hillId, "messages", id)).catch(() => null)),
    );
    for (const m of cachedMsgs) if (m?.exists()) remember(m.id, m.data().message);
    missing = missing.filter((id) => !known.has(id));
    if (missing.length === 0) return known;
    try {
      const chunks: string[][] = [];
      for (let i = 0; i < missing.length; i += IN_MAX) chunks.push(missing.slice(i, i + IN_MAX));
      const snaps = await Promise.all(chunks.map((c) => readDocs(query(collection(this.db, "hills", hillId, "messages"), where(documentId(), "in", c)))));
      for (const snap of snaps) snap.forEach((m) => remember(m.id, m.data().message));
    } catch {
      // 해돋이를 막 눌러 서버에 아직 반영 전이거나 인터넷이 끊겼다 → 기억하지 않는다. 편지를 누르면 readMessage로 다시 읽는다
    }
    return known;
  }

  async readMessage(hillId: string, cheerId: string): Promise<string> {
    const known = this.messages.get(hillId)?.get(cheerId);
    if (known) return known;
    const m = await readDoc(doc(this.db, "hills", hillId, "messages", cheerId));
    const message = String(m.data()?.message ?? "");
    if (!message) throw new Error("편지 내용을 찾을 수 없어요");
    const all = this.messages.get(hillId) ?? new Map<string, string>();
    all.set(cheerId, message);
    this.messages.set(hillId, all);
    return message;
  }

  /** 구독의 최신 값으로 언덕을 만든다. 편지 내용은 이미 읽은 것만 넣는다 (편지함을 열 때 getAll이 읽는다) */
  private build(live: Live): Hill | null {
    const hs = live.hillSnap!;
    if (!hs.exists()) return null;
    const docs: DocumentSnapshot<DocumentData>[] = [...live.cheerSnap!.docs, live.mineSnap!];
    return this.toHill(hs, this.toCheers(docs, this.messages.get(hs.id) ?? new Map()));
  }

  private async refresh(live: Live): Promise<Hill | null> {
    if (!live.hillSnap || !live.cheerSnap || !live.mineSnap) return live.hill ?? null;
    const hill = this.build(live);
    live.hill = hill;
    for (const w of live.waiters.splice(0)) w.resolve(hill);
    if (hill) for (const cb of live.listeners) cb(hill);
    else for (const g of [...live.gone]) g();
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
    // 기기에 남은 예전 값으로 화면을 이미 띄웠어도, 서버에서 지워졌으면 알린다
    const gone = isDenied(e) ? [...live.gone] : [];
    // 그사이 새로 연 구독이 있으면 그것은 끊지 않는다
    if (this.live.get(hillId) === live) this.close(hillId);
    else live.stop();
    live.hill = null;
    for (const g of gone) g();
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
    const live: Live = { listeners: new Set(), gone: new Set(), waiters: [], stop: () => {} };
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
    const cheers = collection(this.db, "hills", hillId, "cheers");
    const off2 = onSnapshot(
      query(cheers, orderBy("createdAt", "desc"), limit(RECENT_CHEERS)),
      (s) => {
        live.cheerSnap = s;
        update();
      },
      (e) => this.fail(hillId, live, e),
    );
    const off3 = onSnapshot(
      doc(cheers, this.uid()),
      (s) => {
        live.mineSnap = s;
        update();
      },
      (e) => this.fail(hillId, live, e),
    );
    live.stop = () => {
      off1();
      off2();
      off3();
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
          reject(new Error("인터넷 연결이 불안정해요. 잠시 후 다시 시도해 주세요"));
        }, GET_TIMEOUT_MS);
        live.waiters.push(waiter);
      });
    } finally {
      this.release(id);
    }
  }

  watch(hillId: string, cb: (hill: Hill) => void, onGone?: () => void): () => void {
    const live = this.open(hillId);
    live.listeners.add(cb);
    if (onGone) live.gone.add(onGone);
    if (onGone && live.hill === null) queueMicrotask(() => live.gone.has(onGone) && onGone());
    // 이미 구독 중이던 언덕이면 새 변경을 기다리지 않고 지금 값을 바로 준다
    const known = live.hill;
    if (known) queueMicrotask(() => live.listeners.has(cb) && cb(known));
    return () => {
      live.listeners.delete(cb);
      if (onGone) live.gone.delete(onGone);
      this.release(hillId);
    };
  }

  async getAll(hillId: string): Promise<Hill> {
    const hill = await this.get(hillId);
    if (!hill) throw new Error("우체통을 찾을 수 없어요");
    // 최근 목록에 다 들어 있으면 편지 내용만 읽는다
    const recent = this.live.get(hillId)?.cheerSnap;
    if (recent && recent.size < RECENT_CHEERS) {
      const messages = await this.readMessages(hillId, hill.ownerKey, !!hill.sunriseSeenAt, hill.cheers.map((c) => c.id));
      return { ...hill, cheers: hill.cheers.map((c) => ({ ...c, message: messages.get(c.id) ?? c.message })) };
    }
    const cheers = collection(this.db, "hills", hillId, "cheers");
    const readAll = async () => {
      const snap = await readDocs(cheers);
      return new Map<string, DocumentSnapshot<DocumentData>>(snap.docs.map((d) => [d.id, d]));
    };
    let all = this.allCheers.get(hillId);
    let fresh = false;
    if (!all) {
      // 앱을 다시 켰으면 기기에 남아 있는 편지부터 꺼낸다 (읽기 비용 없음)
      const cached = await getDocsFromCache(cheers).catch(() => null);
      if (cached && cached.size > 0) all = new Map(cached.docs.map((d) => [d.id, d]));
    }
    if (!all) {
      all = await readAll();
      fresh = true;
    } else {
      // 가지고 있는 것 중 가장 늦게 온 편지보다 뒤에 온 것만 읽는다
      let newest: Timestamp | null = null;
      for (const d of all.values()) {
        const t = d.get("createdAt");
        if (t instanceof Timestamp && (!newest || t.toMillis() > newest.toMillis())) newest = t;
      }
      const snap = await readDocs(newest ? query(cheers, where("createdAt", ">", newest)) : cheers);
      for (const d of snap.docs) all.set(d.id, d);
    }
    const mergeRecent = (m: Map<string, DocumentSnapshot<DocumentData>>) => {
      if (!recent) return;
      // 최근 목록은 구독으로 늘 최신이다: 그 안의 숨김·취소를 반영한다
      const oldest = recent.docs[recent.docs.length - 1]?.get("createdAt");
      if (oldest instanceof Timestamp) {
        for (const [id, d] of m) {
          const t = d.get("createdAt");
          if (t instanceof Timestamp && t.toMillis() >= oldest.toMillis() && !recent.docs.some((r) => r.id === id)) m.delete(id);
        }
      }
      for (const d of recent.docs) m.set(d.id, d);
    };
    mergeRecent(all);
    // 서버가 세는 편지 수와 다르면(오래된 편지가 취소됐거나 숨겨진 경우) 그때만 한 번 전부 다시 읽는다
    const visible = (m: Map<string, DocumentSnapshot<DocumentData>>) => [...m.values()].filter((d) => d.exists() && !d.get("hidden")).length;
    if (!fresh && hill.cheerTotal !== undefined && visible(all) !== hill.cheerTotal) {
      all = await readAll();
      mergeRecent(all);
    }
    this.allCheers.set(hillId, all);
    const docs = [...all.values()];
    const messages = await this.readMessages(hillId, hill.ownerKey, !!hill.sunriseSeenAt, docs.map((c) => c.id));
    return { ...hill, cheers: this.toCheers(docs, messages) };
  }

  /** 방금 쓴 내용을 반영한 언덕 (구독이 이미 받아 둔 값을 쓰고, 새로 읽지 않는다) */
  private async after(hillId: string): Promise<Hill> {
    const live = this.live.get(hillId);
    const hill = live ? await this.refresh(live) : await this.get(hillId);
    if (!hill) throw new Error("우체통을 찾을 수 없어요");
    return hill;
  }

  /** 시간 초과로 "실패"라고 알린 언덕 만들기. 쓰기는 기기에 남아 인터넷이 돌아오면 보내진다 */
  private pendingCreate: { input: Pick<Hill, "nickname" | "character" | "wish" | "goal">; id: string; done: Promise<void> } | null = null;

  async create(input: Omit<Hill, "id" | "createdAt" | "cheers">): Promise<Hill> {
    const made = (id: string): Hill => ({ ...input, ownerKey: this.uid(), id, createdAt: Date.now(), cheers: [] });
    // 다시 누르면 새로 쓰지 않고 앞서 보낸 쓰기를 기다린다 (안 그러면 언덕이 두 개 생긴다).
    // 그사이 닉네임·소원을 고쳤으면 먼저 만들어진 언덕을 고친다. 캐릭터는 규칙상 못 바꾸므로 바꿨을 때만 새로 만든다
    const pending = this.pendingCreate;
    if (pending && pending.input.character === input.character && pending.input.goal === input.goal) {
      await withTimeout(pending.done, GET_TIMEOUT_MS);
      const patch: HillEdit = {};
      if (pending.input.nickname !== input.nickname) patch.nickname = input.nickname;
      if (pending.input.wish !== input.wish) patch.wish = input.wish;
      if (Object.keys(patch).length) await this.editHill(pending.id, patch);
      this.pendingCreate = null;
      this.skyStale ??= "new";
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
    // 소원은 처음부터 모두의 소원에 올린다
    batch.set(doc(this.db, "sky", ref.id), this.skyDoc(input));
    // 비밀 열쇠: 로그인 정보가 지워져도 이 기기에서 주인을 되찾게 (서버에 쓰기 전에 기기에 먼저 둔다)
    const secret = newSecret();
    await addSecret(ref.id, secret);
    batch.set(this.keyRef(ref.id), { secret, by: this.uid() });
    // 인터넷이 끊겨 있으면 쓰기가 끝나지 않고 기다리기만 한다 → 정해진 시간 안에 답이 없으면 실패로 본다
    const done = batch.commit();
    this.pendingCreate = { input, id: ref.id, done };
    // 서버가 거절했으면 기다릴 쓰기가 없다 → 다음에 누르면 새로 쓴다
    done.catch(() => {
      if (this.pendingCreate?.id === ref.id) this.pendingCreate = null;
    });
    await withTimeout(done, GET_TIMEOUT_MS);
    this.pendingCreate = null;
    this.skyStale ??= "new"; // 방금 만든 내 소원이 모두의 소원에 바로 보이게 (저장해 둔 목록은 5분 전 것일 수 있다)
    return made(ref.id);
  }

  /** 시간 초과로 "실패"라고 알렸지만 인터넷이 돌아오면 보내질 편지 (언덕 id → 편지) */
  private pendingCheers = new Map<string, { message: string; done: Promise<void> }>();

  async addCheer(hillId: string, cheer: Omit<Cheer, "id" | "createdAt">): Promise<Hill> {
    const me = this.uid();
    // 다시 누르면 새로 쓰지 않고 앞서 보낸 편지를 기다린다 (안 그러면 보내지는 중인데 "이미 보냈어요"라고 나온다)
    const pending = this.pendingCheers.get(hillId);
    if (pending) {
      await withTimeout(pending.done, GET_TIMEOUT_MS).catch((e) => {
        throw isDenied(e) ? new Error("편지를 보내지 못했어요. 다시 눌러 주세요") : e;
      });
      this.pendingCheers.delete(hillId);
      if (pending.message !== cheer.message) throw new Error("앞서 쓴 편지가 이미 전해졌어요. 바꾸려면 응원을 취소하고 다시 써 주세요");
      return this.after(hillId);
    }
    const current = await this.get(hillId);
    if (!current) throw new Error("우체통을 찾을 수 없어요");
    if (current.ownerKey === me) throw new Error("내 우체통에는 편지를 보낼 수 없어요");
    if (hasCheered(current, me)) throw new Error("이미 응원 편지를 보냈어요");
    const batch = writeBatch(this.db);
    batch.set(doc(this.db, "hills", hillId, "cheers", me), { nickname: cheer.nickname, createdAt: serverTimestamp(), hidden: false });
    batch.set(doc(this.db, "hills", hillId, "messages", me), { message: cheer.message });
    batch.update(this.hillRef(hillId), { cheerCount: increment(1) });
    const done = batch.commit();
    this.pendingCheers.set(hillId, { message: cheer.message, done });
    done.catch(() => this.pendingCheers.delete(hillId)); // 서버가 거절했으면 기다릴 편지가 없다
    try {
      // 인터넷이 끊겨 있으면 쓰기가 끝나지 않고 기다리기만 한다 → 정해진 시간 안에 답이 없으면 실패로 본다
      await withTimeout(done, GET_TIMEOUT_MS);
    } catch (e) {
      if (isDenied(e)) throw new Error("편지를 보내지 못했어요. 이미 보낸 편지가 있는지 확인해 주세요");
      throw e;
    }
    this.pendingCheers.delete(hillId);
    return this.after(hillId);
  }

  async removeCheer(hillId: string, fromKey: string): Promise<Hill> {
    const me = this.uid();
    if (fromKey !== me) throw new Error("내가 단 응원만 취소할 수 있어요");
    this.pendingCheers.delete(hillId); // 취소한 뒤 다시 쓰면 예전 편지를 기다리지 않고 새로 보낸다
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
      this.skyStale = "all";
      return this.after(hillId);
    }
    await restoreSecrets(hillId, secrets);
    return null;
  }

  async editHill(hillId: string, patch: HillEdit): Promise<Hill> {
    // 바뀐 칸만 쓴다. 닉네임과 소원을 함께 바꿔도 문서마다 한 번씩만 쓴다
    const fields: HillEdit = {};
    if (patch.wish !== undefined) fields.wish = patch.wish;
    if (patch.nickname !== undefined) fields.nickname = patch.nickname;
    if (!Object.keys(fields).length) return this.after(hillId);
    const skyRef = doc(this.db, "sky", hillId);
    // 모두의 소원에 올라간 소원이면 거기 글도 같은 묶음에서 바꾼다 (규칙이 두 곳의 닉네임·소원이 같은지 확인한다)
    const sky = await readDoc(skyRef);
    const onSky = sky.exists();
    // 주인을 되찾을 때 모두의 소원 쪽 주인만 못 바꿨으면 지금 바꾼다 (안 그러면 소원을 영영 고칠 수 없다)
    if (onSky && sky.data().ownerUid !== this.uid()) await withTimeout(updateDoc(skyRef, { ownerUid: this.uid() }), GET_TIMEOUT_MS).catch(() => {});
    const batch = writeBatch(this.db);
    batch.update(this.hillRef(hillId), fields);
    // 모두의 소원에는 "바뀐 시각"도 같이 써서, 다른 사람이 열 때 고친 것만 바로 받아 가게 한다
    if (onSky) batch.update(skyRef, { ...fields, updatedAt: serverTimestamp() });
    try {
      await withTimeout(batch.commit(), GET_TIMEOUT_MS);
    } catch (e) {
      if (isDenied(e)) throw new Error("수정하지 못했어요. 내 우체통을 다시 불러온 뒤 시도해 주세요");
      throw e;
    }
    // 기기에 저장해 둔 모두의 소원 목록에도 바로 반영한다 (다시 읽지 않고)
    if (!this.sky) {
      try {
        const raw = await platform.storage.get(SKY_KEY);
        if (raw) this.sky = JSON.parse(raw) as SkyCache;
      } catch {
        /* 저장한 목록이 없으면 다음에 새로 읽는다 */
      }
    }
    const item = this.sky?.list.find((h) => h.id === hillId);
    if (item && this.sky) {
      Object.assign(item, fields);
      void platform.storage.set(SKY_KEY, JSON.stringify(this.sky)).catch(() => {});
    }
    return this.after(hillId);
  }

  async markSunriseSeen(hillId: string): Promise<Hill> {
    const hill = await this.get(hillId);
    if (!hill) throw new Error("우체통을 찾을 수 없어요");
    if (hill.sunriseSeenAt) return hill;
    // 폰 시계가 서버보다 몇 초 빠르면 1월 1일 0시에 바로 눌렀을 때 서버가 "아직"이라고 거절한다 → 조금 뒤 다시 보낸다
    for (let left = SUNRISE_RETRIES; ; left--) {
      const batch = writeBatch(this.db);
      batch.update(this.hillRef(hillId), { sunriseSeen: true, sunriseSeenAt: serverTimestamp() });
      try {
        await withTimeout(batch.commit(), GET_TIMEOUT_MS);
        break;
      } catch (e) {
        if (!isDenied(e)) throw e;
        if (left === 0) throw new Error("아직 1월 1일 0시가 되지 않았어요. 잠시 후 다시 눌러 주세요");
        await new Promise((r) => setTimeout(r, SUNRISE_RETRY_MS));
      }
    }
    // 예전(목표가 있던) 우체통이라 아직 모두의 소원에 없을 수 있으면 지금 올린다.
    // 새 우체통은 만들 때 이미 올라가 있어 요청하지 않는다
    if (hill.goal !== NEW_YEAR) await this.publish(hillId);
    // 서버에 반영됐으니 이제 메시지를 읽을 수 있다
    return this.after(hillId);
  }

  /** 모두의 소원 문서 (sunriseSeenAt 이름은 예전 그대로 두고, 올린 시각으로 쓴다) */
  private skyDoc(h: Pick<Hill, "nickname" | "character" | "wish">) {
    const now = serverTimestamp();
    return { ownerUid: this.uid(), nickname: h.nickname, character: h.character, wish: h.wish, sunriseSeenAt: now, updatedAt: now, reportCount: 0 };
  }

  async publish(hillId: string): Promise<void> {
    const hill = await this.get(hillId).catch(() => null);
    if (!hill || hill.ownerKey !== this.uid()) return;
    await withTimeout(setDoc(doc(this.db, "sky", hillId), this.skyDoc(hill)), GET_TIMEOUT_MS).catch(() => {});
    this.skyStale ??= "new"; // 내 소원이 바로 보이게
  }

  async listSky(): Promise<Hill[]> {
    try {
      await this.loadSky();
    } catch (e) {
      // 새로 읽지 못해도 저장해 둔 목록이 있으면 그것을 보여 준다
      if (!this.sky?.list.length) throw e;
      console.error(e);
    }
    // 내가 신고한 소원은 이 기기에서 바로 뺀다 (다시 읽지 않고)
    const reported = await this.reportedIds();
    return this.sky!.list.filter((h) => !reported.has(h.id));
  }

  /** 모두의 소원 목록을 필요한 만큼만 새로 읽어 this.sky에 둔다 */
  private async loadSky(): Promise<void> {
    const now = Date.now();
    // 앱을 다시 켜도 기기에 저장해 둔 목록부터 쓴다
    if (!this.sky) {
      try {
        const raw = await platform.storage.get(SKY_KEY);
        if (raw) this.sky = JSON.parse(raw) as SkyCache;
      } catch {
        /* 저장한 목록이 없으면 새로 읽는다 */
      }
    }
    const sky = this.sky;
    const stale = this.skyStale;
    const col = collection(this.db, "sky");
    const readAll = async (mark?: { s: number; n: number }) => {
      // 전부 다시 읽는다: 서버에서 지워진 소원과 예전 앱이 바꾼 것까지 반영한다
      const snap = await readDocs(query(col, orderBy("sunriseSeenAt", "desc"), limit(SKY_LIMIT)));
      for (const s of snap.docs) mark = later(mark, markOf(s.data().updatedAt));
      this.sky = { at: now, full: now, checked: now, mark, list: snap.docs.filter((s) => (s.data().reportCount ?? 0) < REPORT_HIDE).map((s) => this.skyHill(s)) };
    };
    if (!sky || stale === "all" || now - sky.full > SKY_FULL_MS) {
      await readAll(sky?.mark);
    } else if (stale || !sky.checked || now - sky.checked > SKY_CHECK_MS) {
      const byId = new Map(sky.list.map((h) => [h.id, h]));
      let mark = sky.mark;
      let at = sky.at;
      // 1) 지난번 뒤에 바뀐 소원만 (새로 올라온 것, 닉네임·소원을 고친 것, 신고받은 것). 바뀐 게 없으면 읽기 1번
      const changed = await readDocs(
        mark
          ? query(col, where("updatedAt", ">", new Timestamp(mark.s, mark.n)), orderBy("updatedAt", "desc"), limit(SKY_LIMIT))
          : query(col, orderBy("updatedAt", "desc"), limit(SKY_LIMIT)),
      );
      const apply = (s: DocumentSnapshot<DocumentData>) => {
        mark = later(mark, markOf(s.data()?.updatedAt));
        if ((s.data()?.reportCount ?? 0) >= REPORT_HIDE) byId.delete(s.id);
        else byId.set(s.id, this.skyHill(s));
      };
      changed.docs.forEach(apply);
      if (changed.docs.length >= SKY_LIMIT) {
        // 그사이 너무 많이 바뀌었으면 하나씩 맞추지 않고 전부 다시 읽는다
        await readAll(mark);
      } else {
        // 2) 예전 앱이 올린 새 소원은 바뀐 시각이 없다 → 5분마다 올린 시각으로 따로 묻는다
        if (stale === "new" || now - sky.at > CACHE_MS) {
          const newest = Math.max(0, ...sky.list.map((h) => h.createdAt));
          const snap = await readDocs(query(col, where("sunriseSeenAt", ">", Timestamp.fromMillis(newest)), orderBy("sunriseSeenAt", "desc"), limit(SKY_LIMIT)));
          snap.docs.forEach(apply);
          at = now;
        }
        const list = [...byId.values()].sort((x, y) => y.createdAt - x.createdAt).slice(0, SKY_LIMIT);
        this.sky = { at, full: sky.full, checked: now, mark, list };
      }
    }
    if (this.sky !== sky) {
      this.skyStale = null;
      void platform.storage.set(SKY_KEY, JSON.stringify(this.sky)).catch(() => {});
    }
  }

  private skyHill(s: DocumentSnapshot<DocumentData>): Hill {
    const d = s.data({ serverTimestamps: "estimate" })!;
    return {
      id: s.id,
      ownerKey: d.ownerUid,
      nickname: d.nickname,
      character: isCharacterId(d.character) ? d.character : "yangyang",
      wish: d.wish,
      goal: NEW_YEAR,
      createdAt: millis(d.sunriseSeenAt),
      // 모두의 소원 목록에는 응원 내용이 없다 (언덕을 열면 불러온다)
      cheers: [],
    };
  }

  async report(hillId: string): Promise<void> {
    const me = this.uid();
    const reported = await this.reportedIds();
    reported.add(hillId);
    await platform.storage.set(REPORTED_KEY, JSON.stringify([...reported]));
    const batch = writeBatch(this.db);
    batch.set(doc(this.db, "reports", `${hillId}_${me}`), { targetId: hillId, kind: "hill", reporterUid: me, createdAt: serverTimestamp() });
    // 바뀐 시각도 같이 써서, 신고로 숨겨질 소원이 다른 사람 목록에서도 바로 빠지게 한다
    batch.update(doc(this.db, "sky", hillId), { reportCount: increment(1), updatedAt: serverTimestamp() });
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
    // 숨긴 편지가 기억해 둔 전체 목록에도 반영되게 다음에 다시 다 읽는다
    this.allCheers.delete(hillId);
    return this.after(hillId);
  }

  /** 화면에 보이는 소원의 같은 소원 개수만, 최근에 안 읽은 것만 읽는다 */
  private sameLoaded = false;

  async sameCounts(ids: readonly string[]): Promise<Record<string, number>> {
    const now = Date.now();
    if (!this.sameLoaded) {
      this.sameLoaded = true;
      try {
        const raw = await platform.storage.get(SAME_KEY);
        if (raw) for (const [id, c] of Object.entries(JSON.parse(raw) as Record<string, { at: number; count: number }>)) if (!this.same.has(id)) this.same.set(id, c);
      } catch {
        /* 저장한 개수가 없으면 새로 읽는다 */
      }
    }
    {
      const stale = [...new Set(ids)].filter((id) => {
        const c = this.same.get(id);
        return !c || now - c.at > SAME_MS;
      });
      const chunks: string[][] = [];
      for (let i = 0; i < stale.length; i += IN_MAX) chunks.push(stale.slice(i, i + IN_MAX));
      // 같은 소원 개수는 없어도 화면은 열 수 있다 → 늦으면 기다리지 않고 0개로 둔다 (다음에 다시 읽는다)
      const snaps = await withTimeout(
        Promise.all(chunks.map((c) => readDocs(query(collection(this.db, "same"), where(documentId(), "in", c))))),
        SAME_TIMEOUT_MS,
      ).catch(() => null);
      if (!snaps) return Object.fromEntries(ids.map((id) => [id, this.same.get(id)?.count ?? 0]));
      // 문서가 없는 소원은 0개 (읽기 비용 없음)
      for (const id of stale) this.same.set(id, { at: now, count: 0 });
      for (const snap of snaps) snap.forEach((d) => this.same.set(d.id, { at: now, count: Number(d.data().count) || 0 }));
      if (stale.length > 0) this.saveSame(now);
    }
    const out: Record<string, number> = {};
    for (const id of ids) out[id] = this.same.get(id)?.count ?? 0;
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
    try {
      await withTimeout(batch.commit(), GET_TIMEOUT_MS);
    } catch (e) {
      // 앞서 "실패"로 알린 누르기가 나중에 서버에 닿았으면, 다시 눌러도 규칙이 막는다.
      // 서버가 이미 원하는 상태면 성공으로 본다 (안 그러면 그 소원은 계속 눌러지지 않는다)
      if (!isDenied(e) || (await readDoc(by)).exists() !== on) throw e;
      return;
    }
    const c = this.same.get(targetId);
    if (c) c.count = Math.max(0, c.count + (on ? 1 : -1));
    this.saveSame(Date.now());
  }

  /** 오래된 것은 버리고 최근 개수만 저장한다 (저장 공간이 계속 늘지 않게) */
  private saveSame(now: number): void {
    for (const [id, c] of this.same) if (now - c.at > SAME_MS) this.same.delete(id);
    void platform.storage.set(SAME_KEY, JSON.stringify(Object.fromEntries(this.same))).catch(() => {});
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

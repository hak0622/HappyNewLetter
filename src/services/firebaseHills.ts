import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  writeBatch,
  type DocumentData,
  type DocumentSnapshot,
  type Firestore,
  type QuerySnapshot,
} from "firebase/firestore";
import { isCharacterId } from "../data/characters";
import { platform } from "../platform";
import { GOAL_OPTIONS, hasCheered, type Cheer, type Goal, type Hill, type HillStore } from "./hills";

/**
 * Firestore에 저장하는 언덕. 규칙은 firestore.rules (주인만 메시지 읽기, 한 사람 한 번 응원 등).
 *
 *  hills/{id}                 언덕 (링크로 하나씩만 읽기)
 *  hills/{id}/cheers/{uid}    응원 등불: 닉네임 (공개)
 *  hills/{id}/messages/{uid}  응원 메시지 (주인이 해돋이를 본 뒤에만)
 *  sky/{id}                   모두의 하늘에 올라간 소원
 *  same/{targetId}            같은 소원 개수,  same/{targetId}/by/{uid}
 *  reports/{targetId_uid}     신고
 */

const SKY_LIMIT = 60;
/** 신고가 이만큼 쌓인 소원은 모두의 하늘에서 뺀다 */
const REPORT_HIDE = 3;
const REPORTED_KEY = "reported";

function millis(v: unknown): number {
  if (v && typeof v === "object" && "toMillis" in v) return (v as { toMillis(): number }).toMillis();
  return Date.now();
}

function toGoal(v: unknown): Goal {
  return (GOAL_OPTIONS as readonly number[]).includes(v as number) ? (v as Goal) : 5;
}

export class FirebaseHillStore implements HillStore {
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

  /** 읽을 수 있는 메시지만: 주인은 해돋이 뒤에 전부, 응원한 사람은 자기 것 */
  private async readMessages(hillId: string, ownerUid: string, sunriseSeen: boolean, cheered: boolean): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const me = this.uid();
    if (ownerUid === me && sunriseSeen) {
      const snap = await getDocs(collection(this.db, "hills", hillId, "messages"));
      snap.forEach((m) => map.set(m.id, String(m.data().message ?? "")));
    } else if (cheered) {
      const m = await getDoc(doc(this.db, "hills", hillId, "messages", me));
      if (m.exists()) map.set(me, String(m.data().message ?? ""));
    }
    return map;
  }

  private async load(snap: DocumentSnapshot<DocumentData>, cheerSnap?: QuerySnapshot<DocumentData>): Promise<Hill> {
    const id = snap.id;
    const d = snap.data()!;
    const cs = cheerSnap ?? (await getDocs(collection(this.db, "hills", id, "cheers")));
    const cheered = cs.docs.some((c) => c.id === this.uid());
    const messages = await this.readMessages(id, d.ownerUid, !!d.sunriseSeen, cheered);
    return this.toHill(snap, this.toCheers(cs, messages));
  }

  async get(id: string): Promise<Hill | null> {
    try {
      const snap = await getDoc(this.hillRef(id));
      if (!snap.exists()) return null;
      return await this.load(snap);
    } catch (e) {
      // 없는 언덕이나 숨긴 언덕은 규칙에서 막혀 permission-denied가 온다
      if ((e as { code?: string }).code === "permission-denied") return null;
      throw e;
    }
  }

  async create(input: Omit<Hill, "id" | "createdAt" | "cheers">): Promise<Hill> {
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
    await batch.commit();
    return { ...input, ownerKey: this.uid(), id: ref.id, createdAt: Date.now(), cheers: [] };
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
      await batch.commit();
    } catch (e) {
      if ((e as { code?: string }).code === "permission-denied") throw new Error("응원을 달지 못했어요. 이미 단 응원이 있는지 확인해 주세요");
      throw e;
    }
    return (await this.get(hillId))!;
  }

  async markSunriseSeen(hillId: string): Promise<Hill> {
    const hill = await this.get(hillId);
    if (!hill) throw new Error("언덕을 찾을 수 없어요");
    if (hill.sunriseSeenAt) return hill;
    const batch = writeBatch(this.db);
    batch.update(this.hillRef(hillId), { sunriseSeen: true, sunriseSeenAt: serverTimestamp() });
    // 모두의 하늘에 올린다
    batch.set(doc(this.db, "sky", hillId), {
      ownerUid: this.uid(),
      nickname: hill.nickname,
      character: hill.character,
      wish: hill.wish,
      sunriseSeenAt: serverTimestamp(),
      reportCount: 0,
    });
    await batch.commit();
    return (await this.get(hillId))!;
  }

  async listSky(): Promise<Hill[]> {
    const reported = await this.reportedIds();
    const snap = await getDocs(query(collection(this.db, "sky"), orderBy("sunriseSeenAt", "desc"), limit(SKY_LIMIT)));
    return snap.docs
      .filter((s) => (s.data().reportCount ?? 0) < REPORT_HIDE && !reported.has(s.id))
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
          // 모두의 하늘 목록에는 응원 내용이 없다 (언덕을 열면 불러온다)
          cheers: [],
        };
      });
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
    await batch.commit().catch(() => {});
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
    await batch.commit();
    return (await this.get(hillId))!;
  }

  watch(hillId: string, cb: (hill: Hill) => void): () => void {
    let hillSnap: DocumentSnapshot<DocumentData> | null = null;
    let cheerSnap: QuerySnapshot<DocumentData> | null = null;
    let seq = 0;
    const emit = async () => {
      if (!hillSnap?.exists() || !cheerSnap) return;
      const mine = ++seq;
      try {
        const hill = await this.load(hillSnap, cheerSnap);
        if (mine === seq) cb(hill);
      } catch {
        // 잠깐 끊겨도 다음 변경 때 다시 그린다
      }
    };
    const off1 = onSnapshot(this.hillRef(hillId), (s) => ((hillSnap = s), void emit()), () => {});
    const off2 = onSnapshot(collection(this.db, "hills", hillId, "cheers"), (s) => ((cheerSnap = s), void emit()), () => {});
    return () => {
      off1();
      off2();
    };
  }

  async sameCounts(): Promise<Record<string, number>> {
    const snap = await getDocs(query(collection(this.db, "same"), orderBy("count", "desc"), limit(300)));
    const out: Record<string, number> = {};
    snap.forEach((d) => (out[d.id] = Number(d.data().count) || 0));
    return out;
  }

  async setSame(targetId: string, on: boolean): Promise<void> {
    const me = this.uid();
    const counter = doc(this.db, "same", targetId);
    const by = doc(this.db, "same", targetId, "by", me);
    const [c, b] = await Promise.all([getDoc(counter), getDoc(by)]);
    if (b.exists() === on) return; // 이미 그 상태
    const batch = writeBatch(this.db);
    if (on) {
      batch.set(by, {});
      if (c.exists()) batch.update(counter, { count: increment(1) });
      else batch.set(counter, { count: 1 });
    } else {
      batch.delete(by);
      batch.update(counter, { count: increment(-1) });
    }
    await batch.commit();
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

import type { CharacterId } from "../data/characters";
import { platform } from "../platform";
import { randomId } from "./id";
import { addSecret, keepOnly, newSecret, secretsOf } from "./ownerKeys";

/**
 * "내 해돋이 언덕" 데이터.
 * HillStore 인터페이스 하나에 두 구현이 있다.
 *  - FirebaseHillStore (services/firebaseHills.ts): 실제 서버. .env에 Firebase 설정이 있으면 쓴다
 *  - LocalHillStore (아래): 이 기기(localStorage)에만 저장하는 흉내 서버. 테스트와 설정이 없을 때 쓴다
 */

export const GOAL_OPTIONS = [5, 10, 20] as const;
export type Goal = (typeof GOAL_OPTIONS)[number];

export interface Cheer {
  id: string;
  /** 응원한 사람 (한 언덕에 한 사람 한 번) */
  fromKey: string;
  nickname: string;
  /** 응원 메시지. 읽을 수 없는 사람(친구, 해돋이 전의 주인)에게는 빈 문자열 */
  message: string;
  createdAt: number;
  hidden?: boolean;
}

export interface Hill {
  id: string;
  ownerKey: string;
  nickname: string;
  character: CharacterId;
  wish: string;
  goal: Goal;
  createdAt: number;
  /** 주인이 "해돋이 보러 가기"를 눌러 해돋이를 본 시각. 이후 응원은 바로 열린다 */
  sunriseSeenAt?: number;
  cheers: Cheer[];
  hidden?: boolean;
}

export function visibleCheers(h: Hill): Cheer[] {
  return h.cheers.filter((c) => !c.hidden);
}

/** 하늘이 밝아진 정도 0~1 (응원 수 / 목표) */
export function progress(h: Hill): number {
  return Math.min(1, visibleCheers(h).length / h.goal);
}

export function goalReached(h: Hill): boolean {
  return visibleCheers(h).length >= h.goal;
}

/** 목표에 닿았지만 아직 해돋이를 안 봤으면 "해돋이 보러 가기" 버튼을 보여 준다 */
export function canSeeSunrise(h: Hill): boolean {
  return goalReached(h) && !h.sunriseSeenAt;
}

/** 주인이 메시지를 읽을 수 있는지: 해돋이를 본 뒤에는 전부 열린다 */
export function isOpened(h: Hill): boolean {
  return !!h.sunriseSeenAt;
}

export function hasCheered(h: Hill, key: string): boolean {
  return h.cheers.some((c) => c.fromKey === key);
}

export interface HillStore {
  get(id: string): Promise<Hill | null>;
  create(input: Omit<Hill, "id" | "createdAt" | "cheers">): Promise<Hill>;
  addCheer(hillId: string, cheer: Omit<Cheer, "id" | "createdAt">): Promise<Hill>;
  /** 내가 단 응원 취소 (주인이 숨긴 응원은 취소할 수 없다) */
  removeCheer(hillId: string, fromKey: string): Promise<Hill>;
  markSunriseSeen(hillId: string): Promise<Hill>;
  /**
   * 이 기기에 그 언덕의 비밀 열쇠가 있으면 주인을 나(myKey)로 되찾는다 (로그인 정보가 지워져 바뀐 경우).
   * 되찾았으면 언덕, 열쇠가 없거나 맞지 않으면 null
   */
  claim(hillId: string, myKey: string): Promise<Hill | null>;
  /** 열쇠가 없는 내 언덕(열쇠 기능 전에 만든 것)에 열쇠를 만들어 둔다. 실패해도 조용히 넘어간다 */
  ensureKey(hillId: string): Promise<void>;
  /** 모두의 소원: 해돋이를 본 언덕 (최근 순) */
  listSky(): Promise<Hill[]>;
  report(hillId: string): Promise<void>;
  /** 주인이 받은 응원을 신고하면 숨긴다 */
  hideCheer(hillId: string, cheerId: string): Promise<Hill>;
  /** 언덕이 바뀌면(새 응원 등) 알려 준다. 돌려준 함수를 부르면 그만 듣는다 */
  watch(hillId: string, cb: (hill: Hill) => void): () => void;
  /** "같은 소원" 개수 (소원 id → 개수). ids를 주면 그 소원 것만 (없으면 전부) */
  sameCounts(ids?: readonly string[]): Promise<Record<string, number>>;
  /** "같은 소원" 누르기(on) / 취소(off) */
  setSame(targetId: string, on: boolean): Promise<void>;
}

const KEY = "hills";
const SAME_KEY = "same";
const LOCAL_KEYS = "localServerKeys";

export class LocalHillStore implements HillStore {
  constructor(private now: () => number = Date.now) {}

  private async readAll(): Promise<Record<string, Hill>> {
    try {
      const raw = await platform.storage.get(KEY);
      return raw ? (JSON.parse(raw) as Record<string, Hill>) : {};
    } catch {
      return {};
    }
  }

  private async writeAll(all: Record<string, Hill>): Promise<void> {
    await platform.storage.set(KEY, JSON.stringify(all));
  }

  private async update(id: string, fn: (h: Hill) => void): Promise<Hill> {
    const all = await this.readAll();
    const h = all[id];
    if (!h) throw new Error("언덕을 찾을 수 없어요");
    fn(h);
    await this.writeAll(all);
    return h;
  }

  async get(id: string): Promise<Hill | null> {
    const h = (await this.readAll())[id];
    return h && !h.hidden ? h : null;
  }

  async create(input: Omit<Hill, "id" | "createdAt" | "cheers">): Promise<Hill> {
    const all = await this.readAll();
    const hill: Hill = { ...input, id: randomId(8), createdAt: this.now(), cheers: [] };
    all[hill.id] = hill;
    await this.writeAll(all);
    await this.ensureKey(hill.id);
    return hill;
  }

  // 흉내 서버: 서버 쪽 열쇠를 따로 저장해 두고 맞춰 본다 (firestore.rules의 private/key 흉내)
  private async serverKeys(): Promise<Record<string, string>> {
    try {
      return JSON.parse((await platform.storage.get(LOCAL_KEYS)) ?? "{}") as Record<string, string>;
    } catch {
      return {};
    }
  }

  async ensureKey(hillId: string): Promise<void> {
    const keys = await this.serverKeys();
    if (keys[hillId]) return;
    const secret = newSecret();
    await addSecret(hillId, secret);
    keys[hillId] = secret;
    await platform.storage.set(LOCAL_KEYS, JSON.stringify(keys));
  }

  async claim(hillId: string, myKey: string): Promise<Hill | null> {
    const server = (await this.serverKeys())[hillId];
    if (!server || !(await secretsOf(hillId)).includes(server)) return null;
    const hill = await this.update(hillId, (h) => {
      if (hasCheered(h, myKey)) throw new Error("내가 응원한 언덕이에요");
      h.ownerKey = myKey;
    }).catch(() => null);
    if (hill) await keepOnly(hillId, server);
    return hill;
  }

  addCheer(hillId: string, cheer: Omit<Cheer, "id" | "createdAt">): Promise<Hill> {
    return this.update(hillId, (h) => {
      if (h.ownerKey === cheer.fromKey) throw new Error("내 언덕에는 응원을 달 수 없어요");
      if (hasCheered(h, cheer.fromKey)) throw new Error("이미 응원을 달았어요");
      h.cheers.push({ ...cheer, id: randomId(8), createdAt: this.now() });
    });
  }

  removeCheer(hillId: string, fromKey: string): Promise<Hill> {
    return this.update(hillId, (h) => {
      const c = h.cheers.find((x) => x.fromKey === fromKey);
      if (!c) throw new Error("취소할 응원이 없어요");
      if (c.hidden) throw new Error("취소할 수 없는 응원이에요");
      h.cheers = h.cheers.filter((x) => x !== c);
    });
  }

  markSunriseSeen(hillId: string): Promise<Hill> {
    return this.update(hillId, (h) => {
      h.sunriseSeenAt ??= this.now();
    });
  }

  async listSky(): Promise<Hill[]> {
    return Object.values(await this.readAll())
      .filter((h) => h.sunriseSeenAt && !h.hidden)
      .sort((a, b) => (b.sunriseSeenAt ?? 0) - (a.sunriseSeenAt ?? 0));
  }

  hideCheer(hillId: string, cheerId: string): Promise<Hill> {
    return this.update(hillId, (h) => {
      const c = h.cheers.find((x) => x.id === cheerId);
      if (c) c.hidden = true;
    });
  }

  watch(hillId: string, cb: (hill: Hill) => void): () => void {
    // 다른 탭에서 바꾸면 storage 이벤트로 알 수 있다 (같은 브라우저 안에서만)
    const handler = async (e: StorageEvent) => {
      if (e.key && !e.key.endsWith(KEY)) return;
      const h = await this.get(hillId);
      if (h) cb(h);
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }

  async sameCounts(_ids?: readonly string[]): Promise<Record<string, number>> {
    try {
      const raw = await platform.storage.get(SAME_KEY);
      return raw ? (JSON.parse(raw) as Record<string, number>) : {};
    } catch {
      return {};
    }
  }

  async setSame(targetId: string, on: boolean): Promise<void> {
    const all = await this.sameCounts();
    all[targetId] = Math.max(0, (all[targetId] ?? 0) + (on ? 1 : -1));
    await platform.storage.set(SAME_KEY, JSON.stringify(all));
  }

  async report(hillId: string): Promise<void> {
    // 흉내 서버: 신고하면 바로 숨긴다 (실제로는 신고 누적 후 숨김)
    await this.update(hillId, (h) => {
      h.hidden = true;
    }).catch(() => {});
  }
}


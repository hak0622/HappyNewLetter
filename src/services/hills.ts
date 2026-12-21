import type { CharacterId } from "../data/characters";
import { platform } from "../platform";
import { now as clockNow } from "./clock";
import { randomId } from "./id";
import { addSecret, keepOnly, newSecret, secretsOf } from "./ownerKeys";

/**
 * "내 해돋이 언덕" 데이터.
 * HillStore 인터페이스 하나에 두 구현이 있다.
 *  - FirebaseHillStore (services/firebaseHills.ts): 실제 서버. .env에 Firebase 설정이 있으면 쓴다
 *  - LocalHillStore (아래): 이 기기(localStorage)에만 저장하는 흉내 서버. 테스트와 설정이 없을 때 쓴다
 */

/** 예전 우체통의 응원 목표 (목표만큼 모이면 바로 열렸다). 새 우체통은 목표 없이 NEW_YEAR(0) */
export const GOAL_OPTIONS = [5, 10, 20] as const;
/** 목표 없음: 편지 수 제한 없이 받고, 1월 1일 0시에 한꺼번에 열린다 */
export const NEW_YEAR = 0;
export type Goal = (typeof GOAL_OPTIONS)[number] | typeof NEW_YEAR;

/** 편지가 한꺼번에 열리는 시각: 2027년 1월 1일 0시 (한국 시간). firestore.rules의 OPEN_AT과 같아야 한다 */
export const OPEN_AT = Date.UTC(2026, 11, 31, 15, 0, 0);

export function isNewYear(at: number = clockNow()): boolean {
  return at >= OPEN_AT;
}

/** 1월 1일 0시까지 남은 시간을 초 단위로: "D-16 · 08:28:43", 마지막 날은 "08:28:43". 지났으면 "" */
export function countdown(at: number = clockNow()): string {
  const left = Math.ceil((OPEN_AT - at) / 1000);
  if (left <= 0) return "";
  const days = Math.floor(left / 86_400);
  const pad = (n: number) => String(n).padStart(2, "0");
  const time = `${pad(Math.floor((left % 86_400) / 3_600))}:${pad(Math.floor((left % 3_600) / 60))}:${pad(left % 60)}`;
  return days > 0 ? `D-${days} · ${time}` : time;
}

/** 편지가 언제 열리는지 (문장 끝부분). 새해 전에는 1월 1일 0시, 새해 뒤에 만든 우체통은 첫 편지와 함께 해돋이를 보면 열린다 */
export function opensText(at: number = clockNow()): string {
  return isNewYear(at) ? "해돋이와 함께 바로 열려요" : "1월 1일 0시에 한꺼번에 열려요";
}

/** 친구에게 보내는 공유 문구. 열리기 전이면 언제 열리는지와 남은 시간을 붙여 지금 보낼 이유를 준다 */
export function shareText(h: Hill, at: number = clockNow()): string {
  const ask = `${h.nickname}님의 소원 "${h.wish}"에 응원 편지를 보내 주세요!`;
  if (h.sunriseSeenAt || isNewYear(at)) return ask;
  return `${ask} 편지는 1월 1일 0시에 한꺼번에 열려요 (${untilOpen(at)})`;
}

/** 1월 1일 0시까지 남은 시간을 짧은 말로: "D-16", "11시간 뒤", "곧" */
export function untilOpen(at: number = clockNow()): string {
  const left = OPEN_AT - at;
  if (left <= 0) return "";
  const hours = Math.ceil(left / 3_600_000);
  if (hours <= 1) return "곧";
  if (hours < 24) return `${hours}시간 뒤`;
  return `D-${Math.ceil(left / 86_400_000)}`;
}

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
  /**
   * 받은 응원. 서버(Firebase)는 읽기를 아끼려고 최근 것(RECENT_CHEERS통)과 내가 단 응원만 담아 준다.
   * 전체가 필요하면 HillStore.getAll로 불러온다. 개수는 letterCount로 센다
   */
  cheers: Cheer[];
  /** 숨기지 않은 응원 전체 개수 (서버가 세어 둔 값). 없으면 cheers로 센다 */
  cheerTotal?: number;
  hidden?: boolean;
  /** 모두의 소원에 올라갔는지 (흉내 서버만 쓴다. Firebase는 sky 문서가 있는지로 안다) */
  published?: boolean;
}

/** 서버에서 한 번에 받아 오는 최근 응원 수 (빨랫줄에 거는 수와 같다) */
export const RECENT_CHEERS = 28;

export function visibleCheers(h: Hill): Cheer[] {
  return h.cheers.filter((c) => !c.hidden);
}

/** 받은 편지 수 (숨긴 것 빼고). cheers에 다 들어 있지 않아도 전체 개수를 센다 */
export function letterCount(h: Hill): number {
  return Math.max(h.cheerTotal ?? 0, visibleCheers(h).length);
}

/**
 * 예전 버전에서 목표(5·10·20통)를 정해 만든 우체통인지.
 * 지금은 목표를 쓰지 않고 모두 1월 1일 0시에 열린다 (2026-12-15 통일). 모두의 소원에 아직 안 올라간 예전 소원을 찾을 때만 쓴다
 */
export function hasGoal(h: Hill): boolean {
  return h.goal > 0;
}

/**
 * "해돋이 보러 가기" 버튼을 보여 줄지. 목표와 상관없이 모든 우체통이 같다:
 * 1월 1일 0시가 지났으면, 그전에 만든 우체통은 바로, 그 뒤에 만든 우체통은 첫 편지가 오면
 */
export function canSeeSunrise(h: Hill, at: number = clockNow()): boolean {
  if (h.sunriseSeenAt) return false;
  return isNewYear(at) && (h.createdAt < OPEN_AT || letterCount(h) > 0);
}

/** 주인이 메시지를 읽을 수 있는지: 해돋이를 본 뒤에는 전부 열린다 */
export function isOpened(h: Hill): boolean {
  return !!h.sunriseSeenAt;
}

export function hasCheered(h: Hill, key: string): boolean {
  return h.cheers.some((c) => c.fromKey === key);
}

/** 주인이 고칠 수 있는 것 (바뀐 칸만 담는다) */
export type HillEdit = { wish?: string; nickname?: string };

export interface HillStore {
  get(id: string): Promise<Hill | null>;
  create(input: Omit<Hill, "id" | "createdAt" | "cheers">): Promise<Hill>;
  addCheer(hillId: string, cheer: Omit<Cheer, "id" | "createdAt">): Promise<Hill>;
  /** 내가 단 응원 취소 (주인이 숨긴 응원은 취소할 수 없다) */
  removeCheer(hillId: string, fromKey: string): Promise<Hill>;
  markSunriseSeen(hillId: string): Promise<Hill>;
  /** 주인이 닉네임·소원을 고친다. 바뀐 것만 넘긴다 (모두의 소원에 올라간 글도 같은 묶음에서 바뀐다) */
  editHill(hillId: string, patch: HillEdit): Promise<Hill>;
  /**
   * 이 기기에 그 언덕의 비밀 열쇠가 있으면 주인을 나(myKey)로 되찾는다 (로그인 정보가 지워져 바뀐 경우).
   * 되찾았으면 언덕, 열쇠가 없거나 맞지 않으면 null
   */
  claim(hillId: string, myKey: string): Promise<Hill | null>;
  /** 열쇠가 없는 내 언덕(열쇠 기능 전에 만든 것)에 열쇠를 만들어 둔다. 실패해도 조용히 넘어간다 */
  ensureKey(hillId: string): Promise<void>;
  /** 모두의 소원: 올라간 소원 (최근 순). 새 우체통은 만들자마자 올라간다 */
  listSky(): Promise<Hill[]>;
  /** 예전에 만들어 아직 모두의 소원에 없는 내 소원을 올린다. 이미 있으면 조용히 넘어간다 */
  publish(hillId: string): Promise<void>;
  /** 응원을 빠짐없이 담은 언덕 ("보낸 사람 보기", 받은 편지 목록을 열 때만) */
  getAll(hillId: string): Promise<Hill>;
  /** 편지 한 통의 내용을 다시 읽는다 (인터넷 문제로 내용을 못 받아 온 편지를 눌렀을 때) */
  readMessage(hillId: string, cheerId: string): Promise<string>;
  report(hillId: string): Promise<void>;
  /** 주인이 받은 응원을 신고하면 숨긴다 */
  hideCheer(hillId: string, cheerId: string): Promise<Hill>;
  /** 언덕이 바뀌면(새 응원 등) 알려 준다. 돌려준 함수를 부르면 그만 듣는다 */
  watch(hillId: string, cb: (hill: Hill) => void, onGone?: () => void): () => void;
  /** "같은 소원" 개수 (소원 id → 개수). 준 소원 것만 읽는다 */
  sameCounts(ids: readonly string[]): Promise<Record<string, number>>;
  /** "같은 소원" 누르기(on) / 취소(off) */
  setSame(targetId: string, on: boolean): Promise<void>;
}

const KEY = "hills";
const SAME_KEY = "same";
const LOCAL_KEYS = "localServerKeys";

export class LocalHillStore implements HillStore {
  constructor(private now: () => number = clockNow) {}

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
    if (!h) throw new Error("우체통을 찾을 수 없어요");
    fn(h);
    await this.writeAll(all);
    return h;
  }

  async get(id: string): Promise<Hill | null> {
    const h = (await this.readAll())[id];
    return h && !h.hidden ? h : null;
  }

  async getAll(id: string): Promise<Hill> {
    const h = await this.get(id);
    if (!h) throw new Error("우체통을 찾을 수 없어요");
    return h;
  }

  async readMessage(id: string, cheerId: string): Promise<string> {
    return (await this.getAll(id)).cheers.find((c) => c.id === cheerId)?.message ?? "";
  }

  async create(input: Omit<Hill, "id" | "createdAt" | "cheers">): Promise<Hill> {
    const all = await this.readAll();
    const hill: Hill = { ...input, id: randomId(8), createdAt: this.now(), cheers: [], published: true };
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
      if (hasCheered(h, myKey)) throw new Error("이미 응원 편지를 보낸 우체통이에요");
      h.ownerKey = myKey;
    }).catch(() => null);
    if (hill) await keepOnly(hillId, server);
    return hill;
  }

  addCheer(hillId: string, cheer: Omit<Cheer, "id" | "createdAt">): Promise<Hill> {
    return this.update(hillId, (h) => {
      if (h.ownerKey === cheer.fromKey) throw new Error("내 우체통에는 편지를 보낼 수 없어요");
      if (hasCheered(h, cheer.fromKey)) throw new Error("이미 응원 편지를 보냈어요");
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

  editHill(hillId: string, patch: HillEdit): Promise<Hill> {
    return this.update(hillId, (h) => {
      if (h.sunriseSeenAt) throw new Error("편지를 연 뒤에는 수정할 수 없어요");
      if (patch.wish !== undefined) h.wish = patch.wish;
      if (patch.nickname !== undefined) h.nickname = patch.nickname;
    });
  }

  markSunriseSeen(hillId: string): Promise<Hill> {
    return this.update(hillId, (h) => {
      h.sunriseSeenAt ??= this.now();
    });
  }

  async listSky(): Promise<Hill[]> {
    return Object.values(await this.readAll())
      .filter((h) => (h.published || h.sunriseSeenAt) && !h.hidden)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async publish(hillId: string): Promise<void> {
    await this.update(hillId, (h) => {
      h.published = true;
    }).catch(() => {});
  }

  hideCheer(hillId: string, cheerId: string): Promise<Hill> {
    return this.update(hillId, (h) => {
      const c = h.cheers.find((x) => x.id === cheerId);
      if (c) c.hidden = true;
    });
  }

  watch(hillId: string, cb: (hill: Hill) => void, onGone?: () => void): () => void {
    // 다른 탭에서 바꾸면 storage 이벤트로 알 수 있다 (같은 브라우저 안에서만)
    const handler = async (e: StorageEvent) => {
      if (e.key && !e.key.endsWith(KEY)) return;
      const h = await this.get(hillId);
      if (h) cb(h);
      else onGone?.();
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }

  async sameCounts(_ids: readonly string[]): Promise<Record<string, number>> {
    return this.allSame();
  }

  private async allSame(): Promise<Record<string, number>> {
    try {
      const raw = await platform.storage.get(SAME_KEY);
      return raw ? (JSON.parse(raw) as Record<string, number>) : {};
    } catch {
      return {};
    }
  }

  async setSame(targetId: string, on: boolean): Promise<void> {
    const all = await this.allSame();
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


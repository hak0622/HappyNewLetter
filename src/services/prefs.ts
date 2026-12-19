import { devFlag, platform } from "../platform";
import type { CharacterId } from "../data/characters";

/** 기기에 저장하는 값 (앱인토스에서는 네이티브 Storage, 브라우저에서는 localStorage) */
export interface Prefs {
  nickname: string;
  character: CharacterId | null;
  /** 내가 만든 언덕 (지금 진행 중인 것) */
  myHillId: string | null;
  /** 모두의 소원에서 "같은 소원"을 누른 소원 id */
  sameIds: string[];
  /** 응원을 단 언덕 id (모두의 소원 카드에서 "응원을 달았어요"로 보여 준다) */
  cheeredIds: string[];
  /** 처음 소개 화면을 보고 시작했는지 */
  welcomed: boolean;
}

// 개발용 ?visit(친구 흉내) 탭은 따로 저장해서 주인 탭의 값과 섞이지 않게 한다
const KEY = devFlag("visit") ? "prefs:visit" : "prefs";

const DEFAULTS: Prefs = {
  nickname: "",
  character: null,
  myHillId: null,
  sameIds: [],
  cheeredIds: [],
  welcomed: false,
};

let cache: Prefs = { ...DEFAULTS };

/**
 * 저장소를 읽지 못하면(토스 앱 연결이 잠깐 안 됨) 조금 쉬었다 다시 읽고, 그래도 안 되면 오류를 낸다.
 * 빈 값으로 넘어가면 처음 온 사람으로 보고 새 값을 덮어써서, 내 우체통을 영영 잃는다
 */
export async function readStorage(key: string): Promise<string | null> {
  for (let left = 2; ; left--) {
    try {
      return await platform.storage.get(key);
    } catch (e) {
      if (left === 0) throw e;
      await new Promise((r) => setTimeout(r, 300));
    }
  }
}

export async function loadPrefs(): Promise<Prefs> {
  const raw = await readStorage(KEY);
  try {
    if (raw) cache = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Prefs>) };
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache;
}

export function prefs(): Readonly<Prefs> {
  return cache;
}

export async function updatePrefs(patch: Partial<Prefs>): Promise<void> {
  cache = { ...cache, ...patch };
  try {
    await platform.storage.set(KEY, JSON.stringify(cache));
  } catch {
    // 저장 실패해도 앱은 계속 쓸 수 있다
  }
}

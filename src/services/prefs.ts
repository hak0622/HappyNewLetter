import { platform } from "../platform";
import type { CharacterId } from "../data/characters";

/** 기기에 저장하는 값 (앱인토스에서는 네이티브 Storage, 브라우저에서는 localStorage) */
export interface Prefs {
  nickname: string;
  character: CharacterId | null;
  soundOn: boolean;
  lastWishAt: number;
  arrivals: number;
  reportedIds: string[];
}

const KEY = "prefs";

const DEFAULTS: Prefs = {
  nickname: "",
  character: null,
  soundOn: true,
  lastWishAt: 0,
  arrivals: 0,
  reportedIds: [],
};

let cache: Prefs = { ...DEFAULTS };

export async function loadPrefs(): Promise<Prefs> {
  try {
    const raw = await platform.storage.get(KEY);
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
    // 저장 실패해도 게임은 계속한다
  }
}

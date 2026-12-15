import type { CharacterId } from "../data/characters";
import { SEED_WISHES } from "../data/seedWishes";
import type { Hill } from "./hills";

/** 모두의 소원에 띄울 등불 목록 */
export interface SkyItem {
  id: string;
  nickname: string;
  wish: string;
  character: CharacterId;
  seed: boolean;
  mine: boolean;
  hill?: Hill;
}

export function buildSkyItems(real: Hill[], myKey: string, random: () => number = Math.random): SkyItem[] {
  const mine: SkyItem[] = [];
  const others: SkyItem[] = [];
  for (const hl of real) {
    // 예전 캐릭터 복복이의 소원은 모두의 소원에 띄우지 않는다 (내 소원은 그대로 보여 준다)
    if (hl.character === "bokbok" && hl.ownerKey !== myKey) continue;
    const item: SkyItem = { id: hl.id, nickname: hl.nickname, wish: hl.wish, character: hl.character, seed: false, mine: hl.ownerKey === myKey, hill: hl };
    (item.mine ? mine : others).push(item);
  }
  const seeds = [...SEED_WISHES]
    .map((s) => ({ s, k: random() }))
    .sort((x, y) => x.k - y.k)
    .map(({ s }): SkyItem => ({ ...s, seed: true, mine: false }));
  // 내 소원을 맨 앞(화면 위쪽)에, 실제 사용자 소원과 씨앗 소원은 섞어서
  const rest = [...others, ...seeds].map((it) => ({ it, k: random() })).sort((x, y) => x.k - y.k).map(({ it }) => it);
  return [...mine, ...rest];
}

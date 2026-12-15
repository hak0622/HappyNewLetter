import type { CharacterId } from "../data/characters";
import type { Hill } from "./hills";

/** 모두의 소원에 띄울 등불 목록 */
export interface SkyItem {
  id: string;
  nickname: string;
  wish: string;
  character: CharacterId;
  mine: boolean;
  hill: Hill;
}

export function buildSkyItems(real: Hill[], myKey: string, random: () => number = Math.random): SkyItem[] {
  const mine: SkyItem[] = [];
  const others: SkyItem[] = [];
  for (const hl of real) {
    // 예전 캐릭터 복복이의 소원은 모두의 소원에 띄우지 않는다 (내 소원은 그대로 보여 준다)
    if (hl.character === "bokbok" && hl.ownerKey !== myKey) continue;
    const item: SkyItem = { id: hl.id, nickname: hl.nickname, wish: hl.wish, character: hl.character, mine: hl.ownerKey === myKey, hill: hl };
    (item.mine ? mine : others).push(item);
  }
  // 내 소원을 맨 앞(화면 위쪽)에, 다른 사람 소원은 섞어서
  const rest = others.map((it) => ({ it, k: random() })).sort((x, y) => x.k - y.k).map(({ it }) => it);
  return [...mine, ...rest];
}

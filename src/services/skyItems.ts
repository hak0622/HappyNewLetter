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

/**
 * myIds: 이 기기에 기록된 내 언덕 id (내 우체통 번호, 비밀 열쇠).
 * 로그인 정보가 바뀌었거나 목록이 예전 것이어서 주인 값이 달라도, 내가 만든 소원은 "내 소원"으로 보여 준다
 * (아니면 내 소원에 내가 응원을 쓸 수 있게 열렸다)
 */
export function buildSkyItems(
  real: Hill[],
  myKey: string,
  random: () => number = Math.random,
  myIds: ReadonlySet<string> = new Set(),
): SkyItem[] {
  const mine: SkyItem[] = [];
  const others: SkyItem[] = [];
  for (const hl of real) {
    const isMine = hl.ownerKey === myKey || myIds.has(hl.id);
    // 예전 캐릭터 복복이의 소원은 모두의 소원에 띄우지 않는다 (내 소원은 그대로 보여 준다)
    if (hl.character === "bokbok" && !isMine) continue;
    const item: SkyItem = { id: hl.id, nickname: hl.nickname, wish: hl.wish, character: hl.character, mine: isMine, hill: hl };
    (item.mine ? mine : others).push(item);
  }
  // 내 소원을 맨 앞(화면 위쪽)에, 다른 사람 소원은 섞어서
  const rest = others.map((it) => ({ it, k: random() })).sort((x, y) => x.k - y.k).map(({ it }) => it);
  return [...mine, ...rest];
}

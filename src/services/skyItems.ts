import type { CharacterId } from "../data/characters";
import { SEED_WISHES } from "../data/seedWishes";
import type { Hill } from "./hills";

/** 모두의 소원에 띄울 등불 목록 */
export interface SkyItem {
  id: string;
  nickname: string;
  wish: string;
  character: CharacterId;
  mine: boolean;
  /** 준비한 소원(서버에 없음)이면 true, 그때는 hill이 없다 */
  seed: boolean;
  hill?: Hill;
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
    const item: SkyItem = { id: hl.id, nickname: hl.nickname, wish: hl.wish, character: hl.character, mine: isMine, seed: false, hill: hl };
    (item.mine ? mine : others).push(item);
  }
  const seeds = SEED_WISHES.map((s): SkyItem => ({ ...s, mine: false, seed: true }));
  // 내 소원을 맨 앞(화면 위쪽)에, 다른 사람 소원과 준비한 소원은 섞어서
  const rest = [...others, ...seeds].map((it) => ({ it, k: random() })).sort((x, y) => x.k - y.k).map(({ it }) => it);
  return [...mine, ...rest];
}

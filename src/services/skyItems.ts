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

const SEED_SHOWN = 36;

export function buildSkyItems(real: Hill[], myKey: string, random: () => number = Math.random): SkyItem[] {
  const mine: SkyItem[] = [];
  const others: SkyItem[] = [];
  for (const hl of real) {
    const item: SkyItem = { id: hl.id, nickname: hl.nickname, wish: hl.wish, character: hl.character, seed: false, mine: hl.ownerKey === myKey, hill: hl };
    (item.mine ? mine : others).push(item);
  }
  const seeds = [...SEED_WISHES]
    .map((s) => ({ s, k: random() }))
    .sort((x, y) => x.k - y.k)
    .slice(0, Math.max(0, SEED_SHOWN - others.length))
    .map(({ s }): SkyItem => ({ ...s, seed: true, mine: false }));
  // 내 소원을 맨 앞(화면 위쪽)에, 실제 사용자 소원과 씨앗 소원은 섞어서
  const rest = [...others, ...seeds].map((it) => ({ it, k: random() })).sort((x, y) => x.k - y.k).map(({ it }) => it);
  return [...mine, ...rest];
}


/** 위쪽 흐름(레인)에 띄울 개수 */
export const LANE_SIZE = 8;

export interface LaneItem {
  item: SkyItem;
  /** 진짜 "같은 소원" 개수. 0이면 숫자 없이 "준비한 소원"으로 보여 준다 */
  same: number;
}

/**
 * 레인 목록: 같은 소원을 진짜로 받은 소원을 먼저(많은 순), 모자라면 미리 준비한 씨앗 소원으로 채운다.
 * 씨앗 소원에는 가짜 숫자를 붙이지 않는다. 진짜 소원이 LANE_SIZE개 넘게 모이면 씨앗 소원은 빠진다.
 */
export function laneItems(items: SkyItem[], sameCount: (id: string) => number): LaneItem[] {
  const others = items.filter((it) => !it.mine);
  const real = others
    .map((item) => ({ item, same: sameCount(item.id) }))
    .filter((x) => x.same > 0)
    .sort((a, b) => b.same - a.same)
    .slice(0, LANE_SIZE);
  const fill = others
    .filter((it) => it.seed && sameCount(it.id) === 0)
    .slice(0, LANE_SIZE - real.length)
    .map((item) => ({ item, same: 0 }));
  return [...real, ...fill];
}

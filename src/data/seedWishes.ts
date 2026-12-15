import type { CharacterId } from "./characters";

export interface SeedWish {
  id: string;
  nickname: string;
  wish: string;
  character: CharacterId;
}

/**
 * 처음 모두의 소원이 비어 보이지 않게 운영자가 미리 넣어 둔 소원.
 * 실제 사용자가 쓴 것처럼 보이지 않도록 닉네임을 "해맞이 소원"로 통일하고 카드 모양을 다르게 보여 준다.
 */
export const SEED_NICKNAME = "해맞이 소원";

/**
 * 미리 넣어 둔 소원 5개만 남긴다 (2026-12-15).
 * id는 예전 그대로 둔다: 서버의 "같은 소원" 개수가 이 id(seed-캐릭터-번호)로 저장돼 있다.
 */
export const SEED_WISHES: readonly SeedWish[] = (
  [
    ["yangyang", 0, "온 가족이 아프지 않기를"],
    ["beom", 0, "원하는 회사 최종 합격"],
    ["dal", 0, "좋은 사람 만나게 해 주세요"],
    ["beom", 1, "수능 대박 나게 해 주세요"],
    ["yangyang", 15, "작은 일에도 행복해지기"],
  ] as const
).map(([character, i, wish]): SeedWish => ({ id: `seed-${character}-${i}`, nickname: SEED_NICKNAME, wish, character }));

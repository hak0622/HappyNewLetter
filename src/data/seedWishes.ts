import type { CharacterId } from "./characters";

export interface SeedWish {
  id: string;
  nickname: string;
  wish: string;
  character: CharacterId;
}

/**
 * 모두의 소원이 비어 보이지 않게 운영자가 미리 넣어 둔 소원 (2026-12-17).
 * 실제 사용자가 쓴 것처럼 보이지 않게 닉네임을 "해맞이 소원 팀"으로 두고, 열면 준비한 소원이라고 알린다.
 * 서버(운영 DB)에는 없다: 응원 편지는 받을 사람이 없어 막고, ♡ 같은 소원만 누를 수 있다.
 * id는 seed-캐릭터-번호 (서버 규칙이 이 모양의 id에만 같은 소원을 허락한다).
 * 예전(12-15에 지운) 준비한 소원과 섞이지 않게 번호는 100번대를 쓴다.
 */
export const SEED_NICKNAME = "해맞이 소원 팀";

export const SEED_WISHES: readonly SeedWish[] = (
  [
    ["yangyang", 101, "엄마 무릎 수술 잘 끝나고 봄에 같이 꽃구경 가기"],
    ["beom", 101, "올해는 진짜 운전면허 따기, 세 번째는 붙자"],
    ["dal", 101, "새로 이사 온 동네에서 마음 맞는 친구 한 명 생기기"],
    ["beom", 102, "준비하는 시험 꼭 합격해서 부모님께 맛있는 밥 사 드리기"],
    ["yangyang", 102, "하루 30분 걷기, 이번엔 작심삼일 말고 끝까지"],
  ] as const
).map(([character, i, wish]): SeedWish => ({ id: `seed-${character}-${i}`, nickname: SEED_NICKNAME, wish, character }));

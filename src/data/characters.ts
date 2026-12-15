export type CharacterId = "yangyang" | "beom" | "bokbok" | "dal";

export interface CharacterInfo {
  id: CharacterId;
  name: string;
  desc: string;
  meaning: string;
  /** 게임 안 표시 배율. 범이는 그림이 약 8% 작아서 1.1배로 키운다 */
  scale: number;
}

export const CHARACTERS: readonly CharacterInfo[] = [
  { id: "yangyang", name: "양양이", desc: "아기 양", meaning: "건강과 행복", scale: 1 },
  { id: "beom", name: "범이", desc: "아기 호랑이", meaning: "취업과 합격", scale: 1.1 },
  { id: "bokbok", name: "복복이", desc: "두꺼비", meaning: "재물과 행운", scale: 1 },
  { id: "dal", name: "달이", desc: "토끼", meaning: "사랑과 인연", scale: 1 },
];

/** 새로 고를 수 있는 캐릭터. 복복이(두꺼비)는 예전 언덕을 보여 줄 때만 쓴다 */
export const SELECTABLE: readonly CharacterInfo[] = CHARACTERS.filter((c) => c.id !== "bokbok");

export function getCharacter(id: CharacterId): CharacterInfo {
  return CHARACTERS.find((c) => c.id === id) ?? CHARACTERS[0];
}

export function isCharacterId(v: unknown): v is CharacterId {
  return CHARACTERS.some((c) => c.id === v);
}

export function sheetUrl(id: CharacterId, size: 64 | 128): string {
  return `./assets/chars/${id}_${size}.webp`;
}

/** 편지 컨셉 점토 캐릭터 그림(256px, 투명 배경). 복복이는 없어서 예전 그림을 쓴다 */
export function cardUrl(id: CharacterId): string {
  return id === "bokbok" ? sheetUrl(id, 128) : `./assets/chars/${id}_card.webp`;
}

/** 해돋이 때 해 쪽으로 걸어가는 뒷모습 2장(번갈아 보여 걷는 것처럼). 그림이 있는 캐릭터만 돌려준다 */
const HAS_BACK: readonly CharacterId[] = ["beom", "yangyang", "dal"];
export function backUrls(id: CharacterId): [string, string] | null {
  return HAS_BACK.includes(id) ? [`./assets/chars/${id}_back1.webp`, `./assets/chars/${id}_back2.webp`] : null;
}

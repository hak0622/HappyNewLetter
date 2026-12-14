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
  { id: "yangyang", name: "양양이", desc: "붉은 양", meaning: "건강과 행복", scale: 1 },
  { id: "beom", name: "범이", desc: "아기 호랑이", meaning: "취업과 합격", scale: 1.1 },
  { id: "bokbok", name: "복복이", desc: "두꺼비", meaning: "재물과 행운", scale: 1 },
  { id: "dal", name: "달이", desc: "토끼", meaning: "사랑과 인연", scale: 1 },
];

export function getCharacter(id: CharacterId): CharacterInfo {
  return CHARACTERS.find((c) => c.id === id) ?? CHARACTERS[0];
}

export function isCharacterId(v: unknown): v is CharacterId {
  return CHARACTERS.some((c) => c.id === v);
}

export function sheetUrl(id: CharacterId, size: 64 | 128): string {
  return `./assets/chars/${id}_${size}.webp`;
}

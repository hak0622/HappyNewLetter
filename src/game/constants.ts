/**
 * 게임 수치. 게임 좌표는 높이 720 기준(가로는 기기 비율에 맞춰 늘어남).
 * 에셋을 원본 크기(1배) 그대로 쓰면 캐릭터·오브젝트·배경 비율이 맞는다 (requirements 7.4).
 */
export const VIEW_H = 720;
export const BASE_W = 1280;

/** 바닥 타일 윗면(투명 8px + 눈 가장자리)을 빼고 캐릭터 발이 닿는 높이 */
export const GROUND_TILE_H = 118;
export const GROUND_TOP = VIEW_H - GROUND_TILE_H; // 타일 그림 위쪽
export const GROUND_Y = GROUND_TOP + 14; // 발이 닿는 높이

export const PHYS = {
  gravity: 2400,
  runSpeed: 330,
  accel: 2600,
  jumpVelocity: 1150,
  /** 점프 버튼을 일찍 떼면 상승 속도를 이만큼 줄여 낮게 뛴다 */
  jumpCut: 0.45,
  /** 땅에서 떨어진 직후에도 잠깐 점프를 받아 준다(초) */
  coyoteTime: 0.1,
  /** 착지 직전에 누른 점프를 기억(초) */
  jumpBuffer: 0.12,
} as const;

/** 점프 최대 높이와 최대 거리 (레벨 설계 기준) */
export const JUMP_MAX_HEIGHT = (PHYS.jumpVelocity * PHYS.jumpVelocity) / (2 * PHYS.gravity); // 약 275px
export const JUMP_MAX_DISTANCE = ((2 * PHYS.jumpVelocity) / PHYS.gravity) * PHYS.runSpeed; // 약 316px

/** 캐릭터 충돌 박스(시트 칸 128 기준, 배율 적용 전) */
export const PLAYER_BODY = { w: 56, h: 92 };

/** 1m = 화면 몇 px인지 (남은 거리 표시용, 캐릭터 한 걸음 정도) */
export const PX_PER_METER = 100;

export const DEPTH = {
  decorBack: 1,
  ground: 2,
  platform: 3,
  obstacle: 3,
  checkpoint: 2.5,
  player: 5,
  fx: 6,
} as const;

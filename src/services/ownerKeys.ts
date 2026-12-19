import { devFlag, platform } from "../platform";
import { readStorage } from "./prefs";

/**
 * 내 언덕의 비밀 열쇠 (언덕 id → 열쇠 목록).
 *
 * 로그인 정보(Firebase 익명 uid)는 웹 저장 공간에 있어서, iPhone에서 7일 동안 안 쓰면 지워질 수 있다.
 * 열쇠는 기기 저장소(토스 앱에서는 네이티브 Storage)에 둬서 그래도 남는다.
 * 새 uid로 들어와도 이 열쇠를 내밀면 보안 규칙이 확인하고 주인을 되찾아 준다 (firestore.rules hills/{id}/private/key).
 *
 * 되찾을 때마다 열쇠를 새것으로 바꾼다. 바꾸는 도중 앱이 꺼져도 잃지 않게, 새 열쇠를 먼저 목록에 넣고
 * 서버에 반영된 뒤에 옛 열쇠를 뺀다. 그래서 한 언덕에 열쇠가 잠깐 두 개일 수 있다.
 */

// 개발용 ?visit(친구 흉내) 탭은 따로 둔다. 같은 브라우저의 주인 열쇠로 남의 언덕을 되찾지 않게
const KEY = devFlag("visit") ? "ownerKeys:visit" : "ownerKeys";
/** 너무 오래된 언덕 열쇠는 버린다 (새 소원을 계속 빌어도 저장소가 커지지 않게) */
const MAX_HILLS = 20;

type Ring = Record<string, string[]>;

/** 저장소를 읽지 못하면 오류를 낸다. 빈 값으로 보고 덮어쓰면 다른 우체통의 열쇠까지 지워진다 */
async function read(): Promise<Ring> {
  const raw = await readStorage(KEY);
  try {
    const v = raw ? (JSON.parse(raw) as unknown) : {};
    return v && typeof v === "object" ? (v as Ring) : {};
  } catch {
    return {};
  }
}

async function write(ring: Ring): Promise<void> {
  const ids = Object.keys(ring);
  for (const id of ids.slice(0, Math.max(0, ids.length - MAX_HILLS))) delete ring[id];
  await platform.storage.set(KEY, JSON.stringify(ring));
}

/** 새 열쇠 (예측할 수 없는 43글자) */
export function newSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function secretsOf(hillId: string): Promise<string[]> {
  return (await read())[hillId] ?? [];
}

/** 이 기기에 열쇠가 있는 언덕 id들 (= 이 기기에서 만든 내 언덕들) */
export async function ownedHillIds(): Promise<string[]> {
  return Object.keys(await read());
}

export async function hasSecret(hillId: string): Promise<boolean> {
  return (await secretsOf(hillId)).length > 0;
}

/** 열쇠를 더한다 (서버에 쓰기 전에 먼저 부른다) */
export async function addSecret(hillId: string, secret: string): Promise<void> {
  const ring = await read();
  const list = (ring[hillId] ?? []).filter((s) => s !== secret);
  delete ring[hillId]; // 최근 것을 뒤로 (오래된 것부터 버린다)
  ring[hillId] = [...list, secret];
  await write(ring);
}

/** 서버에 반영된 열쇠 하나만 남긴다 */
export async function keepOnly(hillId: string, secret: string): Promise<void> {
  const ring = await read();
  ring[hillId] = [secret];
  await write(ring);
}

/** 되찾기에 실패했으면 쓰지 않은 새 열쇠를 빼고 원래 목록으로 돌린다 */
export async function restoreSecrets(hillId: string, secrets: string[]): Promise<void> {
  const ring = await read();
  ring[hillId] = secrets;
  await write(ring);
}

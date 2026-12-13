/**
 * 무작위 id. crypto.randomUUID()는 https·localhost에서만 있어서
 * 폰으로 http://192.168.x.x 에 접속하면 없다 → 어디서나 되는 getRandomValues로 만든다.
 */
export function randomId(length = 32): string {
  const bytes = new Uint8Array(Math.ceil(length / 2));
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").slice(0, length);
}

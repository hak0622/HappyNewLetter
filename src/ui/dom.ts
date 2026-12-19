import { cardUrl, getCharacter, sheetUrl, type CharacterId } from "../data/characters";

export function $(selector: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`요소 없음: ${selector}`);
  return el;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { class?: string; dataset?: Record<string, string> } = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { class: cls, dataset, ...rest } = props;
  if (cls) el.className = cls;
  if (dataset) Object.assign(el.dataset, dataset);
  Object.assign(el, rest);
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c);
  }
  return el;
}

/** 128 시트의 대기 동작(첫 줄 4칸)을 CSS로 재생하는 캐릭터 */
export function charSprite(id: CharacterId, sizePx: number): HTMLSpanElement {
  const el = h("span", { class: "char-sprite" });
  const s = sizePx * getCharacter(id).scale;
  el.style.setProperty("--s", `${s}px`);
  el.style.backgroundImage = `url(${sheetUrl(id, 128)})`;
  return el;
}

/** 편지 컨셉 점토 캐릭터 그림. 복복이(두꺼비)는 점토 그림이 없어서 예전 픽셀 캐릭터로 보여 준다 */
export function charImg(id: CharacterId, sizePx: number): HTMLElement {
  if (id === "bokbok") return charSprite(id, sizePx * 0.8);
  const img = h("img", { class: "char-img", src: cardUrl(id), alt: "", draggable: false });
  img.style.width = `${sizePx}px`;
  img.style.height = `${sizePx}px`;
  return img;
}

/** 화면에 보여 줄 오류 문구. 우리가 쓴 한국어 문구만 그대로 쓰고, 서버 라이브러리의 영어 오류는 fallback으로 바꾼다 */
export function reason(e: unknown, fallback: string): string {
  const { code, message } = (e ?? {}) as { code?: string; message?: string };
  return !code && message && /[가-힣]/.test(message) ? message : fallback;
}

let toastTimer: number | undefined;
export function toast(message: string, ms = 2200): void {
  document.querySelector(".toast")?.remove();
  const el = h("div", { class: "toast", role: "status", textContent: message });
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.remove(), ms);
}

import { getCharacter, sheetUrl, type CharacterId } from "../data/characters";
import type { Wish } from "../services/wishQueue";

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

/** 64 시트의 첫 칸(대기 1프레임)에서 얼굴 부분만 보여 주는 배경 스타일 */
export function applyFace(el: HTMLElement, id: CharacterId, boxPx: number): void {
  const cell = boxPx * 1.75; // 칸을 상자보다 크게 그려서 얼굴 쪽을 확대
  el.style.backgroundImage = `url(${sheetUrl(id, 64)})`;
  el.style.backgroundSize = `${cell * 4}px ${cell * 4}px`;
  el.style.backgroundPosition = `${-cell * 0.2}px ${-cell * 0.12}px`;
}

export function wishCard(w: Wish): HTMLDivElement {
  const face = h("span", { class: "face" });
  applyFace(face, w.character, 28);
  const cls = ["wish-card", w.seed ? "seed" : "", w.mine ? "mine" : ""].filter(Boolean).join(" ");
  const card = h(
    "div",
    { class: cls, title: `${getCharacter(w.character).name} · ${w.nickname}` },
    face,
    h("span", { class: "nick", textContent: w.nickname }),
    h("span", { class: "text", textContent: w.wish }),
  );
  return card;
}

let toastTimer: number | undefined;
export function toast(message: string, ms = 2200): void {
  document.querySelector(".toast")?.remove();
  const el = h("div", { class: "toast", role: "status", textContent: message });
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.remove(), ms);
}

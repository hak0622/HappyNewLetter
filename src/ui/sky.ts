import { getCharacter } from "../data/characters";
import { SEED_NICKNAME } from "../data/seedWishes";
import { visibleCheers, type Hill } from "../services/hills";
import { glowLevel } from "../services/sameWish";
import { laneItems, type LaneItem, type SkyItem } from "../services/skyItems";
import { charSprite, h, toast } from "./dom";
import { click, mountBase, pushOverlay } from "./screens";

/**
 * 모두의 소원: 해돋이를 본 소원과 미리 준비한 씨앗 소원이 등불로 떠 있다.
 * 등불을 누르면 소원을 크게 보고, 응원하거나 "같은 소원"을 누를 수 있다.
 * 위쪽 흐름(레인)에는 "같은 소원"을 받은 소원이 먼저 오르고, 모자라면 준비한 소원으로 채운다(가짜 숫자는 없다).
 * "같은 소원"을 많이 받은 소원은 등불이 더 크고 밝게 빛난다. 순위 번호는 매기지 않는다.
 */

export interface SkyActions {
  back(): void;
  /** 그 언덕에 응원하러 가기 */
  visit(hill: Hill): void;
  isSame(id: string): boolean;
  toggleSame(id: string): boolean;
  /** 같은 소원 개수 (내가 누른 것 포함) */
  sameCount(id: string): number;
  report(hill: Hill): Promise<void>;
}

export function showSky(items: SkyItem[], actions: SkyActions): void {
  const field = h("div", { class: "sky-field" });
  const cols = 3;
  const rowH = 118;
  items.forEach((it, i) => {
    const row = Math.floor(i / cols);
    const col = i % cols;
    // 줄마다 조금씩 어긋나게 (같은 순서면 같은 자리)
    const jx = Math.sin(i * 12.9898) * 0.5 + 0.5;
    const jy = Math.cos(i * 4.1414) * 0.5 + 0.5;
    const b = h(
      "button",
      { class: `sky-lantern${it.mine ? " mine" : ""}${it.seed ? " seed" : ""}`, type: "button" },
      h("img", { src: "./assets/cheer_lantern.png", alt: "" }),
      it.mine ? h("span", { class: "mine-tag", textContent: "내 소원" }) : null,
    );
    b.setAttribute("aria-label", `${it.nickname}님의 소원`);
    applyGlow(b, actions.sameCount(it.id));
    b.style.left = `${((col + 0.2 + jx * 0.6) / cols) * 100}%`;
    b.style.top = `${row * rowH + 20 + jy * 34}px`;
    b.style.animationDelay = `${-((i * 0.61) % 4)}s`;
    b.onclick = click(() => showDetail(it, actions, () => applyGlow(b, actions.sameCount(it.id))));
    field.append(b);
  });
  field.style.height = `${Math.ceil(items.length / cols) * rowH + 60}px`;

  const count = items.filter((x) => !x.seed).length;
  mountBase(
    h(
      "section",
      { class: "screen sky-view" },
      h(
        "div",
        { class: "sky-top" },
        h("button", { class: "chip", textContent: "← 언덕으로", onclick: click(actions.back) }),
        h("div", {}, h("b", { textContent: "모두의 소원" }), h("span", { textContent: count ? ` · 해가 뜬 소원 ${count}개` : "" })),
      ),
      buildLane(items, actions),
      h("p", { class: "sky-hint", textContent: "등불을 누르면 소원을 볼 수 있어요" }),
      h("div", { class: "sky-scroll" }, field),
    ),
  );
}

/** 같은 소원이 많을수록 등불을 크고 밝게 */
function applyGlow(b: HTMLElement, count: number): void {
  const g = glowLevel(count);
  b.style.setProperty("--glow", String(g));
  b.classList.toggle("popular", g > 0);
}

/** 위쪽 흐름: 함께 비는 소원 (번호는 붙이지 않는다) */
function buildLane(items: SkyItem[], actions: SkyActions): HTMLElement | null {
  const lane = laneItems(items, actions.sameCount);
  if (lane.length === 0) return null;
  const card = ({ item: it, same }: LaneItem) => {
    const c = h(
      "button",
      { class: "lane-card", type: "button" },
      h("span", { class: "char-still" }, charSprite(it.character, 34)),
      h("span", { class: "lane-wish", textContent: it.wish }),
      same > 0
        ? h("span", { class: "lane-same", textContent: `♥ ${same}` })
        : h("span", { class: "lane-seed", textContent: "준비한 소원" }),
    );
    c.onclick = click(() => showDetail(it, actions, () => {}));
    return c;
  };
  // 끊김 없이 돌도록 같은 줄을 두 번 이어 붙이고 절반만큼 흘려보낸다
  const track = h("div", { class: "lane-track" }, ...lane.map(card), ...lane.map(card));
  track.style.animationDuration = `${Math.max(16, lane.length * 5)}s`;
  return h(
    "section",
    { class: "sky-lane" },
    h("p", { class: "lane-title", textContent: "함께 비는 소원" }),
    h("div", { class: "lane-window" }, track),
  );
}

function showDetail(it: SkyItem, actions: SkyActions, onChange: () => void): void {
  let close = () => {};
  // 캐릭터 전체 모습 (움직이지 않는 첫 프레임)
  const face = h("span", { class: "char-still" }, charSprite(it.character, 84));
  const same = h("button", { class: "btn secondary" });
  const sameInfo = h("p", { class: "same-count" });
  const renderSame = () => {
    const on = actions.isSame(it.id);
    same.textContent = on ? "♥ 같은 소원이에요" : "♡ 나도 같은 소원";
    same.classList.toggle("on", on);
    const n = actions.sameCount(it.id);
    sameInfo.textContent = n > 0 ? `♥ ${n}명이 같은 소원을 빌고 있어요` : "";
    sameInfo.hidden = n === 0;
  };
  same.onclick = click(() => {
    const on = actions.toggleSame(it.id);
    renderSame();
    onChange();
    if (on) toast("같은 소원에 마음을 보탰어요");
  });
  renderSame();

  const buttons: HTMLElement[] = [];
  if (!it.mine) buttons.push(same);
  if (it.hill && !it.mine) {
    const hl = it.hill;
    buttons.push(h("button", { class: "btn", textContent: "응원 메시지 남기기", onclick: click(() => (close(), actions.visit(hl))) }));
  }
  const ch = getCharacter(it.character);
  const meta: string[] = [`${ch.name} · ${ch.meaning}`];
  if (it.hill && visibleCheers(it.hill).length > 0) meta.push(`응원 ${visibleCheers(it.hill).length}개`);
  const report =
    it.hill && !it.mine
      ? h("button", {
          class: "link-btn",
          textContent: "신고하기",
          onclick: click(async () => {
            close();
            await actions.report(it.hill!);
            toast("신고했어요. 이 소원은 더 이상 보이지 않아요");
          }),
        })
      : null;

  const el = h(
    "section",
    { class: "screen dim" },
    h(
      "div",
      { class: "panel sky-detail" },
      face,
      h("p", { class: "detail-nick", textContent: it.mine ? `${it.nickname} (나)` : it.nickname }),
      h("p", { class: "detail-wish", textContent: it.wish }),
      sameInfo,
      h("p", { class: "notice", textContent: meta.join(" · ") }),
      it.seed && it.nickname === SEED_NICKNAME ? h("p", { class: "notice", textContent: "해맞이 소원이 미리 준비한 소원이에요" }) : null,
      h("div", { class: "actions" }, ...buttons),
      h("div", { class: "detail-foot" }, h("button", { class: "link-btn", textContent: "닫기", onclick: click(() => close()) }), report),
    ),
  );
  el.addEventListener("click", (e) => e.target === el && close());
  el.addEventListener("overlay:dismiss", () => close());
  close = pushOverlay(el);
}

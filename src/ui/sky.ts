import { getCharacter } from "../data/characters";
import { SEED_NICKNAME } from "../data/seedWishes";
import { CHEER_MAX, checkCheer } from "../services/filter";
import { visibleCheers, type Hill } from "../services/hills";
import { glowLevel } from "../services/sameWish";
import { laneItems, type LaneItem, type SkyItem } from "../services/skyItems";
import { charSprite, h, toast } from "./dom";
import { click, confirmDialog, inputField, mountBase, pushOverlay } from "./screens";

/**
 * 모두의 소원: 해돋이를 본 소원과 미리 준비한 씨앗 소원이 등불로 떠 있다.
 * 등불을 누르면 소원 카드가 열린다. 카드 오른쪽 위 하트로 "같은 소원"을 누르고, 카드 안에서 바로 응원 메시지를 남긴다.
 * 응원은 내 언덕이 있는 사람만 남길 수 있다 (먼저 구경하러 온 사람에게는 언덕 만들기를 권한다).
 * 위쪽 흐름(레인)에는 "같은 소원"을 받은 소원이 먼저 오르고, 모자라면 준비한 소원으로 채운다(가짜 숫자는 없다).
 * "같은 소원"을 많이 받은 소원은 등불이 더 크고 밝게 빛난다. 순위 번호는 매기지 않는다.
 */

export interface SkyActions {
  /** 토스 내비게이션 바의 뒤로가기로 부른다 (화면 안에 뒤로가기 버튼은 두지 않는다: 검수 기준) */
  back(): void;
  /** 그 언덕 보러 가기 */
  visit(hill: Hill): void;
  /** 내 언덕이 있어서 응원을 남길 수 있는지 */
  canCheer(): boolean;
  /** 이 언덕에 이미 응원을 달았는지 */
  hasCheered(hillId: string): boolean;
  /** 응원 메시지 남기기 (실패하면 이유를 담은 오류) */
  cheer(hill: Hill, message: string): Promise<void>;
  /** 내가 단 응원 취소 */
  uncheer(hill: Hill): Promise<void>;
  /** 내 언덕 만들러 가기 */
  makeMine(): void;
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
      h("img", { src: "./assets/cheer_lantern.webp", alt: "" }),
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

  // 오른쪽 위 하트: "같은 소원" (내 소원에는 없다)
  const heart = h("button", { class: "same-heart", type: "button" });
  const renderSame = () => {
    const on = actions.isSame(it.id);
    const n = actions.sameCount(it.id);
    heart.replaceChildren(h("b", { textContent: `${on ? "♥" : "♡"} ${n}` }), h("span", { textContent: "같은 소원" }));
    heart.classList.toggle("on", on);
    heart.setAttribute("aria-pressed", String(on));
    heart.setAttribute("aria-label", `나도 같은 소원, 지금 ${n}명`);
  };
  heart.onclick = click(() => {
    const on = actions.toggleSame(it.id);
    renderSame();
    onChange();
    if (on) toast("같은 소원에 마음을 보탰어요");
  });
  renderSame();

  // 응원 칸: 다른 사람의 진짜 소원에만
  const cheerBox = h("div", { class: "detail-cheer" });
  const locked = !it.mine && !actions.canCheer();
  // 언덕이 없는 사람에게: 나도 소원을 빌어 보자는 안내
  const invite = h(
    "div",
    { class: "wish-invite" },
    h("b", { textContent: "나도 새해 소원을 빌어 볼까요?" }),
    h("span", { textContent: "친구들의 응원이 모이면 내 언덕에도 해가 떠요" }),
    h("button", { class: "btn", textContent: "나도 소원 빌기", onclick: click(() => (close(), actions.makeMine())) }),
  );
  const renderCheer = () => {
    const hl = it.hill;
    if (it.mine) return cheerBox.replaceChildren();
    // 언덕이 없는 사람: 응원 칸은 한 줄로 잠가서 보여 주고, 아래 안내는 "내 소원"을 빌고 싶게 만든다
    if (locked) {
      const send = h("span", { class: "cheer-pill-send" });
      send.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3 11.5 20 4l-7.5 17-2.2-7.3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
      const pill = h(
        "button",
        { class: "cheer-pill", type: "button", ariaLabel: "응원 남기기 (내 소원을 빌면 열려요)" },
        h("span", { ariaHidden: "true", textContent: "🔒" }),
        h("span", { class: "cheer-pill-text", textContent: "내 소원을 빌면 응원도 남길 수 있어요" }),
        send,
      );
      pill.onclick = click(() => {
        invite.classList.remove("nudge");
        void invite.offsetWidth;
        invite.classList.add("nudge");
      });
      return cheerBox.replaceChildren(pill);
    }
    // 준비한 소원은 받을 주인이 없어서 응원 칸 대신 하트를 권한다
    if (!hl) {
      return cheerBox.replaceChildren(
        h("p", { class: "seed-note", innerHTML: "미리 준비한 소원이라 응원을 받을 사람이 없어요. <br>오른쪽 위 ♡ 같은 소원으로 마음을 보태 주세요." }),
      );
    }
    if (actions.hasCheered(hl.id)) {
      const undo = h("button", { class: "link-btn cheer-undo", textContent: "응원 취소" });
      undo.onclick = click(async () => {
        const ok = await confirmDialog({ title: "응원을 취소할까요?", ok: "취소하기", cancel: "그대로 두기" });
        if (!ok) return;
        undo.disabled = true;
        try {
          await actions.uncheer(hl);
          toast("응원을 취소했어요");
          renderCheer();
        } catch (e) {
          undo.disabled = false;
          toast((e as Error).message || "응원을 취소하지 못했어요. 잠시 후 다시 시도해 주세요");
        }
      });
      return cheerBox.replaceChildren(h("p", { class: "cheer-done", textContent: "등불에 담겨 바로 전해졌어요 ✓" }), undo);
    }
    const msg = inputField({ value: "", max: CHEER_MAX, placeholder: "예: 꼭 이룰 거예요!", enterKeyHint: "send", onEnter: () => void send() });
    const sendBtn = h("button", { class: "btn", textContent: "응원 등불 달기" });
    const send = async () => {
      if (sendBtn.disabled) return;
      const r = checkCheer(msg.input.value);
      if (!r.ok) return void (msg.error.textContent = r.reason);
      sendBtn.disabled = true;
      sendBtn.textContent = "다는 중…";
      try {
        await actions.cheer(hl, msg.input.value.trim());
        toast(`${it.nickname}님에게 응원 등불을 달았어요`);
        renderCheer();
      } catch (e) {
        msg.error.textContent = (e as Error).message || "응원을 달지 못했어요. 잠시 후 다시 시도해 주세요";
        sendBtn.disabled = false;
        sendBtn.textContent = "응원 등불 달기";
      }
    };
    sendBtn.onclick = click(() => void send());
    cheerBox.replaceChildren(msg.wrap, msg.error, sendBtn);
  };
  renderCheer();

  const ch = getCharacter(it.character);
  const meta: string[] = [`${ch.name} · ${ch.meaning}`];
  if (it.hill && visibleCheers(it.hill).length > 0) meta.push(`응원 ${visibleCheers(it.hill).length}개`);
  const report =
    it.hill && !it.mine
      ? h("button", {
          class: "link-btn",
          textContent: "신고하기",
          onclick: click(async () => {
            const sure = await confirmDialog({ title: "이 소원을 신고할까요?", ok: "신고하기", cancel: "그대로 두기" });
            if (!sure) return;
            close();
            await actions.report(it.hill!);
            toast("신고했어요. 이 소원은 더 이상 보이지 않아요");
          }),
        })
      : null;

  const visit =
    it.hill && !it.mine
      ? h("button", { class: "link-btn", textContent: "언덕 보러 가기", onclick: click(() => (close(), actions.visit(it.hill!))) })
      : null;
  const el = h(
    "section",
    { class: "screen dim" },
    h(
      "div",
      { class: "panel sky-detail" },
      it.mine ? null : heart,
      face,
      h("p", { class: "detail-nick", textContent: it.mine ? `${it.nickname} (나)` : it.nickname }),
      h("p", { class: "detail-wish", textContent: it.wish }),
      h("p", { class: "notice", textContent: meta.join(" · ") }),
      it.seed && it.nickname === SEED_NICKNAME ? h("p", { class: "notice", textContent: "해맞이 소원이 미리 준비한 소원이에요" }) : null,
      cheerBox,
      locked ? invite : null,
      h("div", { class: "detail-foot" }, h("button", { class: "link-btn", textContent: "닫기", onclick: click(() => close()) }), visit, report),
    ),
  );
  el.addEventListener("click", (e) => e.target === el && close());
  el.addEventListener("overlay:dismiss", () => close());
  close = pushOverlay(el);
}

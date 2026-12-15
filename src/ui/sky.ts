import { getCharacter } from "../data/characters";
import { SEED_NICKNAME } from "../data/seedWishes";
import { CHEER_MAX, checkCheer } from "../services/filter";
import { letterCount, type Hill } from "../services/hills";
import type { SkyItem } from "../services/skyItems";
import { charImg, h, toast } from "./dom";
import { letterColor } from "./hill";
import { click, confirmDialog, inputField, mountBase, pushOverlay } from "./screens";

/**
 * 모두의 소원: 해돋이를 본 소원과 미리 준비한 씨앗 소원이 빨랫줄에 편지로 걸려 있다.
 * 편지를 누르면 소원 카드가 열린다. 카드 오른쪽 위 하트로 "같은 소원"을 누르고, 카드 안에서 바로 응원 메시지를 남긴다.
 * 응원은 내 언덕이 있는 사람만 남길 수 있다 (먼저 구경하러 온 사람에게는 언덕 만들기를 권한다).
 * "같은 소원"을 받은 편지에는 ♥ 개수를 붙인다(가짜 숫자는 없다). 순위 번호는 매기지 않는다.
 * 위쪽에서 소원이나 닉네임으로 찾을 수 있고, 내 소원 편지는 바로 열어 볼 수 있다.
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

/** 한 줄(빨랫줄)에 거는 편지 수 */
const PER_ROPE = 5;

export function showSky(items: SkyItem[], actions: SkyActions): void {
  const mine = items.find((x) => x.mine);
  const ropes = h("div", { class: "wall-ropes" });
  const empty = h("p", { class: "wall-empty", hidden: true, textContent: "찾는 소원이 없어요" });
  const scroll = h("div", { class: "wall-scroll" }, ropes, empty);
  const more = h("p", { class: "wall-more", hidden: true, textContent: "아래로 내리면 편지가 더 있어요 ↓" });

  /** 편지를 빨랫줄 여러 줄에 5통씩 건다 */
  const render = (list: SkyItem[]) => {
    const rows: HTMLElement[] = [];
    for (let r = 0; r * PER_ROPE < list.length; r++) {
      const row = h("div", { class: "wall-row" });
      // 살짝 처진 줄 (가운데가 아래로)
      row.insertAdjacentHTML(
        "afterbegin",
        '<svg class="wall-rope" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d="M-2 8 Q50 32 102 8" vector-effect="non-scaling-stroke"/></svg>',
      );
      list.slice(r * PER_ROPE, (r + 1) * PER_ROPE).forEach((it, j) => {
        const t = (j + 0.5) / PER_ROPE;
        row.append(letterButton(it, r * PER_ROPE + j, t));
      });
      rows.push(row);
    }
    ropes.replaceChildren(...rows);
    empty.hidden = list.length > 0;
    scroll.scrollTop = 0;
    requestAnimationFrame(updateMore);
  };

  const letterButton = (it: SkyItem, i: number, t: number) => {
    const badge = h("span", { class: "wall-badge" });
    const b = h(
      "button",
      { class: `wall-letter${it.mine ? " mine" : ""}`, type: "button" },
      h("img", { class: "pin", src: "./assets/letters/pin.webp", alt: "" }),
      badge,
      it.mine ? h("span", { class: "mine-tag", textContent: "내 소원" }) : null,
    );
    b.setAttribute("aria-label", `${it.nickname}님의 소원`);
    b.style.backgroundImage = `url(./assets/letters/${letterColor(it.id)}.webp)`;
    b.style.left = `${t * 100}%`;
    // 줄의 처진 모양을 따라 높이를 맞춘다 (줄 높이 40px 안에서 8 → 20 → 8)
    b.style.top = `${8 + 48 * t * (1 - t)}px`;
    // 편지마다 기울기와 흔들림 박자를 조금씩 다르게 (같은 순서면 늘 같다)
    b.style.setProperty("--tilt", `${(Math.sin(i * 12.9898) * 7).toFixed(1)}deg`);
    b.style.animationDelay = `${-((i * 0.61) % 3.2)}s`;
    const paint = () => {
      const n = actions.sameCount(it.id);
      badge.textContent = n > 0 ? `♥ ${n}` : "";
      badge.hidden = n === 0;
    };
    paint();
    b.onclick = click(() => showDetail(it, actions, paint));
    return b;
  };

  const updateMore = () => {
    const rest = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop;
    more.hidden = rest < 12;
  };
  scroll.addEventListener("scroll", updateMore, { passive: true });

  // 소원이나 닉네임으로 찾기
  const search = h("input", { type: "search", placeholder: "소원이나 닉네임으로 찾기", enterKeyHint: "search" }) as HTMLInputElement;
  search.setAttribute("aria-label", "소원이나 닉네임으로 찾기");
  search.addEventListener("input", () => {
    const q = search.value.trim().toLowerCase();
    render(q ? items.filter((x) => x.wish.toLowerCase().includes(q) || x.nickname.toLowerCase().includes(q)) : items);
  });
  search.addEventListener("keydown", (e) => e.key === "Enter" && search.blur());
  const searchBox = h("label", { class: "wall-search" }, search);
  searchBox.insertAdjacentHTML(
    "beforeend",
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="m16 16 4.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  );

  // 내 소원 편지 바로 가기
  const mineBar = mine
    ? (() => {
        const n = mine.hill ? letterCount(mine.hill) : 0;
        const bar = h(
          "button",
          { class: "wall-mine", type: "button" },
          h("span", { class: "wall-mine-text" }, h("b", { textContent: "📌 내 소원 편지 " }), `“${mine.wish}”`, n ? h("small", { textContent: ` 응원 ${n}` }) : null),
          h("span", { class: "wall-mine-go", textContent: "보기 ›" }),
        );
        bar.onclick = click(() => showDetail(mine, actions, () => render(items)));
        return bar;
      })()
    : null;

  mountBase(
    h(
      "section",
      { class: "screen wall" },
      h(
        "div",
        { class: "wall-top" },
        h(
          "div",
          { class: "wall-head" },
          h("b", { textContent: "모두의 소원" }),
          h("span", { class: "wall-total", innerHTML: `소원 <em>${items.length.toLocaleString("ko-KR")}</em>개 ✨` }),
        ),
        searchBox,
        mineBar,
      ),
      scroll,
      more,
    ),
  );
  render(items);
}

function showDetail(it: SkyItem, actions: SkyActions, onChange: () => void): void {
  let close = () => {};
  // 캐릭터 전체 모습 (움직이지 않는 첫 프레임)
  const face = charImg(it.character, 96);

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
    h("span", { textContent: "친구들의 응원 편지는 1월 1일 0시에 한꺼번에 열려요" }),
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
      return cheerBox.replaceChildren(h("p", { class: "cheer-done", textContent: "편지가 바로 전해졌어요 ✓" }), undo);
    }
    const msg = inputField({ value: "", max: CHEER_MAX, placeholder: "예: 꼭 이룰 거예요!", enterKeyHint: "send", onEnter: () => void send() });
    const sendBtn = h("button", { class: "btn", textContent: "응원 편지 보내기" });
    const send = async () => {
      if (sendBtn.disabled) return;
      const r = checkCheer(msg.input.value);
      if (!r.ok) return void (msg.error.textContent = r.reason);
      sendBtn.disabled = true;
      sendBtn.textContent = "보내는 중…";
      try {
        await actions.cheer(hl, msg.input.value.trim());
        toast(`${it.nickname}님에게 응원 편지를 보냈어요`);
        renderCheer();
      } catch (e) {
        msg.error.textContent = (e as Error).message || "응원 편지를 보내지 못했어요. 잠시 후 다시 시도해 주세요";
        sendBtn.disabled = false;
        sendBtn.textContent = "응원 편지 보내기";
      }
    };
    sendBtn.onclick = click(() => void send());
    cheerBox.replaceChildren(msg.wrap, msg.error, sendBtn);
  };
  renderCheer();

  const ch = getCharacter(it.character);
  const meta: string[] = [`${ch.name} · ${ch.meaning}`];
  if (it.hill && letterCount(it.hill) > 0) meta.push(`응원 편지 ${letterCount(it.hill)}통`);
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
      ? h("button", { class: "link-btn", textContent: "우체통 보러 가기", onclick: click(() => (close(), actions.visit(it.hill!))) })
      : null;
  const el = h(
    "section",
    { class: "screen dim" },
    h(
      "div",
      { class: "panel light sky-detail" },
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

import { getCharacter, SELECTABLE, type CharacterId } from "../data/characters";
import { CHEER_MAX, checkCheer, wishSize } from "../services/filter";
import { letterCount, opensText, type Hill } from "../services/hills";
import type { SkyItem } from "../services/skyItems";
import { charImg, h, reason, toast } from "./dom";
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
/** 편지 아래 닉네임: 편지 폭을 넘지 않게 이 글자 수까지만 그대로 보여 준다 */
const NICK_MAX = 5;

/** 긴 닉네임은 앞 네 글자와 …으로 줄인다 (이모지는 한 글자로 센다) */
function shortNick(nickname: string): string {
  const chars = [...nickname];
  return chars.length > NICK_MAX ? `${chars.slice(0, NICK_MAX - 1).join("")}…` : nickname;
}

export function showSky(items: SkyItem[], actions: SkyActions): void {
  const mine = items.find((x) => x.mine);
  const ropes = h("div", { class: "wall-ropes" });
  const empty = h("p", { class: "wall-empty", hidden: true, textContent: "아직 올라온 소원이 없어요. 첫 소원의 주인공이 되어 보세요" });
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
        row.append(...letterButton(it, r * PER_ROPE + j, t));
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
    const open = click(() => showDetail(it, actions, paint));
    b.onclick = open;
    // 내 편지에는 "내 소원" 표시가 있고, 준비한 소원은 모두 같은 이름이라 닉네임을 붙이지 않는다
    if (it.mine || it.seed) return [b];
    // 편지가 흔들려도 글씨는 똑바로 있게 편지 밖에 둔다
    const nick = h("span", { class: "wall-nick", textContent: shortNick(it.nickname) });
    nick.setAttribute("aria-hidden", "true");
    nick.style.left = b.style.left;
    nick.style.top = b.style.top;
    nick.onclick = open;
    return [b, nick];
  };

  const updateMore = () => {
    const rest = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop;
    more.hidden = rest < 12;
  };
  scroll.addEventListener("scroll", updateMore, { passive: true });

  // 소원 찾기: "검색"을 누르면 위에서 시트가 내려온다 (빨랫줄 화면은 그대로 둔다)
  const ICON =
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="m16 16 4.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  const openBtn = h("button", { class: "wall-mine-go wall-search-open", type: "button", ariaLabel: "소원이나 닉네임으로 찾기" });
  openBtn.innerHTML = `<span>검색</span>${ICON.replace('width="20" height="20"', 'width="14" height="14"')}`;
  const openSearch = () => showSearch(items, actions, ICON, () => render(items));
  openBtn.onclick = click(openSearch);

  // 내 소원 편지 바로 가기 + 검색 (내 소원이 없으면 검색 안내만)
  const mineBar = (() => {
    if (!mine) {
      const hint = h("button", { class: "wall-mine-main", type: "button" }, h("span", { class: "wall-mine-text", textContent: "소원이나 닉네임으로 찾아보세요" }));
      hint.onclick = click(openSearch);
      return h("div", { class: "wall-mine" }, hint, openBtn);
    }
    const n = mine.hill ? letterCount(mine.hill) : 0;
    const main = h(
      "button",
      { class: "wall-mine-main", type: "button" },
      h("span", { class: "wall-mine-text" }, h("b", { textContent: "📌 내 소원 편지 " }), `“${mine.wish}”`, n ? h("small", { textContent: ` 응원 ${n}` }) : null),
      h("span", { class: "wall-mine-go", textContent: "보기 ›" }),
    );
    main.onclick = click(() => showDetail(mine, actions, () => render(items)));
    return h("div", { class: "wall-mine" }, main, openBtn);
  })();

  const top = h(
    "div",
    { class: "wall-top" },
    h(
      "div",
      { class: "wall-head" },
      h("b", { textContent: "모두의 소원" }),
      // 준비한 소원은 세지 않는다 (실제로 빈 소원 수만)
      h("span", { class: "wall-total", innerHTML: `소원 <em>${items.filter((it) => !it.seed).length.toLocaleString("ko-KR")}</em>개 ✨` }),
    ),
    mineBar,
  );
  mountBase(h("section", { class: "screen wall" }, top, scroll, more));
  render(items);
}

/** 소원 찾기 시트: 위쪽 검색 칸 + 주제 버튼 + 결과 목록. 결과를 누르면 소원 카드가 열린다 */
function showSearch(items: SkyItem[], actions: SkyActions, icon: string, onChange: () => void): void {
  let close = () => {};
  let theme: CharacterId | null = null;
  const input = h("input", { type: "search", placeholder: "소원이나 닉네임으로 찾기", enterKeyHint: "search" }) as HTMLInputElement;
  input.setAttribute("aria-label", "소원이나 닉네임으로 찾기");
  // 글자 칸이 먼저, 돋보기는 오른쪽 끝
  const box = h("label", { class: "wall-search" }, input);
  box.insertAdjacentHTML("beforeend", icon);
  const chips = h(
    "div",
    { class: "search-chips" },
    ...SELECTABLE.map((c) => {
      const chip = h("button", { class: "search-chip", type: "button", textContent: `#${c.meaning}` });
      chip.dataset.id = c.id;
      chip.onclick = click(() => {
        theme = theme === c.id ? null : c.id;
        update();
      });
      return chip;
    }),
  );
  const summary = h("p", { class: "search-summary" });
  const list = h("ul", { class: "search-list" });
  const PAGE = 20;
  let results: SkyItem[] = [];
  let shown = 0;

  const row = (it: SkyItem) => {
    const n = actions.sameCount(it.id);
    const li = h(
      "li",
      {},
      h(
        "button",
        { type: "button", class: "search-item" },
        h("span", { class: "search-face" }, charImg(it.character, 44)),
        h(
          "span",
          { class: "search-text" },
          h("b", {}, it.nickname, it.mine ? h("em", { textContent: "내 소원" }) : null),
          h("span", { textContent: it.wish }),
        ),
        n > 0 ? h("small", { textContent: `♥ ${n}` }) : null,
      ),
    );
    (li.firstElementChild as HTMLElement).onclick = click(() =>
      showDetail(it, actions, () => {
        onChange();
        update();
      }),
    );
    return li;
  };

  const update = () => {
    const q = input.value.trim().toLowerCase();
    for (const chip of chips.children) (chip as HTMLElement).classList.toggle("on", (chip as HTMLElement).dataset.id === theme);
    const found = items.filter(
      (x) => (!theme || x.character === theme) && (!q || x.wish.toLowerCase().includes(q) || x.nickname.toLowerCase().includes(q)),
    );
    // 검색어나 주제를 고르기 전에는 목록을 띄우지 않는다 (소원이 많아도 시트가 가볍게)
    const filtered = q || theme;
    summary.textContent = filtered
      ? found.length
        ? `찾은 소원 ${found.length}개`
        : "찾는 소원이 없어요. 다른 말로 찾아보세요"
      : "주제를 고르거나 소원·닉네임으로 찾아보세요";
    // 처음에는 20개만 그리고, 아래 끝에 가까워지면 20개씩 더 붙인다
    results = filtered ? found : [];
    shown = Math.min(PAGE, results.length);
    list.replaceChildren(...results.slice(0, shown).map(row));
    list.scrollTop = 0;
  };
  const more = () => {
    if (shown >= results.length) return;
    if (list.scrollHeight - list.clientHeight - list.scrollTop > 120) return;
    const next = results.slice(shown, shown + PAGE);
    shown += next.length;
    list.append(...next.map(row));
  };
  list.addEventListener("scroll", more, { passive: true });
  input.addEventListener("input", update);
  input.addEventListener("keydown", (e) => e.key === "Enter" && input.blur());

  const sheet = h(
    "div",
    { class: "search-sheet" },
    h("div", { class: "search-top" }, box, h("button", { class: "search-close", type: "button", textContent: "닫기", onclick: click(() => close()) })),
    chips,
    summary,
    list,
  );
  const el = h("section", { class: "screen search-screen" }, sheet);
  el.addEventListener("click", (e) => e.target === el && close());
  el.addEventListener("overlay:dismiss", () => close());
  close = pushOverlay(el);
  update();
  setTimeout(() => input.focus(), 250);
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
  // 내 소원도 우체통으로 갈 수 있게 둔다: 새 소원을 빈 뒤에도 예전 우체통의 편지를 여기서 다시 볼 수 있다
  const hill = it.hill;
  const visit = !hill ? null : h(
    "button",
    { class: "btn visit-btn", type: "button", onclick: click(() => (close(), actions.visit(hill))) },
    h("span", { textContent: it.mine ? "내 우체통 보러 가기" : "우체통 보러 가기" }),
    h("span", { class: "visit-chevron", ariaHidden: "true", textContent: "›" }),
  );
  const locked = !it.mine && !actions.canCheer();
  // 언덕이 없는 사람에게: 나도 소원을 빌어 보자는 안내
  const invite = h(
    "div",
    { class: "wish-invite" },
    h("b", { textContent: "나도 새해 소원을 빌어 볼까요?" }),
    h("span", { textContent: `친구들의 응원 편지는 ${opensText()}` }),
    h("button", { class: "btn", textContent: "나도 소원 빌기", onclick: click(() => (close(), actions.makeMine())) }),
  );
  const renderCheer = () => {
    const hl = it.hill;
    // 준비한 소원은 받을 사람이 없어서 응원 칸 대신 같은 소원(♡)을 권한다
    if (!hl) {
      return cheerBox.replaceChildren(
        h("p", { class: "seed-note", innerHTML: "미리 준비한 소원이라 응원 편지를 받을 사람이 없어요.<br>왼쪽 위 ♡ 같은 소원으로 마음을 보태 주세요." }),
      );
    }
    // 위에 "응원 편지 보내기"나 "나도 소원 빌기" 같은 큰 버튼이 있으면 우체통 버튼은 연하게 (큰 빨간 버튼은 하나만)
    visit?.classList.toggle("secondary", !it.mine && (locked || !actions.hasCheered(hl.id)));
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
    if (actions.hasCheered(hl.id)) {
      const undo = h("button", { class: "link-btn", textContent: "응원 취소" });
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
          if (!actions.hasCheered(hl.id)) renderCheer(); // 기록이 서버와 달라 지워졌으면 다시 쓸 수 있게
          toast(reason(e, "응원을 취소하지 못했어요. 잠시 후 다시 시도해 주세요"));
        }
      });
      // "보냈어요"는 카드 가운데에 고정하고, 응원 취소는 그 오른쪽에
      return cheerBox.replaceChildren(
        h("div", { class: "cheer-line" }, h("p", { class: "cheer-done", textContent: "응원 편지를 보냈어요" }), undo),
      );
    }
    const msg = inputField({ value: "", max: CHEER_MAX, placeholder: "예: 꼭 이룰 거예요!", enterKeyHint: "send", onEnter: () => void send(), multiline: true });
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
        const why = reason(e, "응원 편지를 보내지 못했어요. 잠시 후 다시 시도해 주세요");
        if (!el.isConnected) return toast(why, 3500); // 기다리다 창을 닫았어도 실패는 알려 준다
        msg.error.textContent = why;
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
    hill && !it.mine
      ? h("button", {
          class: "report-link",
          type: "button",
          onclick: click(async () => {
            const sure = await confirmDialog({ title: "이 소원을 신고할까요?", ok: "신고하기", cancel: "그대로 두기" });
            if (!sure) return;
            close();
            try {
              await actions.report(hill);
              toast("신고했어요. 이 소원은 더 이상 보이지 않아요");
            } catch {
              toast("신고하지 못했어요. 잠시 후 다시 시도해 주세요");
            }
          }),
        })
      : null;
  if (report) {
    const flag = h("span", { class: "report-flag", ariaHidden: "true" });
    flag.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M5 21V4h11l-1.5 4L16 12H7v9z" fill="currentColor"/></svg>';
    report.append(flag, h("span", { textContent: "신고하기" }));
  }

  const el = h(
    "section",
    { class: "screen dim" },
    h(
      "div",
      { class: "panel light sky-detail" },
      it.mine ? null : heart,
      h("button", { class: "detail-close", type: "button", textContent: "✕", ariaLabel: "닫기", onclick: click(() => close()) }),
      face,
      h("p", { class: "detail-nick", textContent: it.mine ? `${it.nickname} (나)` : it.nickname }),
      h("p", { class: `detail-wish ${wishSize(it.wish)}`, textContent: it.wish }),
      h("p", { class: "notice", textContent: meta.join(" · ") }),
      cheerBox,
      locked ? invite : null,
      h("div", { class: "detail-foot" }, visit, report),
    ),
  );
  el.addEventListener("click", (e) => e.target === el && close());
  el.addEventListener("overlay:dismiss", () => close());
  close = pushOverlay(el);
}

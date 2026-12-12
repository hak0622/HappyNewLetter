import { CHARACTERS, sheetUrl, type CharacterId } from "../data/characters";
import { checkNickname, checkWish, countChars, NICKNAME_MAX, WISH_MAX } from "../services/filter";
import { sound } from "../services/sound";
import type { Wish } from "../services/wishQueue";
import { $, h, wishCard } from "./dom";

/**
 * HTML로 그리는 화면들. 입력창은 모바일 키보드·한글 입력 때문에 캔버스가 아니라 HTML을 쓴다.
 * 화면은 한 번에 하나(base)만 있고, 그 위에 팝업(overlay)이 겹칠 수 있다.
 */

const root = () => $("#screens");
let base: HTMLElement | null = null;
const overlays: HTMLElement[] = [];

function mountBase(el: HTMLElement): void {
  base?.remove();
  base = el;
  root().prepend(el);
}

function pushOverlay(el: HTMLElement): () => void {
  overlays.push(el);
  root().append(el);
  return () => {
    el.remove();
    const i = overlays.indexOf(el);
    if (i >= 0) overlays.splice(i, 1);
  };
}

export function clearBase(): void {
  base?.remove();
  base = null;
}

export function hasOverlay(): boolean {
  return overlays.length > 0;
}

/** 맨 위 팝업을 닫는다 (뒤로가기용). 닫았으면 true */
export function closeTopOverlay(): boolean {
  const top = overlays[overlays.length - 1];
  if (!top) return false;
  top.dispatchEvent(new CustomEvent("overlay:dismiss"));
  return true;
}

function click(fn: () => void): () => void {
  return () => {
    sound.unlock();
    sound.play("click");
    fn();
  };
}

/* ---------------- 키보드 대응 ---------------- */
if (window.visualViewport) {
  const vv = window.visualViewport;
  const onResize = () => {
    const keyboardOpen = vv.height < window.innerHeight * 0.78;
    document.querySelectorAll(".screen").forEach((s) => s.classList.toggle("keyboard", keyboardOpen));
  };
  vv.addEventListener("resize", onResize);
}

function inputField(opts: {
  value: string;
  max: number;
  placeholder: string;
  enterKeyHint: string;
  onEnter: () => void;
}): { wrap: HTMLElement; input: HTMLInputElement; error: HTMLElement } {
  const input = h("input", {
    type: "text",
    value: opts.value,
    placeholder: opts.placeholder,
    autocomplete: "off",
    spellcheck: false,
    enterKeyHint: opts.enterKeyHint,
  });
  // maxLength는 UTF-16 단위라 이모지에서 어긋남 → 넉넉히 두고 글자 수로 검사
  input.maxLength = opts.max * 2;
  const count = h("span", { class: "count" });
  const error = h("p", { class: "error", role: "alert" });
  const update = () => {
    count.textContent = `${countChars(input.value)}/${opts.max}`;
    error.textContent = "";
  };
  input.addEventListener("input", update);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      opts.onEnter();
    }
  });
  update();
  return { wrap: h("div", { class: "field" }, input, count), input, error };
}

/* ---------------- 1. 닉네임 ---------------- */
export function showNickname(initial: string, onNext: (nickname: string) => void): void {
  const submit = () => {
    const r = checkNickname(f.input.value);
    if (!r.ok) {
      f.error.textContent = r.reason;
      return;
    }
    f.input.blur();
    onNext(f.input.value.trim());
  };
  const f = inputField({
    value: initial,
    max: NICKNAME_MAX,
    placeholder: "닉네임",
    enterKeyHint: "next",
    onEnter: click(submit),
  });
  mountBase(
    h(
      "section",
      { class: "screen backdrop" },
      h(
        "div",
        { class: "panel" },
        h("h1", { class: "title", innerHTML: '해맞이 <span class="sun">소원길</span>' }),
        h("p", { class: "sub", textContent: "올해의 마지막 소원을 안고, 새해 첫 해까지 달려가요" }),
        f.wrap,
        f.error,
        h("div", { class: "actions" }, h("button", { class: "btn", textContent: "다음", onclick: click(submit) })),
      ),
    ),
  );
}

/* ---------------- 2. 캐릭터 선택 ---------------- */
export function showCharacterSelect(
  initial: CharacterId | null,
  onNext: (id: CharacterId) => void,
  onBack: () => void,
): void {
  let selected: CharacterId | null = initial;
  const next = h("button", { class: "btn", textContent: "이 친구와 갈래요", disabled: !selected });
  next.onclick = click(() => selected && onNext(selected));
  const buttons = CHARACTERS.map((c) => {
    const sprite = h("span", { class: "sprite" });
    sprite.style.backgroundImage = `url(${sheetUrl(c.id, 64)})`;
    if (c.scale !== 1) sprite.style.transform = `scale(${c.scale})`;
    sprite.style.transformOrigin = "50% 100%";
    const b = h(
      "button",
      { class: "char", type: "button" },
      sprite,
      h("span", { class: "name", textContent: c.name }),
      h("span", { class: "desc", textContent: c.desc }),
      h("span", { class: "meaning", textContent: c.meaning }),
    );
    b.setAttribute("aria-pressed", String(c.id === selected));
    b.onclick = click(() => {
      selected = c.id;
      buttons.forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      next.disabled = false;
    });
    return b;
  });
  mountBase(
    h(
      "section",
      { class: "screen backdrop" },
      h(
        "div",
        { class: "panel wide" },
        h("h2", { class: "title", textContent: "함께 달릴 친구를 골라 주세요" }),
        h("p", { class: "sub", textContent: "친구마다 담고 있는 소원이 달라요" }),
        h("div", { class: "chars" }, ...buttons),
        h(
          "div",
          { class: "actions" },
          h("button", { class: "btn secondary", textContent: "이전", onclick: click(onBack) }),
          next,
        ),
      ),
    ),
  );
}

/* ---------------- 3. 소원 입력 ---------------- */
export function showWishInput(opts: {
  initial: string;
  onStart: (wish: string) => void;
  onBack: () => void;
}): void {
  const submit = () => {
    const r = checkWish(f.input.value);
    if (!r.ok) {
      f.error.textContent = r.reason;
      return;
    }
    f.input.blur();
    opts.onStart(f.input.value.trim());
  };
  const f = inputField({
    value: opts.initial,
    max: WISH_MAX,
    placeholder: "예: 온 가족이 건강하기를",
    enterKeyHint: "go",
    onEnter: click(submit),
  });
  mountBase(
    h(
      "section",
      { class: "screen backdrop" },
      h(
        "div",
        { class: "panel" },
        h("h2", { class: "title", textContent: "올해의 마지막 소원은?" }),
        h("p", { class: "sub", textContent: "해돋이에 도착하면 소원이 하늘로 올라가요" }),
        f.wrap,
        f.error,
        h("p", { class: "notice", textContent: "내 소원과 닉네임은 다른 사람에게도 보여요" }),
        h(
          "div",
          { class: "actions" },
          h("button", { class: "btn secondary", textContent: "이전", onclick: click(opts.onBack) }),
          h("button", { class: "btn", textContent: "출발!", onclick: click(submit) }),
        ),
      ),
    ),
  );
  if (!opts.initial) setTimeout(() => f.input.focus(), 50);
}

/* ---------------- 게임 준비 중 ---------------- */
export function showLoading(): () => void {
  const el = h("section", { class: "screen dim" }, h("p", { class: "loading", textContent: "길을 준비하고 있어요…" }));
  mountBase(el);
  return () => {
    if (base === el) clearBase();
  };
}

/* ---------------- 도착 결과 ---------------- */
export function showResult(onAgain: () => void, onExit: () => void): void {
  mountBase(
    h(
      "section",
      { class: "screen" },
      h(
        "div",
        { class: "panel" },
        h("p", { class: "result-title", textContent: "소원이 하늘에 닿았어요" }),
        h("p", { class: "sub", textContent: "위쪽 소원길에서 다른 소원들과 함께 흘러가요" }),
        h(
          "div",
          { class: "actions" },
          h("button", { class: "btn secondary", textContent: "나가기", onclick: click(onExit) }),
          h("button", { class: "btn", textContent: "한 번 더 달리기", onclick: click(onAgain) }),
        ),
      ),
    ),
  );
}

/* ---------------- 일시정지 ---------------- */
export function showPause(opts: {
  onResume: () => void;
  onHome: () => void;
  onExit: () => void;
}): void {
  const soundBtn = h("button", { class: "btn secondary" });
  const renderSound = () => (soundBtn.textContent = sound.isEnabled() ? "소리 끄기" : "소리 켜기");
  renderSound();
  let close = () => {};
  const resume = () => {
    close();
    opts.onResume();
  };
  soundBtn.onclick = click(() => {
    window.dispatchEvent(new CustomEvent("sound:toggle"));
    renderSound();
  });
  const el = h(
    "section",
    { class: "screen dim" },
    h(
      "div",
      { class: "panel" },
      h("p", { class: "result-title", textContent: "잠시 쉬어 가요" }),
      h(
        "div",
        { class: "menu" },
        h("button", { class: "btn", textContent: "계속하기", onclick: click(resume) }),
        soundBtn,
        h("button", { class: "btn secondary", textContent: "처음으로", onclick: click(() => (close(), opts.onHome())) }),
        h("button", { class: "btn secondary", textContent: "나가기", onclick: click(() => opts.onExit()) }),
      ),
    ),
  );
  el.addEventListener("overlay:dismiss", resume);
  close = pushOverlay(el);
}

/* ---------------- 확인 팝업 ---------------- */
export function confirmDialog(opts: { title: string; ok: string; cancel: string }): Promise<boolean> {
  return new Promise((resolve) => {
    let close = () => {};
    const done = (v: boolean) => {
      close();
      resolve(v);
    };
    const el = h(
      "section",
      { class: "screen dim" },
      h(
        "div",
        { class: "panel" },
        h("p", { class: "result-title", textContent: opts.title }),
        h(
          "div",
          { class: "actions" },
          h("button", { class: "btn secondary", textContent: opts.cancel, onclick: click(() => done(false)) }),
          h("button", { class: "btn", textContent: opts.ok, onclick: click(() => done(true)) }),
        ),
      ),
    );
    el.addEventListener("overlay:dismiss", () => done(false));
    close = pushOverlay(el);
  });
}

/* ---------------- 소원 카드 상세 (신고) ---------------- */
export function showWishDetail(w: Wish, onReport: () => void, onClose: () => void): void {
  let close = () => {};
  const dismiss = () => {
    close();
    onClose();
  };
  const actions: HTMLElement[] = [h("button", { class: "btn secondary", textContent: "닫기", onclick: click(dismiss) })];
  if (!w.mine) {
    actions.unshift(
      h("button", {
        class: "btn secondary",
        textContent: "신고하기",
        onclick: click(() => {
          close();
          onReport();
          onClose();
        }),
      }),
    );
  }
  const el = h(
    "section",
    { class: "screen dim" },
    h(
      "div",
      { class: "panel card-detail" },
      wishCard(w),
      w.seed ? h("p", { class: "notice", textContent: "소원길이 미리 준비한 소원이에요" }) : null,
      h("div", { class: "actions" }, ...actions),
    ),
  );
  el.addEventListener("click", (e) => e.target === el && dismiss());
  el.addEventListener("overlay:dismiss", dismiss);
  close = pushOverlay(el);
}

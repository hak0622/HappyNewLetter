import { CHARACTERS, type CharacterId } from "../data/characters";
import { checkNickname, checkWish, countChars, limitChars, NICKNAME_MAX, WISH_MAX } from "../services/filter";
import { GOAL_OPTIONS, type Goal } from "../services/hills";
import { $, charSprite, h } from "./dom";

/**
 * HTML로 그리는 화면들.
 * 화면은 한 번에 하나(base)만 있고, 그 위에 팝업(overlay)이 겹칠 수 있다.
 */

const root = () => $("#screens");
let base: HTMLElement | null = null;
const overlays: HTMLElement[] = [];

export function mountBase(el: HTMLElement): void {
  base?.remove();
  document.getElementById("boot")?.remove();
  base = el;
  root().prepend(el);
}

export function pushOverlay(el: HTMLElement): () => void {
  overlays.push(el);
  root().append(el);
  return () => {
    el.remove();
    const i = overlays.indexOf(el);
    if (i >= 0) overlays.splice(i, 1);
  };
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

export function click(fn: () => void): () => void {
  return () => fn();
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

export function inputField(opts: {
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
  const count = h("span", { class: "count", ariaHidden: "true" });
  const error = h("p", { class: "error", role: "alert" });
  const update = () => {
    const n = countChars(input.value);
    // 브라우저가 입력 자체를 막도록 maxLength를 맞춘다.
    // maxLength는 UTF-16 단위라 이모지처럼 두 칸짜리 글자가 있으면 그만큼 더 허용한다
    input.maxLength = opts.max + Math.max(0, input.value.length - n);
    // 한글 조합 중에 잠깐 넘친 글자는 조합이 끝나면 잘리므로, 숫자는 최대치를 넘겨 보여 주지 않는다
    const shown = Math.min(n, opts.max);
    count.textContent = `${shown}/${opts.max}`;
    count.classList.toggle("full", shown >= opts.max);
    error.textContent = "";
  };
  // 글자 수를 넘으면 잘라 낸다. 한글 조합 중에 자르면 글자가 깨지므로 조합이 끝난 뒤에 자른다
  const clamp = () => {
    // 브라우저가 글자 수 제한으로 이모지를 반으로 자르면 깨진 반쪽을 지운다
    const cut = limitChars(input.value, opts.max).replace(/[\uD800-\uDBFF]$/, "");
    if (cut !== input.value) input.value = cut;
    update();
  };
  input.addEventListener("input", (e) => ((e as InputEvent).isComposing ? update() : clamp()));
  input.addEventListener("compositionend", clamp);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      opts.onEnter();
    }
  });
  clamp();
  return { wrap: h("div", { class: "field" }, input, count), input, error };
}

/* ---------------- 0. 처음 소개 ---------------- */
/** 처음 온 사람에게 무슨 앱인지 한 장으로 보여 준다 */
export function showWelcome(onStart: () => void, onBrowse: () => void): void {
  const step = (n: string, title: string, desc: string) =>
    h("li", {}, h("span", { class: "step-no", textContent: n }), h("span", {}, h("b", { textContent: title }), h("span", { textContent: desc })));
  mountBase(
    h(
      "section",
      { class: "screen welcome" },
      h(
        "div",
        { class: "welcome-art", ariaHidden: "true" },
        h(
          "div",
          { class: "welcome-lanterns" },
          ...[0, 1, 2, 3, 4].map(() => h("img", { src: "./assets/cheer_lantern.png", alt: "" })),
        ),
        h("div", { class: "welcome-chars" }, ...CHARACTERS.map((c) => charSprite(c.id, 64))),
      ),
      h(
        "div",
        { class: "panel welcome-card" },
        h("p", { class: "brand", innerHTML: '해맞이 <span class="sun">소원</span>' }),
        h("h2", { class: "title", innerHTML: "친구 응원이 모이면<br />내 언덕에 해가 떠요" }),
        h(
          "ol",
          { class: "welcome-steps" },
          step("1", "새해 소원 빌기", "캐릭터를 고르고 소원을 적어요"),
          step("2", "친구에게 응원 받기", "친구가 응원 메시지를 등불로 달아 줘요"),
          step("3", "해돋이 보기", "응원이 모이면 해가 뜨고 메시지가 열려요"),
        ),
        h("div", { class: "actions" }, h("button", { class: "btn", textContent: "내 소원 빌러 가기", onclick: click(onStart) })),
        h("button", { class: "link-btn", textContent: "다른 사람들의 소원 먼저 볼래요", onclick: click(onBrowse) }),
      ),
    ),
  );
}

/* ---------------- 1. 캐릭터 선택 ---------------- */
export function showCharacterSelect(initial: CharacterId | null, onNext: (id: CharacterId) => void): void {
  let selected: CharacterId | null = initial;
  const next = h("button", { class: "btn", textContent: "선택", disabled: !selected });
  next.onclick = click(() => selected && onNext(selected));
  const buttons = CHARACTERS.map((c) => {
    const b = h(
      "button",
      { class: "char", type: "button" },
      h("span", { class: "char-box" }, charSprite(c.id, 84)),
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
        { class: "panel" },
        h("p", { class: "brand", innerHTML: '해맞이 <span class="sun">소원</span>' }),
        h("h2", { class: "title", textContent: "해돋이 캐릭터를 골라 보세요" }),
        h("p", { class: "sub", textContent: "캐릭터마다 담고 있는 소원이 달라요" }),
        h("div", { class: "chars" }, ...buttons),
        h("div", { class: "actions" }, next),
      ),
    ),
  );
}

/* ---------------- 2. 닉네임 ---------------- */
export function showNickname(initial: string, onNext: (nickname: string) => void, onBack: () => void): void {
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
        h("h2", { class: "title", textContent: "닉네임을 알려 주세요" }),
        h("p", { class: "sub", textContent: "친구들이 응원할 때 보이는 이름이에요" }),
        f.wrap,
        f.error,
        h(
          "div",
          { class: "actions" },
          h("button", { class: "btn secondary", textContent: "이전", onclick: click(onBack) }),
          h("button", { class: "btn", textContent: "다음", onclick: click(submit) }),
        ),
      ),
    ),
  );
  if (!initial) setTimeout(() => f.input.focus(), 50);
}

/* ---------------- 3. 소원 입력 ---------------- */
export function showWishInput(opts: { initial: string; onNext: (wish: string) => void; onBack: () => void }): void {
  const submit = () => {
    const r = checkWish(f.input.value);
    if (!r.ok) {
      f.error.textContent = r.reason;
      return;
    }
    f.input.blur();
    opts.onNext(f.input.value.trim());
  };
  const f = inputField({
    value: opts.initial,
    max: WISH_MAX,
    placeholder: "예: 온 가족이 건강하기를",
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
        h("h2", { class: "title", textContent: "올해 꼭 이루고 싶은 소원은?" }),
        h("p", { class: "sub", textContent: "친구들이 내 소원에 응원 등불을 달아 줘요" }),
        f.wrap,
        f.error,
        h("p", { class: "notice", textContent: "내 소원과 닉네임은 다른 사람에게도 보여요" }),
        h(
          "div",
          { class: "actions" },
          h("button", { class: "btn secondary", textContent: "이전", onclick: click(opts.onBack) }),
          h("button", { class: "btn", textContent: "다음", onclick: click(submit) }),
        ),
      ),
    ),
  );
  if (!opts.initial) setTimeout(() => f.input.focus(), 50);
}

/* ---------------- 4. 응원 목표 ---------------- */
const GOAL_DESC: Record<Goal, string> = { 5: "금방 떠요", 10: "적당해요", 20: "도전해 볼까요" };

export function showGoalSelect(initial: Goal, onDone: (goal: Goal) => Promise<void>, onBack: () => void): void {
  let selected: Goal = initial;
  const options = GOAL_OPTIONS.map((g) => {
    const b = h(
      "button",
      { class: "goal", type: "button" },
      h("b", { textContent: `${g}개` }),
      h("span", { textContent: GOAL_DESC[g] }),
    );
    b.setAttribute("aria-pressed", String(g === selected));
    b.onclick = click(() => {
      selected = g;
      options.forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    });
    return b;
  });
  const error = h("p", { class: "error", role: "alert" });
  const back = h("button", { class: "btn secondary", textContent: "이전", onclick: click(onBack) });
  const make = h("button", { class: "btn", textContent: "언덕 만들기" });
  // 서버 답을 기다리는 동안 버튼을 잠가서 두 번 눌러도 언덕이 하나만 생기게 한다
  make.onclick = click(async () => {
    if (make.disabled) return;
    make.disabled = back.disabled = true;
    make.textContent = "만드는 중…";
    error.textContent = "";
    try {
      await onDone(selected);
    } catch {
      error.textContent = "언덕을 만들지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요";
      make.disabled = back.disabled = false;
      make.textContent = "언덕 만들기";
    }
  });
  mountBase(
    h(
      "section",
      { class: "screen backdrop" },
      h(
        "div",
        { class: "panel" },
        h("h2", { class: "title", textContent: "응원 몇 개가 모이면 해가 뜰까요?" }),
        h("p", { class: "sub", textContent: "목표만큼 응원이 모이면 알려 드리고, 해돋이를 보러 갈 수 있어요" }),
        h("div", { class: "goals" }, ...options),
        h(
          "div",
          { class: "actions" },
          back,
          make,
        ),
        error,
      ),
    ),
  );
}

/* ---------------- 언덕을 찾을 수 없을 때 ---------------- */
export function showNotFound(
  onMake: () => void,
  text: { title: string; body: string; button: string } = { title: "언덕을 찾을 수 없어요", body: "링크가 잘못됐거나 사라진 언덕이에요", button: "나도 언덕 만들기" },
): void {
  mountBase(
    h(
      "section",
      { class: "screen backdrop" },
      h(
        "div",
        { class: "panel" },
        h("p", { class: "result-title", textContent: text.title }),
        h("p", { class: "sub", textContent: text.body }),
        h("div", { class: "actions" }, h("button", { class: "btn", textContent: text.button, onclick: click(onMake) })),
      ),
    ),
  );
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


/* ---------- 느린 이동 중 로딩 ---------- */
let loadingEl: HTMLElement | null = null;
let loadingCount = 0;

/** 로딩 중인지 (이때는 뒤로가기도 무시한다) */
export function isLoading(): boolean {
  return loadingCount > 0;
}

/**
 * 서버에서 읽어 오는 동안 화면을 덮는다.
 * 바로 덮어서 두 번 누르지 못하게 하고, 0.3초가 넘게 걸릴 때만 등불과 문구가 보인다.
 * 처음 켜질 때의 로딩(#boot)이 아직 있으면 그대로 둔다
 */
export async function withLoading<T>(text: string, task: () => Promise<T>): Promise<T> {
  if (document.getElementById("boot")) return task();
  if (loadingCount++ === 0) {
    loadingEl = h(
      "div",
      { class: "loading-cover", role: "status" },
      h("div", { class: "loading-lantern" }),
      h("div", {}, h("span", { textContent: text }), h("span", { class: "loading-dots" })),
    );
    document.body.append(loadingEl);
  }
  const started = performance.now();
  try {
    return await task();
  } finally {
    // 토스 앱의 웹 디버그 툴즈(Log 탭)에서 얼마나 걸렸는지 볼 수 있게 남긴다
    console.info(`[로딩] ${text}: ${Math.round(performance.now() - started)}ms`);
    if (--loadingCount === 0) {
      loadingEl?.remove();
      loadingEl = null;
    }
  }
}

/** 처음 화면 대신 잠깐 보여 주는 로딩 (index.html의 #boot 문구만 바꾼다) */
export function setBootText(text: string): void {
  const t = document.getElementById("boot-text");
  if (t) t.textContent = text;
}

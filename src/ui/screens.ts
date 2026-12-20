import { SELECTABLE, cardUrl, type CharacterId } from "../data/characters";
import { checkNickname, checkWish, countChars, limitChars, NICKNAME_MAX, WISH_MAX } from "../services/filter";
import { opensText } from "../services/hills";
import { $, h } from "./dom";

/**
 * HTML로 그리는 화면들.
 * 화면은 한 번에 하나(base)만 있고, 그 위에 팝업(overlay)이 겹칠 수 있다.
 */

const root = () => $("#screens");
let base: HTMLElement | null = null;
const overlays: HTMLElement[] = [];

/**
 * 팝업이 떠 있는 동안 뒤 화면의 움직임(편지 흔들림 등)을 멈춘다.
 * 팝업 뒤를 흐리게 하는 효과는 뒤가 움직이면 매번 다시 계산해서 폰에 부담이 크다
 */
function syncBehind(): void {
  base?.classList.toggle("behind", overlays.length > 0);
}

export function mountBase(el: HTMLElement): void {
  // 앞 화면의 팝업(검색 시트, 편지 쓰기 등)이 새 화면 위에 남지 않게 닫는다
  for (const o of [...overlays].reverse()) {
    o.dispatchEvent(new CustomEvent("overlay:dismiss"));
    if (o.isConnected) o.remove();
  }
  overlays.length = 0;
  base?.remove();
  document.getElementById("boot")?.remove();
  base = el;
  root().prepend(el);
  syncBehind();
}

export function pushOverlay(el: HTMLElement): () => void {
  overlays.push(el);
  root().append(el);
  syncBehind();
  return () => {
    el.remove();
    const i = overlays.indexOf(el);
    if (i >= 0) overlays.splice(i, 1);
    syncBehind();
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
  // 아이폰은 키보드가 올라오면 입력칸이 보이게 화면 전체를 위로 밀어 올린다(vv.offsetTop).
  // 그 상태에서 창을 위에 붙이면 두 번 올라가 윗부분이 잘린다 → 키보드 위에 보이는 영역(위치·높이)에 화면을 맞춘다
  const root = document.documentElement;
  const onResize = () => {
    const keyboardOpen = vv.height < window.innerHeight * 0.78;
    root.style.setProperty("--vv-top", `${Math.max(0, vv.offsetTop)}px`);
    root.style.setProperty("--vv-h", `${vv.height}px`);
    document.querySelectorAll(".screen").forEach((s) => s.classList.toggle("keyboard", keyboardOpen));
  };
  vv.addEventListener("resize", onResize);
  vv.addEventListener("scroll", onResize);
  // 키보드가 열린 채로 새 창(수정·응원 쓰기)이 뜨면 그 창에도 바로 맞춘다
  new MutationObserver(onResize).observe(document.getElementById("app") ?? document.body, { childList: true });
}

export function inputField(opts: {
  value: string;
  max: number;
  placeholder: string;
  enterKeyHint: string;
  onEnter: () => void;
  /** 긴 글(응원 편지)용: 네 줄 높이 칸에서 줄이 넘어가며 보인다. 줄바꿈은 넣지 않는다 (편지지에 줄 맞춰 쓰므로) */
  multiline?: boolean;
}): { wrap: HTMLElement; input: HTMLInputElement | HTMLTextAreaElement; error: HTMLElement } {
  const input: HTMLInputElement | HTMLTextAreaElement = opts.multiline
    ? h("textarea", {
        rows: 4,
        value: opts.value,
        placeholder: opts.placeholder,
        autocomplete: "off",
        spellcheck: false,
        enterKeyHint: opts.enterKeyHint,
      })
    : h("input", {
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
    // 브라우저가 글자 수 제한으로 이모지를 반으로 자르면 깨진 반쪽을 지운다. 붙여 넣은 줄바꿈은 띄어쓰기로
    const cut = limitChars(input.value.replace(/[\r\n]+/g, " "), opts.max).replace(/[\uD800-\uDBFF]$/, "");
    if (cut !== input.value) input.value = cut;
    update();
  };
  input.addEventListener("input", (e) => ((e as InputEvent).isComposing ? update() : clamp()));
  input.addEventListener("compositionend", clamp);
  input.addEventListener("keydown", (e: Event) => {
    const k = e as KeyboardEvent;
    if (k.key === "Enter" && !k.isComposing) {
      e.preventDefault();
      opts.onEnter();
    }
  });
  clamp();
  return { wrap: h("div", { class: opts.multiline ? "field multi" : "field" }, input, count), input, error };
}

/* ---------------- 0. 처음 소개 ---------------- */
/** 처음 온 사람에게 무슨 앱인지 한 장으로 보여 준다. 그림(해돋이·캐릭터·우체통) 위에 제목과 카드를 얹는다 */
export function showWelcome(onStart: () => void, onBrowse: () => void): void {
  const step = (n: string, title: string, desc: string) =>
    h("li", {}, h("span", { class: "step-no", textContent: n }), h("span", {}, h("b", { textContent: title }), h("span", { textContent: desc })));
  mountBase(
    h(
      "section",
      { class: "screen welcome" },
      h(
        "header",
        { class: "welcome-head" },
        h("p", { class: "brand", textContent: "해맞이 소원" }),
        h("h2", { class: "title", innerHTML: "친구들의 응원 편지가<br />새해 첫 해에 도착해요" }),
      ),
      h("div", { class: "welcome-art", ariaHidden: "true" }, h("img", { src: "./assets/lobby.webp", alt: "" })),
      h(
        "div",
        { class: "welcome-card" },
        h(
          "ol",
          { class: "welcome-steps" },
          step("1", "내 우체통 만들기", "캐릭터를 고르고 새해 소원을 적어요"),
          step("2", "응원 편지 받기", "링크를 보내면 친구가 편지를 써 줘요"),
          step("3", "편지 열어 보기", opensText()),
        ),
        h("div", { class: "actions" }, h("button", { class: "btn", textContent: "내 우체통 만들기", onclick: click(onStart) })),
        h("button", { class: "link-btn", textContent: "다른 사람들의 소원 먼저 볼래요", onclick: click(onBrowse) }),
      ),
    ),
  );
}

/* ---------------- 1. 캐릭터 선택 ---------------- */
export function showCharacterSelect(initial: CharacterId | null, onNext: (id: CharacterId) => void): void {
  // 예전에 고른 캐릭터가 이제 고를 수 없는 캐릭터(복복이)면 선택 없이 시작한다
  let selected: CharacterId | null = SELECTABLE.some((c) => c.id === initial) ? initial : null;
  const next = h("button", { class: "btn", textContent: "이 캐릭터로 할게요", disabled: !selected });
  next.onclick = click(() => selected && onNext(selected));
  const buttons = SELECTABLE.map((c) => {
    const b = h(
      "button",
      { class: "pick", type: "button" },
      h("span", { class: "pick-art" }, h("img", { src: cardUrl(c.id), alt: "" })),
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
      { class: "screen snow" },
      h(
        "div",
        { class: "panel light" },
        h("p", { class: "brand", textContent: "해맞이 소원" }),
        h("h2", { class: "title", textContent: "우체통을 지킬 캐릭터를 골라 주세요" }),
        h("p", { class: "sub", textContent: "캐릭터마다 담고 있는 소원이 달라요" }),
        h("div", { class: "picks" }, ...buttons),
        h("div", { class: "actions" }, next),
      ),
    ),
  );
}

/* ---------------- 2. 닉네임 ---------------- */
// 이전 화면으로는 토스 내비게이션 바의 뒤로가기로 간다 (앱 안에 뒤로가기 버튼을 따로 두지 않는다: 검수 기준)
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
    enterKeyHint: "done",
    onEnter: click(() => void submit()),
  });
  mountBase(
    h(
      "section",
      { class: "screen snow" },
      h(
        "div",
        { class: "panel light" },
        h("h2", { class: "title", textContent: "닉네임을 알려 주세요" }),
        h("p", { class: "sub", textContent: "닉네임은 모두에게 보여요. 실명 대신 별명을 써 주세요" }),
        f.wrap,
        f.error,
        h(
          "div",
          { class: "actions" },
          h("button", { class: "btn", textContent: "다음", onclick: click(submit) }),
        ),
      ),
    ),
  );
  if (!initial) setTimeout(() => f.input.focus(), 50);
}

/* ---------------- 3. 소원 입력 ---------------- */
export function showWishInput(opts: { initial: string; onNext: (wish: string) => Promise<void> }): void {
  // 서버 답을 기다리는 동안 버튼을 잠가서 두 번 눌러도 우체통이 하나만 생기게 한다
  const submit = async () => {
    if (make.disabled) return;
    const r = checkWish(f.input.value);
    if (!r.ok) {
      f.error.textContent = r.reason;
      return;
    }
    f.input.blur();
    f.error.textContent = "";
    make.disabled = true;
    make.textContent = "만드는 중…";
    try {
      await opts.onNext(f.input.value.trim());
    } catch {
      f.error.textContent = "우체통을 만들지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요";
      make.disabled = false;
      make.textContent = "내 우체통 만들기";
    }
  };
  const make = h("button", { class: "btn", textContent: "내 우체통 만들기", onclick: click(() => void submit()) });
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
      { class: "screen snow" },
      h(
        "div",
        { class: "panel light" },
        h("h2", { class: "title", textContent: "올해 꼭 이루고 싶은 소원은?" }),
        h("p", { class: "sub", textContent: `친구들이 써 준 응원 편지는 ${opensText()}` }),
        f.wrap,
        f.error,
        h("p", { class: "notice", textContent: "내 소원과 닉네임은 모두의 소원에 바로 올라가요" }),
        h("div", { class: "actions" }, make),
      ),
    ),
  );
  if (!opts.initial) setTimeout(() => f.input.focus(), 50);
}

/* ---------------- 언덕을 찾을 수 없을 때 ---------------- */
export function showNotFound(
  onMake: () => void,
  text: { title: string; body: string; button: string; second?: { label: string; go: () => void } } = { title: "우체통을 찾을 수 없어요", body: "링크가 잘못됐거나 사라진 우체통이에요", button: "나도 우체통 만들기" },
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
        text.second ? h("button", { class: "link-btn", textContent: text.second.label, onclick: click(text.second.go) }) : null,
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
      h("div", { class: "loading-post" }),
      h("div", { class: "loading-shadow" }),
      h("div", { class: "loading-label" }, h("span", { textContent: text }), h("span", { class: "loading-dots" })),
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

import { backUrls, getCharacter, SELECTABLE } from "../data/characters";
import { checkCheer, checkNickname, checkWish, CHEER_MAX, NICKNAME_MAX, WISH_MAX, wishSize } from "../services/filter";
import {
  canSeeSunrise,
  countdown,
  hasCheered,
  isNewYear,
  letterCount,
  isOpened,
  OPEN_AT,
  opensText,
  RECENT_CHEERS,
  visibleCheers,
  type Cheer,
  type Hill,
  type HillEdit,
} from "../services/hills";
import { platform } from "../platform";
import { isPopular } from "../services/sameWish";
import { charImg, h, toast, reason } from "./dom";
import { click, confirmDialog, inputField, mountBase, pushOverlay } from "./screens";

/**
 * 내 해돋이 언덕 (주인) / 친구 언덕 (링크로 들어온 사람) 화면.
 * 눈 덮인 언덕 너머로 해가 보이고, 받은 응원 편지는 위쪽 빨랫줄에 집게로 걸린다.
 * 응원이 모일수록 하늘이 밝아지고, 해돋이를 보면 편지가 열린다.
 */

export interface HillViewActions {
  share(): void;
  toSky(): void;
  newWish(): void;
  makeMine(): void;
  /** 응원 쓰기 창을 열었다 (기록용) */
  cheerOpened(): void;
  /** 친구 첫 안내 카드에서 고른 것: 응원 문구 / 직접 쓰기 / 그냥 닫기 */
  introChoice(kind: "quick" | "own" | "skip"): void;
  /** 친구가 응원을 단다. 성공하면 바뀐 언덕을 돌려준다 */
  cheer(nickname: string, message: string): Promise<Hill>;
  /** 친구가 자기 응원을 취소한다 */
  uncheer(): Promise<Hill>;
  sunriseSeen(): Promise<Hill>;
  /** 주인이 닉네임·소원을 고친다 (바뀐 것만 넘긴다). 성공하면 바뀐 언덕을 돌려준다 */
  editHill(patch: HillEdit): Promise<Hill>;
  hideCheer(c: Cheer): Promise<Hill>;
  /** 응원을 빠짐없이 담은 언덕 (받은 편지 목록을 열 때) */
  loadAll(): Promise<Hill>;
  /** 이 소원의 "같은 소원" 개수 */
  sameCount(): number;
  /** 내용을 못 받아 온 편지를 다시 읽는다 */
  readMessage(c: Cheer): Promise<string>;
  /** 개발용: 가짜 친구 응원 추가 */
  fakeCheer?(): Promise<Hill>;
}

export interface HillView {
  /** 다른 탭에서 응원이 들어오는 등 데이터가 바뀌었을 때 */
  update(hill: Hill): void;
}

/** 배경 그림(눈 언덕 + 나무 + 해, 783×1280) 크기 */
const SCENE_W = 783;
const SCENE_H = 1280;
/** 응원 편지 색 (편지마다 고정) */
const LETTER_COLORS = ["pink", "blue", "green", "purple", "yellow"] as const;
/** 편지 그림 비율 (200×142) */
const LETTER_RATIO = 142 / 200;

export function letterColor(id: string): string {
  let n = 0;
  for (const ch of id) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return LETTER_COLORS[n % LETTER_COLORS.length];
}

/** 빨랫줄에 거는 편지 수 (더 많으면 "+N통"으로 줄이고, 전체는 목록에서 본다) */
const MAX_ON_ROPE = RECENT_CHEERS;
/** 편지가 이만큼 모이면 축하해 준다 */
const MILESTONES = [5, 10, 30, 50, 100, 200, 300, 500];

/** 친구가 쓴 편지가 언제 열리는지 한 줄로 */
/** 친구 첫 안내 카드의 응원 문구: 320 폭 폰에서도 한 줄 (띄어쓰기·이모지 포함 약 190px 안) */
export const QUICK_CHEERS = ["지난 한 해 정말 고생 많았어 💛", "새해엔 모든 일이 잘될 거야 ✨", "원하는 소원 꼭 이루길 바래 🍀"];

function whenOpens(hill: Hill): string {
  if (hill.sunriseSeenAt) return "편지는 바로 전해져요";
  if (isNewYear()) return "편지는 비밀로 간직했다가, 우체통 주인이 해돋이를 보면 열려요";
  return "편지는 비밀로 간직했다가, 1월 1일 0시에 한꺼번에 열려요";
}

export function showHill(
  initial: Hill,
  opts: {
    mode: "owner" | "friend";
    myKey: string;
    myNickname: string;
    dev: boolean;
    /** 이미 내 언덕이 있으면 친구 화면에서 "나도 언덕 만들기" 대신 "내 언덕 보러 가기" */
    hasMine: boolean;
    /** 모두의 소원에서 들어왔으면 토스 뒤로가기로 돌아갈 곳 (화면 안에 뒤로가기 버튼은 두지 않는다: 검수 기준) */
    back?: { label: string; go: () => void };
    /** 내가 만든 우체통인데 주인을 아직 되찾지 못했을 때: 응원은 막고 다시 불러오기만 */
    self?: { retry: () => void };
    actions: HillViewActions;
  },
): HillView {
  let hill = initial;
  const owner = opts.mode === "owner";
  const a = opts.actions;
  let busy = false; // 해돋이 연출 중
  /** 연출 중에 들어온 가장 새 값 (움직임이 끊기지 않게 두었다가 끝나면 반영한다) */
  let missed: Hill | null = null;
  /** 받은 편지함이 열려 있으면 그 안의 편지를 고쳐 그린다 (신고한 편지는 빼고, 새로 온 편지는 붙인다) */
  let refreshInbox: (removedId?: string) => void = () => {};

  // 배경 그림은 화면을 꽉 채우고(cover), 해 빛은 그림 속 해 자리에 얹는다
  const sunGlow = h("div", { class: "sun-glow" });
  const scene = h("div", { class: "hill-scene" }, sunGlow);
  const sky = h("div", { class: "hill-sky" }, scene);
  function fitScene(): void {
    const W = el.clientWidth;
    const H = el.clientHeight;
    if (!W || !H) return;
    const k = Math.max(W / SCENE_W, H / SCENE_H);
    scene.style.width = `${SCENE_W * k}px`;
    scene.style.height = `${SCENE_H * k}px`;
    scene.style.left = `${(W - SCENE_W * k) / 2}px`;
    scene.style.top = `${(H - SCENE_H * k) / 2}px`;
  }
  const strings = h("div", { class: "strings" });
  const sign = h("div", { class: "wish-sign" });
  const figure = h("div", { class: "figure" }, charImg(hill.character, 132));
  // 우체통: 주인에게는 받은 편지 수를 딱지로 보여 주고, 누르면 보낸 사람(열린 뒤엔 편지) 목록이 열린다
  const mailBadge = h("span", { class: "mail-badge" });
  const mailbox = h(
    "button",
    { class: "mailbox", type: "button", onclick: click(() => void openMessages(false)) },
    h("img", { src: "./assets/letters/mailbox.webp", alt: "", draggable: false }),
    mailBadge,
  );
  const stage = h("div", { class: "hill-stage" }, h("div", { class: "who" }, sign, figure), mailbox);

  const count = h("b");
  const subline = h("span", { class: "subline" });
  // 새해까지 남은 시간 (1초마다 줄어든다)
  const timerText = h("b");
  const timer = h("div", { class: "countdown" },timerText);
  const wishLine = h("span", { class: "subline wish-line" });
  const top = h(
    "div",
    { class: "hill-top" },
    h(
      "div",
      { class: "hill-title" },
      h("span", { class: "owner-name" }),
      timer,
    ),
    h("div", { class: "progress" }, h("div", { class: "count" }, "응원 편지 ", count)),
    subline,
    wishLine,
  );
  const bottom = h("div", { class: "hill-bottom" });
  /** 주인에게만: 말풍선 오른쪽 위 "연필 수정" 표시 (말풍선을 누르면 수정 창이 열린다). 해돋이 뒤에는 말풍선이 없어 수정할 수 없다 */
  function editChip(): HTMLElement {
    const chip = h("span", { class: "edit-chip", ariaHidden: "true" });
    chip.innerHTML =
      '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>수정';
    return chip;
  }
  if (owner) {
    sign.classList.add("editable");
    sign.setAttribute("role", "button");
    sign.setAttribute("aria-label", "닉네임과 소원 수정하기");
    sign.tabIndex = 0;
    sign.addEventListener("click", click(() => openHillEdit()));
  }

  const el = h("section", { class: "screen hill" }, sky, strings, stage, top, bottom);
  mountBase(el);

  /* ---------- 그리기 ---------- */
  function renderTexts(): void {
    const n = letterCount(hill);
    const ch = getCharacter(hill.character);
    (top.querySelector(".owner-name") as HTMLElement).textContent = owner ? "내 해돋이 우체통" : `${hill.nickname}님의 우체통`;
    const opened = !!hill.sunriseSeenAt;
    count.textContent = `${n}통`;
    const canOpenBox = owner && n > 0;
    mailbox.disabled = !canOpenBox;
    mailbox.classList.toggle("has-mail", canOpenBox);
    mailBadge.hidden = !canOpenBox;
    mailBadge.textContent = n > 99 ? "99+" : String(n);
    mailbox.setAttribute("aria-label", canOpenBox ? `받은 편지 ${n}통 보기` : "우체통");
    if (opened) subline.textContent = owner ? "해가 떴어요! 새로 오는 편지는 바로 열려요" : "해가 뜬 우체통이에요. 편지는 바로 전해져요";
    else if (canSeeSunrise(hill)) subline.textContent = owner ? "새해가 밝았어요! 해돋이를 보러 가요" : "새해가 밝았어요! 곧 편지가 열려요";
    else if (isNewYear()) subline.textContent = owner ? "첫 편지가 오면 해가 떠요" : "첫 편지를 보내 주면 해가 떠요";
    else subline.textContent = "1월 1일 0시에 한꺼번에 열려요";
    tickTimer();
    sign.replaceChildren(h("span", { class: "sign-text", textContent: hill.wish }), owner ? editChip() : "");
    sign.classList.remove("long", "longer");
    if (wishSize(hill.wish)) sign.classList.add(wishSize(hill.wish));
    // 해돋이를 본 뒤에는 소원이 하늘로 올라가서 캐릭터 위에는 없다 (위쪽에 글로 남긴다)
    sign.hidden = !!hill.sunriseSeenAt;
    wishLine.hidden = !hill.sunriseSeenAt;
    const same = a.sameCount();
    wishLine.textContent = isPopular(same) ? `“${hill.wish}” ♥ ${same}` : `“${hill.wish}”`;
    figure.title = `${ch.name} · ${ch.meaning}`;
    el.classList.toggle("risen", !!hill.sunriseSeenAt);
  }

  /** 빨랫줄 자리 수: 예전 우체통은 목표만큼, 새 우체통은 처음에 빈 자리 5개를 보여 주고 편지가 오는 만큼 늘린다 */
  /** 남은 시간을 고쳐 쓴다. 0이 되는 순간 화면을 새해 모습으로 바꾼다 */
  let wasNewYear = isNewYear();
  function tickTimer(): void {
    const text = hill.sunriseSeenAt ? "" : countdown();
    timer.hidden = !text;
    timerText.textContent = text;
    if (!wasNewYear && isNewYear()) {
      wasNewYear = true;
      if (busy) return;
      renderAll();
      if (owner && canSeeSunrise(hill)) setTimeout(notifyGoal, 400);
    }
  }

  function slotCount(): number {
    const n = letterCount(hill);
    return Math.min(MAX_ON_ROPE, Math.max(5, n));
  }

  /** 빨랫줄 배치: 5통까지 한 줄, 10통까지 두 줄, 그 이상은 세네 줄. 빈 자리는 점선 편지 */
  function renderLetters(animateNewId?: string): void {
    const all = visibleCheers(hill);
    const count = letterCount(hill);
    // 너무 많으면 최근 편지만 걸고 나머지는 "+N통"으로 (새로 온 편지가 늘 보이게)
    const cheers = count > MAX_ON_ROPE ? all.slice(-(MAX_ON_ROPE - 1)) : all;
    const more = count - cheers.length;
    const total = slotCount();
    const rows = total <= 5 ? 1 : total <= 10 ? 2 : total <= 18 ? 3 : 4;
    const perRow = Math.ceil(total / rows);
    const w = el.clientWidth || 390;
    const hgt = el.clientHeight || 760;
    const spacing = w / (perRow + 1);
    // 위쪽 진행 표시 바로 아래부터, 해(화면 중간쯤)를 크게 가리지 않는 높이까지
    const topY = (top.offsetHeight || 120) + 26;
    const room = Math.max(90, hgt * 0.5 - topY);
    const lw = Math.min(76, spacing * 0.86, rows > 1 ? (room / rows - 18) / LETTER_RATIO : 76);
    const lh = lw * LETTER_RATIO;
    const rowGap = rows > 1 ? Math.min(lh + 34, room / rows) : 0;
    const pinW = Math.max(9, lw * 0.22);
    strings.replaceChildren();
    const svgNs = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNs, "svg");
    svg.setAttribute("class", "ropes");
    svg.setAttribute("viewBox", `0 0 ${w} ${hgt}`);
    strings.append(svg);
    const sag = 18;
    let idx = 0;
    for (let r = 0; r < rows; r++) {
      const y0 = topY + r * rowGap;
      const path = document.createElementNS(svgNs, "path");
      path.setAttribute("d", `M -10 ${y0} Q ${w / 2} ${y0 + sag * 2} ${w + 10} ${y0}`);
      svg.append(path);
      for (let i = 0; i < perRow && idx < total; i++, idx++) {
        const x = spacing * (i + 1);
        const t = (x + 10) / (w + 20);
        const y = (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * (y0 + sag * 2) + t * t * y0;
        const c = cheers[idx];
        // 마지막 자리는 "+N통" 꼬리표 (목록을 연다)
        if (!c && more > 0 && idx === total - 1) {
          const tag = h("button", { class: "letter more", type: "button", textContent: `+${more}` });
          tag.style.left = `${x}px`;
          tag.style.top = `${y + pinW * 0.6}px`;
          tag.style.width = `${lw}px`;
          tag.style.height = `${lh}px`;
          tag.setAttribute("aria-label", `편지 ${more}통 더 보기`);
          tag.onclick = () => void openMessages(false);
          strings.append(tag);
          continue;
        }
        const tilt = ((idx * 37) % 11) - 5; // 편지마다 살짝 다르게 기울인다
        const item = c ? h("button", { class: "letter", type: "button" }) : h("span", { class: "letter empty" });
        item.style.left = `${x}px`;
        item.style.top = `${y + pinW * 0.6}px`;
        item.style.width = `${lw}px`;
        item.style.height = `${lh}px`;
        item.style.setProperty("--tilt", `${tilt}deg`);
        item.style.animationDelay = `${-((idx * 0.37) % 3)}s`;
        if (c) {
          item.style.backgroundImage = `url(./assets/letters/${letterColor(c.id)}.webp)`;
          item.dataset.id = c.id;
          item.classList.toggle("lit", owner ? isOpened(hill) : !!hill.sunriseSeenAt);
          item.setAttribute("aria-label", `${c.nickname}님의 응원 편지`);
          item.onclick = () => onLetterTap(c);
          if (c.id === animateNewId) item.classList.add("arrive");
        }
        const pin = h("img", { class: "pin", src: "./assets/letters/pin.webp", alt: "" });
        pin.style.left = `${x}px`;
        pin.style.top = `${y}px`;
        pin.style.width = `${pinW}px`;
        strings.append(item, pin);
      }
    }
  }

  function renderButtons(): void {
    bottom.replaceChildren();
    const btn = (text: string, fn: () => void, cls = "btn") => h("button", { class: cls, textContent: text, onclick: click(fn) });
    /** 한 줄: 왼쪽 좁게 "모두의 소원", 오른쪽 넓게 가장 중요한 버튼 (1:2) */
    const ctaRow = (main: HTMLElement) => h("div", { class: "cta-row" }, btn("모두의 소원", a.toSky, "btn side"), main);
    if (owner) {
      const row = h("div", { class: "sub-actions" });
      if (canSeeSunrise(hill)) {
        bottom.append(ctaRow(btn("해돋이 보러 가기", () => void playSunrise(), "btn sunrise-btn")));
      } else if (hill.sunriseSeenAt) {
        bottom.append(ctaRow(btn(`받은 편지 보기 (${letterCount(hill)})`, () => void openMessages(false))));
        row.append(btn("새 소원 빌기", a.newWish, "link-btn"));
      } else {
        bottom.append(ctaRow(btn("친구에게 응원받기", a.share)));
      }
      if (row.childElementCount) bottom.append(row);
      if (opts.dev && a.fakeCheer) {
        const fake = btn("+ 가짜 친구 응원 (개발용)", () => void addFake(), "chip dev");
        bottom.append(fake);
      }
    } else {
      // 친구 화면: 할 일 하나만 크게. 모두의 소원에서 왔으면 토스 뒤로가기로 돌아가니 아래에 "모두의 소원" 버튼을 두지 않는다
      const done = hasCheered(hill, opts.myKey);
      const mineHidden = hill.cheers.some((c) => c.fromKey === opts.myKey && c.hidden);
      const wrap = (main: HTMLElement) => (opts.back ? main : ctaRow(main));
      const mineLabel = opts.hasMine ? "내 우체통 보러 가기" : "나도 소원 빌기";
      if (opts.self) {
        // 내 우체통이다. 내 소원에 내가 응원을 쓰지 않게, 다시 불러오기만 보여 준다
        bottom.append(
          h("div", { class: "cheer-status" }, h("span", { textContent: "내 우체통이에요. 아직 불러오는 중이에요" })),
          wrap(btn("내 우체통 다시 불러오기", opts.self.retry)),
        );
      } else if (done) {
        // 응원을 단 뒤: 상태는 한 줄로, 큰 버튼은 다음에 할 일 (내 언덕으로)
        bottom.append(
          h(
            "div",
            { class: "cheer-status" },
            h("span", { textContent: "✓ 응원 편지를 보냈어요" }),
            mineHidden ? null : h("button", { class: "link-btn", textContent: "응원 취소", onclick: click(() => void cancelCheer()) }),
          ),
          wrap(btn(mineLabel, a.makeMine)),
        );
      } else {
        bottom.append(
          wrap(btn("응원 편지 쓰기", () => openCheerForm())),
          h("div", { class: "sub-actions" }, h("button", { class: "link-btn", textContent: mineLabel, onclick: click(a.makeMine) })),
        );
      }
    }
  }

  async function cancelCheer(): Promise<void> {
    const ok = await confirmDialog({ title: "응원을 취소할까요?", ok: "취소하기", cancel: "그대로 두기" });
    if (!ok) return;
    try {
      hill = await a.uncheer();
      renderAll();
      toast("응원을 취소했어요");
    } catch (e) {
      toast(reason(e, "응원을 취소하지 못했어요. 잠시 후 다시 시도해 주세요"));
    }
  }

  function renderAll(newId?: string): void {
    renderTexts();
    renderLetters(newId);
    if (!busy) renderButtons();
    placeStage();
  }

  /** 캐릭터와 우체통이 아래 버튼에 가리지 않게 버튼 묶음 바로 위에 세운다 */
  function placeStage(): void {
    fitTitle();
    fitScene();
    if (!el.clientHeight || !bottom.offsetHeight) return;
    stage.style.bottom = `${bottom.offsetHeight + 14}px`;
  }

  /** 제목과 남은 시간이 늘 한 줄에 들어가게, 닉네임이 길면 제목 글자를 줄인다 */
  function fitTitle(): void {
    const row = top.querySelector(".hill-title") as HTMLElement;
    const name = top.querySelector(".owner-name") as HTMLElement;
    name.style.fontSize = "";
    if (!row.clientWidth) return;
    const room = row.clientWidth - (timer.hidden ? 0 : timer.offsetWidth + parseFloat(getComputedStyle(row).columnGap || "0"));
    const width = name.scrollWidth;
    if (width > room) name.style.fontSize = `${Math.floor((parseFloat(getComputedStyle(name).fontSize) * room * 10) / width) / 10}px`;
  }

  renderAll();
  // 글꼴이 늦게 오면 글자 폭이 달라진다
  void document.fonts?.ready.then(() => el.isConnected && fitTitle());
  // 레이아웃이 잡힌 뒤 크기에 맞춰 한 번 더
  requestAnimationFrame(() => (renderLetters(), placeStage()));
  const onResize = () => (renderLetters(), placeStage());
  window.addEventListener("resize", onResize);
  const ticker = setInterval(tickTimer, 1000);
  new MutationObserver((_, obs) => {
    if (!el.isConnected) {
      clearInterval(ticker);
      window.removeEventListener("resize", onResize);
      obs.disconnect();
    }
  }).observe(el.parentElement ?? document.body, { childList: true });

  if (owner && canSeeSunrise(hill)) setTimeout(() => notifyGoal(), 400);

  /* ---------- 동작 ---------- */
  function notifyGoal(): void {
    const banner = h(
      "button",
      { class: "push-banner", type: "button" },
      h("b", { textContent: "해피뉴레터" }),
      h("span", { textContent: "새해가 밝았어요! 해돋이를 보러 가서 편지를 열어 볼까요?" }),
    );
    banner.onclick = () => {
      banner.remove();
      if (canSeeSunrise(hill)) void playSunrise();
    };
    el.append(banner);
    setTimeout(() => banner.remove(), 5000);
  }

  /** 편지 수가 기념할 만한 수(5·10·30통…)를 넘었으면 위에서 축하 알림을 띄운다 */
  function celebrate(was: number): void {
    const n = letterCount(hill);
    const hit = MILESTONES.filter((m) => was < m && n >= m).pop();
    if (!hit || hill.sunriseSeenAt) return;
    setTimeout(() => {
      if (!el.isConnected || busy) return;
      el.querySelector(".push-banner")?.remove();
      const banner = h(
        "button",
        { class: "push-banner milestone", type: "button" },
        h("b", { textContent: `🎉 응원 편지 ${hit}통 돌파!` }),
        h("span", { textContent: `${isNewYear() ? "해돋이를 보면 바로 열려요" : "1월 1일 0시에 한꺼번에 열려요"}. 친구들에게 더 부탁해 볼까요?` }),
      );
      banner.onclick = () => (banner.remove(), a.share());
      el.append(banner);
      setTimeout(() => banner.remove(), 4500);
    }, 900);
  }

  function onLetterTap(c: Cheer): void {
    if (!owner) {
      toast(c.fromKey === opts.myKey ? "내가 보낸 응원 편지예요" : `${c.nickname}님이 보낸 응원 편지예요`);
      return;
    }
    if (!isOpened(hill)) {
      toast(isNewYear() ? `${c.nickname}님의 편지예요. 해돋이를 보면 열려요` : `${c.nickname}님의 편지예요. 1월 1일 0시에 열려요`);
      return;
    }
    showCheerDetail(c);
  }

  function showCheerDetail(c: Cheer): void {
    let close = () => {};
    const msgEl = h("p", { class: "paper-msg", textContent: c.message });
    const el2 = h(
      "section",
      { class: "screen dim" },
      h(
        "div",
        { class: "paper-wrap" },
        // 봉투와 같은 색 편지지에 적힌 채로 보여 준다. To는 받는 나, From은 쓴 친구
        h(
          "div",
          { class: `paper ${letterColor(c.id)}`, role: "img", ariaLabel: `${c.nickname}님이 보낸 편지: ${c.message}` },
          h("img", { class: "paper-bg", src: `./assets/letters/paper-${letterColor(c.id)}.webp`, alt: "", draggable: false }),
          h("p", { class: "paper-to" }, h("span", { class: "paper-label", textContent: "To." }), h("span", { textContent: "나" })),
          msgEl,
          h(
            "p",
            { class: "paper-from" },
            h("span", { class: "paper-label", textContent: "From." }),
            h("span", { class: c.nickname.length > 5 ? "paper-name long" : "paper-name", textContent: c.nickname }),
          ),
        ),
        h(
          "div",
          { class: "actions" },
          h("button", {
            class: "btn secondary",
            textContent: "신고하기",
            onclick: click(async () => {
              const sure = await confirmDialog({ title: "이 응원을 신고할까요?", ok: "신고하기", cancel: "그대로 두기" });
              if (!sure) return;
              close();
              try {
                hill = await a.hideCheer(c);
                renderAll();
                refreshInbox(c.id);
                toast("신고했어요. 이 응원은 더 이상 보이지 않아요");
              } catch {
                toast("신고하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요");
              }
            }),
          }),
          h("button", { class: "btn", textContent: "닫기", onclick: click(() => close()) }),
        ),
      ),
    );
    el2.addEventListener("click", (e) => e.target === el2 && close());
    el2.addEventListener("overlay:dismiss", () => close());
    close = pushOverlay(el2);
    fitPaperText(msgEl);
    if (c.message) return;
    // 인터넷 문제로 내용을 못 받아 온 편지: 빈 종이로 두지 않고 다시 읽는다
    msgEl.textContent = "편지를 불러오고 있어요…";
    a.readMessage(c).then(
      (text) => {
        c.message = text;
        msgEl.textContent = text;
        msgEl.parentElement?.setAttribute("aria-label", `${c.nickname}님이 보낸 편지: ${text}`);
        fitPaperText(msgEl);
      },
      () => (msgEl.textContent = "편지를 불러오지 못했어요. 닫고 다시 눌러 주세요"),
    );
  }

  /**
   * 받은 응원 목록 (오른쪽에서 열리는 패널). stagger면 하나씩 나타난다.
   * 서버는 최근 편지만 보내 주므로, 더 있으면 패널을 먼저 열고 나머지를 불러와 채운다
   */
  /** 받은 편지함: 우체통을 누르면 편지 봉투가 격자로 펼쳐진다. 열리기 전에는 보낸 사람만, 열린 뒤에는 눌러서 읽는다 */
  /** 받은 편지함 기록: 마지막으로 연 시각(NEW 표시)과 읽은 편지. 토스 저장소에 둔다 (이 폰에만) */
  type MailMemo = { seenAt: number; read: string[] };
  let memo: MailMemo | null = null;
  const memoKey = `letters:${hill.id}`;
  async function loadMemo(): Promise<MailMemo> {
    if (memo) return memo;
    try {
      const raw = await platform.storage.get(memoKey);
      memo = raw ? (JSON.parse(raw) as MailMemo) : { seenAt: -1, read: [] };
    } catch {
      memo = { seenAt: -1, read: [] };
    }
    return memo;
  }
  const saveMemo = () => void platform.storage.set(memoKey, JSON.stringify(memo)).catch(() => {});

  /** 받은 편지함: 우체통을 누르면 편지 봉투가 격자로 펼쳐진다. 열리기 전에는 보낸 사람만, 열린 뒤에는 눌러서 읽는다 */
  async function openMessages(stagger: boolean): Promise<void> {
    let close = () => {};
    const locked = !isOpened(hill);
    const m = await loadMemo();
    // 기다리는 사이 다른 화면으로 갔거나, 두 번 눌러 이미 열렸으면 또 열지 않는다
    if (!el.isConnected || document.querySelector(".mailroom")) return;
    const seenAt = m.seenAt;
    const read = new Set(m.read);
    const readCount = h("b", { class: "mail-read" });
    let shown: Cheer[] = [];
    const updateRead = () => {
      readCount.textContent = `${shown.filter((c) => read.has(c.id)).length}/${shown.length} 읽음`;
    };
    const grid = h("div", { class: "mail-grid" });
    /** 봉투는 30개씩 그린다 (편지가 많아도 처음 열 때 가볍게). 아래로 내리면 더 붙인다 */
    const PAGE = 30;
    let ordered: Cheer[] = [];
    let drawn = 0;
    const card = (c: Cheer, i: number) => {
      const color = letterColor(c.id);
      const el = h(
        "button",
        { class: `mail-card ${color}`, type: "button" },
        // 봉투 묶음은 따로 감싸서 살랑살랑 흔든다 (카드 자체는 나타나는 효과만)
        h(
          "span",
          { class: "env" },
          h("span", { class: "tape" }),
          h("img", { class: "envelope", src: `./assets/letters/${color}.webp`, alt: "", draggable: false }),
          h("span", { class: "from" }, h("b", { textContent: c.nickname })),
          !locked && !read.has(c.id)
            ? h("span", { class: "new open-tag", textContent: "열어보기" })
            : locked && seenAt >= 0 && c.createdAt > seenAt
              ? h("span", { class: "new", textContent: "NEW" })
              : null,
        ),
      );
      el.setAttribute("aria-label", locked ? `${c.nickname}님의 편지 (1월 1일 0시에 열려요)` : `${c.nickname}님의 편지 읽기`);
      el.style.setProperty("--tilt", `${(Math.sin(i * 7.31 + c.nickname.length) * 3).toFixed(1)}deg`);
      el.style.setProperty("--sway-delay", `${-((i * 0.73) % 3.6).toFixed(2)}s`);
      el.onclick = click(() => {
        if (locked) return onLetterTap(c);
        if (!read.has(c.id)) {
          read.add(c.id);
          el.querySelector(".open-tag")?.remove();
          updateRead();
          m.read = [...read];
          saveMemo();
        }
        showCheerDetail(c);
      });
      // 앞의 몇 통만 하나씩 나타나게 (편지가 많아도 오래 기다리지 않게)
      if (stagger && i < 12) el.style.animationDelay = `${0.1 + i * 0.08}s`;
      return el;
    };
    const next = h(
      "button",
      { class: "mail-card next", type: "button", onclick: click(a.share) },
      h("span", { class: "slot", textContent: "+" }),
      h("span", { class: "next-label", textContent: "다음은 누구?" }),
    );
    next.setAttribute("aria-label", "친구에게 응원 편지 부탁하기");
    const drawMore = () => {
      const part = ordered.slice(drawn, drawn + PAGE);
      next.remove();
      grid.append(...part.map((c, j) => card(c, drawn + j)));
      drawn += part.length;
      // 다음 편지 자리는 열리기 전, 다 그린 뒤 맨 끝에만
      if (locked && drawn >= ordered.length) grid.append(next);
    };
    grid.addEventListener(
      "scroll",
      () => {
        if (drawn < ordered.length && grid.scrollHeight - grid.clientHeight - grid.scrollTop < 200) drawMore();
      },
      { passive: true },
    );
    const fill = (cheers: Cheer[]) => {
      shown = cheers;
      // 최근 편지가 앞에
      ordered = [...cheers].reverse();
      drawn = 0;
      grid.replaceChildren();
      drawMore();
      updateRead();
    };
    fill(visibleCheers(hill));
    m.seenAt = Date.now();
    saveMemo();
    const total = letterCount(hill);
    const totalEm = h("em", { textContent: String(total) });
    const timerB = h("b", { class: "mail-timer" });
    const tick = () => {
      if (!room.isConnected) return clearInterval(iv);
      timerB.textContent = countdown().replace(" · ", " ");
    };
    // 열린 날짜: 새해에 연 우체통은 2027.01.01 00:00, 예전에 목표를 채워 먼저 연 우체통은 그 시각
    const openedAt = hill.sunriseSeenAt && hill.sunriseSeenAt < OPEN_AT ? hill.sunriseSeenAt : OPEN_AT;
    const headText = locked
      ? h(
          "div",
          {},
          h("h2", {}, "받은 편지 ", totalEm, "통"),
          h("p", { textContent: "친구들이 한 해를 마무리하며 보낸 편지예요" }),
          h("p", { class: "mail-when" }, isNewYear() ? "해돋이를 보면 열려요" : "1월 1일 0시에 한꺼번에 열려요 · ", isNewYear() ? null : timerB),
        )
      : h(
          "div",
          {},
          h("p", { class: "mail-date", textContent: formatDate(openedAt) }),
          h("h2", {}, "편지 ", totalEm, "통이 열렸어요!"),
          h("p", {}, "새해 복 많이 받아요. 봉투를 눌러 편지를 꺼내 보세요 · ", readCount),
        );
    const room = h(
      "section",
      { class: `screen mailroom${locked ? "" : " opened"}` },
      h(
        "header",
        { class: "mail-head" },
        headText,
        h("button", { class: "mail-close", type: "button", textContent: "✕", ariaLabel: "닫기", onclick: click(() => close()) }),
      ),
      grid,
      h(
        "div",
        { class: "mail-foot" },
        locked
          ? h("button", { class: "btn", type: "button", textContent: "응원 편지 부탁하기", onclick: click(a.share) })
          : h("button", { class: "btn", type: "button", textContent: "편지 더 받기", onclick: click(a.share) }),
      ),
    );
    room.addEventListener("overlay:dismiss", () => close());
    close = pushOverlay(room);
    refreshInbox = (removedId) => {
      if (!room.isConnected) return;
      const ids = new Set(shown.map((c) => c.id));
      const added = visibleCheers(hill).filter((c) => !ids.has(c.id));
      if (!removedId && !added.length) return;
      fill([...shown.filter((c) => c.id !== removedId), ...added]);
      totalEm.textContent = String(letterCount(hill));
    };
    // 처음 열어 볼 때(해돋이 직후, 아직 한 통도 안 읽었을 때)는 꽃가루가 흩날린다
    if (!locked && (stagger || read.size === 0)) confetti(room);
    // 화면에 붙인 뒤에 시계를 돌린다 (떼어지면 스스로 멈춘다)
    const iv = setInterval(tick, 1000);
    tick();
    if (total > visibleCheers(hill).length) {
      const more = h("p", { class: "mail-loading", textContent: "편지를 더 불러오고 있어요…" });
      grid.after(more);
      a.loadAll()
        .then((full) => {
          if (!room.isConnected) return;
          stagger = false;
          fill(visibleCheers(full));
          more.remove();
        })
        .catch(() => (more.textContent = "편지를 다 불러오지 못했어요. 잠시 후 다시 열어 주세요"));
    } else if (!locked && shown.some((c) => !c.message)) {
      // 편지 내용은 편지함을 열 때 한꺼번에 받아 둔다. 실패해도 봉투를 누르면 그 편지만 다시 읽는다
      a.loadAll()
        .then((full) => {
          const text = new Map(full.cheers.map((c) => [c.id, c.message]));
          for (const c of shown) c.message ||= text.get(c.id) ?? "";
        })
        .catch(() => {});
    }
  }

  async function playSunrise(): Promise<void> {
    if (busy || !canSeeSunrise(hill)) return;
    busy = true;
    // 서버 기록은 연출과 함께 바로 시작한다 (연출이 끝날 때쯤이면 대개 끝나 있다)
    missed = null;
    const saving = a.sunriseSeen().then((saved) => {
      missed = null; // 저장이 끝나고 받은 값이 그 전에 들어온 것보다 새것이다
      return saved;
    });
    saving.catch(() => {}); // 실패는 연출이 끝난 뒤에 처리한다
    el.querySelector(".push-banner")?.remove();
    bottom.replaceChildren();
    top.classList.add("fade");
    // 1) 해가 떠오른다
    el.classList.add("rising");
    // 뒷모습 그림이 있으면 캐릭터가 돌아서서 해 쪽으로 걸어간다. 없으면 제자리에서 기뻐서 폴짝 뛴다
    let sunriseError: unknown;
    try {
      const comeBack = await walkToSun();
      if (!comeBack) {
        figure.classList.add("cheer");
        await wait(3000);
        figure.classList.remove("cheer");
      }
      await wait(300);
      // 2) 편지가 하나씩 반짝이며 열린다
      const lanterns = [...strings.querySelectorAll<HTMLElement>(".letter:not(.empty)")];
      for (const l of lanterns) {
        l.classList.add("lit", "pop");
        await wait(Math.max(90, 900 / lanterns.length));
      }
      await wait(500);
      // 해 속으로 들어갔던 캐릭터가 제자리로 돌아온다
      await comeBack?.();
      // 3) 내 소원이 모두의 소원으로 올라간다
      //    (캐릭터 위 팻말 그 자체가 날아간다. 복사본을 만들지 않는다)
      sign.classList.add("flying");
      const fly = sign.animate(
        [
          { transform: "translateY(0) scale(1)", opacity: 1 },
          { transform: "translateY(-60px) scale(1.08)", opacity: 1, offset: 0.3 },
          { transform: "translateY(-110vh) scale(0.5)", opacity: 0 },
        ],
        { duration: 2200, easing: "ease-in", fill: "forwards" },
      );
      await fly.finished;
      sign.hidden = true;
      fly.cancel();
      sign.classList.remove("flying");
    } catch (e) {
      // 움직임을 지원하지 않는 폰이어도 편지는 열려야 한다 → 그림만 제자리로 돌리고 계속한다
      console.error(e);
      stage.classList.remove("walking");
      figure.className = "figure";
      figure.replaceChildren(charImg(hill.character, 132));
    }
    let ok = true;
    try {
      hill = await saving;
    } catch (e) {
      ok = false;
      sunriseError = e;
    }
    if (!el.isConnected) return; // 연출 중에 다른 화면으로 갔다
    el.classList.remove("rising");
    top.classList.remove("fade");
    busy = false;
    // 연출하는 동안 온 편지를 반영한다
    if (missed) hill = missed;
    missed = null;
    if (!ok) {
      // 서버에 기록하지 못했으면 해돋이 전으로 되돌려 다시 누를 수 있게 한다
      sign.hidden = false;
      renderAll();
      toast(reason(sunriseError, "해돋이를 저장하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요"), 3500);
      return;
    }
    renderAll();
    toast("편지가 모두 열렸어요");
    // 4) 받은 응원이 옆에 하나씩 열린다
    void openMessages(true);
  }

  /**
   * 캐릭터가 뒤돌아서 해 쪽(언덕 마루)으로 걸어가 해 속으로 사라진다.
   * 뒷모습 그림 2장을 번갈아 보여 걷는 것처럼 하고, 멀어질수록 작아진다.
   * 돌아오는 함수를 돌려준다. 뒷모습 그림이 없으면 null
   */
  async function walkToSun(): Promise<(() => Promise<void>) | null> {
    const backs = backUrls(hill.character);
    const img = figure.querySelector("img");
    if (!backs || !img) return null;
    const front = img.src;
    await Promise.all(backs.map((u) => new Promise((r) => {
      const p = new Image();
      p.onload = p.onerror = r;
      p.src = u;
    })));
    stage.classList.add("walking");
    img.src = backs[0]; // 돌아서기
    await wait(400);
    const fr = figure.getBoundingClientRect();
    const sr = scene.getBoundingClientRect();
    // 해 바로 아래 언덕 마루(그림 높이의 약 53%)에 발이 닿게
    const dx = sr.left + sr.width * 0.5 - (fr.left + fr.width / 2);
    const dy = sr.top + sr.height * 0.53 - fr.bottom;
    let f = 0;
    const timer = setInterval(() => (img.src = backs[++f % 2]), 260);
    figure.classList.add("stepping");
    const walk = figure.animate(
      [{ transform: "translate(0, 0) scale(1)" }, { transform: `translate(${dx}px, ${dy}px) scale(0.3)` }],
      { duration: 3400, easing: "cubic-bezier(.3,0,.45,1)", fill: "forwards" },
    );
    await walk.finished;
    clearInterval(timer);
    figure.classList.remove("stepping");
    const fade = figure.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 700, fill: "forwards" });
    await fade.finished;
    return async () => {
      walk.cancel();
      fade.cancel();
      img.src = front;
      stage.classList.remove("walking");
      await figure.animate(
        [
          { opacity: 0, transform: "translateY(12px) scale(0.85)" },
          { opacity: 1, transform: "translateY(0) scale(1)" },
        ],
        { duration: 500, easing: "ease-out" },
      ).finished;
    };
  }

  async function addFake(): Promise<void> {
    if (!a.fakeCheer) return;
    const before = canSeeSunrise(hill);
    const was = letterCount(hill);
    hill = await a.fakeCheer();
    const last = visibleCheers(hill).slice(-1)[0];
    renderAll(last?.id);
    if (!before && canSeeSunrise(hill)) setTimeout(notifyGoal, 700);
    else celebrate(was);
  }

  /** 주인: 닉네임·소원 고치기 (모두의 소원에 올라간 것도 같이 바뀐다). 바뀐 것만 한 번에 저장한다 */
  function openHillEdit(): void {
    if (hill.sunriseSeenAt) return; // 편지를 받은 뒤에는 바꾸지 않는다 (새 소원 빌기로)
    let close = () => {};
    let saving = false;
    const submit = async () => {
      if (saving) return;
      const rn = checkNickname(nick.input.value);
      if (!rn.ok) return void (nick.error.textContent = rn.reason);
      const rw = checkWish(f.input.value);
      if (!rw.ok) return void (f.error.textContent = rw.reason);
      const patch: HillEdit = {};
      const name = nick.input.value.trim();
      const wish = f.input.value.trim();
      if (name !== hill.nickname) patch.nickname = name;
      if (wish !== hill.wish) patch.wish = wish;
      if (!patch.nickname && !patch.wish) return close(); // 바뀐 게 없으면 쓰지 않는다
      saving = true;
      saveBtn.disabled = true;
      saveBtn.textContent = "수정하는 중…";
      try {
        hill = await a.editHill(patch);
      } catch (e) {
        const why = reason(e, "수정하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요");
        if (!el2.isConnected) return toast(why, 3500); // 기다리다 창을 닫았어도 실패는 알려 준다
        f.error.textContent = why;
        saving = false;
        saveBtn.disabled = false;
        saveBtn.textContent = "수정하기";
        return;
      }
      close();
      renderAll();
      toast(patch.nickname && patch.wish ? "닉네임과 소원을 수정했어요" : patch.nickname ? "닉네임을 수정했어요" : "소원을 수정했어요");
    };
    const nick = inputField({ value: hill.nickname, max: NICKNAME_MAX, placeholder: "내 닉네임", enterKeyHint: "next", onEnter: () => f.input.focus() });
    const f = inputField({ value: hill.wish, max: WISH_MAX, placeholder: "예: 온 가족이 건강하기를", enterKeyHint: "done", onEnter: click(() => void submit()) });
    const saveBtn = h("button", { class: "btn", textContent: "수정하기", onclick: click(() => void submit()) });
    const el2 = h(
      "section",
      { class: "screen dim" },
      h(
        "div",
        { class: "panel light" },
        h("p", { class: "result-title", textContent: "닉네임과 소원 수정" }),
        h("p", { class: "sub", textContent: "닉네임과 소원은 모두에게 보여요" }),
        h("p", { class: "field-label", textContent: "닉네임" }),
        nick.wrap,
        nick.error,
        h("p", { class: "field-label", textContent: "소원" }),
        f.wrap,
        f.error,
        h(
          "div",
          { class: "actions" },
          h("button", { class: "btn secondary", textContent: "닫기", onclick: click(() => close()) }),
          saveBtn,
        ),
      ),
    );
    el2.addEventListener("overlay:dismiss", () => close());
    close = pushOverlay(el2);
    setTimeout(() => f.input.focus(), 50);
  }

  /** preset: 안내 카드에서 고른 응원 문구 (편지 칸에 미리 채워 두고, 고쳐 써도 된다) */
  function openCheerForm(preset = ""): void {
    if (opts.self) return; // 내 우체통에는 응원을 쓰지 않는다
    a.cheerOpened();
    let close = () => {};
    let sending = false;
    const submit = async () => {
      if (sending) return;
      const rn = checkNickname(nick.input.value);
      if (!rn.ok) return void (nick.error.textContent = rn.reason);
      const rm = checkCheer(msg.input.value);
      if (!rm.ok) return void (msg.error.textContent = rm.reason);
      sending = true;
      sendBtn.disabled = true;
      sendBtn.textContent = "보내는 중…";
      try {
        hill = await a.cheer(nick.input.value.trim(), msg.input.value.trim());
      } catch (e) {
        const why = reason(e, "편지를 보내지 못했어요. 잠시 후 다시 시도해 주세요");
        if (!el2.isConnected) return toast(why, 3500); // 기다리다 창을 닫았어도 실패는 알려 준다
        msg.error.textContent = why;
        sending = false;
        sendBtn.disabled = false;
        sendBtn.textContent = "편지 보내기";
        return;
      }
      close();
      const mine = hill.cheers.find((c) => c.fromKey === opts.myKey);
      renderAll(mine?.id);
      // 편지가 걸리는 모습을 잠깐 보여 준 뒤 완료 카드 (다음에 할 일까지 함께)
      setTimeout(() => el.isConnected && showCheered(nick.input.value.trim()), 1300);
    };
    const nick = inputField({ value: opts.myNickname, max: NICKNAME_MAX, placeholder: "내 닉네임", enterKeyHint: "next", onEnter: () => msg.input.focus() });
    const msg = inputField({ value: preset, max: CHEER_MAX, placeholder: "예: 너라면 꼭 이룰 거야!", enterKeyHint: "done", onEnter: click(() => void submit()), multiline: true });
    const sendBtn = h("button", { class: "btn", textContent: "편지 보내기", onclick: click(() => void submit()) });
    const face = h("span", { class: "char-still small" }, charImg(hill.character, 44));
    const el2 = h(
      "section",
      { class: "screen dim" },
      h(
        "div",
        { class: "panel light" },
        h("div", { class: "form-wish" }, face, h("span", { textContent: hill.wish })),
        h("p", { class: "result-title", textContent: `${hill.nickname}님에게 응원 편지 쓰기` }),
        h("p", { class: "sub", textContent: whenOpens(hill) }),
        nick.wrap,
        nick.error,
        msg.wrap,
        msg.error,
        h(
          "div",
          { class: "actions" },
          h("button", { class: "btn secondary", textContent: "닫기", onclick: click(() => close()) }),
          sendBtn,
        ),
      ),
    );
    el2.addEventListener("overlay:dismiss", () => close());
    close = pushOverlay(el2);
    setTimeout(() => {
      const f = opts.myNickname ? msg : nick;
      f.input.focus();
      // 고른 문구 뒤에서 바로 이어 쓸 수 있게 커서를 끝에 둔다
      if (preset && f === msg) msg.input.setSelectionRange(preset.length, preset.length);
    }, 50);
  }

  /** 친구가 처음 들어왔을 때: 할 일 하나(응원 한마디)를 바로 보여 주고, 문구를 고르면 편지 창이 채워진 채로 열린다 */
  function showIntro(): void {
    let close = () => {};
    let chosen = false;
    const pick = (kind: "quick" | "own", preset = "") => {
      chosen = true;
      a.introChoice(kind);
      close();
      openCheerForm(preset);
    };
    const skip = () => {
      if (!chosen) a.introChoice("skip");
      chosen = true;
      close();
    };
    const el2 = h(
      "section",
      { class: "screen dim" },
      h(
        "div",
        { class: "panel light intro-card" },
        h("span", { class: "char-still" }, charImg(hill.character, 88)),
        h("p", { class: "intro-ask", textContent: `${hill.nickname}님에게\n새해 응원 한마디 남겨 주세요` }),
        h("p", { class: `detail-wish ${wishSize(hill.wish)}`, textContent: `“${hill.wish}”` }),
        h("p", {
          class: "intro-secret",
          textContent: hill.sunriseSeenAt ? "편지는 바로 전해져요" : isNewYear() ? "우체통 주인이 해돋이를 보면 열려요" : "1월 1일 0시에 한꺼번에 열려요",
        }),
        h(
          "div",
          { class: "quick-cheers" },
          ...QUICK_CHEERS.map((t) => h("button", { class: "quick-cheer", type: "button", textContent: t, onclick: click(() => pick("quick", t)) })),
        ),
        h("button", { class: "link-btn", textContent: "직접 쓸게요", onclick: click(() => pick("own")) }),
      ),
    );
    el2.addEventListener("click", (e) => e.target === el2 && skip());
    el2.addEventListener("overlay:dismiss", () => skip());
    close = pushOverlay(el2);
  }

  /** 응원을 단 친구에게: 잘 전해졌다는 확인 + 다음에 할 일 (나도 소원 빌기 / 내 언덕 보러 가기) */
  function showCheered(nickname: string): void {
    let close = () => {};
    const delivered = !!hill.sunriseSeenAt;
    const next = opts.hasMine
      ? [
          h("p", { class: "sub", textContent: "내 우체통에도 편지가 모이고 있을지 몰라요" }),
          h(
            "div",
            { class: "actions col" },
            h("button", { class: "btn", textContent: "내 우체통 보러 가기", onclick: click(() => (close(), a.makeMine())) }),
            h("button", { class: "link-btn", textContent: "닫기", onclick: click(() => close()) }),
          ),
        ]
      : [
          h(
            "div",
            { class: "invite" },
            h(
              "div",
              { class: "invite-chars" },
              ...SELECTABLE.map((c) => h("span", { class: "char-still" }, charImg(c.id, 52))),
            ),
            h("p", { class: "invite-title", textContent: "나도 소원 빌어 볼까요?" }),
            h("p", { class: "sub", textContent: `내 우체통을 만들고 친구들에게 응원 편지를 받아 보세요. 편지는 ${opensText()}` }),
          ),
          h(
            "div",
            { class: "actions col" },
            h("button", { class: "btn", textContent: "나도 우체통 만들기", onclick: click(() => (close(), a.makeMine())) }),
            h("button", { class: "link-btn", textContent: "다음에 할게요", onclick: click(() => close()) }),
          ),
        ];
    const el2 = h(
      "section",
      { class: "screen dim" },
      h(
        "div",
        { class: "panel light intro-card" },
        h("img", { class: "done-lantern", src: "./assets/letters/pink.webp", alt: "" }),
        h("p", { class: "result-title", textContent: "응원 편지를 보냈어요" }),
        h("p", {
          class: "sub",
          textContent: delivered
            ? `${nickname}님의 응원이 ${hill.nickname}님에게 바로 전해졌어요`
            : `${nickname}님의 응원은 비밀로 간직했다가, ${isNewYear() ? "해돋이 때" : "1월 1일 0시에"} ${hill.nickname}님에게 열려요`,
        }),
        ...next,
      ),
    );
    el2.addEventListener("click", (e) => e.target === el2 && close());
    el2.addEventListener("overlay:dismiss", () => close());
    close = pushOverlay(el2);
  }

  // 친구가 처음 들어왔고 아직 응원을 안 달았으면 안내 카드부터 (내 우체통이면 띄우지 않는다)
  if (!owner && !opts.self && !hasCheered(hill, opts.myKey)) {
    const seenKey = `haemaji:intro:${hill.id}`;
    if (!sessionStorage.getItem(seenKey)) {
      sessionStorage.setItem(seenKey, "1");
      setTimeout(() => el.isConnected && showIntro(), 700);
    }
  }

  return {
    update(next) {
      if (busy) {
        missed = next;
        return;
      }
      const before = visibleCheers(hill).map((c) => c.id);
      const wasCount = letterCount(hill);
      const wasReady = canSeeSunrise(hill);
      // 모두의 소원 목록의 값으로 먼저 열었으면 편지 수를 아직 몰랐다 → 새로 모인 것처럼 축하하지 않는다
      const knewCount = hill.cheerTotal !== undefined || next.cheerTotal === undefined;
      hill = next;
      const added = visibleCheers(hill).find((c) => !before.includes(c.id));
      renderAll(added?.id);
      refreshInbox();
      if (owner && !wasReady && canSeeSunrise(hill)) setTimeout(notifyGoal, 700);
      else if (owner && knewCount) celebrate(wasCount);
    },
  };
}

/** 편지지 네 줄 칸을 넘치면 글자를 한 단계씩 줄인다 (화면에 붙인 뒤에 불러야 잴 수 있다) */
function fitPaperText(el: HTMLElement): void {
  const steps = ["fit1", "fit2", "fit3", "fit4", "fit5"];
  for (const step of steps) {
    if (el.scrollHeight <= el.clientHeight + 1) return;
    el.classList.remove(...steps);
    el.classList.add(step);
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** 2027.01.01 00:00 (한국 시간) */
function formatDate(t: number): string {
  const d = new Date(t + 9 * 3_600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}.${p(d.getUTCMonth() + 1)}.${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

const CONFETTI_COLORS = ["#ffd66b", "#f4a3b4", "#8fb6e6", "#a8dbb4", "#c3a6e6", "#ffffff"];

/** 위에서 꽃가루 조각이 천천히 흩날려 내려온다 (몇 초 뒤 저절로 사라진다) */
function confetti(host: HTMLElement): void {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const layer = h("div", { class: "confetti", ariaHidden: "true" });
  for (let i = 0; i < 46; i++) {
    const p = h("i");
    p.style.left = `${Math.random() * 100}%`;
    p.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
    p.style.setProperty("--drift", `${(Math.random() - 0.5) * 120}px`);
    p.style.setProperty("--spin", `${(Math.random() < 0.5 ? -1 : 1) * (360 + Math.random() * 540)}deg`);
    p.style.animationDuration = `${3.2 + Math.random() * 2.6}s`;
    p.style.animationDelay = `${Math.random() * 1.6}s`;
    if (i % 3 === 0) p.style.borderRadius = "50%";
    layer.append(p);
  }
  host.append(layer);
  setTimeout(() => layer.remove(), 8000);
}

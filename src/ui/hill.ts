import { getCharacter } from "../data/characters";
import { checkCheer, checkNickname, CHEER_MAX, NICKNAME_MAX } from "../services/filter";
import {
  canSeeSunrise,
  goalReached,
  hasCheered,
  isOpened,
  progress,
  visibleCheers,
  type Cheer,
  type Hill,
} from "../services/hills";
import { isPopular } from "../services/sameWish";
import { charSprite, h, toast } from "./dom";
import { click, confirmDialog, inputField, mountBase, pushOverlay } from "./screens";

/**
 * 내 해돋이 언덕 (주인) / 친구 언덕 (링크로 들어온 사람) 화면.
 * 하늘은 응원 진행률만큼 밤 → 동틀 녘으로 옮겨 가고, 응원 등불은 캐릭터보다 높은 줄에 걸린다.
 */

export interface HillViewActions {
  share(): void;
  toSky(): void;
  newWish(): void;
  makeMine(): void;
  /** 친구가 응원을 단다. 성공하면 바뀐 언덕을 돌려준다 */
  cheer(nickname: string, message: string): Promise<Hill>;
  /** 친구가 자기 응원을 취소한다 */
  uncheer(): Promise<Hill>;
  sunriseSeen(): Promise<Hill>;
  hideCheer(c: Cheer): Promise<Hill>;
  /** 이 소원의 "같은 소원" 개수 */
  sameCount(): number;
  /** 개발용: 가짜 친구 응원 추가 */
  fakeCheer?(): Promise<Hill>;
}

export interface HillView {
  /** 다른 탭에서 응원이 들어오는 등 데이터가 바뀌었을 때 */
  update(hill: Hill): void;
}

/** 해돋이 전 하늘은 여기까지만 밝아진다 (해는 아직 안 보임) */
const PRE_SUNRISE_MAX = 0.72;
/** 파노라마(2172×724) 크기와 눈 덮인 바닥 표면 높이 비율 */
const PANO_W = 2172;
const PANO_H = 724;
const GROUND_LINE = 618 / PANO_H;

function skyPos(hill: Hill): number {
  return hill.sunriseSeenAt ? 1 : progress(hill) * PRE_SUNRISE_MAX;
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
    actions: HillViewActions;
  },
): HillView {
  let hill = initial;
  const owner = opts.mode === "owner";
  const a = opts.actions;
  let busy = false; // 해돋이 연출 중

  // 하늘 그림(파노라마)의 눈 덮인 돌담 바닥 위에 캐릭터를 세운다
  const night = h("div", { class: "hill-night" });
  const sunGlow = h("div", { class: "sun-glow" });
  const pano = h("div", { class: "pano" });
  const sky = h("div", { class: "hill-sky" }, pano, sunGlow, night);
  let pan = skyPos(hill);
  /** 파노라마 위치 0(밤) ~ 1(해돋이). 그림 크기에 맞춰 px로 옮긴다 */
  function setPan(p: number): void {
    pan = p;
    const H = sky.clientHeight;
    const W = el.clientWidth;
    if (!H || !W) return;
    const imgW = (H * PANO_W) / PANO_H;
    pano.style.width = `${imgW}px`;
    pano.style.transform = `translateX(${-p * (imgW - W)}px)`;
  }
  const strings = h("div", { class: "strings" });
  const sign = h("div", { class: "wish-sign" });
  // 언덕 위 캐릭터 크기 (폰에서 너무 커 보이지 않게 120 → 100)
  const figure = h("div", { class: "figure" }, charSprite(hill.character, 100));
  const nameTag = h("div", { class: "name-tag" });
  const stage = h("div", { class: "hill-stage" }, sign, figure, nameTag);

  const count = h("b");
  const bar = h("i");
  const subline = h("span", { class: "subline" });
  const wishLine = h("span", { class: "subline wish-line" });
  const top = h(
    "div",
    { class: "hill-top" },
    h(
      "div",
      { class: "hill-title" },
      h("span", { class: "owner-name" }),
    ),
    h("div", { class: "progress" }, h("div", { class: "bar" }, bar), h("div", { class: "count" }, "응원 ", count)),
    subline,
    wishLine,
  );
  const bottom = h("div", { class: "hill-bottom" });

  const el = h("section", { class: "screen hill" }, sky, strings, stage, top, bottom);
  mountBase(el);

  /* ---------- 그리기 ---------- */
  function renderTexts(): void {
    const n = visibleCheers(hill).length;
    const ch = getCharacter(hill.character);
    (top.querySelector(".owner-name") as HTMLElement).textContent = owner ? "내 해돋이 언덕" : `${hill.nickname}님의 해돋이 언덕`;
    count.textContent = hill.sunriseSeenAt ? `${n}개` : `${Math.min(n, hill.goal)} / ${hill.goal}`;
    bar.style.width = `${progress(hill) * 100}%`;
    if (hill.sunriseSeenAt) subline.textContent = owner ? "해가 떴어요! 새로 오는 응원은 바로 열려요" : "해가 뜬 언덕이에요. 응원은 바로 전해져요";
    else if (goalReached(hill)) subline.textContent = owner ? "응원이 다 모였어요! 해돋이를 보러 가요" : "응원이 다 모였어요! 곧 해가 떠요";
    else subline.textContent = `${hill.goal - n}개 더 모이면 해가 떠요`;
    sign.replaceChildren(h("span", { class: "sign-text", textContent: hill.wish }));
    // 해돋이를 본 뒤에는 소원이 하늘로 올라가서 캐릭터 위에는 없다 (위쪽에 글로 남긴다)
    sign.hidden = !!hill.sunriseSeenAt;
    wishLine.hidden = !hill.sunriseSeenAt;
    const same = a.sameCount();
    wishLine.textContent = isPopular(same)
      ? `“${hill.wish}” · 모두의 소원에서 빛나고 있어요 ♥ ${same}`
      : `“${hill.wish}” · 모두의 소원에 올라갔어요`;
    nameTag.textContent = hill.nickname;
    figure.title = `${ch.name} · ${ch.meaning}`;
    if (!busy) setPan(skyPos(hill));
    night.style.opacity = String(hill.sunriseSeenAt ? 0 : 0.55 * (1 - progress(hill)));
    el.classList.toggle("risen", !!hill.sunriseSeenAt);
  }

  function slotCount(): number {
    return Math.max(hill.goal, visibleCheers(hill).length);
  }

  /** 등불 줄 배치: 5개까지 한 줄, 그 이상은 두세 줄 */
  function renderLanterns(animateNewId?: string): void {
    const cheers = visibleCheers(hill);
    const total = slotCount();
    const rows = total <= 5 ? 1 : total <= 20 ? 2 : 3;
    const perRow = Math.ceil(total / rows);
    const w = el.clientWidth || 390;
    const hgt = el.clientHeight || 760;
    const spacing = w / (perRow + 1);
    const topY = hgt * 0.15;
    const maxGap = hgt * (rows === 3 ? 0.13 : 0.17);
    // 등불 너비: 칸 간격과 줄 간격(아래 줄과 겹치지 않게) 중 작은 쪽에 맞춘다
    const lw = Math.min(44, spacing * 0.72, rows > 1 ? (maxGap - 28) * (188 / 588) : 44);
    const lh = lw * (588 / 188);
    const rowGap = Math.min(lh + 28, maxGap);
    strings.replaceChildren();
    const svgNs = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNs, "svg");
    svg.setAttribute("class", "ropes");
    svg.setAttribute("viewBox", `0 0 ${w} ${hgt}`);
    strings.append(svg);
    const sag = 26;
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
        if (!c) {
          const hook = h("span", { class: "hook" });
          hook.style.left = `${x}px`;
          hook.style.top = `${y}px`;
          strings.append(hook);
          continue;
        }
        const lan = h("button", { class: "lantern", type: "button" });
        lan.style.left = `${x}px`;
        lan.style.top = `${y - lh * 0.04}px`;
        lan.style.width = `${lw}px`;
        lan.style.height = `${lh}px`;
        lan.style.animationDelay = `${-((idx * 0.37) % 3)}s`;
        lan.dataset.id = c.id;
        lan.classList.toggle("lit", owner ? isOpened(hill) : !!hill.sunriseSeenAt);
        lan.setAttribute("aria-label", `${c.nickname}님의 응원 등불`);
        lan.onclick = () => onLanternTap(c);
        if (c.id === animateNewId) lan.classList.add("arrive");
        strings.append(lan);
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
        row.append(btn("응원 더 받기", a.share, "link-btn"));
      } else if (hill.sunriseSeenAt) {
        bottom.append(ctaRow(btn(`받은 응원 보기 (${visibleCheers(hill).length})`, () => openMessages(false))));
        row.append(btn("응원 더 받기", a.share, "link-btn"), h("span", { class: "dot", ariaHidden: "true", textContent: "·" }), btn("새 소원 빌기", a.newWish, "link-btn"));
      } else {
        bottom.append(ctaRow(btn("내 소원 응원 받기", a.share)));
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
      const mineLabel = opts.hasMine ? "내 언덕 보러 가기" : "나도 소원 빌기";
      if (done) {
        // 응원을 단 뒤: 상태는 한 줄로, 큰 버튼은 다음에 할 일 (내 언덕으로)
        bottom.append(
          h(
            "div",
            { class: "cheer-status" },
            h("span", { textContent: "✓ 응원 등불을 달았어요" }),
            mineHidden ? null : h("button", { class: "link-btn", textContent: "응원 취소", onclick: click(() => void cancelCheer()) }),
          ),
          wrap(btn(mineLabel, a.makeMine)),
        );
      } else {
        bottom.append(
          wrap(btn("응원 메시지 남기기", openCheerForm)),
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
      toast((e as Error).message || "응원을 취소하지 못했어요. 잠시 후 다시 시도해 주세요");
    }
  }

  function renderAll(newId?: string): void {
    renderTexts();
    renderLanterns(newId);
    if (!busy) renderButtons();
    placeStage();
  }

  /** 캐릭터가 아래 버튼에 가리지 않게 버튼 묶음 바로 위에 세운다 */
  function placeStage(): void {
    const H = el.clientHeight;
    if (!H || !bottom.offsetHeight) return;
    // 발 높이 = 아래 버튼 위쪽에서 닉네임표 자리만큼 위
    const feetY = H - bottom.offsetHeight - 34;
    stage.style.bottom = `${H - feetY}px`;
    // 파노라마의 눈 표면은 그림 높이의 85% 지점 → 그 선이 발 높이에 오도록 그림 높이를 맞춘다
    sky.style.height = `${feetY / GROUND_LINE}px`;
    setPan(pan);
  }

  renderAll();
  // 레이아웃이 잡힌 뒤 크기에 맞춰 한 번 더
  requestAnimationFrame(() => (renderLanterns(), placeStage()));
  const onResize = () => (renderLanterns(), placeStage());
  window.addEventListener("resize", onResize);
  new MutationObserver((_, obs) => {
    if (!el.isConnected) {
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
      h("b", { textContent: "해맞이 소원" }),
      h("span", { textContent: `응원 ${hill.goal}개가 모였어요! 해돋이를 보러 가 볼까요?` }),
    );
    banner.onclick = () => {
      banner.remove();
      if (canSeeSunrise(hill)) void playSunrise();
    };
    el.append(banner);
    setTimeout(() => banner.remove(), 5000);
  }

  function onLanternTap(c: Cheer): void {
    if (!owner) {
      toast(c.fromKey === opts.myKey ? "내가 단 응원 등불이에요" : `${c.nickname}님이 단 응원 등불이에요`);
      return;
    }
    if (!isOpened(hill)) {
      toast(`${c.nickname}님의 응원이에요. 해가 뜨면 열어 볼 수 있어요`);
      return;
    }
    showCheerDetail(c);
  }

  function showCheerDetail(c: Cheer): void {
    let close = () => {};
    const el2 = h(
      "section",
      { class: "screen dim" },
      h(
        "div",
        { class: "panel cheer-card" },
        h("img", { class: "cheer-lantern", src: "./assets/cheer_lantern.webp", alt: "" }),
        h("p", { class: "cheer-from", textContent: `${c.nickname}님의 응원` }),
        h("p", { class: "cheer-msg", textContent: c.message }),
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
  }

  /** 받은 응원 목록 (오른쪽에서 열리는 패널). stagger면 하나씩 나타난다 */
  function openMessages(stagger: boolean): void {
    let close = () => {};
    const list = h("ul", { class: "msg-list" });
    visibleCheers(hill).forEach((c, i) => {
      const li = h(
        "li",
        {},
        h("b", { textContent: c.nickname }),
        h("span", { textContent: c.message }),
      );
      li.onclick = () => showCheerDetail(c);
      if (stagger) li.style.animationDelay = `${0.3 + i * 0.35}s`;
      list.append(li);
    });
    const panel = h(
      "aside",
      { class: "msg-panel" },
      h(
        "div",
        { class: "msg-head" },
        h("b", { textContent: `받은 응원 ${visibleCheers(hill).length}개` }),
        h("button", { class: "icon-btn", type: "button", textContent: "✕", ariaLabel: "닫기", onclick: click(() => close()) }),
      ),
      list,
    );
    const el2 = h("section", { class: "screen side" }, panel);
    el2.addEventListener("click", (e) => e.target === el2 && close());
    el2.addEventListener("overlay:dismiss", () => close());
    close = pushOverlay(el2);
  }

  async function playSunrise(): Promise<void> {
    if (busy || !canSeeSunrise(hill)) return;
    busy = true;
    // 서버 기록은 연출과 함께 바로 시작한다 (연출이 끝날 때쯤이면 대개 끝나 있다)
    const saving = a.sunriseSeen();
    saving.catch(() => {}); // 실패는 연출이 끝난 뒤에 처리한다
    el.querySelector(".push-banner")?.remove();
    bottom.replaceChildren();
    top.classList.add("fade");
    // 1) 해가 떠오른다
    el.classList.add("rising");
    // 캐릭터가 해돋이 쪽으로 걸어간다 (배경이 흘러감)
    pano.style.transition = "transform 3.6s cubic-bezier(.45,0,.3,1)";
    night.style.transition = "opacity 3s ease";
    figure.classList.add("walking");
    setPan(1);
    night.style.opacity = "0";
    await wait(3600);
    figure.classList.remove("walking");
    await wait(300);
    // 2) 등불에 하나씩 불이 켜진다
    const lanterns = [...strings.querySelectorAll<HTMLElement>(".lantern")];
    for (const l of lanterns) {
      l.classList.add("lit", "pop");
      await wait(Math.max(90, 900 / lanterns.length));
    }
    await wait(500);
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
    let ok = true;
    try {
      hill = await saving;
    } catch {
      ok = false;
    }
    pano.style.transition = "";
    night.style.transition = "";
    el.classList.remove("rising");
    top.classList.remove("fade");
    busy = false;
    if (!ok) {
      // 서버에 기록하지 못했으면 해돋이 전으로 되돌려 다시 누를 수 있게 한다
      sign.hidden = false;
      renderAll();
      toast("해돋이를 저장하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요", 3500);
      return;
    }
    renderAll();
    toast("내 소원이 모두의 소원에 올라갔어요");
    // 4) 받은 응원이 옆에 하나씩 열린다
    openMessages(true);
  }

  async function addFake(): Promise<void> {
    if (!a.fakeCheer) return;
    const before = canSeeSunrise(hill);
    hill = await a.fakeCheer();
    const last = visibleCheers(hill).at(-1);
    renderAll(last?.id);
    if (!before && canSeeSunrise(hill)) setTimeout(notifyGoal, 700);
  }

  function openCheerForm(): void {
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
      sendBtn.textContent = "다는 중…";
      try {
        hill = await a.cheer(nick.input.value.trim(), msg.input.value.trim());
      } catch (e) {
        msg.error.textContent = (e as Error).message || "응원을 달지 못했어요. 잠시 후 다시 시도해 주세요";
        sending = false;
        sendBtn.disabled = false;
        sendBtn.textContent = "등불 달기";
        return;
      }
      close();
      const mine = hill.cheers.find((c) => c.fromKey === opts.myKey);
      renderAll(mine?.id);
      // 등불이 걸리는 모습을 잠깐 보여 준 뒤 완료 카드 (다음에 할 일까지 함께)
      setTimeout(() => showCheered(nick.input.value.trim()), 1300);
    };
    const nick = inputField({ value: opts.myNickname, max: NICKNAME_MAX, placeholder: "내 닉네임", enterKeyHint: "next", onEnter: () => msg.input.focus() });
    const msg = inputField({ value: "", max: CHEER_MAX, placeholder: "예: 너라면 꼭 이룰 거야!", enterKeyHint: "done", onEnter: click(() => void submit()) });
    const sendBtn = h("button", { class: "btn", textContent: "등불 달기", onclick: click(() => void submit()) });
    const face = h("span", { class: "char-still small" }, charSprite(hill.character, 44));
    const el2 = h(
      "section",
      { class: "screen dim" },
      h(
        "div",
        { class: "panel" },
        h("div", { class: "form-wish" }, face, h("span", { textContent: hill.wish })),
        h("p", { class: "result-title", textContent: `${hill.nickname}님에게 응원 남기기` }),
        h("p", { class: "sub", textContent: hill.sunriseSeenAt ? "응원은 등불에 담겨 바로 전해져요" : "응원은 등불에 담겨, 해가 뜨면 열려요" }),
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
    setTimeout(() => (opts.myNickname ? msg : nick).input.focus(), 50);
  }

  /** 친구가 처음 들어왔을 때: 이 언덕이 뭔지, 왜 응원하면 좋은지 */
  function showIntro(): void {
    let close = () => {};
    const left = Math.max(0, hill.goal - visibleCheers(hill).length);
    const how = hill.sunriseSeenAt
      ? "이미 해가 뜬 언덕이에요. 응원을 달면 바로 전해져요"
      : left > 0
        ? `응원 등불 ${hill.goal}개가 모이면 해가 떠요. 지금 ${left}개 남았어요`
        : "응원이 다 모였어요! 응원을 더 달아도 좋아요";
    const ch = getCharacter(hill.character);
    const el2 = h(
      "section",
      { class: "screen dim" },
      h(
        "div",
        { class: "panel intro-card" },
        h("span", { class: "char-still" }, charSprite(hill.character, 72)),
        h("p", { class: "intro-who", textContent: `${hill.nickname}님이 새해 소원을 빌었어요` }),
        h("p", { class: "detail-wish", textContent: `“${hill.wish}”` }),
        h("p", { class: "notice", textContent: `${ch.name} · ${ch.meaning}` }),
        h("p", { class: "sub", textContent: how }),
        h("p", { class: "intro-secret", textContent: "응원 메시지는 해가 뜰 때까지 비밀로 간직돼요" }),
        h(
          "div",
          { class: "actions col" },
          h("button", { class: "btn", textContent: "응원 등불 달아 주기", onclick: click(() => (close(), openCheerForm())) }),
          h("button", { class: "link-btn", textContent: "먼저 둘러볼게요", onclick: click(() => close()) }),
        ),
      ),
    );
    el2.addEventListener("click", (e) => e.target === el2 && close());
    el2.addEventListener("overlay:dismiss", () => close());
    close = pushOverlay(el2);
  }

  /** 응원을 단 친구에게: 잘 전해졌다는 확인 + 다음에 할 일 (나도 소원 빌기 / 내 언덕 보러 가기) */
  function showCheered(nickname: string): void {
    let close = () => {};
    const delivered = !!hill.sunriseSeenAt;
    const next = opts.hasMine
      ? [
          h("p", { class: "sub", textContent: "내 언덕에도 응원이 모이고 있을지 몰라요" }),
          h(
            "div",
            { class: "actions col" },
            h("button", { class: "btn", textContent: "내 언덕 보러 가기", onclick: click(() => (close(), a.makeMine())) }),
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
              ...(["yangyang", "beom", "bokbok", "dal"] as const).map((id) => h("span", { class: "char-still" }, charSprite(id, 44))),
            ),
            h("p", { class: "invite-title", textContent: "나도 소원 빌어 볼까요?" }),
            h("p", { class: "sub", textContent: "내 언덕을 만들고 친구들에게 응원을 받아 보세요. 응원이 모이면 내 언덕에도 해가 떠요" }),
          ),
          h(
            "div",
            { class: "actions col" },
            h("button", { class: "btn", textContent: "나도 언덕 만들기", onclick: click(() => (close(), a.makeMine())) }),
            h("button", { class: "link-btn", textContent: "다음에 할게요", onclick: click(() => close()) }),
          ),
        ];
    const el2 = h(
      "section",
      { class: "screen dim" },
      h(
        "div",
        { class: "panel intro-card" },
        h("img", { class: "done-lantern", src: "./assets/cheer_lantern.webp", alt: "" }),
        h("p", { class: "result-title", textContent: "응원 등불을 달았어요" }),
        h("p", {
          class: "sub",
          textContent: delivered
            ? `${nickname}님의 응원이 ${hill.nickname}님에게 바로 전해졌어요`
            : `${nickname}님의 응원은 비밀로 간직했다가, 해가 뜨면 ${hill.nickname}님에게 열려요`,
        }),
        ...next,
      ),
    );
    el2.addEventListener("click", (e) => e.target === el2 && close());
    el2.addEventListener("overlay:dismiss", () => close());
    close = pushOverlay(el2);
  }

  // 친구가 처음 들어왔고 아직 응원을 안 달았으면 안내 카드부터
  if (!owner && !hasCheered(hill, opts.myKey)) {
    const seenKey = `haemaji:intro:${hill.id}`;
    if (!sessionStorage.getItem(seenKey)) {
      sessionStorage.setItem(seenKey, "1");
      setTimeout(() => el.isConnected && showIntro(), 700);
    }
  }

  return {
    update(next) {
      if (busy) return;
      const before = visibleCheers(hill).map((c) => c.id);
      const wasReady = canSeeSunrise(hill);
      hill = next;
      const added = visibleCheers(hill).find((c) => !before.includes(c.id));
      renderAll(added?.id);
      if (owner && !wasReady && canSeeSunrise(hill)) setTimeout(notifyGoal, 700);
    },
  };
}

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

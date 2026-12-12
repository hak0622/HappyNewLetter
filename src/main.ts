import "./style.css";
import { bridge } from "./bridge";
import { isCharacterId, type CharacterId } from "./data/characters";
import type { GameApi } from "./game/createGame";
import { platform, shouldShowSafeAreaDebug, type Insets } from "./platform";
import { loadPrefs, prefs, updatePrefs } from "./services/prefs";
import { sound } from "./services/sound";
import { WishService } from "./services/wishes";
import type { Wish } from "./services/wishQueue";
import { bindControls, resetInput } from "./ui/controls";
import { $, h, toast, wishCard } from "./ui/dom";
import { Lane } from "./ui/lane";
import {
  clearBase,
  closeTopOverlay,
  confirmDialog,
  hasOverlay,
  showCharacterSelect,
  showLoading,
  showNickname,
  showPause,
  showResult,
  showWishDetail,
  showWishInput,
} from "./ui/screens";

type Stage = "nickname" | "character" | "wish" | "loading" | "run" | "arrived" | "result";

let stage: Stage = "nickname";
let nickname = "";
let character: CharacterId | null = null;
let pendingWish = "";
let game: GameApi | null = null;

/* ---------- Safe Area: CSS 변수로 내려보낸다 ---------- */
function applyInsets(i: Insets): void {
  const s = document.documentElement.style;
  s.setProperty("--sa-t", `${i.top}px`);
  s.setProperty("--sa-r", `${i.right}px`);
  s.setProperty("--sa-b", `${i.bottom}px`);
  s.setProperty("--sa-l", `${i.left}px`);
}
applyInsets(platform.getSafeArea());
platform.subscribeSafeArea(applyInsets);
if (shouldShowSafeAreaDebug()) {
  const dbg = $("#safe-debug");
  dbg.hidden = false;
  dbg.append(h("div", { class: "inset" }), h("div", { class: "xbtn", textContent: "X" }));
}

/* ---------- 게임(Phaser)은 첫 화면을 띄운 뒤 뒤에서 불러온다 ---------- */
const gameReady: Promise<GameApi> = import("./game/createGame").then(async (m) => {
  game = await m.createGame($("#game"));
  return game;
});

const wishes = new WishService();
const lane = new Lane($("#lane"), wishes.queue, onLaneTap);
bindControls($("#controls"));

function setPlaying(on: boolean): void {
  $("#hud").hidden = !on;
  $("#controls").hidden = !on;
  if (!on) resetInput();
}

/* ---------- 화면 흐름 ---------- */
function goNickname(): void {
  stage = "nickname";
  showNickname(nickname, async (name) => {
    nickname = name;
    await updatePrefs({ nickname: name });
    goCharacter();
  });
}

function goCharacter(): void {
  stage = "character";
  showCharacterSelect(
    character,
    async (id) => {
      character = id;
      await updatePrefs({ character: id });
      goWish();
    },
    goNickname,
  );
}

function goWish(): void {
  stage = "wish";
  showWishInput({
    initial: "",
    onStart: (wish) => void startRun(wish),
    onBack: goCharacter,
  });
}

async function startRun(wish: string): Promise<void> {
  if (!character) return goCharacter();
  if (stage === "loading" || stage === "run") return; // 출발 버튼 두 번 누름 방지
  pendingWish = wish;
  stage = "loading";
  const hideLoading = game ? () => {} : showLoading();
  const g = await gameReady;
  hideLoading();
  clearBase();
  stage = "run";
  const ready = new Promise<void>((r) => {
    const off = bridge.on("ready", () => (off(), r()));
  });
  g.start(character);
  await ready;
  resetInput();
  setPlaying(true);
  lane.start();
  lane.resume();
  sound.unlock();
  sound.startBgm();
}

bridge.on("progress", ({ remaining }) => {
  $("#distance").innerHTML = remaining > 0 ? `해돋이까지 <b>${remaining}m</b>` : "해돋이 도착!";
});

bridge.on("arrived", async ({ x, y }) => {
  if (stage !== "run" || !character) return;
  stage = "arrived";
  setPlaying(false);
  const { wish: mine } = await wishes.addMine(nickname, pendingWish, character);
  await updatePrefs({ arrivals: prefs().arrivals + 1 });
  await riseToLane(mine, x, y);
  setTimeout(() => {
    if (stage !== "arrived") return;
    stage = "result";
    showResult(
      () => goWish(),
      () => void requestExit(),
    );
  }, 900);
});

/**
 * 내 소원 카드가 캐릭터가 사라진 자리에서 하늘로 올라가 소원 레인에 합류한다.
 * 레인에 빈자리를 먼저 예약하고, 앞 카드가 지나가 자리가 나는 순간에 도착하도록 속도를 맞춘 뒤
 * 레인 카드로 자연스럽게 바뀐다 (다른 카드와 겹치지 않게). 일시정지 등으로 늦어지면 잠깐 떠서 기다린다.
 */
async function riseToLane(w: Wish, x: number, y: number): Promise<void> {
  sound.play("rise");
  const el = wishCard(w);
  el.classList.add("rising-card");
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  document.body.append(el);
  const width = el.offsetWidth;
  const slot = lane.reserveSlot(width);
  const dx = slot.x - x;
  const dy = slot.y - y;
  await el.animate(
    [
      { transform: "translate(-50%, -50%) scale(0.4)", opacity: 0 },
      { transform: "translate(-50%, -80%) scale(1.25)", opacity: 1, offset: 0.25 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(1)`, opacity: 1 },
    ],
    // 앞 카드가 지나가 자리가 나는 순간에 맞춰 도착하도록 올라가는 시간을 늘린다 (최대 7초)
    { duration: Math.min(7000, Math.max(2200, slot.waitMs + 700)), easing: "cubic-bezier(.45,0,.25,1)", fill: "forwards" },
  ).finished;
  // 자리가 아직 안 났으면 그 자리에서 둥실 떠 있으며 기다린다
  const hover = el.animate(
    [
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))` },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy - 4}px))` },
    ],
    { duration: 600, direction: "alternate", iterations: Infinity, easing: "ease-in-out" },
  );
  await lane.placeReserved(slot.row, w, width);
  hover.cancel();
  el.remove();
}

/* ---------- 일시정지, 뒤로가기, 종료 ---------- */
function pauseGame(): void {
  if (stage !== "run" || !game || game.isPaused()) return;
  game.pause();
  lane.pause();
  resetInput();
  showPause({
    onResume: () => {
      game?.resume();
      lane.resume();
    },
    onHome: () => {
      game?.stop();
      lane.resume();
      setPlaying(false);
      goNickname();
    },
    onExit: () => void requestExit(),
  });
}

async function requestExit(): Promise<void> {
  const ok = await confirmDialog({ title: "소원길을 나갈까요?", ok: "나가기", cancel: "더 있을래요" });
  if (ok) await platform.close();
}

function onBack(): void {
  if (hasOverlay()) {
    closeTopOverlay();
    return;
  }
  switch (stage) {
    case "run":
      pauseGame();
      break;
    case "character":
      goNickname();
      break;
    case "wish":
      goCharacter();
      break;
    case "arrived":
    case "loading":
      break;
    default:
      void requestExit();
  }
}

$("#btn-pause").addEventListener("click", () => {
  sound.play("click");
  pauseGame();
});
platform.onBack(onBack);
// 백그라운드로 가면 게임을 멈춘다 (심사 체크리스트)
document.addEventListener("visibilitychange", () => {
  if (document.hidden) pauseGame();
});
window.addEventListener("platform:close-unsupported", () => toast("브라우저에서는 창을 닫으면 돼요"));
window.addEventListener("sound:toggle", () => {
  const on = !sound.isEnabled();
  sound.setEnabled(on);
  void updatePrefs({ soundOn: on });
});
window.addEventListener("pointerdown", () => sound.unlock(), { capture: true });

/* ---------- 소원 레인 카드 탭 → 상세·신고 ---------- */
function onLaneTap(w: Wish): void {
  const wasRunning = stage === "run" && game && !game.isPaused();
  if (wasRunning) game!.pause();
  lane.pause();
  resetInput();
  showWishDetail(
    w,
    () => {
      void wishes.report(w.id);
      lane.remove(w.id);
      toast("신고했어요. 이 소원은 더 이상 보이지 않아요");
    },
    () => {
      lane.resume();
      if (wasRunning) game?.resume();
    },
  );
}

/* ---------- 시작 ---------- */
void (async () => {
  await loadPrefs();
  nickname = prefs().nickname;
  character = isCharacterId(prefs().character) ? prefs().character : null;
  sound.setEnabled(prefs().soundOn);
  void platform.setLandscape();
  void platform.getUserKey();
  goNickname();
  // 개발용: ?skip 이면 입력 화면을 건너뛰고 바로 달린다
  if (new URLSearchParams(location.search).has("skip")) {
    nickname ||= "테스트";
    character ||= "yangyang";
    void startRun("개발 중 테스트 소원");
  }
})();

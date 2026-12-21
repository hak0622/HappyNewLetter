import "./style.css";
import { isCharacterId, type CharacterId } from "./data/characters";
import { launchParams, platform, shouldShowSafeAreaDebug, type Insets } from "./platform";
import { hasSecret, ownedHillIds } from "./services/ownerKeys";
import { NEW_YEAR, hasCheered, hasGoal, shareText, type Hill } from "./services/hills";
import { hills, initStore, usingFirebase } from "./services/store";
import { loadPrefs, prefs, updatePrefs } from "./services/prefs";
import { $, h, toast } from "./ui/dom";
import { showHill, type HillView } from "./ui/hill";
import {
  closeTopOverlay,
  confirmDialog,
  hasOverlay,
  setBootText,
  isLoading,
  withLoading,
  showCharacterSelect,
  showNickname,
  showNotFound,
  showWelcome,
  showWishInput,
} from "./ui/screens";
import { buildSkyItems } from "./services/skyItems";
import { showSky } from "./ui/sky";
import { randomId } from "./services/id";
import { createJourney, type StepEvent } from "./services/journey";

declare const __DEBUG_BUILD__: boolean;
declare const __AIT_RELAY_KEYS__: ReadonlyArray<{ publicKey: string; notAfter: number }>;

// 폰 원격 디버거: AIT_DEBUG_BUILD=1 디버그 빌드에만 들어간다 (QR 테스트에서만 연결된다)
if (__DEBUG_BUILD__) {
  void import("@apps-in-toss/debugger-client").then((m) => m.startDebugConsole({ relayPublicKeys: __AIT_RELAY_KEYS__ }));
}

type Stage = "boot" | "welcome" | "character" | "nickname" | "wish" | "hill" | "friend" | "sky" | "notfound";

const params = launchParams;
/** 개발용 기능(가짜 응원 등). 출시 빌드에서는 늘 꺼져 있다 */
const DEV = import.meta.env.DEV;

/** boot: 아직 첫 화면이 안 떴다. 이때 뒤로가기는 나가기만 된다 (로그인 전에 우체통 만들기로 가면 이 폰에만 저장돼 사라진다) */
let stage: Stage = "boot";
let myKey = "";
/** 이 기기에 기록된 내 언덕 id (내 우체통 번호 + 비밀 열쇠가 있는 언덕). 로그인 정보가 바뀌어도 내 소원을 알아본다 */
let myIds = new Set<string>();

async function refreshMyIds(): Promise<void> {
  const ids = await ownedHillIds().catch(() => [] as string[]);
  const mineId = prefs().myHillId;
  myIds = new Set(mineId ? [...ids, mineId] : ids);
}
let nickname = "";
let character: CharacterId | null = null;
let draftWish = "";
/** 내 언덕에서 "새 소원 빌기"로 들어온 중인지 (캐릭터 화면에서 뒤로가기하면 언덕으로 돌아간다) */
let renewing = false;
/** 지금 보고 있는 언덕 (내 것 또는 친구 것) */
let current: Hill | null = null;
let view: HillView | null = null;
/** 지금 보는 언덕의 변경 알림 끄기 */
let stopWatch: () => void = () => {};
/** "같은 소원" 개수 (서버에서 불러온 값 + 내가 방금 누른 것) */
let sameCounts: Record<string, number> = {};
/** 모두의 소원에서 돌아갈 곳 */
let skyBack: () => void = () => goHomeSafe();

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
  dbg.append(h("div", { class: "inset" }));
}

/* ---------- 어디까지 왔다가 어디서 나가는지 기록 ---------- */
const journey = createJourney((name) => platform.track(name));
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && journey.leave());
window.addEventListener("pagehide", () => journey.leave());
/** 우리가 예상하지 못한 오류. 앱을 한 번 켤 때 3번까지만 남긴다 (소원·편지 내용은 오류 문구에 들어가지 않는다) */
let crashes = 0;
function crashed(e: unknown): void {
  const { name = "", code = "", message = "" } = (e ?? {}) as { name?: string; code?: string; message?: string };
  if (crashes++ < 3) platform.track("fail_crash", { error: `${name} ${code} ${message}`.trim().slice(0, 120) });
}
window.addEventListener("error", (e) => e.error && crashed(e.error));
window.addEventListener("unhandledrejection", (e) => crashed(e.reason));
/** 친구 링크로 들어온 우체통. 모두의 소원에서 연 우체통과 섞이지 않게 따로 센다 */
let linkHillId: string | null = null;
/**
 * 처음 만드는 단계는 기기마다 한 번만 센다 → 숫자가 "몇 명"에 가깝다.
 * (중간에 나갔다 다음 날 다시 온 사람을 또 세면, 어느 단계에서 나가는지가 틀어진다)
 * 우체통 번호가 든 prefs와 섞이지 않게 따로 저장한다
 */
const STEPS_KEY = params.has("visit") && DEV ? "steps:visit" : "steps";
let seenSteps = new Set<string>();
async function loadSteps(): Promise<void> {
  const raw = await platform.storage.get(STEPS_KEY).catch(() => null);
  seenSteps = new Set(raw ? raw.split(",") : []);
}
function step(name: StepEvent): void {
  if (renewing || seenSteps.has(name)) return; // 새 소원을 다시 비는 사람은 세지 않는다
  seenSteps.add(name);
  journey.once(name);
  void platform.storage.set(STEPS_KEY, [...seenSteps].join(",")).catch(() => {});
}

/* ---------- 처음 소개 (한 번만) ---------- */
function goWelcome(): void {
  stage = "welcome";
  journey.screen("welcome");
  step("step_1_welcome");
  stopWatch();
  view = null;
  showWelcome(
    async () => {
      await updatePrefs({ welcomed: true });
      goCharacter();
    },
    () => {
      platform.track("welcome_browse");
      void goSky(goWelcome);
    },
  );
}

/* ---------- 언덕 만들기: 캐릭터 → 닉네임 → 소원 (목표 없이 바로 만든다) ---------- */
function goCharacter(): void {
  stage = "character";
  journey.screen("character");
  step("step_2_character");
  stopWatch();
  view = null;
  showCharacterSelect(character, async (id) => {
    character = id;
    await updatePrefs({ character: id });
    goNickname();
  });
}

function goNickname(): void {
  stage = "nickname";
  journey.screen("nickname");
  step("step_3_nickname");
  showNickname(
    nickname,
    async (name) => {
      nickname = name;
      await updatePrefs({ nickname: name });
      goWish();
    },
  );
}

function goWish(): void {
  stage = "wish";
  journey.screen("wish");
  step("step_4_wish");
  view = null;
  showWishInput({
    initial: draftWish,
    onNext: async (wish) => {
      draftWish = wish;
      const ch = character;
      if (!ch) return goCharacter();
      // 만드는 동안은 로딩 화면을 덮어 토스 뒤로가기로 화면을 떠나지 않게 한다 (onBack이 로딩 중에는 무시)
      const hill = await withLoading("우체통을 만들고 있어요", () =>
        hills.create({ ownerKey: myKey, nickname, character: ch, wish, goal: NEW_YEAR }),
      ).catch((e: unknown) => {
        journey.fail("fail_create");
        throw e;
      });
      platform.track("hill_create", { character: ch, renew: renewing });
      step("step_5_done");
      if (linkHillId && !renewing) journey.once("friend_5_done");
      await updatePrefs({ myHillId: hill.id });
      myIds.add(hill.id);
      draftWish = "";
      openHill(hill, "owner");
      toast("내 우체통이 생겼어요! 친구들에게 응원 편지를 부탁해 보세요", 3000);
    },
  });
}

/* ---------- 언덕 ---------- */
/** 언덕 화면에서 뒤로 가면 갈 곳 (모두의 소원에서 들어왔을 때만) */
let hillBack: (() => void) | null = null;

function openHill(hill: Hill, mode: "owner" | "friend", back?: () => void): void {
  // 안전장치: 주인 열쇠가 내 것이 아니면 어떤 길로 와도 친구 화면으로 연다
  if (mode === "owner" && hill.ownerKey !== myKey) mode = "friend";
  // 내가 만든 우체통인데 주인을 되찾지 못했으면: 응원은 막고 "다시 불러오기"만 보여 준다
  const selfLocked = mode === "friend" && myIds.has(hill.id);
  renewing = false;
  stopWatch();
  current = hill;
  stage = mode === "owner" ? "hill" : "friend";
  journey.screen(selfLocked ? "hill" : stage); // 주인을 되찾지 못한 내 우체통을 친구 화면으로 세지 않는다
  hillBack = back ?? null;
  view = showHill(hill, {
    mode,
    myKey,
    myNickname: nickname,
    dev: DEV,
    hasMine: !!prefs().myHillId && mode === "friend",
    back: back ? { label: "모두의 소원", go: back } : undefined,
    self: selfLocked ? { retry: () => void retryMine(hill.id, back) } : undefined,
    actions: {
      share: () => void shareHill(hill),
      // 모두의 소원에서 왔으면 그대로 돌아가고, 아니면 이 언덕으로 돌아올 수 있게 연다.
      // current는 모두의 소원에서 다른 우체통을 열면 그 우체통으로 바뀌므로, 같은 우체통일 때만 최신 값으로 쓴다
      // (아니면 남의 우체통이 "내 우체통"으로 열렸다)
      toSky: () => (back ? back() : void goSky(() => openHill(current?.id === hill.id ? current : hill, mode))),
      newWish: () => {
        // 새 소원도 캐릭터부터 다시 고른다 (지금 캐릭터·닉네임이 미리 골라져 있다)
        renewing = true;
        goCharacter();
      },
      makeMine: () => {
        if (hill.id === linkHillId && !prefs().myHillId) journey.once("friend_4_make_mine");
        void makeMine();
      },
      cheerOpened: () => {
        if (hill.id === linkHillId) journey.once("friend_2_write");
      },
      introChoice: (kind) => {
        if (hill.id === linkHillId) journey.once(`friend_intro_${kind}`);
      },
      cheer: async (nick, message) => {
        if (!nickname) {
          nickname = nick;
          await updatePrefs({ nickname: nick });
        }
        try {
          current = await hills.addCheer(hill.id, { fromKey: myKey, nickname: nick, message });
        } catch (e) {
          journey.fail("fail_cheer");
          throw e;
        }
        platform.track("cheer_send", { from: "hill" });
        if (hill.id === linkHillId) journey.once("friend_3_sent");
        await rememberCheered(hill.id);
        return current;
      },
      uncheer: async () => {
        current = await hills.removeCheer(hill.id, myKey);
        await forgetCheered(hill.id);
        return current;
      },
      sunriseSeen: async () => {
        try {
          current = await hills.markSunriseSeen(hill.id);
        } catch (e) {
          journey.fail("fail_letters");
          throw e;
        }
        journey.once("letters_open");
        return current;
      },
      editHill: async (patch) => {
        try {
          current = await hills.editHill(hill.id, patch);
        } catch (e) {
          journey.fail("fail_edit");
          throw e;
        }
        // 바꾼 닉네임은 다음에 편지를 쓸 때도 미리 채워 둔다
        if (patch.nickname !== undefined) {
          nickname = patch.nickname;
          await updatePrefs({ nickname: patch.nickname });
        }
        return current;
      },
      hideCheer: async (c) => (current = await hills.hideCheer(hill.id, c.id)),
      loadAll: () =>
        hills.getAll(hill.id).catch((e: unknown) => {
          journey.fail("fail_letters");
          throw e;
        }),
      readMessage: (c) =>
        hills.readMessage(hill.id, c.id).catch((e: unknown) => {
          journey.fail("fail_letters");
          throw e;
        }),
      sameCount: () => sameCount(hill.id),
      // 가짜 응원은 흉내 서버에서만 (Firebase에서는 ?visit 탭으로 친구처럼 달아 본다)
      fakeCheer: DEV && !usingFirebase ? () => addFakeCheer(hill.id) : undefined,
    },
  });
  // 친구가 응원을 달면 바로 반영 (Firebase는 실시간, 흉내 서버는 같은 브라우저의 다른 탭)
  const shown = view;
  stopWatch = hills.watch(
    hill.id,
    (next) => {
      if (view !== shown) return;
      current = next;
      shown.update(next);
    },
    () => {
      if (view === shown) hillGone(hill.id);
    },
  );
}

/** 내 우체통인데 주인을 되찾지 못해 잠겨 있을 때 "다시 불러오기" */
async function retryMine(hillId: string, back?: () => void): Promise<void> {
  try {
    const fresh = await withLoading("내 우체통을 다시 불러오고 있어요", () => hills.get(hillId));
    if (!fresh) return hillGone(hillId);
    const hill = await asMine(fresh, true);
    if (hill.ownerKey === myKey) {
      openHill(hill, "owner", back);
      toast("내 우체통을 다시 불러왔어요");
    } else toast("내 우체통을 아직 불러오지 못했어요. 잠시 후 다시 시도해 주세요", 3000);
  } catch (e) {
    console.error(e);
    journey.fail("fail_load");
    toast("내 우체통을 불러오지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요", 3000);
  }
}

/**
 * 보고 있던 우체통이 서버에서 지워졌거나 숨겨졌을 때.
 * 폰에 남은 예전 값으로 화면이 먼저 떴어도, 서버 답을 받으면 여기로 온다
 */
function hillGone(hillId: string): void {
  stopWatch();
  view = null;
  if (prefs().myHillId === hillId) showLost();
  else showMissing();
}

/** 만들어 둔 공유 링크 (같은 우체통을 다시 공유할 때 기다리지 않게) */
const links = new Map<string, string>();
let linking = false;

async function shareHill(hill: Hill): Promise<void> {
  if (linking) return; // 링크를 만드는 동안 여러 번 눌러도 공유 창은 하나만
  linking = true;
  const url =
    links.get(hill.id) ??
    (await within(platform.hillLink(hill.id), 10_000).catch((e: unknown) => {
      console.error(e);
      return "";
    }));
  linking = false;
  if (url) links.set(hill.id, url);
  const r = url
    ? await platform.share({
        title: "해맞이 소원",
        // 응원이 오가며 바뀐 최신 상태(해돋이를 봤는지)로 문구를 만든다
        text: shareText(current?.id === hill.id ? current : hill),
        url,
      })
    : "failed";
  if (r !== "failed") platform.track("hill_share", { result: r, kind: "ask" });
  if (r === "copied") toast("링크를 복사했어요. 친구에게 보내 보세요");
  else if (r === "failed") {
    journey.fail("fail_share");
    toast("공유하지 못했어요. 다시 시도해 주세요");
  }
}

/** 링크의 우체통이 없을 때. 이미 내 우체통이 있으면 "만들기" 대신 내 우체통으로 안내한다 */
function showMissing(): void {
  stage = "notfound";
  journey.screen(null);
  showNotFound(() => void makeMine(), {
    title: "우체통을 찾을 수 없어요",
    body: "링크가 잘못됐거나 사라진 우체통이에요",
    button: prefs().myHillId ? "내 우체통 보러 가기" : "나도 우체통 만들기",
  });
}

/**
 * 내 우체통 번호는 있는데 지금 열 수 없을 때 (서버가 없다고 하거나, 주인으로 알아보지 못함).
 * 서버가 "없음"과 "권한 없음"을 구분해 주지 않아서, 번호를 지우지 않고 다시 시도할 수 있게 한다.
 * 새로 만들기는 사용자가 직접 고를 때만 간다 (말없이 보내면 예전 편지를 잃는다)
 */
function showLost(): void {
  stopWatch();
  view = null;
  stage = "notfound";
  journey.screen(null);
  showNotFound(() => void goHomeSafe(), {
    title: "내 우체통을 불러오지 못했어요",
    body: "잠시 후 다시 시도해 주세요. 계속 안 되면 새 우체통을 만들 수 있어요",
    button: "다시 불러오기",
    second: {
      label: "새 우체통 만들기",
      go: async () => {
        const ok = await confirmDialog({ title: "새로 만들면 예전 우체통의 편지는 못 볼 수 있어요. 새로 만들까요?", ok: "새로 만들기", cancel: "그대로 두기" });
        if (!ok) return;
        renewing = true; // 캐릭터 화면에서 뒤로 가면 이 화면으로 돌아온다
        goCharacter();
      },
    },
  });
}

async function makeMine(): Promise<void> {
  // 링크 파라미터를 지워서 새로고침해도 친구 언덕으로 돌아가지 않게
  const url = new URL(location.href);
  url.searchParams.delete("hill");
  history.replaceState(null, "", url);
  await goHomeSafe();
}

const FAKE_NAMES = ["하늘", "별빛", "지민", "도윤", "서연", "콩떡", "민준", "하은", "유나", "주원", "봄이", "단비"];
const FAKE_MESSAGES = [
  "너라면 꼭 이룰 거야!",
  "올해는 네 해야, 화이팅!",
  "항상 응원하고 있어 :)",
  "같이 이루자! 나도 기도할게",
  "건강하고 행복하자 우리",
  "벌써 이뤄진 것 같은데?",
  "새해 복 많이 받아!",
  "늘 고마워, 꼭 될 거야",
];
function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}
async function addFakeCheer(hillId: string): Promise<Hill> {
  current = await hills.addCheer(hillId, {
    fromKey: "fake-" + randomId(),
    nickname: pick(FAKE_NAMES),
    message: pick(FAKE_MESSAGES),
  });
  return current;
}

/* ---------- 모두의 소원 ---------- */
async function forgetCheered(hillId: string): Promise<void> {
  await updatePrefs({ cheeredIds: prefs().cheeredIds.filter((id) => id !== hillId) });
}

async function rememberCheered(hillId: string): Promise<void> {
  const ids = prefs().cheeredIds;
  if (!ids.includes(hillId)) await updatePrefs({ cheeredIds: [...ids, hillId].slice(-200) });
}

/** 같은 소원 개수 */
function sameCount(id: string): number {
  return sameCounts[id] ?? 0;
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 정해진 시간 안에 답이 없으면 실패로 본다 (끝없이 기다리지 않게) */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, wait(ms).then(() => Promise.reject(new Error("시간이 너무 오래 걸려요")))]);
}

async function goSky(back: () => void): Promise<void> {
  const loaded = await withLoading("모두의 소원을 불러오고 있어요", async () => {
    let list: Hill[];
    try {
      list = await hills.listSky();
    } catch {
      journey.fail("fail_load");
      toast("모두의 소원을 불러오지 못했어요. 잠시 후 다시 시도해 주세요");
      return null;
    }
    await refreshMyIds();
    const items = buildSkyItems(list, myKey, Math.random, myIds);
    // 같은 소원 개수는 화면에 띄울 소원 것만 읽는다
    const counts = await hills.sameCounts(items.map((it) => it.id)).catch(() => ({}));
    return { items, counts };
  });
  if (!loaded) return;
  const { items } = loaded;
  sameCounts = loaded.counts;
  skyBack = back;
  stage = "sky";
  journey.screen("sky");
  stopWatch();
  view = null;
  showSky(items, {
    back: () => skyBack(),
    visit: async (hl) => {
      // 모두의 소원 목록은 몇 분 전 것일 수 있다 → 방금 단 응원까지 보이게 새로 읽는다.
      // 3초 넘게 걸리면 목록의 값으로 먼저 열고, 바뀐 것은 언덕 화면의 실시간 구독이 채운다
      const fresh = await withLoading("우체통으로 가는 중", () =>
        Promise.race([hills.get(hl.id).catch(() => null), wait(3000).then(() => null)]),
      ).then((v) => v ?? hl);
      // 언덕에서 돌아오면 원래 모두의 소원 (그 화면의 돌아갈 곳도 그대로)
      const hill = await asMine(fresh);
      openHill(hill, hill.ownerKey === myKey ? "owner" : "friend", () => void goSky(back));
    },
    canCheer: () => !!prefs().myHillId && !!nickname,
    hasCheered: (id) => prefs().cheeredIds.includes(id),
    cheer: async (hl, message) => {
      try {
        await hills.addCheer(hl.id, { fromKey: myKey, nickname, message });
      } catch (e) {
        journey.fail("fail_cheer");
        // 다른 기기에서 이미 단 응원이면, 다음부터 "응원을 달았어요"로 보이게 기억해 둔다
        const now = await hills.get(hl.id).catch(() => null);
        if (now && hasCheered(now, myKey)) await rememberCheered(hl.id);
        throw e;
      }
      platform.track("cheer_send", { from: "sky" });
      await rememberCheered(hl.id);
    },
    uncheer: async (hl) => {
      // 이 폰의 기록에는 있는데 서버에는 내 편지가 없으면 기록을 맞춘다 (안 그러면 취소도 다시 쓰기도 계속 안 된다).
      // 로그인 정보가 바뀐 경우에는 예전 편지가 남아 있을 수 있어서 "취소했어요"라고 하지 않는다
      const now = await hills.get(hl.id);
      if (now && !hasCheered(now, myKey)) {
        await forgetCheered(hl.id);
        throw new Error("이미 취소됐거나 지금은 취소할 수 없는 편지예요");
      }
      await hills.removeCheer(hl.id, myKey);
      await forgetCheered(hl.id);
    },
    makeMine: () => {
      // 친구 링크로 와서 모두의 소원을 구경하다 만들러 가는 사람도 센다
      if (linkHillId && !prefs().myHillId) journey.once("friend_4_make_mine");
      void updatePrefs({ welcomed: true });
      goCharacter();
    },
    isSame: (id) => prefs().sameIds.includes(id),
    sameCount,
    toggleSame: (id) => {
      const ids = prefs().sameIds;
      const on = !ids.includes(id);
      void updatePrefs({ sameIds: on ? [...ids, id] : ids.filter((x) => x !== id) });
      sameCounts[id] = Math.max(0, (sameCounts[id] ?? 0) + (on ? 1 : -1));
      hills.setSame(id, on).catch(() => {
        journey.fail("fail_same");
        // 서버가 받지 않았으면 누르기 전으로 되돌린다 (다시 열면 원래 상태로 보인다)
        const now = prefs().sameIds;
        void updatePrefs({ sameIds: on ? now.filter((x) => x !== id) : [...now, id] });
        sameCounts[id] = Math.max(0, (sameCounts[id] ?? 0) + (on ? -1 : 1));
        toast("같은 소원을 저장하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요");
      });
      return on;
    },
    report: async (hl) => {
      await withLoading("신고를 보내고 있어요", () => hills.report(hl.id));
      await goSky(back);
    },
  });
}

/* ---------- 처음 들어왔을 때 ---------- */
/**
 * 내가 만든 언덕인데 로그인 정보가 지워져 주인이 아니게 됐으면, 기기에 둔 비밀 열쇠로 주인을 되찾는다.
 * 열쇠가 없거나 되찾지 못하면 받은 언덕 그대로
 */
async function asMine(hill: Hill, rethrow = false): Promise<Hill> {
  if (hill.ownerKey === myKey) return hill;
  if (!(await hasSecret(hill.id))) {
    if (myIds.has(hill.id)) journey.fail("fail_claim"); // 내가 만든 우체통인데 되찾을 열쇠가 없다
    return hill;
  }
  try {
    const mine = (await withLoading("내 우체통을 다시 불러오고 있어요", () => hills.claim(hill.id, myKey))) ?? hill;
    if (mine.ownerKey !== myKey) journey.fail("fail_claim");
    return mine;
  } catch (e) {
    journey.fail("fail_claim");
    // 인터넷 문제 등. rethrow면 부른 쪽이 "다시 시도"를 보여 준다
    console.error(e);
    if (rethrow) throw e;
    return hill;
  }
}

async function goHome(): Promise<void> {
  renewing = false;
  const mineId = prefs().myHillId;
  let own: Hill | null;
  if (mineId) {
    const mine = await withLoading("내 우체통으로 가는 중", () => hills.get(mineId));
    own = mine && (await asMine(mine, true).catch(() => null));
    if (!own || own.ownerKey !== myKey) return showLost();
  } else own = await findMine();
  if (own) {
    void hills.ensureKey(own.id).catch(() => {}); // 열쇠 기능 전에 만든 언덕이면 지금 열쇠를 만들어 둔다
    void publishOld(own).catch(() => {});
    openHill(own, "owner");
  }
  else if (!prefs().welcomed) goWelcome();
  else goCharacter();
}

/**
 * 이 폰에 우체통 번호는 없는데 열쇠는 있으면, 그 우체통을 찾아 이어 준다.
 * 만들기가 "실패"로 끝났지만 서버에는 만들어진 경우다 (안 그러면 우체통이 두 개가 된다)
 */
async function findMine(): Promise<Hill | null> {
  const ids = (await ownedHillIds()).slice(-3).reverse();
  if (!ids.length) return null;
  return withLoading("내 우체통을 찾고 있어요", async () => {
    for (const id of ids) {
      const hill = await hills.get(id);
      const own = hill && (await asMine(hill, true));
      if (own?.ownerKey !== myKey) continue;
      await updatePrefs({ myHillId: id });
      myIds.add(id);
      return own;
    }
    return null;
  });
}

/** 예전(목표가 있던 때)에 만들어 아직 모두의 소원에 없는 내 소원을 한 번 올린다 */
async function publishOld(hill: Hill): Promise<void> {
  if (!hasGoal(hill) || hill.sunriseSeenAt) return;
  const key = `published:${hill.id}`;
  if (await platform.storage.get(key)) return;
  await hills.publish(hill.id);
  await platform.storage.set(key, "1");
}

/** 화면을 쓰는 중에 내 언덕으로 갈 때: 불러오지 못하면 지금 화면에 머물고 알려 준다 */
function goHomeSafe(): Promise<void> {
  return goHome().catch((e: unknown) => {
    console.error(e);
    journey.fail("fail_load");
    toast("내 우체통을 불러오지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요", 3000);
  });
}

async function route(): Promise<void> {
  const hillId = params.get("hill");
  if (hillId) {
    const hill = await hills.get(hillId);
    if (!hill) {
      journey.fail("fail_link");
      showMissing();
      return;
    }
    const opened = await asMine(hill);
    // 내 링크를 내가 연 것, 이미 편지를 쓴 친구가 다시 연 것은 세지 않는다 (더 쓸 수 없어서 "나간 사람"으로 보인다)
    if (opened.ownerKey !== myKey && !myIds.has(opened.id) && !hasCheered(opened, myKey) && !prefs().cheeredIds.includes(opened.id)) {
      linkHillId = opened.id;
      journey.once("friend_1_open");
    }
    openHill(opened, opened.ownerKey === myKey ? "owner" : "friend");
    return;
  }
  if (params.has("sky")) {
    await goSky(() => goHomeSafe());
    // 첫 화면부터 목록을 못 불러왔으면 로딩에 멈춰 있지 않고 "다시 시도"를 보여 준다
    if (stage === "boot") throw new Error("모두의 소원을 불러오지 못했어요");
    return;
  }
  await goHome();
}

/* ---------- 뒤로가기, 종료 ---------- */
async function requestExit(): Promise<void> {
  const ok = await confirmDialog({ title: "해맞이 소원을 나갈까요?", ok: "나가기", cancel: "더 있을래요" });
  if (!ok) return;
  journey.leave();
  await platform.close();
}

function onBack(): void {
  if (isLoading()) return;
  if (hasOverlay()) {
    closeTopOverlay();
    return;
  }
  switch (stage) {
    case "character":
      // 새 소원 빌기 중이면 언덕으로, 아직 소개만 본 사람은 소개로 돌아가고, 그 외에는 나가기
      if (renewing) goHomeSafe();
      else if (!prefs().myHillId) goWelcome();
      else void requestExit();
      break;
    case "nickname":
      goCharacter();
      break;
    case "wish":
      // 처음 만들 때도, 새 소원 빌기 때도 닉네임으로
      goNickname();
      break;
    case "sky":
      skyBack();
      break;
    case "hill":
    case "friend":
      if (hillBack) hillBack();
      else void requestExit();
      break;
    default:
      void requestExit();
  }
}

platform.onBack(onBack);
window.addEventListener("platform:close-unsupported", () => toast("브라우저에서는 창을 닫으면 돼요"));

/* ---------- 시작 ---------- */
void (async () => {
  void platform.setPortrait();
  if (params.has("hill")) setBootText("친구의 우체통을 불러오고 있어요");
  try {
    const t0 = performance.now();
    // 기기 설정 읽기와 서버 로그인은 서로 기다릴 필요가 없어 함께 시작한다
    const signingIn = initStore();
    signingIn.catch(() => {}); // 실패는 아래 await에서 처리한다
    await Promise.all([loadPrefs(), loadSteps()]);
    nickname = prefs().nickname;
    character = isCharacterId(prefs().character) ? prefs().character : null;
    myKey = await within(signingIn, 20_000); // 로그인이 멈추면 끝없이 돌지 않고 "다시 시도"를 보여 준다
    await refreshMyIds();
    const t1 = performance.now();
    await route();
    // 토스 앱의 웹 디버그 툴즈(Log 탭)에서 시작이 얼마나 걸렸는지 볼 수 있게 남긴다
    console.info(`[시작] 로그인 ${Math.round(t1 - t0)}ms, 첫 화면 ${Math.round(performance.now() - t1)}ms`);
  } catch (e) {
    console.error(e);
    journey.fail("fail_start");
    stage = "notfound"; // 뒤로가기는 나가기
    showNotFound(() => location.reload(), { title: "연결하지 못했어요", body: "인터넷 연결을 확인하고 다시 시도해 주세요", button: "다시 시도" });
  }
})();

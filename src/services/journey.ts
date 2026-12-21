/**
 * 사용자가 어디까지 왔다가 어디서 나가는지 남기는 기록 (앱인토스 콘솔 > 분석 > 이벤트).
 * 콘솔은 이름별 횟수만 확실히 보여 준다 → 단계와 시간 구간을 값이 아니라 이름으로 나눈다.
 * 닉네임·소원·편지 내용은 넣지 않는다
 */

export type StepEvent =
  // 처음 우체통 만들기: 기기마다 한 번씩만 남긴다 ("새 소원 빌기"로 다시 만드는 사람은 세지 않는다)
  | "step_1_welcome"
  | "step_2_character"
  | "step_3_nickname"
  | "step_4_wish"
  | "step_5_done"
  // 친구 링크로 들어온 사람
  | "friend_1_open"
  // 첫 안내 카드에서: 응원 문구를 골랐다 / 직접 쓰기 / 그냥 닫았다
  | "friend_intro_quick"
  | "friend_intro_own"
  | "friend_intro_skip"
  | "friend_2_write"
  | "friend_3_sent"
  | "friend_4_make_mine"
  | "friend_5_done"
  // 1월 1일 뒤 편지를 열었다
  | "letters_open";

export type FailEvent =
  | "fail_start" // 앱을 열었는데 첫 화면을 못 띄웠다
  | "fail_load" // 내 우체통이나 모두의 소원을 못 불러왔다
  | "fail_claim" // 내 우체통인데 주인으로 알아보지 못했다
  | "fail_link" // 링크의 우체통이 없다
  | "fail_letters" // 1월 1일 뒤 편지를 못 열었다
  | "fail_create"
  | "fail_cheer"
  | "fail_same"
  | "fail_edit"
  | "fail_share"
  | "fail_crash"; // 예상하지 못한 오류

export type StayScreen = "welcome" | "character" | "nickname" | "wish" | "hill" | "friend" | "sky";
export type StayEvent = `stay_${StayScreen}_${"under10" | "10to30" | "over30"}`;

export type JourneyEvent = StepEvent | FailEvent | StayEvent;

export interface Journey {
  /** 앱을 한 번 켤 때 한 번만 남긴다 (뒤로 갔다 와도 두 번 세지 않는다) */
  once(name: StepEvent): void;
  fail(name: FailEvent): void;
  /** 화면이 열렸다: 앞 화면에 머문 시간을 남기고 새로 잰다. null이면 재지 않는 화면 */
  screen(name: StayScreen | null): void;
  /**
   * 앱을 벗어난다: 다시 안 올 수 있으니 지금까지 머문 시간을 바로 남긴다.
   * 돌아와도 같은 화면은 다시 남기지 않는다 (한 번 연 화면은 한 번만 센다)
   */
  leave(): void;
}

export function createJourney(track: (name: JourneyEvent) => void, now: () => number = () => performance.now()): Journey {
  const done = new Set<StepEvent>();
  /** 마지막으로 시간을 남긴 화면 (앱을 나갔다 와서 같은 화면을 다시 그려도 또 남기지 않게) */
  let sent: StayScreen | null = null;
  let open: { name: StayScreen; at: number } | null = null;
  const leave = () => {
    if (!open) return;
    const sec = (now() - open.at) / 1000;
    track(`stay_${open.name}_${sec < 10 ? "under10" : sec < 30 ? "10to30" : "over30"}`);
    sent = open.name;
    open = null;
  };
  return {
    once(name) {
      if (done.has(name)) return;
      done.add(name);
      track(name);
    },
    fail: (name) => track(name),
    screen(name) {
      if (name && (open?.name ?? sent) === name) return; // 같은 화면을 다시 그린 것
      leave();
      sent = null;
      open = name ? { name, at: now() } : null;
    },
    leave,
  };
}

import { describe, expect, it } from "vitest";
import { createJourney } from "../src/services/journey";

function setup() {
  const log: string[] = [];
  let t = 0;
  const j = createJourney((n) => log.push(n), () => t);
  return { log, j, wait: (sec: number) => (t += sec * 1000) };
}

describe("사용자 흐름 기록", () => {
  it("단계는 앱을 켤 때마다 한 번만, 실패는 매번 남긴다", () => {
    const { log, j } = setup();
    j.once("step_2_character");
    j.once("step_3_nickname");
    j.once("step_2_character");
    j.fail("fail_cheer");
    j.fail("fail_cheer");
    expect(log).toEqual(["step_2_character", "step_3_nickname", "fail_cheer", "fail_cheer"]);
  });

  it("머문 시간을 10초, 30초 기준으로 나눈다", () => {
    const { log, j, wait } = setup();
    j.screen("welcome");
    wait(9.9);
    j.screen("character");
    wait(10);
    j.screen("wish");
    wait(30);
    j.screen(null);
    wait(60);
    j.leave();
    expect(log).toEqual(["stay_welcome_under10", "stay_character_10to30", "stay_wish_over30"]);
  });

  it("앱을 벗어나면 바로 남기고, 돌아와서 같은 화면을 또 세지 않는다", () => {
    const { log, j, wait } = setup();
    j.screen("hill");
    wait(5);
    j.screen("hill");
    wait(10);
    j.leave();
    wait(100);
    j.leave();
    j.screen("hill");
    wait(3);
    j.screen("sky");
    wait(1);
    j.leave();
    expect(log).toEqual(["stay_hill_10to30", "stay_sky_under10"]);
  });
});

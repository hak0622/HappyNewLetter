import { describe, expect, it } from "vitest";
import { checkNickname, checkWish, limitChars, normalize } from "../src/services/filter";

describe("normalize", () => {
  it("공백·숫자·특수문자를 지운다", () => {
    expect(normalize("시 1 발!")).toBe("시발");
    expect(normalize("ABC 가나")).toBe("abc가나");
  });
});

describe("checkWish", () => {
  it("평범한 소원은 통과", () => {
    for (const w of ["온 가족이 건강하기를", "광고회사 최종 합격", "대출 다 갚기", "유튜브 구독자 만 명", "가보지 못한 곳 가기"]) {
      expect(checkWish(w), w).toEqual({ ok: true });
    }
  });
  it("비어 있거나 50자를 넘으면 막는다", () => {
    expect(checkWish("   ").ok).toBe(false);
    expect(checkWish("가".repeat(51)).ok).toBe(false);
    expect(checkWish("가".repeat(50)).ok).toBe(true);
  });
  it("이모지는 한 글자로 센다", () => {
    expect(checkWish("🎉".repeat(50)).ok).toBe(true);
  });
  it("욕설을 띄어쓰기로 우회해도 막는다", () => {
    expect(checkWish("씨 발").ok).toBe(false);
    expect(checkWish("ㅅ ㅂ").ok).toBe(false);
  });
  it("띄어 쓴 두 단어가 우연히 붙어 욕설처럼 보여도 통과한다", () => {
    for (const w of [
      "가족 모두 건강 간절히 바라요", "다시 발전하는 한 해", "혹시 발목 다친 거 낫기를", "3시 발표 잘하기", "책 5개 새로 읽기",
      "1등 신나게 해보자", "사과 5개 새 옷 3벌", "분야 동시 합격", "세 개 색칠", "건강, 간절히", "I wish it comes true", "최고 수익 내기",
    ]) expect(checkWish(w), w).toEqual({ ok: true });
  });
  it("글자를 끼워 넣거나 띄어 쓴 욕설은 그대로 막는다", () => {
    for (const w of ["시 발", "시1발", "시1발놈아", "시@발", "시 발놈", "개 새 끼", "개 새끼", "개새야", "병 신", "너 시 발", "강 간", "f u c k", "오픈 채팅방", "카 톡 줘"])
      expect(checkWish(w).ok, w).toBe(false);
  });
  it("날짜와 연도는 통과하고, 전화번호는 연도처럼 보여도 막는다", () => {
    for (const w of ["2027.01.01부터 운동하기", "2026.12.31 고마웠어 2027 화이팅", "2027 2028 계속 행복", "2010 2011 2012 친구들", "2027-1-1 새 출발"])
      expect(checkWish(w), w).toEqual({ ok: true });
    for (const w of ["010-2027-2028", "010 2027 2028", "01020272028", "02-2027-1234", "0 1 0 1 2 3 4 5 6 7 8", "1234567"]) expect(checkWish(w).ok, w).toBe(false);
  });
  it("링크·전화번호·광고를 막는다", () => {
    expect(checkWish("example.com 놀러와").ok).toBe(false);
    expect(checkWish("010-1234-5678 연락").ok).toBe(false);
    expect(checkWish("오픈채팅 들어와").ok).toBe(false);
  });
});

describe("checkNickname", () => {
  it("8자까지", () => {
    expect(checkNickname("가나다라마바사아").ok).toBe(true);
    expect(checkNickname("가나다라마바사아자").ok).toBe(false);
  });
  it("닉네임에도 금칙어 적용", () => {
    expect(checkNickname("병신").ok).toBe(false);
  });
});

describe("limitChars", () => {
  it("정한 글자 수까지만 남긴다 (이모지도 한 글자)", () => {
    expect(limitChars("가나다라마바사아자차", 8)).toBe("가나다라마바사아");
    expect(limitChars("짧은글", 8)).toBe("짧은글");
    expect(limitChars("🎉🎉🎉", 2)).toBe("🎉🎉");
  });
});

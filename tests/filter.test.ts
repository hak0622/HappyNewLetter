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
  it("비어 있거나 20자를 넘으면 막는다", () => {
    expect(checkWish("   ").ok).toBe(false);
    expect(checkWish("가".repeat(21)).ok).toBe(false);
    expect(checkWish("가".repeat(20)).ok).toBe(true);
  });
  it("이모지는 한 글자로 센다", () => {
    expect(checkWish("🎉".repeat(20)).ok).toBe(true);
  });
  it("욕설을 띄어쓰기로 우회해도 막는다", () => {
    expect(checkWish("씨 발").ok).toBe(false);
    expect(checkWish("ㅅ ㅂ").ok).toBe(false);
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

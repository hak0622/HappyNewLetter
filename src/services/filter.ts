/**
 * 닉네임·소원·응원 메시지 입력 검사. 1차는 클라이언트에서만 막는다 (서버 검사는 2단계 결정에 따라).
 * 띄어쓰기·특수문자·숫자를 끼워 넣어 우회하는 경우를 막으려고 정규화한 뒤 검사한다.
 */

export const NICKNAME_MAX = 8;
export const WISH_MAX = 50;

/** 긴 소원은 글씨를 줄여 보여 준다: 30자 넘으면 long, 40자 넘으면 longer */
export function wishSize(wish: string): "" | "long" | "longer" {
  const n = graphemeLength(wish.trim());
  return n > 40 ? "longer" : n > 30 ? "long" : "";
}
export const CHEER_MAX = 80;

/** 욕설·비하 (정규화한 글자로 비교) */
const PROFANITY = [
  "시발", "씨발", "씨빨", "시빨", "씨바", "시바새", "씹", "좆", "존나", "졸라", "병신", "븅신", "빙신",
  "개새", "개색", "개세끼", "느금", "니애미", "엠창", "지랄", "닥쳐", "꺼져", "미친놈",
  "미친년", "또라이", "썅", "염병", "등신",
  "섹스", "야동", "강간",
  "ㅅㅂ", "ㅆㅂ", "ㅂㅅ", "ㅈㄹ", "ㄲㅈ", "ㅄ", "ㅗ",
  "fuck", "shit", "bitch",
];

/** 광고·도박·연락처 유도 */
// 소원에 자연스럽게 나올 수 있는 말(광고회사, 대출 갚기, 구독자 등)은 넣지 않는다
const ADVERTISING = [
  "카톡", "카카오톡", "오픈채팅", "오픈톡", "텔레그램", "라인아이디",
  "바카라", "토토사이트", "카지노", "먹튀", "수익보장", "고수익", "코인리딩", "리딩방",
  "할인코드", "쿠폰코드", "추천인코드",
];

const URL_RE = /(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|kr|io|me|xyz|shop|site|link|co)\b)/i;
const PHONE_RE = /(01[016789]|0\d{1,2})[\s.-]?\d{3,4}[\s.-]?\d{4}/;
const LONG_DIGITS_RE = /\d{7,}/;

/** 소문자로 바꾸고 공백·특수문자·숫자를 지운다 (예: "시 1 발" → "시발") */
export function normalize(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\s\d_\-.,~!@#$%^&*()+=[\]{}|\\/:;"'<>?`·•★☆♡♥※]/g, "");
}

export type FilterResult = { ok: true } | { ok: false; reason: string };

function graphemeLength(text: string): number {
  return Array.from(text).length;
}

function checkBanned(text: string): FilterResult {
  const raw = text.toLowerCase();
  if (URL_RE.test(raw)) return { ok: false, reason: "링크는 쓸 수 없어요" };
  if (PHONE_RE.test(raw) || LONG_DIGITS_RE.test(raw.replace(/[\s.-]/g, ""))) {
    return { ok: false, reason: "전화번호 같은 숫자는 쓸 수 없어요" };
  }
  const n = normalize(text);
  // "ㅗ"는 한 글자 단독일 때만 막는다 (다른 낱자 조합 오탐 방지)
  for (const word of PROFANITY) {
    if (word === "ㅗ" ? n === "ㅗ" : n.includes(word)) {
      return { ok: false, reason: "다른 사람이 보기 불편한 말이 들어 있어요" };
    }
  }
  for (const word of ADVERTISING) {
    if (n.includes(word)) {
      return { ok: false, reason: "광고나 연락처로 보이는 말은 쓸 수 없어요" };
    }
  }
  return { ok: true };
}

export function checkNickname(input: string): FilterResult {
  const text = input.trim();
  if (!text) return { ok: false, reason: "닉네임을 입력해 주세요" };
  if (graphemeLength(text) > NICKNAME_MAX) {
    return { ok: false, reason: `닉네임은 ${NICKNAME_MAX}자까지 쓸 수 있어요` };
  }
  return checkBanned(text);
}

export function checkWish(input: string): FilterResult {
  const text = input.trim();
  if (!text) return { ok: false, reason: "소원을 입력해 주세요" };
  if (graphemeLength(text) > WISH_MAX) {
    return { ok: false, reason: `소원은 ${WISH_MAX}자까지 쓸 수 있어요` };
  }
  return checkBanned(text);
}

export function checkCheer(input: string): FilterResult {
  const text = input.trim();
  if (!text) return { ok: false, reason: "응원 메시지를 입력해 주세요" };
  if (graphemeLength(text) > CHEER_MAX) {
    return { ok: false, reason: `응원 메시지는 ${CHEER_MAX}자까지 쓸 수 있어요` };
  }
  return checkBanned(text);
}

/** 글자 수(이모지도 한 글자)를 max까지로 자른다. 입력칸에서 쓴다 */
export function limitChars(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max).join("") : text;
}

export function countChars(text: string): number {
  return graphemeLength(text.trim());
}

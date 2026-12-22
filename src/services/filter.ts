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
  "시발", "씨발", "씨빨", "시빨", "시발놈", "시발년", "시발새끼", "씨발놈", "씨발년", "씨발새끼", "씨바", "시바새", "씹", "좆", "존나", "졸라", "병신", "병신새끼", "븅신", "빙신",
  "개새", "개색", "개세끼", "개새끼", "개색끼", "개색기", "느금", "니애미", "엠창", "지랄", "닥쳐", "꺼져", "미친놈",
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
// 앞에 다른 숫자가 붙은 것은 전화번호로 보지 않는다 ("2010 2011 2012"). 긴 숫자는 아래에서 따로 막는다
const PHONE_RE = /(^|\D)(01[016789]|0\d{1,2})[\s.-]?\d{3,4}[\s.-]?\d{4}/;
const LONG_DIGITS_RE = /\d{7,}/;
// 날짜(2027.01.01)와 연도(2027)는 긴 숫자로 세지 않는다.
// 뒤를 돌아보는 정규식 (?<!)은 예전 아이폰에서 앱이 아예 안 열리므로 쓰지 않는다
const DATE_RE = /(^|\D)(?:19|20)\d{2}\s*[.\-/]\s*(?:1[0-2]|0?[1-9])(?:\s*[.\-/]\s*(?:3[01]|[12]\d|0?[1-9]))?(?!\d)/g;
const YEAR_RE = /(^|\D)(?:19|20)\d{2}(?!\d)/g;

/** 검사할 때 건너뛰는 글자: 공백·숫자·특수문자 */
const SKIP = /[\s\d_\-.,~!@#$%^&*()+=[\]{}|\\/:;"'<>?`·•★☆♡♥※]/;
/** 욕설을 숨기려고 띄어쓰기 없이 끼워 넣는 글자 ("시1발놈", "시@발놈"). 쉼표·마침표는 평범한 문장에도 나와서 뺀다 */
const INSERTED = /^[\d@#$%^&*_=|\\]+$/;

/** 소문자로 바꾸고 공백·특수문자·숫자를 지운다 (예: "시 1 발" → "시발") */
export function normalize(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(new RegExp(SKIP, "g"), "");
}

/**
 * 글에서 금칙어를 찾는다. 띄어 쓴 두 단어의 끝과 앞이 우연히 붙은 것은 세지 않는다
 * ("건강 간절히", "다시 발전", "5개 새로"가 욕설로 막히던 문제).
 *  - 끼어든 글자 없이 이어져 있거나, 숫자·기호만 끼워 넣었으면 금칙어
 *  - 띄어 썼으면 단어의 첫머리에서 시작할 때만 ("시 발"). whole이면 단어 끝에서 끝나기도 해야 한다
 */
function finder(text: string): (word: string, whole: boolean) => boolean {
  const raw = text.normalize("NFC").toLowerCase();
  const at: number[] = [];
  for (let i = 0; i < raw.length; i++) if (!SKIP.test(raw[i])) at.push(i);
  const n = at.map((i) => raw[i]).join("");
  const edge = (i: number) => i < 0 || i >= raw.length || SKIP.test(raw[i]);
  return (word, whole) => {
    for (let k = n.indexOf(word); k >= 0; k = n.indexOf(word, k + 1)) {
      const last = k + word.length - 1;
      const gaps: string[] = [];
      for (let j = k; j < last; j++) if (at[j + 1] - at[j] > 1) gaps.push(raw.slice(at[j] + 1, at[j + 1]));
      if (gaps.every((g) => INSERTED.test(g))) return true;
      if (edge(at[k] - 1) && (!whole || edge(at[last] + 1))) return true;
    }
    return false;
  };
}
/** 뒤에 "새 옷", "색 종이" 같은 말이 자연스럽게 와서("5개 새 옷") 띄어 쓴 것은 보지 않는 말 */
const ONLY_JOINED = new Set(["개새", "개색"]);

export type FilterResult = { ok: true } | { ok: false; reason: string };

function graphemeLength(text: string): number {
  return Array.from(text).length;
}

function checkBanned(text: string): FilterResult {
  const raw = text.toLowerCase();
  if (URL_RE.test(raw)) return { ok: false, reason: "링크는 쓸 수 없어요" };
  if (PHONE_RE.test(raw) || LONG_DIGITS_RE.test(raw.replace(DATE_RE, "$1년").replace(YEAR_RE, "$1년").replace(/[\s.-]/g, ""))) {
    return { ok: false, reason: "전화번호 같은 숫자는 쓸 수 없어요" };
  }
  const n = normalize(text);
  const found = finder(text);
  // "ㅗ"는 한 글자 단독일 때만 막는다 (다른 낱자 조합 오탐 방지)
  for (const word of PROFANITY) {
    if (word === "ㅗ" ? n === "ㅗ" : ONLY_JOINED.has(word) ? raw.normalize("NFC").includes(word) : found(word, true)) {
      return { ok: false, reason: "다른 사람이 보기 불편한 말이 들어 있어요" };
    }
  }
  for (const word of ADVERTISING) {
    if (found(word, false)) {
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

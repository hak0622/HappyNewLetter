/**
 * Firestore 보안 규칙 테스트 (에뮬레이터에서 돈다)
 *   npm run test:rules
 */
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteDoc, doc, documentId, getDoc, getDocs, collection, increment, limit, orderBy, query, serverTimestamp, setDoc, updateDoc, where, writeBatch, type Firestore } from "firebase/firestore";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";

let env: RulesTestEnvironment;
const OWNER = "owner-uid";
const FRIEND = "friend-uid";
const OTHER = "other-uid";

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-haemaji",
    firestore: { rules: readFileSync("firestore.rules", "utf8"), host: "127.0.0.1", port: 8080 },
  });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => env.clearFirestore());

const db = (uid: string | null): Firestore => (uid ? env.authenticatedContext(uid).firestore() : env.unauthenticatedContext().firestore()) as unknown as Firestore;

function hillData(owner = OWNER) {
  return { ownerUid: owner, nickname: "해달이", character: "beom", wish: "합격하기", goal: 5, createdAt: serverTimestamp(), cheerCount: 0, hidden: false, sunriseSeen: false };
}

async function seedHill(extra: Record<string, unknown> = {}) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore() as unknown as Firestore, "hills", "h1"), { ...hillData(), createdAt: new Date(), ...extra });
  });
}

function cheerBatch(d: Firestore, uid: string, message = "꼭 될 거야") {
  const b = writeBatch(d);
  b.set(doc(d, "hills", "h1", "cheers", uid), { nickname: "친구", createdAt: serverTimestamp(), hidden: false });
  b.set(doc(d, "hills", "h1", "messages", uid), { message });
  b.update(doc(d, "hills", "h1"), { cheerCount: increment(1) });
  return b;
}

describe("언덕 만들기", () => {
  it("로그인한 사람은 자기 언덕을 만들 수 있다", async () => {
    await assertSucceeds(setDoc(doc(db(OWNER), "hills", "h1"), hillData()));
  });
  it("로그인 안 하면 못 만든다", async () => {
    await assertFails(setDoc(doc(db(null), "hills", "h1"), hillData()));
  });
  it("남의 uid로는 못 만든다", async () => {
    await assertFails(setDoc(doc(db(FRIEND), "hills", "h1"), hillData(OWNER)));
  });
  it("소원이 50자를 넘거나 목표가 이상하면 못 만든다", async () => {
    await assertFails(setDoc(doc(db(OWNER), "hills", "h1"), { ...hillData(), wish: "가".repeat(51) }));
    await assertFails(setDoc(doc(db(OWNER), "hills", "h1"), { ...hillData(), goal: 3 }));
    await assertFails(setDoc(doc(db(OWNER), "hills", "h1"), { ...hillData(), cheerCount: 99 }));
  });
  it("언덕 목록은 아무도 못 본다 (링크로 하나씩만)", async () => {
    await seedHill();
    await assertSucceeds(getDoc(doc(db(FRIEND), "hills", "h1")));
    await assertFails(getDocs(collection(db(FRIEND), "hills")));
  });
});

describe("응원", () => {
  beforeEach(() => seedHill());

  it("친구는 한 번 응원할 수 있다", async () => {
    await assertSucceeds(cheerBatch(db(FRIEND), FRIEND).commit());
  });
  it("같은 사람이 두 번은 못 한다", async () => {
    await assertSucceeds(cheerBatch(db(FRIEND), FRIEND).commit());
    await assertFails(cheerBatch(db(FRIEND), FRIEND).commit());
  });
  it("주인은 자기 언덕에 응원 못 한다", async () => {
    await assertFails(cheerBatch(db(OWNER), OWNER).commit());
  });
  it("개수만 올리거나, 응원만 따로 만들 수 없다", async () => {
    await assertFails(updateDoc(doc(db(FRIEND), "hills", "h1"), { cheerCount: increment(1) }));
    await assertFails(setDoc(doc(db(FRIEND), "hills", "h1", "cheers", FRIEND), { nickname: "친구", createdAt: serverTimestamp(), hidden: false }));
    await assertFails(updateDoc(doc(db(FRIEND), "hills", "h1"), { cheerCount: increment(5) }));
  });
  it("남의 이름으로 응원 못 한다", async () => {
    const d = db(FRIEND);
    const b = writeBatch(d);
    b.set(doc(d, "hills", "h1", "cheers", OTHER), { nickname: "친구", createdAt: serverTimestamp(), hidden: false });
    b.set(doc(d, "hills", "h1", "messages", OTHER), { message: "가짜" });
    b.update(doc(d, "hills", "h1"), { cheerCount: increment(1) });
    await assertFails(b.commit());
  });
  it("80자 편지는 한글도 이모지도 보낼 수 있다", async () => {
    await assertSucceeds(cheerBatch(db(FRIEND), FRIEND, "가".repeat(80)).commit());
    await assertSucceeds(cheerBatch(db(OTHER), OTHER, "👨‍👩‍👧".repeat(20) + "🎉".repeat(60)).commit());
  });
  it("메시지가 너무 길면(400자 넘게) 못 단다", async () => {
    await assertFails(cheerBatch(db(FRIEND), FRIEND, "가".repeat(401)).commit());
  });
  it("등불(닉네임)은 누구나 보지만, 메시지는 해돋이 전에는 주인도 못 본다", async () => {
    await cheerBatch(db(FRIEND), FRIEND).commit();
    await assertSucceeds(getDocs(collection(db(OTHER), "hills", "h1", "cheers")));
    await assertFails(getDocs(collection(db(OWNER), "hills", "h1", "messages")));
    await assertFails(getDocs(collection(db(OTHER), "hills", "h1", "messages")));
    // 응원한 사람은 자기 메시지만 본다
    await assertSucceeds(getDoc(doc(db(FRIEND), "hills", "h1", "messages", FRIEND)));
  });
});

describe("해돋이와 모두의 하늘", () => {
  function sunriseBatch(d: Firestore) {
    const b = writeBatch(d);
    b.update(doc(d, "hills", "h1"), { sunriseSeen: true, sunriseSeenAt: serverTimestamp() });
    b.set(doc(d, "sky", "h1"), { ownerUid: OWNER, nickname: "해달이", character: "beom", wish: "합격하기", sunriseSeenAt: serverTimestamp(), reportCount: 0 });
    return b;
  }

  it("목표를 못 채우면 해돋이를 못 본다", async () => {
    await seedHill({ cheerCount: 4 });
    await assertFails(sunriseBatch(db(OWNER)).commit());
  });
  it("목표를 채우면 주인만 해돋이를 보고 하늘에 올린다. 그 뒤 주인은 메시지를 읽는다", async () => {
    await seedHill({ cheerCount: 5 });
    await assertFails(sunriseBatch(db(FRIEND)).commit());
    await assertSucceeds(sunriseBatch(db(OWNER)).commit());
    await assertSucceeds(getDocs(collection(db(OWNER), "hills", "h1", "messages")));
    await assertFails(getDocs(collection(db(OTHER), "hills", "h1", "messages")));
    await assertSucceeds(getDocs(collection(db(OTHER), "sky")));
  });
  it("새 우체통(목표 없음)은 만들면서 바로 모두의 소원에 올린다", async () => {
    const d = db(OWNER);
    const b = writeBatch(d);
    b.set(doc(d, "hills", "h2"), { ...hillData(), goal: 0 });
    b.set(doc(d, "sky", "h2"), { ownerUid: OWNER, nickname: "해달이", character: "beom", wish: "합격하기", sunriseSeenAt: serverTimestamp(), reportCount: 0 });
    await assertSucceeds(b.commit());
  });
  it("남의 우체통 소원은 모두의 소원에 못 올린다", async () => {
    await seedHill({ goal: 0 });
    const d = db(FRIEND);
    await assertFails(setDoc(doc(d, "sky", "h1"), { ownerUid: FRIEND, nickname: "해달이", character: "beom", wish: "합격하기", sunriseSeenAt: serverTimestamp(), reportCount: 0 }));
  });
  // 이 테스트는 2027년 1월 1일 0시(한국 시간) 전에 돌린다는 전제다
  it("새 우체통은 1월 1일 0시 전에는 편지가 아무리 많아도 해돋이를 못 보고, 주인도 편지를 못 읽는다", async () => {
    await seedHill({ goal: 0, cheerCount: 0 });
    await cheerBatch(db(FRIEND), FRIEND).commit();
    await assertFails(updateDoc(doc(db(OWNER), "hills", "h1"), { sunriseSeen: true, sunriseSeenAt: serverTimestamp() }));
    await assertFails(getDocs(collection(db(OWNER), "hills", "h1", "messages")));
  });
  it("앱이 쓰는 묶음 읽기: 최근 응원 목록, 해돋이 뒤 메시지 여러 통 한 번에", async () => {
    await seedHill({ cheerCount: 5 });
    await cheerBatch(db(FRIEND), FRIEND).commit();
    await assertSucceeds(getDocs(query(collection(db(OTHER), "hills", "h1", "cheers"), orderBy("createdAt", "desc"), limit(28))));
    const msgs = (d: Firestore) => getDocs(query(collection(d, "hills", "h1", "messages"), where(documentId(), "in", [FRIEND, OTHER])));
    await assertFails(msgs(db(OWNER)));
    await assertSucceeds(sunriseBatch(db(OWNER)).commit());
    await assertSucceeds(msgs(db(OWNER)));
    await assertFails(msgs(db(OTHER)));
  });
  it("하늘에 소원을 바꿔 올릴 수 없다", async () => {
    await seedHill({ cheerCount: 5 });
    const d = db(OWNER);
    const b = writeBatch(d);
    b.update(doc(d, "hills", "h1"), { sunriseSeen: true, sunriseSeenAt: serverTimestamp() });
    b.set(doc(d, "sky", "h1"), { ownerUid: OWNER, nickname: "해달이", character: "beom", wish: "다른 소원", sunriseSeenAt: serverTimestamp(), reportCount: 0 });
    await assertFails(b.commit());
  });
  it("신고는 한 사람 한 번만 개수를 올린다", async () => {
    await seedHill({ cheerCount: 5 });
    await sunriseBatch(db(OWNER)).commit();
    const report = (d: Firestore, uid: string) => {
      const b = writeBatch(d);
      b.set(doc(d, "reports", `h1_${uid}`), { targetId: "h1", kind: "hill", reporterUid: uid, createdAt: serverTimestamp() });
      b.update(doc(d, "sky", "h1"), { reportCount: increment(1) });
      return b;
    };
    await assertSucceeds(report(db(FRIEND), FRIEND).commit());
    await assertFails(report(db(FRIEND), FRIEND).commit());
    await assertFails(updateDoc(doc(db(OTHER), "sky", "h1"), { reportCount: increment(1) }));
  });
});

function cancelBatch(d: Firestore, uid: string) {
  const b = writeBatch(d);
  b.delete(doc(d, "hills", "h1", "cheers", uid));
  b.delete(doc(d, "hills", "h1", "messages", uid));
  b.update(doc(d, "hills", "h1"), { cheerCount: increment(-1) });
  return b;
}

describe("응원 취소", () => {
  beforeEach(() => seedHill());

  it("응원한 사람은 취소하고 다시 달 수 있다", async () => {
    await cheerBatch(db(FRIEND), FRIEND).commit();
    await assertSucceeds(cancelBatch(db(FRIEND), FRIEND).commit());
    let count: unknown;
    await env.withSecurityRulesDisabled(async (ctx) => {
      count = (await getDoc(doc(ctx.firestore() as unknown as Firestore, "hills", "h1"))).data()?.cheerCount;
    });
    if (count !== 0) throw new Error(`개수가 0으로 돌아와야 한다 (지금 ${String(count)})`);
    await assertSucceeds(cheerBatch(db(FRIEND), FRIEND).commit());
  });
  it("남의 응원은 취소 못 한다 (주인도)", async () => {
    await cheerBatch(db(FRIEND), FRIEND).commit();
    await assertFails(cancelBatch(db(OTHER), FRIEND).commit());
    await assertFails(cancelBatch(db(OWNER), FRIEND).commit());
  });
  it("응원 없이 개수만 내리거나, 개수를 두고 지우기만 할 수 없다", async () => {
    await cheerBatch(db(FRIEND), FRIEND).commit();
    await cheerBatch(db(OTHER), OTHER).commit();
    await assertFails(updateDoc(doc(db(FRIEND), "hills", "h1"), { cheerCount: increment(-1) }));
    await assertFails(deleteDoc(doc(db(FRIEND), "hills", "h1", "cheers", FRIEND)));
    await assertFails(deleteDoc(doc(db(FRIEND), "hills", "h1", "messages", FRIEND)));
    const d = db(FRIEND);
    const b = writeBatch(d);
    b.delete(doc(d, "hills", "h1", "cheers", FRIEND));
    b.delete(doc(d, "hills", "h1", "messages", FRIEND));
    b.update(doc(d, "hills", "h1"), { cheerCount: increment(-2) });
    await assertFails(b.commit());
  });
  it("주인이 숨긴 응원은 취소로 개수를 또 내릴 수 없다", async () => {
    await cheerBatch(db(FRIEND), FRIEND).commit();
    await cheerBatch(db(OTHER), OTHER).commit();
    const o = db(OWNER);
    const hb = writeBatch(o);
    hb.update(doc(o, "hills", "h1", "cheers", FRIEND), { hidden: true });
    hb.update(doc(o, "hills", "h1"), { cheerCount: increment(-1) });
    await hb.commit();
    await assertFails(cancelBatch(db(FRIEND), FRIEND).commit());
  });
});

describe("받은 응원 숨기기", () => {
  it("주인만 숨길 수 있다", async () => {
    await seedHill();
    await cheerBatch(db(FRIEND), FRIEND).commit();
    await assertFails(updateDoc(doc(db(OTHER), "hills", "h1", "cheers", FRIEND), { hidden: true }));
    const d = db(OWNER);
    const b = writeBatch(d);
    b.update(doc(d, "hills", "h1", "cheers", FRIEND), { hidden: true });
    b.update(doc(d, "hills", "h1"), { cheerCount: increment(-1) });
    await assertSucceeds(b.commit());
  });
});

describe("같은 소원", () => {
  function press(d: Firestore, uid: string, exists: boolean) {
    const b = writeBatch(d);
    b.set(doc(d, "same", "seed-dal-3", "by", uid), {});
    if (exists) b.update(doc(d, "same", "seed-dal-3"), { count: increment(1) });
    else b.set(doc(d, "same", "seed-dal-3"), { count: 1 });
    return b;
  }
  function unpress(d: Firestore, uid: string) {
    const b = writeBatch(d);
    b.delete(doc(d, "same", "seed-dal-3", "by", uid));
    b.update(doc(d, "same", "seed-dal-3"), { count: increment(-1) });
    return b;
  }

  it("한 사람 한 번 누르고, 취소할 수 있다", async () => {
    await assertSucceeds(press(db(FRIEND), FRIEND, false).commit());
    await assertSucceeds(press(db(OTHER), OTHER, true).commit());
    await assertFails(press(db(FRIEND), FRIEND, true).commit());
    await assertSucceeds(unpress(db(FRIEND), FRIEND).commit());
    await assertFails(unpress(db(FRIEND), FRIEND).commit());
  });
  it("개수만 마음대로 바꿀 수 없다", async () => {
    await press(db(FRIEND), FRIEND, false).commit();
    await assertFails(updateDoc(doc(db(OTHER), "same", "seed-dal-3"), { count: 100 }));
    await assertFails(updateDoc(doc(db(OTHER), "same", "seed-dal-3"), { count: increment(1) }));
    await assertFails(deleteDoc(doc(db(FRIEND), "same", "seed-dal-3")));
  });
});

describe("글자 수와 빈칸 (앱 입력칸과 같은 기준)", () => {
  it("한글·이모지 50자 소원은 되고 51자는 안 된다", async () => {
    await assertSucceeds(setDoc(doc(db(OWNER), "hills", "k20"), { ...hillData(), wish: "가".repeat(50) }));
    await assertSucceeds(setDoc(doc(db(OWNER), "hills", "e20"), { ...hillData(), wish: "🎉".repeat(50) }));
    await assertFails(setDoc(doc(db(OWNER), "hills", "e21"), { ...hillData(), wish: "🎉".repeat(51) }));
  });
  it("공백만 있는 닉네임·소원·메시지는 안 된다", async () => {
    await assertFails(setDoc(doc(db(OWNER), "hills", "b1"), { ...hillData(), wish: "   " }));
    await assertFails(setDoc(doc(db(OWNER), "hills", "b2"), { ...hillData(), nickname: " " }));
    await seedHill();
    await assertFails(cheerBatch(db(FRIEND), FRIEND, "   ").commit());
  });
  it("없는 캐릭터로는 못 만든다", async () => {
    await assertFails(setDoc(doc(db(OWNER), "hills", "c1"), { ...hillData(), character: "dragon" }));
  });
});

describe("빈 곳 보강", () => {
  it("숨긴 언덕에는 응원을 못 단다", async () => {
    await seedHill({ hidden: true });
    await assertFails(cheerBatch(db(FRIEND), FRIEND).commit());
  });
  it("주인이 개수를 0 아래로 못 내린다", async () => {
    await seedHill();
    await assertFails(updateDoc(doc(db(OWNER), "hills", "h1"), { cheerCount: increment(-1) }));
  });
  it("같은 소원은 하늘에 있는 소원과 씨앗 소원에만 누른다", async () => {
    const pressNew = (id: string) => {
      const d = db(FRIEND);
      const b = writeBatch(d);
      b.set(doc(d, "same", id, "by", FRIEND), {});
      b.set(doc(d, "same", id), { count: 1 });
      return b.commit();
    };
    await assertFails(pressNew("아무거나"));
    await assertFails(pressNew("h1")); // 아직 하늘에 없는 언덕
    await assertSucceeds(pressNew("seed-beom-7"));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, "sky", "h1"), { ownerUid: OWNER, reportCount: 0 });
    });
    await assertSucceeds(pressNew("h1"));
  });
  it("남의 응원 등불·메시지는 고치거나 지울 수 없다", async () => {
    await seedHill();
    await cheerBatch(db(FRIEND), FRIEND).commit();
    await assertFails(updateDoc(doc(db(FRIEND), "hills", "h1", "messages", FRIEND), { message: "바꿈" }));
    await assertFails(deleteDoc(doc(db(OWNER), "hills", "h1", "cheers", FRIEND)));
    await assertFails(deleteDoc(doc(db(OWNER), "hills", "h1")));
    await assertFails(updateDoc(doc(db(OWNER), "hills", "h1"), { character: "dal" }));
    await assertFails(updateDoc(doc(db(OWNER), "hills", "h1"), { hidden: true }));
  });
  it("신고 내용은 아무도 못 읽는다", async () => {
    await assertFails(getDocs(collection(db(OWNER), "reports")));
  });
});

describe("비밀 열쇠로 주인 되찾기", () => {
  const S1 = "a".repeat(43);
  const S2 = "b".repeat(43);
  const S3 = "c".repeat(43);
  const NEW_ME = "owner-new-uid"; // 로그인 정보가 지워져 새로 받은 uid

  /** 언덕을 만들면서 열쇠도 같이 만든다 (앱의 create와 같은 묶음) */
  function createWithKey(d: Firestore, uid: string, secret = S1) {
    const b = writeBatch(d);
    b.set(doc(d, "hills", "h1"), hillData(uid));
    b.set(doc(d, "hills", "h1", "private", "key"), { secret, by: uid });
    return b;
  }
  function claimBatch(d: Firestore, uid: string, proof: string, next = S2) {
    const b = writeBatch(d);
    b.update(doc(d, "hills", "h1"), { ownerUid: uid });
    b.update(doc(d, "hills", "h1", "private", "key"), { secret: next, proof, by: uid });
    return b;
  }

  it("언덕과 열쇠를 같이 만들 수 있고, 열쇠는 아무도 못 읽는다", async () => {
    await assertSucceeds(createWithKey(db(OWNER), OWNER).commit());
    await assertFails(getDoc(doc(db(OWNER), "hills", "h1", "private", "key")));
    await assertFails(getDoc(doc(db(OTHER), "hills", "h1", "private", "key")));
  });
  it("남의 언덕에는 열쇠를 만들 수 없고, 짧은 열쇠도 안 된다", async () => {
    await seedHill();
    await assertFails(setDoc(doc(db(OTHER), "hills", "h1", "private", "key"), { secret: S1, by: OTHER }));
    await assertFails(setDoc(doc(db(OWNER), "hills", "h1", "private", "key"), { secret: "짧다", by: OWNER }));
    // 열쇠가 없던 내 언덕에는 나중에 만들 수 있다 (열쇠 기능 전에 만든 언덕)
    await assertSucceeds(setDoc(doc(db(OWNER), "hills", "h1", "private", "key"), { secret: S1, by: OWNER }));
    // 이미 있으면 덮어쓰지 못한다
    await assertFails(setDoc(doc(db(OWNER), "hills", "h1", "private", "key"), { secret: S3, by: OWNER }));
  });
  it("열쇠를 아는 새 uid는 주인을 되찾고, 그 뒤 주인으로 해돋이를 본다", async () => {
    await createWithKey(db(OWNER), OWNER).commit();
    await assertSucceeds(claimBatch(db(NEW_ME), NEW_ME, S1).commit());
    let owner = "";
    await env.withSecurityRulesDisabled(async (ctx) => {
      owner = (await getDoc(doc(ctx.firestore() as unknown as Firestore, "hills", "h1"))).data()?.ownerUid;
    });
    if (owner !== NEW_ME) throw new Error(`주인이 바뀌지 않았어요: ${owner}`);
    // 옛 열쇠는 더 이상 안 통한다 (되찾을 때 새 열쇠로 바뀌었다)
    await assertFails(claimBatch(db(OTHER), OTHER, S1, S3).commit());
    // 새 열쇠로는 또 되찾을 수 있다
    await assertSucceeds(claimBatch(db(OWNER), OWNER, S2, S3).commit());
  });
  it("열쇠를 모르면 못 되찾는다 (틀린 열쇠, 열쇠 없이, 언덕만, 열쇠만)", async () => {
    await createWithKey(db(OWNER), OWNER).commit();
    await assertFails(claimBatch(db(OTHER), OTHER, S3).commit());
    await assertFails(updateDoc(doc(db(OTHER), "hills", "h1"), { ownerUid: OTHER }));
    await assertFails(updateDoc(doc(db(OTHER), "hills", "h1", "private", "key"), { by: OTHER }));
    await assertFails(updateDoc(doc(db(OTHER), "hills", "h1", "private", "key"), { secret: S2, by: OTHER }));
    // 열쇠는 맞혀도 언덕 주인을 안 바꾸면 열쇠만 바꿀 수 없다
    await assertFails(updateDoc(doc(db(OTHER), "hills", "h1", "private", "key"), { secret: S2, proof: S1, by: OTHER }));
  });
  it("열쇠가 없는 언덕은 아무도 못 되찾는다", async () => {
    await seedHill();
    await assertFails(updateDoc(doc(db(OTHER), "hills", "h1"), { ownerUid: OTHER }));
  });
  it("되찾을 때 다른 내용은 못 바꾸고, 내가 응원한 언덕은 못 되찾는다", async () => {
    await createWithKey(db(OWNER), OWNER).commit();
    const d = db(NEW_ME);
    const b = writeBatch(d);
    b.update(doc(d, "hills", "h1"), { ownerUid: NEW_ME, cheerCount: 99 });
    b.update(doc(d, "hills", "h1", "private", "key"), { secret: S2, proof: S1, by: NEW_ME });
    await assertFails(b.commit());
    await cheerBatch(db(FRIEND), FRIEND).commit();
    await assertFails(claimBatch(db(FRIEND), FRIEND, S1).commit());
  });
  it("모두의 소원 주인은 언덕 주인만 자기로 바꾼다", async () => {
    await createWithKey(db(OWNER), OWNER).commit();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const f = ctx.firestore() as unknown as Firestore;
      await updateDoc(doc(f, "hills", "h1"), { cheerCount: 5, sunriseSeen: true, sunriseSeenAt: new Date() });
      await setDoc(doc(f, "sky", "h1"), { ownerUid: OWNER, nickname: "해달이", character: "beom", wish: "합격하기", sunriseSeenAt: new Date(), reportCount: 0 });
    });
    await assertFails(updateDoc(doc(db(NEW_ME), "sky", "h1"), { ownerUid: NEW_ME }));
    await claimBatch(db(NEW_ME), NEW_ME, S1).commit();
    await assertSucceeds(updateDoc(doc(db(NEW_ME), "sky", "h1"), { ownerUid: NEW_ME }));
    await assertFails(updateDoc(doc(db(OTHER), "sky", "h1"), { ownerUid: OTHER }));
    // 되찾은 주인은 메시지를 읽는다
    await assertSucceeds(getDocs(collection(db(NEW_ME), "hills", "h1", "messages")));
  });
});

describe("소원 고치기", () => {
  async function seedWithSky() {
    await seedHill({ goal: 0 });
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, "sky", "h1"), { ownerUid: OWNER, nickname: "해달이", character: "beom", wish: "합격하기", sunriseSeenAt: new Date(), reportCount: 0 });
    });
  }
  function editBatch(d: Firestore, hillWish: string, skyWish: string | null = hillWish) {
    const b = writeBatch(d);
    b.update(doc(d, "hills", "h1"), { wish: hillWish });
    if (skyWish !== null) b.update(doc(d, "sky", "h1"), { wish: skyWish });
    return b;
  }

  it("주인은 언덕과 모두의 소원 글을 같이 고칠 수 있다", async () => {
    await seedWithSky();
    await assertSucceeds(editBatch(db(OWNER), "가족 모두 건강하기").commit());
  });
  it("모두의 소원에 없는 예전 언덕은 언덕 글만 고친다", async () => {
    await seedHill();
    await assertSucceeds(editBatch(db(OWNER), "가족 모두 건강하기", null).commit());
  });
  it("남은 못 고친다 (친구도, 응원한 사람도)", async () => {
    await seedWithSky();
    await assertFails(editBatch(db(FRIEND), "내가 바꾼 소원").commit());
    await cheerBatch(db(FRIEND), FRIEND).commit();
    await assertFails(editBatch(db(FRIEND), "내가 바꾼 소원").commit());
    await assertFails(updateDoc(doc(db(FRIEND), "sky", "h1"), { wish: "내가 바꾼 소원" }));
  });
  it("두 글이 다르거나, 한쪽만 고치면 안 된다", async () => {
    await seedWithSky();
    await assertFails(editBatch(db(OWNER), "가족 모두 건강하기", "다른 글").commit());
    await assertFails(editBatch(db(OWNER), "가족 모두 건강하기", null).commit());
    await assertFails(updateDoc(doc(db(OWNER), "sky", "h1"), { wish: "가족 모두 건강하기" }));
  });
  it("51자가 넘거나 빈칸이면 안 되고, 다른 내용은 같이 못 바꾼다", async () => {
    await seedWithSky();
    await assertFails(editBatch(db(OWNER), "가".repeat(51)).commit());
    await assertFails(editBatch(db(OWNER), "   ").commit());
    const d = db(OWNER);
    const b = writeBatch(d);
    b.update(doc(d, "hills", "h1"), { wish: "새 소원", cheerCount: 50 });
    b.update(doc(d, "sky", "h1"), { wish: "새 소원" });
    await assertFails(b.commit());
    const b2 = writeBatch(d);
    b2.update(doc(d, "hills", "h1"), { wish: "새 소원" });
    b2.update(doc(d, "sky", "h1"), { wish: "새 소원", reportCount: 0, nickname: "다른 이름" });
    await assertFails(b2.commit());
  });
});

describe("닉네임 고치기", () => {
  async function seedWithSky() {
    await seedHill({ goal: 0 });
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, "sky", "h1"), { ownerUid: OWNER, nickname: "해달이", character: "beom", wish: "합격하기", sunriseSeenAt: new Date(), reportCount: 0 });
    });
  }
  function nickBatch(d: Firestore, hillPatch: Record<string, string>, skyPatch: Record<string, string> | null = hillPatch) {
    const b = writeBatch(d);
    b.update(doc(d, "hills", "h1"), hillPatch);
    if (skyPatch !== null) b.update(doc(d, "sky", "h1"), skyPatch);
    return b;
  }

  it("주인은 닉네임만, 또는 닉네임과 소원을 함께 고칠 수 있다", async () => {
    await seedWithSky();
    await assertSucceeds(nickBatch(db(OWNER), { nickname: "새이름" }).commit());
    await assertSucceeds(nickBatch(db(OWNER), { nickname: "또새이름", wish: "가족 모두 건강하기" }).commit());
  });
  it("모두의 소원에 없는 예전 언덕은 언덕 닉네임만 고친다", async () => {
    await seedHill();
    await assertSucceeds(nickBatch(db(OWNER), { nickname: "새이름" }, null).commit());
  });
  it("두 곳의 닉네임이 다르거나, 한쪽만 고치면 안 된다", async () => {
    await seedWithSky();
    await assertFails(nickBatch(db(OWNER), { nickname: "새이름" }, { nickname: "다른이름" }).commit());
    await assertFails(nickBatch(db(OWNER), { nickname: "새이름" }, null).commit());
    await assertFails(updateDoc(doc(db(OWNER), "sky", "h1"), { nickname: "새이름" }));
    await assertFails(nickBatch(db(OWNER), { nickname: "새이름", wish: "새 소원" }, { nickname: "새이름" }).commit());
  });
  it("9자가 넘거나 빈칸이면 안 된다", async () => {
    await seedWithSky();
    await assertFails(nickBatch(db(OWNER), { nickname: "가".repeat(9) }).commit());
    await assertFails(nickBatch(db(OWNER), { nickname: "   " }).commit());
    await assertSucceeds(nickBatch(db(OWNER), { nickname: "가".repeat(8) }).commit());
  });
  it("남은 못 고치고, 해돋이를 본 뒤에는 주인도 못 고친다", async () => {
    await seedWithSky();
    await assertFails(nickBatch(db(FRIEND), { nickname: "내가바꿈" }).commit());
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore() as unknown as Firestore, "hills", "h1"), { sunriseSeen: true, sunriseSeenAt: new Date() });
    });
    await assertFails(nickBatch(db(OWNER), { nickname: "새이름" }).commit());
  });
});

describe("모두의 소원 바뀐 시각 (updatedAt)", () => {
  const skyData = (extra: Record<string, unknown> = {}) => ({ ownerUid: OWNER, nickname: "해달이", character: "beom", wish: "합격하기", sunriseSeenAt: serverTimestamp(), reportCount: 0, ...extra });
  const report = (d: Firestore, uid: string, stamp: unknown) => {
    const b = writeBatch(d);
    b.set(doc(d, "reports", `h1_${uid}`), { targetId: "h1", kind: "hill", reporterUid: uid, createdAt: serverTimestamp() });
    b.update(doc(d, "sky", "h1"), stamp === undefined ? { reportCount: increment(1) } : { reportCount: increment(1), updatedAt: stamp });
    return b;
  };
  const edit = (d: Firestore, stamp: unknown, name = "새이름") => {
    const b = writeBatch(d);
    b.update(doc(d, "hills", "h1"), { nickname: name });
    b.update(doc(d, "sky", "h1"), stamp === undefined ? { nickname: name } : { nickname: name, updatedAt: stamp });
    return b;
  };

  it("새 앱은 올릴 때 서버 시각으로 쓰고, 예전 앱처럼 안 써도 된다. 가짜 시각은 안 된다", async () => {
    await seedHill({ goal: 0 });
    await assertFails(setDoc(doc(db(OWNER), "sky", "h1"), skyData({ updatedAt: new Date(2030, 0, 1) })));
    await assertSucceeds(setDoc(doc(db(OWNER), "sky", "h1"), skyData({ updatedAt: serverTimestamp() })));
    await env.clearFirestore();
    await seedHill({ goal: 0 });
    await assertSucceeds(setDoc(doc(db(OWNER), "sky", "h1"), skyData()));
  });
  it("신고할 때 바뀐 시각을 같이 쓸 수 있고, 예전 앱처럼 안 써도 된다", async () => {
    await seedHill({ goal: 0 });
    await setDoc(doc(db(OWNER), "sky", "h1"), skyData({ updatedAt: serverTimestamp() }));
    await assertFails(report(db(FRIEND), FRIEND, new Date(2030, 0, 1)).commit());
    await assertSucceeds(report(db(FRIEND), FRIEND, serverTimestamp()).commit());
    await assertSucceeds(report(db(OTHER), OTHER, undefined).commit());
  });
  it("고칠 때 바뀐 시각을 같이 쓸 수 있고, 바뀐 시각이 있는 소원도 예전 앱으로 고칠 수 있다", async () => {
    await seedHill({ goal: 0 });
    await setDoc(doc(db(OWNER), "sky", "h1"), skyData({ updatedAt: serverTimestamp() }));
    await assertFails(edit(db(OWNER), new Date(2030, 0, 1)).commit());
    await assertSucceeds(edit(db(OWNER), serverTimestamp()).commit());
    await assertSucceeds(edit(db(OWNER), undefined, "예전앱이름").commit());
  });
  it("남은 바뀐 시각만 따로 바꿀 수 없다", async () => {
    await seedHill({ goal: 0 });
    await setDoc(doc(db(OWNER), "sky", "h1"), skyData({ updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db(FRIEND), "sky", "h1"), { updatedAt: serverTimestamp() }));
  });
});

describe("해돋이 뒤 소원 수정", () => {
  it("해돋이를 본 언덕은 주인도 소원을 못 바꾼다", async () => {
    await seedHill({ goal: 0, sunriseSeen: true, sunriseSeenAt: new Date() });
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, "sky", "h1"), { ownerUid: OWNER, nickname: "해달이", character: "beom", wish: "합격하기", sunriseSeenAt: new Date(), reportCount: 0 });
    });
    const d = db(OWNER);
    const b = writeBatch(d);
    b.update(doc(d, "hills", "h1"), { wish: "새 소원" });
    b.update(doc(d, "sky", "h1"), { wish: "새 소원" });
    await assertFails(b.commit());
    await assertFails(updateDoc(doc(d, "sky", "h1"), { wish: "새 소원" }));
  });
});

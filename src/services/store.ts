import { platform } from "../platform";
import { LocalHillStore, type HillStore } from "./hills";

/**
 * 어떤 저장소를 쓸지 정하고, 나를 구분하는 값(myKey)을 준비한다.
 *  - .env에 Firebase 설정이 있으면: Firestore + 익명 로그인 uid
 *  - 없거나 ?local 이면: 이 기기에만 저장하는 흉내 서버 + 기기 키
 */
export let hills: HillStore = new LocalHillStore();
export let usingFirebase = false;

export async function initStore(): Promise<string> {
  const { firebaseEnabled } = await import("./firebase");
  if (firebaseEnabled && !new URLSearchParams(location.search).has("local")) {
    const [{ firebase, signIn }, { FirebaseHillStore }] = await Promise.all([import("./firebase"), import("./firebaseHills")]);
    const uid = await signIn();
    hills = new FirebaseHillStore(firebase().db, () => uid);
    usingFirebase = true;
    return uid;
  }
  return platform.getUserKey();
}

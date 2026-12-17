import { devFlag, platform } from "../platform";
import { LocalHillStore, type HillStore } from "./hills";

/**
 * 어떤 저장소를 쓸지 정하고, 나를 구분하는 값(myKey)을 준비한다.
 *  - 출시 빌드: Firestore(실제 서버) + 익명 로그인 uid
 *  - 개발 서버(npm run dev): 기본은 이 기기에만 저장하는 흉내 서버 + 기기 키.
 *    출시된 앱과 같은 서버라서, 테스트 데이터가 섞이지 않게 일부러 켤 때만 서버를 쓴다
 *      ?emu  → 이 맥의 에뮬레이터(가짜 Firestore)
 *      ?prod → 실제 서버 (출시된 앱에 그대로 보인다. 조심해서 쓴다)
 *  - .env에 Firebase 설정이 없으면: 늘 흉내 서버
 */
export let hills: HillStore = new LocalHillStore();
export let usingFirebase = false;

export async function initStore(): Promise<string> {
  const { firebaseEnabled } = await import("./firebase");
  const useServer = firebaseEnabled && (!import.meta.env.DEV || devFlag("emu") || devFlag("prod"));
  if (useServer) {
    if (import.meta.env.DEV && devFlag("prod")) console.warn("[해맞이 소원] ?prod: 실제 서버에 저장해요. 출시된 앱에 그대로 보여요");
    const [{ firebase, signIn, reconnectOnResume }, { FirebaseHillStore }] = await Promise.all([import("./firebase"), import("./firebaseHills")]);
    const uid = await signIn();
    reconnectOnResume();
    hills = new FirebaseHillStore(firebase().db, () => uid);
    usingFirebase = true;
    return uid;
  }
  return platform.getUserKey();
}

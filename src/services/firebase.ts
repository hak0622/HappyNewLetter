import { initializeApp, type FirebaseApp } from "firebase/app";
import {
  browserLocalPersistence,
  browserSessionPersistence,
  connectAuthEmulator,
  indexedDBLocalPersistence,
  initializeAuth,
  signInAnonymously,
  type Auth,
} from "firebase/auth";
import {
  connectFirestoreEmulator,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from "firebase/firestore";

/**
 * Firebase 연결.
 * 설정값은 .env(VITE_FIREBASE_*)에서 읽는다. 값이 없으면 null → 이 기기에만 저장하는 흉내 서버를 쓴다.
 * 사람 구분은 익명 로그인 uid (화면에 로그인 창은 없다).
 */

const env = import.meta.env;
const config = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
};

export const firebaseEnabled = !!(config.apiKey && config.projectId && config.appId);

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;

export function firebase(): { app: FirebaseApp; auth: Auth; db: Firestore } {
  if (!firebaseEnabled) throw new Error("Firebase 설정이 없어요 (.env)");
  if (!app) {
    const params = new URLSearchParams(location.search);
    const emu = import.meta.env.DEV && params.has("emu");
    // 에뮬레이터는 demo- 프로젝트로 돌린다 (실제 프로젝트에 닿지 않게)
    // 앱 이름도 따로 둬서 에뮬레이터 로그인 정보가 실제 로그인 정보와 섞이지 않게 한다
    app = emu ? initializeApp({ ...config, projectId: "demo-haemaji" }, "emulator") : initializeApp(config);
    // 개발용 ?visit 탭은 탭마다 다른 사람(친구)으로 친다
    const persistence = params.has("visit") ? [browserSessionPersistence] : [indexedDBLocalPersistence, browserLocalPersistence];
    auth = initializeAuth(app, { persistence });
    // 기기 저장(오프라인 캐시): 다시 열었을 때 바뀐 것만 서버에서 받아 읽기 횟수를 아낀다.
    // 개발용 ?visit(탭마다 다른 사람), ?emu 에서는 탭끼리 섞이지 않게 메모리에만 둔다
    const localCache =
      emu || params.has("visit") ? memoryLocalCache() : persistentLocalCache({ tabManager: persistentMultipleTabManager() });
    db = initializeFirestore(app, { localCache });
    // 개발용: ?emu 이면 로컬 에뮬레이터에 붙는다 (npm run emulators)
    if (emu) {
      connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
      connectFirestoreEmulator(db, "127.0.0.1", 8080);
    }
  }
  return { app: app!, auth: auth!, db: db! };
}

/** 익명 로그인하고 uid를 돌려준다 (이미 로그인돼 있으면 그대로) */
export async function signIn(): Promise<string> {
  const { auth } = firebase();
  await auth.authStateReady();
  if (auth.currentUser) return auth.currentUser.uid;
  const cred = await signInAnonymously(auth);
  return cred.user.uid;
}

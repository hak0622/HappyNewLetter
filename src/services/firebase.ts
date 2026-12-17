import { devFlag, inToss, isTestHost } from "../platform/launch";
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
  disableNetwork,
  enableNetwork,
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
/**
 * 콘솔 테스트 버전(private-apps 주소)은 테스트 서버(VITE_FIREBASE_TEST_*)를 쓴다.
 * 테스트 서버 설정이 없으면 실제 서버로 가지 않고 이 기기에만 저장한다 (테스트 데이터가 출시 앱에 섞이지 않게)
 */
const config = isTestHost
  ? {
      apiKey: env.VITE_FIREBASE_TEST_API_KEY,
      authDomain: env.VITE_FIREBASE_TEST_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_TEST_PROJECT_ID,
      storageBucket: env.VITE_FIREBASE_TEST_STORAGE_BUCKET,
      messagingSenderId: env.VITE_FIREBASE_TEST_MESSAGING_SENDER_ID,
      appId: env.VITE_FIREBASE_TEST_APP_ID,
    }
  : {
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
    const emu = devFlag("emu");
    const visit = devFlag("visit");
    // 에뮬레이터는 demo- 프로젝트로 돌린다 (실제 프로젝트에 닿지 않게)
    // 앱 이름도 따로 둬서 에뮬레이터 로그인 정보가 실제 로그인 정보와 섞이지 않게 한다
    app = emu ? initializeApp({ ...config, projectId: "demo-haemaji" }, "emulator") : initializeApp(config);
    // 개발용 ?visit 탭은 탭마다 다른 사람(친구)으로 친다
    // 로그인 정보는 localStorage에 먼저 둔다. 아이폰 웹뷰의 IndexedDB는 앱이 뒤로 갔다 오면 멈출 수 있어서다.
    // 예전에 IndexedDB에 저장된 로그인 정보는 SDK가 찾아서 localStorage로 옮겨 준다 (같은 사람 그대로)
    const persistence = visit ? [browserSessionPersistence] : [browserLocalPersistence, indexedDBLocalPersistence];
    auth = initializeAuth(app, { persistence });
    // 기기 저장(오프라인 캐시): 다시 열었을 때 바뀐 것만 서버에서 받아 읽기 횟수를 아낀다.
    // 개발용 ?visit(탭마다 다른 사람), ?emu 에서는 탭끼리 섞이지 않게 메모리에만 둔다
    // 토스 앱에서는 기기 저장(IndexedDB)을 쓰지 않고 메모리에만 둔다.
    // 아이폰 웹뷰는 앱이 뒤로 갔다 오면 IndexedDB 연결이 끊기고 다시 열 때 멈추는 문제가 있어,
    // 그러면 같은 소원·편지 보내기 같은 쓰기가 끝나지 않고 "서버에 연결하지 못했어요"만 뜬다 (2026-12-17 문의)
    const localCache =
      emu || visit || inToss ? memoryLocalCache() : persistentLocalCache({ tabManager: persistentMultipleTabManager() });
    // 토스 앱 웹뷰에서는 실시간 연결(스트리밍)이 중간에 막혀 수십 초씩 기다리는 일이 있다
    // → 처음부터 짧은 요청을 이어 보내는 방식(long polling)으로 연결한다
    db = initializeFirestore(app, inToss ? { localCache, experimentalForceLongPolling: true } : { localCache });
    // 개발용: ?emu 이면 로컬 에뮬레이터에 붙는다 (npm run emulators)
    if (emu) {
      connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
      connectFirestoreEmulator(db, "127.0.0.1", 8080);
    }
  }
  return { app: app!, auth: auth!, db: db! };
}

/**
 * 앱이 뒤로 갔다가(다른 앱, 화면 꺼짐) 돌아오면 서버 연결을 새로 맺는다.
 * 오래 멈춰 있던 연결이 그대로 남아 쓰기·읽기가 응답 없이 기다리는 일을 막는다
 */
let hiddenAt = 0;
export function reconnectOnResume(): void {
  if (typeof document === "undefined") return;
  document.addEventListener("visibilitychange", () => {
    if (!db) return;
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      return;
    }
    if (!hiddenAt || Date.now() - hiddenAt < 20_000) return;
    hiddenAt = 0;
    const d = db;
    void disableNetwork(d)
      .then(() => enableNetwork(d))
      .catch(() => {});
  });
}

/** 익명 로그인하고 uid를 돌려준다 (이미 로그인돼 있으면 그대로) */
export async function signIn(): Promise<string> {
  const { auth } = firebase();
  await auth.authStateReady();
  if (auth.currentUser) return auth.currentUser.uid;
  const cred = await signInAnonymously(auth);
  return cred.user.uid;
}

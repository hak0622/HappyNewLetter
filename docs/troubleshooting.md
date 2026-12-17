# 문제 해결 기록

## 2026-12-17 · 아이폰에서 앱이 뒤로 갔다 오면 서버 쓰기가 멈춤

### 증상
- 출시 앱(-20)을 쓰던 사용자 문의.
  - "같은 소원 빌기 버튼 누르면 '같은 소원을 저장하지 못했어요. 잠시 후 다시 눌러 주세요'가 뜬다"
  - "편지를 쓰면 '서버에 연결하지 못했어요'가 뜬다"
- 모두의 소원 목록과 카드는 멀쩡히 보였다. 그래서 겉으로는 인터넷이 되는 것처럼 보였다.
- 아이폰이었고, 캡처 위쪽에 "◀ Instagram"이 보였다. 다른 앱을 오가다 들어온 상황이었다.

### 확인한 것 (원인이 아니었던 것)
- **서버**: 로그인 없이 Firestore REST에 요청해 봤다. 0.1초 만에 `403 PERMISSION_DENIED`로 답했다. 서버는 살아 있었다. 데이터는 읽히지 않고 계정도 만들어지지 않는 방법이다.
  - 사용량 초과였다면 `429 RESOURCE_EXHAUSTED`로 답했을 것이다.
- **로그인 서버**: `accounts:lookup`에 가짜 토큰을 보냈다. `400 INVALID_ID_TOKEN`으로 답했고, 키 제한도 정상이었다.
- **사용량**: 하루 사용자 7명이라 무료 한도와 거리가 멀었다.
- **규칙·코드 변경**: 그날 출시나 규칙 배포는 없었다.

### 원인
- 두 문구는 모두 **쓰기가 정해진 시간 안에 끝나지 않을 때** 뜬다.
  - 같은 소원은 12초(`setSame` → `withTimeout(batch.commit(), GET_TIMEOUT_MS)`), 편지도 12초다.
  - 서버가 거절했다면 다른 문구가 떴을 것이다.
- 토스 앱에서 Firestore 오프라인 캐시를 IndexedDB에 두고 있었다.
  - 설정: `persistentLocalCache` + `persistentSingleTabManager({ forceOwnership: true })`
  - Firebase Auth도 IndexedDB를 먼저 썼다: `indexedDBLocalPersistence`가 첫째.
- 아이폰 WKWebView에는 알려진 문제가 있다. 앱이 뒤로 갔다가 다시 앞으로 오면 IndexedDB 연결이 끊기고, 다시 열 때 응답 없이 멈춘다.
  - 이러면 Firestore 쓰기는 IndexedDB의 쓰기 대기열에 들어간 채로 서버로 가지 못한다. 그래서 시간 초과만 난다.
  - 목록은 토스 네이티브 저장소(`skyCache`)에 따로 저장해 둔 것을 보여 줘서 멀쩡해 보였다.
- 참고:
  - firebase-js-sdk issue #8068: iOS에서 백그라운드 → 포그라운드 뒤 동기화가 멈춤
  - WebKit 버그 197050: 포그라운드로 돌아온 뒤 IndexedDB를 다시 열면 요청이 멈춤
  - WebKit 버그 202705: Firestore 팀이 신고한 건. 백그라운드에서 IDB 서버가 멈춤
  - WebKit 버그 277615: IndexedDB 연결이 저절로 닫히고 다시 안 열림

### 고친 것 (커밋 "fix: 아이폰에서 앱이 뒤로 갔다 오면 서버 쓰기가 멈추는 문제")
1. **토스 앱에서는 Firestore 캐시를 메모리에만 둔다** (`memoryLocalCache`). — `src/services/firebase.ts`
   - 브라우저 개발 환경은 예전처럼 `persistentLocalCache` + 여러 탭 관리를 쓴다.
2. **로그인 정보는 localStorage를 먼저 쓴다**: `[browserLocalPersistence, indexedDBLocalPersistence]`
   - IndexedDB에 있던 예전 로그인 정보는 SDK의 `PersistenceUserManager.create`가 찾아서 localStorage로 옮긴다. 그래서 uid가 바뀌지 않는다.
   - IndexedDB가 멈춰 있으면 2.5초 뒤 넘어간다(`_probeAvailability`). 그래서 시작 화면에서 멈추지 않는다.
3. **앱이 20초 넘게 뒤로 가 있다 돌아오면 서버 연결을 새로 맺는다**: `reconnectOnResume()`
   - `visibilitychange` → `disableNetwork` → `enableNetwork` 순서다.
4. 시간 초과 문구를 원인이 보이게 바꿨다.
   - 편지·우체통: "인터넷 연결이 불안정해요. 잠시 후 다시 시도해 주세요"
   - 같은 소원: "같은 소원을 저장하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요"

### 이렇게 바꿔서 생기는 일 (읽기 수)
- 앱을 다시 켤 때 기기 캐시가 없다. 그래서 다음은 서버에서 다시 읽는다.
  - 편지가 열린 뒤의 편지 내용: 편지 수만큼
  - 받은 편지 전체 목록: 28통이 넘을 때
- 모두의 소원 목록과 같은 소원 개수는 토스 네이티브 저장소에 따로 저장한다. 그래서 그대로다.
- 하루 사용자가 수백 명이어도 무료 한도(하루 읽기 5만) 안이다. 쓰기가 멈추는 문제를 막는 것을 먼저 택했다.

### 확인 방법
- 테스트 버전을 연 채로 다른 앱에 1분쯤 갔다가 돌아온다. 그 뒤 같은 소원 누르기, 편지 보내기, 소원 수정이 바로 되는지 본다.

### 다음에 비슷한 문의가 오면
- 서버가 살아 있는지 먼저 본다(위 REST 확인). 그다음 이 기록을 본다.
- 사용자에게 안내할 것: 토스 앱을 완전히 껐다 다시 열기, 와이파이와 데이터를 바꿔 보기, VPN·광고 차단 끄기.

---

## 2026-12-17 · 아이폰에서 소원 수정 창이 처음에 위로 잘림

### 증상
- "수정"을 누르면 수정 창의 윗부분(제목·입력칸)이 화면 밖으로 잘렸다.
- 글자를 한 번 치면 제자리로 내려왔다.

### 원인
- 아이폰은 키보드가 올라오면 입력칸이 보이게 화면 전체(visual viewport)를 위로 밀어 올린다. 이때 `visualViewport.offsetTop`이 0보다 커진다.
- 같은 순간 앱도 `.screen.keyboard`로 창을 위쪽에 붙였다. 그래서 두 번 올라갔다.
- 글자를 치면 아이폰이 커서 위치를 다시 계산하면서 밀어 올린 것을 되돌렸다.

### 고친 것
- `src/ui/screens.ts`: `visualViewport`의 `resize`와 `scroll`, 새 창이 붙을 때마다 `--vv-top`과 `--vv-h`를 기록한다.
- `src/style.css`: 입력이 있는 창(`.screen.dim.keyboard`, `.screen.snow.keyboard`)만 키보드 위 보이는 영역에 맞춰 놓는다.
  - 뒤에 깔린 우체통 화면은 크기를 바꾸지 않는다. 배경 그림이 흔들리지 않게 하려는 것이다.
- 안드로이드는 키보드가 올라오면 웹뷰 크기가 같이 줄어들어 이 문제가 없다. 이 기준(`vv.height < innerHeight * 0.78`)으로는 켜지지 않는다.

/** HTML 화면(UI)과 Phaser 게임 사이에서 주고받는 이벤트 */
export interface BridgeEvents {
  /** 남은 거리(m) */
  progress: { remaining: number };
  /** 도착 연출에서 캐릭터가 사라진 화면 위치(CSS px) */
  arrived: { x: number; y: number };
  /** 게임 씬 준비 완료 */
  ready: undefined;
}

type Handler<T> = (payload: T) => void;

class Bridge {
  private handlers = new Map<keyof BridgeEvents, Set<Handler<never>>>();

  on<K extends keyof BridgeEvents>(type: K, fn: Handler<BridgeEvents[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(fn as Handler<never>);
    return () => set.delete(fn as Handler<never>);
  }

  emit<K extends keyof BridgeEvents>(type: K, payload: BridgeEvents[K]): void {
    this.handlers.get(type)?.forEach((fn) => (fn as Handler<BridgeEvents[K]>)(payload));
  }
}

export const bridge = new Bridge();

/** 화면 버튼·키보드 입력 상태. UI가 쓰고 게임이 읽는다 */
export const input = {
  left: false,
  right: false,
  jump: false,
  /** 점프 버튼을 새로 누른 순간(게임이 읽고 false로 되돌림) */
  jumpPressed: false,
};

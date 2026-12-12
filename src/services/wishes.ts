import { SEED_WISHES } from "../data/seedWishes";
import type { CharacterId } from "../data/characters";
import { prefs, updatePrefs } from "./prefs";
import { WishQueue, type Wish } from "./wishQueue";

/**
 * 소원 데이터 출처. 지금은 기기 안(씨앗 + 내 소원)만 쓴다.
 * 2단계에서 Firestore 구현(최근 소원 폴링, 저장, 신고)을 여기에 붙인다.
 */
export interface WishSource {
  /** 최근 소원 가져오기 (서버) */
  fetchRecent(): Promise<Wish[]>;
  /** 내 소원 저장 */
  submit(wish: Omit<Wish, "id">): Promise<void>;
  /** 신고 */
  report(id: string): Promise<void>;
}

const localSource: WishSource = {
  async fetchRecent() {
    return [];
  },
  async submit() {},
  async report() {},
};

export const POST_COOLDOWN_MS = 60_000;

export class WishService {
  readonly queue = new WishQueue();

  constructor(private source: WishSource = localSource) {
    this.queue.add(SEED_WISHES);
    for (const id of prefs().reportedIds) this.queue.hide(id);
  }

  /** 도배 방지: 마지막 작성 후 남은 대기 시간(ms) */
  cooldownLeft(now = Date.now()): number {
    return Math.max(0, prefs().lastWishAt + POST_COOLDOWN_MS - now);
  }

  /**
   * 내 소원을 레인에 바로 넣고 저장을 시도한다. 저장 실패해도 레인에는 남는다.
   * 도배 방지: 마지막으로 보낸 지 1분이 안 됐으면 내 화면에만 보이고 서버에는 보내지 않는다
   * (한 판이 보통 1분 넘게 걸려서 정상 플레이에서는 거의 걸리지 않는다).
   */
  async addMine(nickname: string, wish: string, character: CharacterId): Promise<{ wish: Wish; sent: boolean }> {
    const mine: Wish = { id: `mine-${Date.now()}`, nickname, wish, character, mine: true };
    // 같은 소원을 여러 번 보내면 레인에 같은 카드가 여러 장 돌지 않게 옛것을 뺀다
    for (const old of this.queue.find((w) => !!w.mine && w.wish === wish)) this.queue.remove(old.id);
    this.queue.add([mine]);
    const sent = this.cooldownLeft() === 0;
    if (sent) {
      await updatePrefs({ lastWishAt: Date.now() });
      this.source.submit({ nickname, wish, character }).catch(() => {});
    }
    return { wish: mine, sent };
  }

  async report(id: string): Promise<void> {
    this.queue.hide(id);
    const reportedIds = [...prefs().reportedIds, id].slice(-500);
    await updatePrefs({ reportedIds });
    if (!id.startsWith("seed-") && !id.startsWith("mine-")) {
      this.source.report(id).catch(() => {});
    }
  }
}

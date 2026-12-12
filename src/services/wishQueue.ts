import type { CharacterId } from "../data/characters";

export interface Wish {
  id: string;
  nickname: string;
  wish: string;
  character: CharacterId;
  /** 운영자가 미리 넣어 둔 씨앗 소원 */
  seed?: boolean;
  /** 이 기기 사용자가 쓴 소원 */
  mine?: boolean;
}

/**
 * 소원 레인에 흘려보낼 순서를 정한다.
 * - 새로 들어온 소원(내 소원, 서버에서 새로 받은 소원)을 먼저 보여 준다
 * - 그 뒤에는 전체 풀에서 고르되, 최근에 보여 준 소원은 다시 고르지 않는다
 * - 숨긴(신고한) 소원은 고르지 않는다
 */
export class WishQueue {
  private pool = new Map<string, Wish>();
  private fresh: string[] = [];
  private recent: string[] = [];
  private hidden = new Set<string>();

  constructor(private random: () => number = Math.random) {}

  get size(): number {
    return this.pool.size - [...this.hidden].filter((id) => this.pool.has(id)).length;
  }

  /** 풀에 소원을 더한다. 처음 보는 소원이고 priority가 true면 먼저 보여 줄 목록에 넣는다 */
  add(wishes: readonly Wish[], priority = false): void {
    for (const w of wishes) {
      const isNew = !this.pool.has(w.id);
      this.pool.set(w.id, w);
      if (isNew && priority && !this.hidden.has(w.id)) this.fresh.push(w.id);
    }
  }

  /** 풀에서 완전히 뺀다 (같은 내용의 내 소원을 새로 쓸 때 옛것 정리) */
  remove(id: string): void {
    this.pool.delete(id);
    this.fresh = this.fresh.filter((f) => f !== id);
  }

  /** 조건에 맞는 소원 목록 */
  find(pred: (w: Wish) => boolean): Wish[] {
    return [...this.pool.values()].filter(pred);
  }

  /** 레인에 직접 넣은 소원도 '최근에 보여 줌'으로 기록해 곧바로 다시 뽑히지 않게 한다 */
  markShown(id: string): void {
    this.fresh = this.fresh.filter((f) => f !== id);
    if (this.pool.has(id)) this.remember(this.pool.get(id)!);
  }

  hide(id: string): void {
    this.hidden.add(id);
    this.fresh = this.fresh.filter((f) => f !== id);
  }

  /** 다음에 보여 줄 소원. 보여 줄 게 없으면 null */
  next(): Wish | null {
    while (this.fresh.length) {
      const id = this.fresh.shift()!;
      const w = this.pool.get(id);
      if (w && !this.hidden.has(id)) return this.remember(w);
    }
    const visible = [...this.pool.values()].filter((w) => !this.hidden.has(w.id));
    if (!visible.length) return null;
    // 최근 목록 길이는 풀의 절반까지만 (풀이 작아도 계속 돌 수 있게)
    const avoid = Math.min(20, Math.floor(visible.length / 2));
    const recentSet = new Set(this.recent.slice(-avoid));
    const candidates = visible.filter((w) => !recentSet.has(w.id));
    const list = candidates.length ? candidates : visible;
    return this.remember(list[Math.floor(this.random() * list.length)]);
  }

  private remember(w: Wish): Wish {
    this.recent.push(w.id);
    if (this.recent.length > 50) this.recent.shift();
    return w;
  }
}

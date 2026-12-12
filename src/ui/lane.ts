import type { WishQueue, Wish } from "../services/wishQueue";
import { h, wishCard } from "./dom";

interface LaneCard {
  el: HTMLElement;
  anim: Animation;
  width: number;
  wish: Wish;
}

const SPEED = 60; // px/s
const GAP = 36; // 같은 줄에서 카드 사이 간격(px)

/**
 * 위쪽 소원 레인. 카드가 오른쪽에서 왼쪽으로 흘러가다 끝에서 사라진다.
 * Web Animations API를 써서 탭하면 전체를 멈출 수 있게 한다.
 */
export class Lane {
  private rows: HTMLElement[] = [];
  private cards: LaneCard[][] = [];
  private raf = 0;
  private paused = false;
  private running = false;
  /** 내 소원이 들어올 자리를 비워 두는 줄 (이 줄에는 새 카드를 넣지 않는다) */
  private reserved = new Set<number>();

  constructor(
    private root: HTMLElement,
    private queue: WishQueue,
    private onTap: (w: Wish) => void,
  ) {
    this.build();
    window.addEventListener("resize", () => this.build());
  }

  private build(): void {
    const keep = this.running;
    this.stop();
    this.root.replaceChildren();
    const rowCount = 2;
    this.rows = Array.from({ length: rowCount }, () => h("div", { class: "lane-row" }));
    this.cards = this.rows.map(() => []);
    this.root.append(...this.rows);
    if (keep) this.start();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    // 처음에는 화면 중간부터 카드가 보이게 한 장씩 미리 깔아 둔다
    this.rows.forEach((_, i) => this.spawn(i, this.root.clientWidth * (i === 0 ? 0.35 : 0.7)));
    const tick = () => {
      this.raf = requestAnimationFrame(tick);
      if (this.paused || document.hidden) return;
      this.rows.forEach((_, i) => this.fill(i));
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop(): void {
    this.running = false;
    this.reserved.clear();
    cancelAnimationFrame(this.raf);
    this.cards.flat().forEach((c) => c.anim.cancel());
    this.cards = this.rows.map(() => []);
    this.rows.forEach((r) => r.replaceChildren());
  }

  pause(): void {
    this.paused = true;
    this.root.classList.add("paused");
    this.cards.flat().forEach((c) => c.anim.pause());
  }

  resume(): void {
    this.paused = false;
    this.root.classList.remove("paused");
    this.cards.flat().forEach((c) => c.anim.play());
  }

  /** 지정한 소원 카드를 레인에서 지운다 (신고) */
  remove(id: string): void {
    this.cards.forEach((row) =>
      row.filter((c) => c.wish.id === id).forEach((c) => {
        c.anim.cancel();
        c.el.remove();
      }),
    );
    this.cards = this.cards.map((row) => row.filter((c) => c.wish.id !== id));
  }

  /** 오른쪽 끝 여백: 가장자리 흐림(마스크) 구간을 피해 카드가 또렷하게 보이는 위치 */
  private rightMargin(): number {
    return Math.round(this.root.clientWidth * 0.07);
  }

  /**
   * 내 소원이 합류할 자리를 예약한다. 오른쪽 끝이 가장 먼저 비는 줄을 고르고,
   * 그 줄에는 다른 카드가 새로 들어오지 않게 막는다. 반환: 줄 번호와 카드가 놓일 화면 중심 좌표
   */
  reserveSlot(cardWidth: number): { row: number; x: number; y: number; waitMs: number } {
    const laneW = this.root.clientWidth;
    let row = 0;
    let best = Infinity;
    this.cards.forEach((list, i) => {
      const last = list[list.length - 1];
      const edge = last ? this.trailingEdge(last, laneW) : -Infinity;
      if (edge < best) {
        best = edge;
        row = i;
      }
    });
    this.reserved.add(row);
    const r = this.rows[row].getBoundingClientRect();
    // 앞 카드가 지나가 자리가 나기까지 걸리는 시간 (이 줄에는 새 카드가 안 들어오니 예측 가능)
    const startX = laneW - this.rightMargin() - cardWidth;
    const waitMs = Math.max(0, ((best - (startX - GAP)) / SPEED) * 1000);
    return { row, x: r.left + laneW - this.rightMargin() - cardWidth / 2, y: r.top + r.height / 2, waitMs };
  }

  /** 예약한 줄 오른쪽 끝에 앞 카드와 간격이 생기면 내 소원을 그 자리에 넣는다 */
  placeReserved(row: number, w: Wish, cardWidth: number): Promise<void> {
    return new Promise((resolve) => {
      const tryPlace = () => {
        const laneW = this.root.clientWidth;
        const startX = laneW - this.rightMargin() - cardWidth;
        const list = this.cards[row];
        const last = list[list.length - 1];
        if (!last || this.trailingEdge(last, laneW) <= startX - GAP) {
          this.spawn(row, startX, w);
          this.queue.markShown(w.id);
          this.reserved.delete(row);
          resolve();
        } else {
          requestAnimationFrame(tryPlace);
        }
      };
      tryPlace();
    });
  }

  private trailingEdge(c: LaneCard, laneW: number): number {
    const t = Number(c.anim.currentTime ?? 0) / 1000;
    const start = Number((c.el.dataset.startX as string | undefined) ?? laneW);
    return start - SPEED * t + c.width;
  }

  private fill(row: number): void {
    if (this.reserved.has(row)) return;
    const laneW = this.root.clientWidth;
    const list = this.cards[row];
    const last = list[list.length - 1];
    if (!last || this.trailingEdge(last, laneW) < laneW - GAP) this.spawn(row);
  }

  private spawn(row: number, startX?: number, forced?: Wish): void {
    const w = forced ?? this.queue.next();
    if (!w) return;
    const laneW = this.root.clientWidth;
    const el = wishCard(w);
    el.style.transform = `translate(${laneW}px, -50%)`;
    this.rows[row].append(el);
    const width = el.offsetWidth;
    const from = startX ?? laneW;
    el.dataset.startX = String(from);
    const distance = from + width;
    const anim = el.animate(
      [{ transform: `translate(${from}px, -50%)` }, { transform: `translate(${-width}px, -50%)` }],
      { duration: (distance / SPEED) * 1000, easing: "linear", fill: "forwards" },
    );
    if (this.paused) anim.pause();
    const card: LaneCard = { el, anim, width, wish: w };
    this.cards[row].push(card);
    anim.onfinish = () => {
      el.remove();
      this.cards[row] = this.cards[row].filter((c) => c !== card);
    };
    el.addEventListener("click", () => this.onTap(w));
  }
}

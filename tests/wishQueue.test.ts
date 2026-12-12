import { describe, expect, it } from "vitest";
import { WishQueue, type Wish } from "../src/services/wishQueue";

const make = (n: number): Wish[] =>
  Array.from({ length: n }, (_, i) => ({ id: `w${i}`, nickname: "n", wish: `소원${i}`, character: "dal" as const }));

describe("WishQueue", () => {
  it("우선 소원을 먼저 보여 준다", () => {
    const q = new WishQueue();
    q.add(make(10));
    q.add([{ id: "new", nickname: "나", wish: "새 소원", character: "beom" }], true);
    expect(q.next()?.id).toBe("new");
  });

  it("최근에 보여 준 소원을 연달아 고르지 않는다", () => {
    const q = new WishQueue();
    q.add(make(40));
    const seen: string[] = [];
    for (let i = 0; i < 200; i++) seen.push(q.next()!.id);
    for (let i = 1; i < seen.length; i++) {
      const window = seen.slice(Math.max(0, i - 20), i);
      expect(window).not.toContain(seen[i]);
    }
  });

  it("풀이 작아도 계속 돈다", () => {
    const q = new WishQueue();
    q.add(make(1));
    expect(q.next()?.id).toBe("w0");
    expect(q.next()?.id).toBe("w0");
  });

  it("숨긴 소원은 고르지 않는다", () => {
    const q = new WishQueue();
    q.add(make(3));
    q.hide("w0");
    q.hide("w1");
    for (let i = 0; i < 10; i++) expect(q.next()?.id).toBe("w2");
    q.hide("w2");
    expect(q.next()).toBeNull();
  });
});

describe("내 소원 중복 방지", () => {
  it("레인에 직접 넣은 소원은 바로 다시 뽑히지 않는다", () => {
    const q = new WishQueue(() => 0);
    const list = Array.from({ length: 10 }, (_, i) => ({ id: `w${i}`, nickname: "a", wish: `소원${i}`, character: "yangyang" as const }));
    q.add(list);
    q.markShown("w0");
    for (let i = 0; i < 5; i++) expect(q.next()?.id).not.toBe("w0");
  });

  it("remove로 뺀 소원은 다시 나오지 않는다", () => {
    const q = new WishQueue();
    q.add([{ id: "m1", nickname: "a", wish: "같은 소원", character: "yangyang", mine: true }]);
    q.remove("m1");
    expect(q.next()).toBeNull();
    expect(q.find((w) => w.wish === "같은 소원")).toHaveLength(0);
  });
});

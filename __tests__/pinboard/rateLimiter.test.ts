import { describe, expect, test } from "vitest";
import { RateLimiter } from "../../src/pinboard/rateLimiter.js";
import { fakeClock } from "../helpers/fakeClock.js";

function makeLimiter() {
  const clock = fakeClock();
  const limiter = new RateLimiter({ now: clock.now, sleep: clock.sleep });
  return { clock, limiter };
}

describe("RateLimiter", () => {
  test("waits 3000 ms between calls", async () => {
    const { clock, limiter } = makeLimiter();
    await Promise.all([limiter.schedule("posts/get", async () => 1), limiter.schedule("posts/get", async () => 2)]);
    expect(clock.sleeps).toEqual([3000]);
  });

  test("does not wait when enough time has passed", async () => {
    const { clock, limiter } = makeLimiter();
    await limiter.schedule("posts/get", async () => 1);
    clock.advance(5000);
    await limiter.schedule("posts/get", async () => 2);
    expect(clock.sleeps).toEqual([]);
  });

  test("runs calls in submission order even when the first is slow", async () => {
    const { limiter } = makeLimiter();
    const order: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = limiter.schedule("a", async () => {
      await gate;
      order.push("first");
    });
    const second = limiter.schedule("b", async () => {
      order.push("second");
    });
    await Promise.resolve();
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(["first", "second"]);
  });

  test("spaces posts/all by 300000 ms", async () => {
    const { clock, limiter } = makeLimiter();
    expect(limiter.msUntilAllowed("posts/all")).toBe(0);
    await limiter.schedule("posts/all", async () => 1);
    expect(limiter.msUntilAllowed("posts/all")).toBe(300000);
    expect(limiter.msUntilAllowed("posts/get")).toBe(3000);
    await limiter.schedule("posts/all", async () => 2);
    expect(clock.sleeps).toEqual([300000]);
  });

  test("a rejected call still counts and does not block the queue", async () => {
    const { clock, limiter } = makeLimiter();
    const failing = limiter.schedule("x", async () => {
      throw new Error("nope");
    });
    const next = limiter.schedule("y", async () => "fine");
    await expect(failing).rejects.toThrow("nope");
    await expect(next).resolves.toBe("fine");
    expect(clock.sleeps).toEqual([3000]);
  });
});

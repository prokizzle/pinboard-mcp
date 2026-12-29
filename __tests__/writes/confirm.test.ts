import { describe, expect, test } from "vitest";
import { type Change, ConfirmStore, changeHash } from "../../src/writes/confirm.js";
import { fakeClock } from "../helpers/fakeClock.js";
import { counterBytes } from "../helpers/random.js";

const change: Change = {
  tool: "pinboard_retag",
  ops: [
    { kind: "add", params: { url: "https://a.test/", tags: "x" } },
    { kind: "delete", url: "https://b.test/" },
  ],
};

function makeStore() {
  const clock = fakeClock();
  return { clock, store: new ConfirmStore({ now: clock.now, randomBytes: counterBytes() }) };
}

describe("changeHash", () => {
  test("ignores key order", () => {
    const a: Change = { tool: "t", ops: [{ kind: "add", params: { a: "1", b: "2" } }] };
    const b: Change = { tool: "t", ops: [{ kind: "add", params: { b: "2", a: "1" } }] };
    expect(changeHash(a)).toBe(changeHash(b));
    expect(changeHash(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  test("differs for different tools or ops", () => {
    expect(changeHash(change)).not.toBe(changeHash({ ...change, tool: "pinboard_delete" }));
    expect(changeHash(change)).not.toBe(changeHash({ ...change, ops: change.ops.slice(1) }));
  });
});

describe("ConfirmStore", () => {
  test("issues cfm_ tokens with an expiry", () => {
    const { clock, store } = makeStore();
    const issued = store.issue(change);
    expect(issued.token).toMatch(/^cfm_[0-9a-f]{32}$/);
    expect(issued.expiresAt).toBe(new Date(clock.now() + 600000).toISOString());
  });

  test("tokens are single use", () => {
    const { store } = makeStore();
    const { token } = store.issue(change);
    expect(store.consume(token, change)).toBe("ok");
    expect(store.consume(token, change)).toBe("unknown");
  });

  test("a different change is a mismatch and burns the token", () => {
    const { store } = makeStore();
    const { token } = store.issue(change);
    expect(store.consume(token, { ...change, ops: change.ops.slice(1) })).toBe("mismatch");
    expect(store.consume(token, change)).toBe("unknown");
  });

  test("tokens expire after ten minutes", () => {
    const { clock, store } = makeStore();
    const { token } = store.issue(change);
    clock.advance(600001);
    expect(store.consume(token, change)).toBe("expired");
  });

  test("keeps at most 50 outstanding tokens", () => {
    const { store } = makeStore();
    const tokens = Array.from({ length: 51 }, () => store.issue(change).token);
    expect(store.consume(tokens[0] as string, change)).toBe("unknown");
    expect(store.consume(tokens[50] as string, change)).toBe("ok");
  });
});

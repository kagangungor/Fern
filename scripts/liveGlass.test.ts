import { beforeAll, describe, expect, test } from "bun:test";
import { createGlassSender, createMotionTrim, createMoveWatch, glassShape, menuShape, type GlassShape } from "../src/liveGlass";

const docked = { edge: "bottom" as const, flare: 13, radius: 18, edgeRadius: 0 };
const shape = (x: number): GlassShape => ({ edge: "bottom", x, y: 0, width: 10, height: 10, flare: 0, radius: 0, edgeRadius: 0 });

beforeAll(() => {
  (globalThis as any).window ??= { innerWidth: 1920, innerHeight: 600, devicePixelRatio: 1 };
});

describe("glassShape", () => {
  test("takes the flares off the fill layer and scales them", () => {
    expect(glassShape({ left: 74, top: 520, width: 452, height: 80 }, docked, 2, 600)).toEqual({
      edge: "bottom", x: 100, y: 520, width: 400, height: 80, flare: 26, radius: 36, edgeRadius: 0,
    });
  });

  test("has its flares above and below on a side edge", () => {
    expect(glassShape({ left: 0, top: 387, width: 42, height: 222 }, { ...docked, edge: "left" }, 1, 1080)).toEqual({
      edge: "left", x: 0, y: 400, width: 42, height: 196, flare: 13, radius: 18, edgeRadius: 0,
    });
  });

  test("is nothing when hidden by style or below the window", () => {
    expect(glassShape({ left: 0, top: 0, width: 0, height: 0 }, docked, 1, 600)).toBeNull();
    expect(glassShape({ left: 0, top: 600, width: 400, height: 60 }, docked, 1, 600)).toBeNull();
  });

  test("is nothing once a notch has slid above the window", () => {
    expect(glassShape({ left: 0, top: -60, width: 400, height: 60 }, { ...docked, edge: "top" }, 1, 600)).toBeNull();
  });

  test("a menu has the same radius all around", () => {
    expect(menuShape({ left: 5, top: 6, width: 228, height: 300 }, 14)).toEqual({
      edge: "bottom", x: 5, y: 6, width: 228, height: 300, flare: 0, radius: 14, edgeRadius: 14,
    });
  });
});

describe("createMoveWatch", () => {
  test("sees a hidden dock start to rise while it is still below the window", () => {
    const moved = createMoveWatch();
    const at = (top: number) => ({ left: 0, top, width: 400, height: 60 });
    expect(moved(null)).toBe(false);
    expect(moved(at(637))).toBe(true);
    expect(moved(at(637))).toBe(false);
    expect(glassShape(at(630), docked, 1, 600)).toBeNull();
    expect(moved(at(630))).toBe(true);
  });
});

describe("createMotionTrim", () => {
  const body = { edge: "bottom" as const, x: 100, y: 500, width: 400, height: 60, flare: 0, radius: 18, edgeRadius: 0 };

  test("runs ahead where the dock slides away or narrows, and is exact at rest", () => {
    const trim = createMotionTrim();
    expect(trim(body, 0)).toEqual(body);
    expect(trim({ ...body, y: 505 }, 16)).toEqual({ ...body, y: 515, height: 50 });
    expect(trim({ ...body, y: 505 }, 32)).toEqual({ ...body, y: 505 });
    expect(trim({ ...body, x: 103, y: 505, width: 394 }, 48)).toEqual({ ...body, x: 109, y: 505, width: 382 });
  });

  test("leaves a side panel alone on its screen edge", () => {
    const trim = createMotionTrim();
    const panel = { ...body, edge: "left" as const, x: 0, y: 400, width: 200, height: 196 };
    trim(panel, 0);
    expect(trim({ ...panel, x: 1, width: 189 }, 16)).toEqual({ ...panel, x: 1, width: 169 });
  });

  test("also follows a notch that closes upwards", () => {
    const trim = createMotionTrim();
    const notch = { ...body, edge: "top" as const, y: 0, height: 300 };
    trim(notch, 0);
    expect(trim({ ...notch, height: 280 }, 16)).toEqual({ ...notch, height: 240 });
  });

  test("stays a frame behind while the surface grows, and is exact at rest", () => {
    const trim = createMotionTrim();
    const notch = { ...body, edge: "top" as const, x: 200, y: 0, width: 200, height: 40 };
    const opened = { ...notch, x: 150, width: 300, height: 100 };
    trim(notch, 0);
    expect(trim(opened, 16)).toEqual(notch);
    expect(trim(opened, 32)).toEqual(opened);
  });

  test("keeps the side on the screen edge while the dock slides in", () => {
    const trim = createMotionTrim();
    trim({ ...body, y: 540 }, 0);
    expect(trim({ ...body, y: 520 }, 16)).toEqual({ ...body, y: 540, height: 40 });
  });

  test("compares with the frame before when called twice in one frame", () => {
    const trim = createMotionTrim();
    trim(body, 0);
    trim({ ...body, y: 505 }, 16);
    expect(trim({ ...body, y: 505 }, 17)?.y).toBe(515);
  });

  test("is gone when it would leave the body", () => {
    const trim = createMotionTrim();
    trim(body, 0);
    expect(trim({ ...body, y: 535 }, 16)).toBeNull();
  });
});

describe("createGlassSender", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  test("sends nothing until the glass is wanted, and no shape twice", async () => {
    const calls: unknown[] = [];
    const send = createGlassSender(async (enabled, s) => { calls.push([enabled, s[0]?.x]); return enabled; }, () => {});
    send(false, []);
    await settle();
    expect(calls).toEqual([]);
    expect(send(true, [shape(1)])).toBe(true);
    await settle();
    expect(send(true, [shape(1)])).toBe(false);
    await settle();
    expect(calls).toEqual([[true, 1]]);
  });

  test("skips to the newest shape while a call is running", async () => {
    const calls: number[] = [];
    let release = () => {};
    const send = createGlassSender((_, s) => { calls.push(s[0].x); return new Promise((r) => { release = () => r(true); }); }, () => {});
    send(true, [shape(1)]);
    send(true, [shape(2)]);
    send(true, [shape(3)]);
    release();
    await settle();
    expect(calls).toEqual([1, 3]);
  });

  test("goes quiet when unavailable until it is turned off and on", async () => {
    const calls: boolean[] = [];
    const available: boolean[] = [];
    const send = createGlassSender(async (enabled) => { calls.push(enabled); return false; }, (a) => available.push(a));
    for (const x of [1, 2, 3]) { send(true, [shape(x)]); await settle(); }
    expect(calls).toEqual([true]);
    send(false, []);
    await settle();
    send(true, [shape(4)]);
    await settle();
    expect(calls).toEqual([true, false, true]);
    expect(available).toEqual([false, false, false]);
  });
});

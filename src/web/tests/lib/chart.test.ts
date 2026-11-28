import { describe, expect, test } from "bun:test";
import { buildChart, linePath } from "@/lib/chart";

const box = { width: 600, height: 300, left: 40, right: 580, top: 20, bottom: 260 };

describe("buildChart", () => {
  test("a single week maps to the middle of the x axis and stays finite", () => {
    const c = buildChart([11], [2.5], box);
    expect(c.x(11)).toBe(310);
    expect(Number.isFinite(c.y(2.5))).toBe(true);
    expect(c.y(2.5)).toBeGreaterThan(box.top);
    expect(c.y(2.5)).toBeLessThan(box.bottom);
  });

  test("all-equal values give a valid axis that contains them", () => {
    const c = buildChart([1, 2, 3], [2.5, 2.5, 2.5], box);
    expect(c.yTicks[0]).toBe(0);
    expect(c.yTicks.at(-1)!).toBeGreaterThanOrEqual(2.5);
    expect(c.y(2.5)).toBeGreaterThan(box.top);
    expect(c.y(2.5)).toBeLessThan(box.bottom);
  });

  test("all-zero values use a 0..1 axis without dividing by zero", () => {
    const c = buildChart([1, 2], [0, 0], box);
    expect(c.yTicks).toEqual([0, 1]);
    expect(c.y(0)).toBe(box.bottom);
  });

  test("ticks are evenly spaced, clean numbers and cover the largest value", () => {
    const c = buildChart([1, 2, 3], [0.3, 3.5, 1.2], box);
    expect(c.yTicks).toEqual([0, 1, 2, 3, 4]);
    expect(c.y(3.5)).toBeGreaterThanOrEqual(box.top);
  });
});

describe("linePath", () => {
  test("one point is a move with no segment", () => {
    expect(linePath([[10, 20]])).toBe("M10.0,20.0");
  });
});

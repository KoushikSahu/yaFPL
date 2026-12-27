import { describe, expect, test } from "bun:test";
import { fitnessOf } from "@/lib/fitness";

const p = (status: string, chance: number | null, news = "") => ({ status, chance, news });

describe("fitnessOf", () => {
  test("available returns null", () => {
    expect(fitnessOf(p("a", null))).toBeNull();
  });

  test("doubtful with chance uses label, percent and amber tokens", () => {
    expect(fitnessOf(p("d", 75, "  Knee  "))).toEqual({
      badge: "Doubtful · 75%",
      news: "Knee",
      bg: "bg-[#fff8e6]",
      border: "border-[#e0b04a]",
      hover: "hover:border-[#c9952c]",
      pill: "text-[#8a5a00] border-[#e0b04a] bg-white",
      text: "text-[#8a5a00]",
    });
  });

  test("null chance omits the percent", () => {
    expect(fitnessOf(p("i", null))?.badge).toBe("Injured");
  });

  test("unknown status maps to Unfit with red tokens", () => {
    const f = fitnessOf(p("x", 50));
    expect(f?.badge).toBe("Unfit · 50%");
    expect(f?.bg).toBe("bg-[#fdf1f1]");
    expect(f?.pill).toBe("text-[#a33b3b] border-[rgba(163,59,59,0.3)] bg-white");
  });

  test("news is trimmed", () => {
    expect(fitnessOf(p("s", null, "  Red card\n"))?.news).toBe("Red card");
  });
});

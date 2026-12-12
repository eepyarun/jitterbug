import { describe, expect, it } from "vitest";
import { bucketLabel, fmtInt, fmtPct, fmtRatio, fmtTimes, fmtUs, splitUs } from "../src/lib/format";

const nb = "\u00a0";
describe("format", () => {
  it("formats microseconds and switches to ms at >= 1000 us in auto mode", () => {
    expect(fmtUs(73.1)).toBe(`73.1${nb}µs`);
    expect(fmtUs(999.94)).toBe(`999.9${nb}µs`);
    expect(fmtUs(1000)).toBe(`1.00${nb}ms`);
    expect(fmtUs(4028.6)).toBe(`4.03${nb}ms`);
    expect(fmtUs(250000)).toBe(`250.0${nb}ms`);
  });
  it("keeps µs when forced", () => {
    expect(fmtUs(4028.6, "us")).toBe(`4028.6${nb}µs`);
    expect(splitUs(4127.4, "us")).toEqual({ value: "4127.4", unit: "µs" });
    expect(splitUs(4127.4)).toEqual({ value: "4.13", unit: "ms" });
  });
  it("handles missing values", () => {
    expect(fmtUs(null)).toBe("—");
    expect(fmtUs(NaN)).toBe("—");
    expect(fmtInt(undefined)).toBe("—");
  });
  it("formats ratios, deltas and budget multiples", () => {
    expect(fmtRatio(0.196933)).toBe("19.7%");
    expect(fmtRatio(0.001)).toBe("0.10%");
    expect(fmtRatio(0)).toBe("0%");
    expect(fmtPct(-98.6)).toBe("-98.6%");
    expect(fmtPct(12.34)).toBe("+12.3%");
    expect(fmtPct(null)).toBe("—");
    expect(fmtTimes(4127.4, 200)).toBe("21×");
    expect(fmtTimes(166.6, 200)).toBe("0.8×");
    expect(fmtInt(30000)).toBe("30,000");
  });
  it("labels the 19 fixed histogram buckets", () => {
    const edges = [0, 5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 2000, 5000, 10000];
    expect(bucketLabel(edges, 0, false)).toBe("<5");
    expect(bucketLabel(edges, 1, false)).toBe("5–10");
    expect(bucketLabel(edges, 18, false)).toBe("≥10000");
    expect(bucketLabel(edges, 15)).toBe("1k–2k");
  });
});

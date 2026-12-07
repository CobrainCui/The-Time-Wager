import { describe, expect, it } from "vitest";
import {
  buildStableGroupThreadIds,
  buildVisiblePanelSlots,
  closeThreadFromStack,
  dismissRecentTab,
  enforceOpenCap,
  openThreadWithCap,
} from "./chatDockLayout";

describe("chatDockLayout", () => {
  it("locks group order with public first and custom groups sorted by createdAt", () => {
    const ids = buildStableGroupThreadIds([
      { id: "g2", kind: "custom", createdAt: 200 },
      { id: "g1", kind: "custom", createdAt: 100 },
      { id: "__public__", kind: "public", createdAt: 50 },
    ]);
    expect(ids).toEqual(["g:__public__", "g:g1", "g:g2"]);
  });

  it("caps open panels to 2 on desktop and moves oldest into recentTabs", () => {
    const s1 = openThreadWithCap([], [], "a", 2);
    expect(s1.expandedStack).toEqual(["a"]);
    expect(s1.recentTabs).toEqual([]);
    expect(s1.evictedIds).toEqual([]);

    const s2 = openThreadWithCap(s1.expandedStack, s1.recentTabs, "b", 2);
    expect(s2.expandedStack).toEqual(["b", "a"]);
    expect(s2.recentTabs).toEqual([]);

    const s3 = openThreadWithCap(s2.expandedStack, s2.recentTabs, "c", 2);
    expect(s3.expandedStack).toEqual(["c", "b"]);
    expect(s3.recentTabs).toEqual(["a"]);
    expect(s3.evictedIds).toEqual(["a"]);

    // Reopening from recentTabs brings it back and removes it from tabs
    const s4 = openThreadWithCap(s3.expandedStack, s3.recentTabs, "a", 2);
    expect(s4.expandedStack).toEqual(["a", "c"]);
    expect(s4.recentTabs).toEqual(["b"]);
    expect(s4.evictedIds).toEqual(["b"]);
  });

  it("supports maxOpen = 1 on compact viewports", () => {
    const s1 = openThreadWithCap([], [], "a", 1);
    const s2 = openThreadWithCap(s1.expandedStack, s1.recentTabs, "b", 1);
    expect(s2.expandedStack).toEqual(["b"]);
    expect(s2.recentTabs).toEqual(["a"]);
    expect(s2.evictedIds).toEqual(["a"]);
  });

  it("enforceOpenCap shrinks expandedStack and pushes excess to recentTabs", () => {
    const res = enforceOpenCap(["b", "a"], ["c"], 1);
    expect(res.expandedStack).toEqual(["b"]);
    expect(res.recentTabs).toEqual(["a", "c"]);
    expect(res.evictedIds).toEqual(["a"]);
  });

  it("closeThreadFromStack and dismissRecentTab remove targets cleanly", () => {
    expect(closeThreadFromStack(["b", "a"], "b")).toEqual(["a"]);
    expect(dismissRecentTab(["a", "c"], "a")).toEqual(["c"]);
  });

  it("buildVisiblePanelSlots preserves closing panel slot while exit animation runs", () => {
    const prevSlots = ["a", "b"];
    const next = buildVisiblePanelSlots(["b"], new Set(["a"]), prevSlots);
    expect(next).toEqual(["a", "b"]);

    const afterDone = buildVisiblePanelSlots(["b"], new Set(), next);
    expect(afterDone).toEqual(["b"]);
  });
});

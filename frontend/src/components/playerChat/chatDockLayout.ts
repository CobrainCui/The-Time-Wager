import { groupThreadId } from "./groupChatIds";

export interface StableChatGroupMeta {
  id: string;
  kind: "public" | "custom";
  createdAt: number;
}

/**
 * 群聊头像栏严格锁死顺序：「全场」固定置顶，自建群按创建时间升序排列，
 * 避免新消息到达导致头像乱跳。
 */
export function buildStableGroupThreadIds(groups: ReadonlyArray<StableChatGroupMeta>): string[] {
  const publicGroups = groups.filter((g) => g.kind === "public");
  const customGroups = groups
    .filter((g) => g.kind !== "public")
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  return [...publicGroups, ...customGroups].map((g) => groupThreadId(g.id));
}

export interface OpenCapResult {
  expandedStack: string[];
  recentTabs: string[];
  evictedIds: string[];
}

/**
 * 打开或置顶指定会话，同时保证同屏展开数量不超过 `maxOpen`。
 * 被挤出的旧会话移入顶部快捷标签栏（`recentTabs`），最多保留 `maxRecentTabs` 个。
 */
export function openThreadWithCap(
  expandedStack: readonly string[],
  recentTabs: readonly string[],
  targetId: string,
  maxOpen: number,
  maxRecentTabs = 5
): OpenCapResult {
  const cap = Math.max(1, maxOpen);
  const merged = [targetId, ...expandedStack.filter((id) => id !== targetId)];
  const kept = merged.slice(0, cap);
  const evictedIds = merged.slice(cap);

  const keptSet = new Set(kept);
  const nextTabs: string[] = [];
  const seen = new Set<string>();
  for (const id of [...evictedIds, ...recentTabs]) {
    if (keptSet.has(id) || seen.has(id)) continue;
    seen.add(id);
    nextTabs.push(id);
    if (nextTabs.length >= maxRecentTabs) break;
  }

  return {
    expandedStack: kept,
    recentTabs: nextTabs,
    evictedIds,
  };
}

/**
 * 视口缩窄导致同屏上限降低（例如 2 -> 1）时，将多余的旧展开会话转入快捷标签栏。
 */
export function enforceOpenCap(
  expandedStack: readonly string[],
  recentTabs: readonly string[],
  maxOpen: number,
  maxRecentTabs = 5
): OpenCapResult {
  const cap = Math.max(1, maxOpen);
  if (expandedStack.length <= cap) {
    return {
      expandedStack: [...expandedStack],
      recentTabs: [...recentTabs],
      evictedIds: [],
    };
  }
  const kept = expandedStack.slice(0, cap);
  const evictedIds = expandedStack.slice(cap);
  const keptSet = new Set(kept);
  const nextTabs: string[] = [];
  const seen = new Set<string>();
  for (const id of [...evictedIds, ...recentTabs]) {
    if (keptSet.has(id) || seen.has(id)) continue;
    seen.add(id);
    nextTabs.push(id);
    if (nextTabs.length >= maxRecentTabs) break;
  }
  return {
    expandedStack: kept,
    recentTabs: nextTabs,
    evictedIds,
  };
}

export function closeThreadFromStack(expandedStack: readonly string[], targetId: string): string[] {
  return expandedStack.filter((id) => id !== targetId);
}

export function dismissRecentTab(recentTabs: readonly string[], targetId: string): string[] {
  return recentTabs.filter((id) => id !== targetId);
}

export function pruneThreadIdLists(
  ids: readonly string[],
  validIds: ReadonlySet<string>
): string[] {
  const filtered = ids.filter((id) => validIds.has(id));
  return filtered.length === ids.length ? (ids as string[]) : filtered;
}

/**
 * 计算左侧舞台当前渲染的面板槽位顺序：
 * - 活跃展开会话按「较早打开在上、最新打开在下」展示；
 * - 正在播放收起动画（`closingIds`）的会话保留在原先的视觉槽位，防止兄弟面板跳位。
 */
export function buildVisiblePanelSlots(
  expandedStack: readonly string[],
  closingIds: ReadonlySet<string>,
  prevSlots: readonly string[]
): string[] {
  const activeBottomUp = [...expandedStack].reverse();
  const activeSet = new Set(activeBottomUp);

  if (closingIds.size === 0) return activeBottomUp;

  const closingOnly = new Set<string>();
  for (const id of closingIds) {
    if (!activeSet.has(id)) closingOnly.add(id);
  }
  if (closingOnly.size === 0) return activeBottomUp;

  // 若先前槽位中包含正在退场的窗口，按原先后位置插回；其余按原序追加
  const result: string[] = [];
  const inserted = new Set<string>();
  let activeCursor = 0;

  for (const prevId of prevSlots) {
    if (closingOnly.has(prevId) && !inserted.has(prevId)) {
      result.push(prevId);
      inserted.add(prevId);
    } else if (activeSet.has(prevId)) {
      while (activeCursor < activeBottomUp.length && inserted.has(activeBottomUp[activeCursor])) {
        activeCursor += 1;
      }
      if (activeCursor < activeBottomUp.length) {
        const nextActive = activeBottomUp[activeCursor];
        result.push(nextActive);
        inserted.add(nextActive);
        activeCursor += 1;
      }
    }
  }

  for (const id of activeBottomUp) {
    if (!inserted.has(id)) {
      result.push(id);
      inserted.add(id);
    }
  }
  for (const id of closingOnly) {
    if (!inserted.has(id)) {
      result.push(id);
      inserted.add(id);
    }
  }

  return result;
}

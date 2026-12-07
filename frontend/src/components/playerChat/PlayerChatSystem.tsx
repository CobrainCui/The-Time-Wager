import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EquippedTagView, GameState, Player, Transaction } from "../../types";
import { socket } from "../../socket";
import type { ChatMessage, ChatThread } from "./types";
import {
  formatBadge,
  isOptimisticMatchForTx,
  msgFromTx,
  newClientTempId,
  sortMessages,
} from "./chatMessageUtils";
import {
  ChatSeenSnapshot,
  isGroupMessageUnread,
  isTxUnreadForViewer,
  loadChatSeen,
  markGroupMessagesSeen,
  markTransactionsSeen,
  saveChatSeen,
} from "./chatSeenStorage";
import { playerAvailableWealth } from "../../utils/availableWealth";
import { normalizeNoteInput, sanitizeTransactionNote } from "../../utils/transactionNoteFilter";
import {
  archiveLoadIncomplete,
  mergeTransactionLog,
  oldestTransactionCursor,
  sortedTransactionsFromMap,
} from "../../utils/transactionLogMerge";
import type { ComposerDraft } from "./chatComposerDraft";
import {
  buildStableGroupThreadIds,
  buildVisiblePanelSlots,
  closeThreadFromStack,
  enforceOpenCap,
  openThreadWithCap,
  pruneThreadIdLists,
} from "./chatDockLayout";
import { ExpandedChatDockPanel } from "./ExpandedChatDockPanel";
import { GroupChatPanel, type GroupMemberView } from "./GroupChatPanel";
import { isAiPlayer } from "../../utils/isAiPlayer";
import { CreateGroupModal } from "./CreateGroupModal";
import { groupThreadId, isGroupThreadId, parseGroupThreadId } from "./groupChatIds";
import { mergeServerGroupMessageIntoThread } from "./groupMessageUtils";
import { PLAYER_GROUP_CHAT_ENABLED } from "../../config/playerChatFeatures";
import {
  peerDockAttention,
  peerMinibarAriaLabel,
  pickLatestDockAction,
  summarizeDockAttention,
} from "./chatDockAttention";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { TagDetailModal, type TagDetailSelection } from "../PlayerTagBadge";

/** 乐观气泡超时未对账则标为发送失败 */
const OPTIMISTIC_TIMEOUT_MS = 8_000;
const ATTENTION_FLASH_MS = 2_500;
const DOCK_PREVIEW_HINT_MS = 4_000;
const PANEL_CLOSE_ANIM_MS = 185;
const PANEL_HIGHLIGHT_MS = 420;

function txInvolvesMe(tx: Transaction, myId: string): boolean {
  return tx.fromId === myId || tx.toId === myId;
}

function optimisticMessage(peerId: string, amount: number, note: string, clientTempId: string): ChatMessage {
  return {
    id: clientTempId,
    clientTempId,
    direction: "out",
    amount,
    note: note.trim(),
    status: "pending",
    timestamp: Date.now(),
    peerId,
  };
}

export const PlayerChatSystem: React.FC<{
  game: GameState;
  me: Player;
  tagImages?: Record<string, number>;
  readOnly?: boolean;
}> = ({ game, me, tagImages = {}, readOnly = false }) => {
  const gameRef = useRef(game);

  const [threads, setThreads] = useState<Record<string, ChatThread>>({});
  const [expandedStack, setExpandedStack] = useState<string[]>([]);
  const [closingIds, setClosingIds] = useState<Set<string>>(() => new Set());
  const [closingSnapshot, setClosingSnapshot] = useState<string[]>([]);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [respondingTxIds, setRespondingTxIds] = useState<Set<string>>(() => new Set());
  const respondingTxRef = useRef<Set<string>>(new Set());

  const threadsRef = useRef(threads);
  const expandedStackRef = useRef(expandedStack);
  useEffect(() => {
    gameRef.current = game;
    threadsRef.current = threads;
    expandedStackRef.current = expandedStack;
  }, [game, threads, expandedStack]);

  const isCompactViewport = useMediaQuery("(max-width: 768px), (max-height: 600px)", false);
  const maxOpenPanels = isCompactViewport ? 1 : 2;

  const knownTxIdsRef = useRef<Set<string>>(new Set());
  const seenRef = useRef<ChatSeenSnapshot>(loadChatSeen(game.roomId, me.id));
  const pendingOutRef = useRef<Map<string, { peerId: string; sentAt: number }>>(new Map());
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const dockRef = useRef<HTMLDivElement>(null);
  const draftsRef = useRef<Record<string, ComposerDraft>>({});
  const txMergeRef = useRef<Map<string, Transaction>>(new Map());
  const [playerTxMerged, setPlayerTxMerged] = useState<Transaction[]>([]);
  const [txLogTotal, setTxLogTotal] = useState(0);
  const [txLoadingOlder, setTxLoadingOlder] = useState(false);
  const txLoadingOlderRef = useRef(false);
  const [flashPeerId, setFlashPeerId] = useState<string | null>(null);
  const [inboxFlash, setInboxFlash] = useState(false);
  const [dockPreviewHint, setDockPreviewHint] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<TagDetailSelection | null>(null);
  const attentionFlashTimerRef = useRef<number | null>(null);
  const previewHintTimerRef = useRef<number | null>(null);
  const inboxNotifyFlashTimerRef = useRef<number | null>(null);
  const closeTimersRef = useRef<Map<string, number>>(new Map());
  const highlightTimerRef = useRef<number | null>(null);
  const [seenRevision, setSeenRevision] = useState(0);

  const handleInspectTag = useCallback((tag: EquippedTagView, ownerName: string) => {
    setSelectedTag({ id: tag.id, ownerName, tier: tag.tier });
  }, []);

  const peerSignature = useMemo(
    () =>
      game.players
        .filter((p) => p.id !== me.id)
        .map((p) => `${p.id}\t${p.name}\t${p.equippedTag?.id ?? ""}\t${p.equippedTag?.tier ?? 0}`)
        .join("\n"),
    [game.players, me.id]
  );

  const peerPlayers = useMemo(
    () => game.players.filter((p) => p.id !== me.id),
    [peerSignature]
  );

  const myTransactions = useMemo(
    () => playerTxMerged.filter((t) => txInvolvesMe(t, me.id)),
    [playerTxMerged, me.id]
  );

  const maxWealth = useMemo(
    () => playerAvailableWealth(game, me),
    [
      game,
      me,
      playerTxMerged.length,
    ]
  );

  useEffect(() => {
    txMergeRef.current = new Map();
    knownTxIdsRef.current = new Set();
    setPlayerTxMerged([]);
    setTxLogTotal(0);
    txLoadingOlderRef.current = false;
    setTxLoadingOlder(false);
  }, [game.roomId, game.sessionId, me.id]);

  useEffect(() => {
    const merged = mergeTransactionLog(txMergeRef.current, game.transactions ?? []);
    txMergeRef.current = merged;
    setPlayerTxMerged(sortedTransactionsFromMap(merged));
    if (typeof game.transactionLog?.total === "number") {
      setTxLogTotal(game.transactionLog.total);
    } else {
      setTxLogTotal(merged.size);
    }
  }, [game.transactions, game.transactionLog]);

  useEffect(() => {
    const onPage = (payload: {
      roomId?: string;
      transactions?: Transaction[];
      hasMore?: boolean;
      total?: number;
    }) => {
      if (payload.roomId !== game.roomId) return;
      const merged = mergeTransactionLog(txMergeRef.current, payload.transactions ?? []);
      txMergeRef.current = merged;
      const sorted = sortedTransactionsFromMap(merged);
      setPlayerTxMerged(sorted);
      if (typeof payload.total === "number") setTxLogTotal(payload.total);
      txLoadingOlderRef.current = false;
      setTxLoadingOlder(false);
    };
    const onError = () => {
      if (!txLoadingOlderRef.current) return;
      txLoadingOlderRef.current = false;
      setTxLoadingOlder(false);
    };
    socket.on("transactionHistoryPage", onPage);
    socket.on("error", onError);
    return () => {
      socket.off("transactionHistoryPage", onPage);
      socket.off("error", onError);
    };
  }, [game.roomId]);

  const loadOlderTransactions = useCallback(() => {
    if (txLoadingOlderRef.current) return;
    const cursor = oldestTransactionCursor(myTransactions);
    if (!cursor) return;
    txLoadingOlderRef.current = true;
    setTxLoadingOlder(true);
    socket.emit("fetchTransactionHistory", {
      roomId: game.roomId,
      beforeTimestamp: cursor.timestamp,
      beforeId: cursor.id,
      limit: 80,
    });
  }, [game.roomId, myTransactions]);

  const showLoadOlderTx = archiveLoadIncomplete(myTransactions.length, txLogTotal);

  const hasExpandedPanel = useMemo(() => Object.values(threads).some((t) => t.expanded), [threads]);

  const dockSummary = useMemo(
    () => summarizeDockAttention(peerPlayers, threads, myTransactions, me.id, seenRef.current),
    [peerPlayers, threads, myTransactions, me.id, seenRevision]
  );

  const pulsePeerAttention = useCallback((peerId: string) => {
    setFlashPeerId(peerId);
    setInboxFlash(true);
    if (attentionFlashTimerRef.current != null) {
      window.clearTimeout(attentionFlashTimerRef.current);
    }
    attentionFlashTimerRef.current = window.setTimeout(() => {
      setFlashPeerId(null);
      setInboxFlash(false);
      attentionFlashTimerRef.current = null;
    }, ATTENTION_FLASH_MS);
  }, []);

  const clearAllAnimationTimers = useCallback(() => {
    for (const timer of closeTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    closeTimersRef.current.clear();
    if (highlightTimerRef.current != null) {
      window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
  }, []);

  const cancelCloseAnimation = useCallback((threadId: string) => {
    const existingTimer = closeTimersRef.current.get(threadId);
    if (existingTimer != null) {
      window.clearTimeout(existingTimer);
      closeTimersRef.current.delete(threadId);
    }
    setClosingIds((prev) => {
      if (!prev.has(threadId)) return prev;
      const next = new Set(prev);
      next.delete(threadId);
      return next;
    });
  }, []);

  const scheduleCloseAnimation = useCallback((ids: string[], snapshotBeforeClose: string[]) => {
    if (ids.length === 0) return;
    setClosingSnapshot(snapshotBeforeClose);
    setClosingIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
    for (const id of ids) {
      const prevTimer = closeTimersRef.current.get(id);
      if (prevTimer != null) window.clearTimeout(prevTimer);
      const timer = window.setTimeout(() => {
        closeTimersRef.current.delete(id);
        setClosingIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, PANEL_CLOSE_ANIM_MS);
      closeTimersRef.current.set(id, timer);
    }
  }, []);

  const triggerHighlight = useCallback((threadId: string) => {
    setHighlightedId(threadId);
    if (highlightTimerRef.current != null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedId(null);
      highlightTimerRef.current = null;
    }, PANEL_HIGHLIGHT_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (attentionFlashTimerRef.current != null) {
        window.clearTimeout(attentionFlashTimerRef.current);
      }
      if (previewHintTimerRef.current != null) {
        window.clearTimeout(previewHintTimerRef.current);
      }
      if (inboxNotifyFlashTimerRef.current != null) {
        window.clearTimeout(inboxNotifyFlashTimerRef.current);
      }
      clearAllAnimationTimers();
    };
  }, [clearAllAnimationTimers]);

  useEffect(() => {
    const onPlayerNotify = (
      payload: { type?: string; message?: string; msg?: string } | string
    ) => {
      if (typeof payload === "string") return;
      const t = payload?.type;
      if (t !== "chat" && t !== "transfer") return;
      const text = payload?.message || payload?.msg || "";
      if (!text) return;
      if (t === "transfer" && !text.includes("向你转账")) return;
      setDockPreviewHint(text);
      setInboxFlash(true);
      if (inboxNotifyFlashTimerRef.current != null) {
        window.clearTimeout(inboxNotifyFlashTimerRef.current);
      }
      inboxNotifyFlashTimerRef.current = window.setTimeout(() => {
        setInboxFlash(false);
        inboxNotifyFlashTimerRef.current = null;
      }, ATTENTION_FLASH_MS);
      if (previewHintTimerRef.current != null) {
        window.clearTimeout(previewHintTimerRef.current);
      }
      previewHintTimerRef.current = window.setTimeout(() => {
        setDockPreviewHint(null);
        previewHintTimerRef.current = null;
      }, DOCK_PREVIEW_HINT_MS);
    };
    socket.on("playerNotify", onPlayerNotify);
    return () => {
      socket.off("playerNotify", onPlayerNotify);
    };
  }, []);

  const persistSeen = useCallback(
    (snapshot: ChatSeenSnapshot) => {
      seenRef.current = snapshot;
      saveChatSeen(game.roomId, me.id, snapshot);
      setSeenRevision((v) => v + 1);
    },
    [game.roomId, me.id]
  );

  const markIdsSeen = useCallback(
    (ids: string[], snapshotThreads: Record<string, ChatThread>) => {
      if (ids.length === 0) return;
      const groupMsgIds: string[] = [];
      const peerSet = new Set<string>();
      for (const id of ids) {
        if (isGroupThreadId(id)) {
          const t = snapshotThreads[id];
          if (t?.messages.length) {
            for (const m of t.messages) groupMsgIds.push(m.id);
          }
        } else {
          peerSet.add(id);
        }
      }
      let next = seenRef.current;
      if (groupMsgIds.length > 0) {
        next = markGroupMessagesSeen(next, groupMsgIds);
      }
      if (peerSet.size > 0) {
        const peerTxs = myTransactions.filter((t) => {
          const peer = t.fromId === me.id ? t.toId : t.fromId;
          return peerSet.has(peer);
        });
        next = markTransactionsSeen(next, peerTxs);
      }
      if (next !== seenRef.current) persistSeen(next);
    },
    [myTransactions, me.id, persistSeen]
  );

  // 新一局：服务端会清空交易与群消息，但「全场」频道 id 固定复用，
  // 必须同时清掉本地线程，避免上一局聊天残留在新一局。
  const sessionKeyRef = useRef(game.sessionId ?? "");
  useEffect(() => {
    const nextKey = game.sessionId ?? "";
    if (sessionKeyRef.current === nextKey) return;
    sessionKeyRef.current = nextKey;
    clearAllAnimationTimers();
    setThreads((prev) => {
      let next = prev;
      for (const key of Object.keys(next)) {
        if (next === prev) next = { ...prev };
        next[key] = { ...next[key], messages: [], unread: 0, expanded: false };
      }
      return next;
    });
    setExpandedStack([]);
    setClosingIds(new Set());
    setClosingSnapshot([]);
    setHighlightedId(null);
    persistSeen({});
  }, [game.sessionId, persistSeen, clearAllAnimationTimers]);

  const collapseAllExpanded = useCallback(() => {
    const currentlyExpanded = Object.keys(threadsRef.current).filter(
      (id) => threadsRef.current[id]?.expanded
    );
    if (currentlyExpanded.length === 0) {
      setExpandedStack([]);
      return;
    }
    const snapshot = [...expandedStackRef.current].reverse();
    markIdsSeen(currentlyExpanded, threadsRef.current);
    setThreads((prev) => {
      let changed = false;
      const next: Record<string, ChatThread> = { ...prev };
      for (const id of currentlyExpanded) {
        if (next[id]?.expanded) {
          changed = true;
          next[id] = { ...next[id], expanded: false };
        }
      }
      return changed ? next : prev;
    });
    setExpandedStack([]);
    scheduleCloseAnimation(currentlyExpanded, snapshot);
  }, [markIdsSeen, scheduleCloseAnimation]);

  useEffect(() => {
    if (!hasExpandedPanel) return;

    const onPointerDown = (e: PointerEvent) => {
      const dock = dockRef.current;
      if (!dock || !(e.target instanceof Node)) return;
      if (dock.contains(e.target)) return;
      collapseAllExpanded();
    };

    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [hasExpandedPanel, collapseAllExpanded]);

  useEffect(() => {
    clearAllAnimationTimers();
    seenRef.current = loadChatSeen(game.roomId, me.id);
    knownTxIdsRef.current = new Set();
    pendingOutRef.current.clear();
    respondingTxRef.current.clear();
    draftsRef.current = {};
    setRespondingTxIds(new Set());
    setThreads({});
    setExpandedStack([]);
    setClosingIds(new Set());
    setHighlightedId(null);
  }, [game.roomId, me.id, clearAllAnimationTimers]);

  useEffect(() => {
    setThreads((prev) => {
      let next = prev;
      for (const p of peerPlayers) {
        const existing = next[p.id];
        if (!existing) {
          if (next === prev) next = { ...prev };
          next[p.id] = {
            playerId: p.id,
            playerName: p.name,
            messages: [],
            expanded: false,
            unread: 0,
            threadKind: "peer",
          };
        } else if (existing.playerName !== p.name) {
          if (next === prev) next = { ...prev };
          next[p.id] = { ...existing, playerName: p.name };
        }
      }
      return next;
    });
  }, [peerPlayers]);

  const myChatGroups = useMemo(() => {
    if (!PLAYER_GROUP_CHAT_ENABLED) return [];
    // 服务端已按成员过滤：真人能看到自己所在的全部频道（全场 + 自建群）。
    return game.chatGroups ?? [];
  }, [game.chatGroups]);

  const myCustomChatGroups = useMemo(
    () => myChatGroups.filter((g) => g.kind === "custom"),
    [myChatGroups]
  );

  // 右侧头像栏严格锁死位置：群聊按固定规则（全场置顶 + 创建时间升序），私聊按开局玩家顺序
  const railGroupIds = useMemo(
    () => (PLAYER_GROUP_CHAT_ENABLED ? buildStableGroupThreadIds(myChatGroups) : []),
    [myChatGroups]
  );

  const railPeerIds = useMemo(() => peerPlayers.map((p) => p.id), [peerPlayers]);

  useEffect(() => {
    const capRes = enforceOpenCap(expandedStackRef.current, [], maxOpenPanels);
    if (capRes.evictedIds.length === 0) return;
    markIdsSeen(capRes.evictedIds, threadsRef.current);
    setThreads((prev) => {
      let next = prev;
      for (const eid of capRes.evictedIds) {
        const t = next[eid];
        if (t?.expanded) {
          if (next === prev) next = { ...prev };
          next[eid] = { ...t, expanded: false };
        }
      }
      return next;
    });
    setExpandedStack(capRes.expandedStack);
  }, [maxOpenPanels, markIdsSeen]);

  const openPanel = useCallback(
    (targetId: string, overrideName?: string) => {
      cancelCloseAnimation(targetId);
      const { expandedStack: nextStack, evictedIds } = openThreadWithCap(
        expandedStackRef.current,
        [],
        targetId,
        maxOpenPanels
      );

      markIdsSeen([targetId, ...evictedIds], threadsRef.current);
      setThreads((prev) => {
        const existing = prev[targetId];
        let next = prev;
        if (!existing || !existing.expanded || existing.unread !== 0 || (overrideName && existing.playerName !== overrideName)) {
          next = { ...prev };
          next[targetId] = {
            playerId: targetId,
            playerName: overrideName ?? existing?.playerName ?? targetId,
            messages: existing?.messages ?? [],
            expanded: true,
            unread: 0,
            threadKind: existing?.threadKind ?? (isGroupThreadId(targetId) ? "group" : "peer"),
            groupId: existing?.groupId,
            groupKind: existing?.groupKind,
            ownerId: existing?.ownerId,
          };
        }
        for (const eid of evictedIds) {
          const evicted = next[eid];
          if (evicted?.expanded) {
            if (next === prev) next = { ...prev };
            next[eid] = { ...evicted, expanded: false };
          }
        }
        return next;
      });
      setExpandedStack(nextStack);
      triggerHighlight(targetId);
    },
    [cancelCloseAnimation, maxOpenPanels, markIdsSeen, triggerHighlight]
  );

  const collapsePanel = useCallback(
    (targetId: string) => {
      const existing = threadsRef.current[targetId];
      if (!existing?.expanded) return;
      const snapshot = [...expandedStackRef.current].reverse();
      markIdsSeen([targetId], threadsRef.current);
      setThreads((prev) => {
        const t = prev[targetId];
        if (!t?.expanded) return prev;
        return {
          ...prev,
          [targetId]: { ...t, expanded: false },
        };
      });
      setExpandedStack((stack) => closeThreadFromStack(stack, targetId));
      scheduleCloseAnimation([targetId], snapshot);
    },
    [markIdsSeen, scheduleCloseAnimation]
  );

  const openLatestAttention = useCallback(() => {
    const latest = pickLatestDockAction(peerPlayers, myTransactions, me.id, seenRef.current);
    if (!latest) return;
    openPanel(latest.peerId, latest.peerName);
  }, [peerPlayers, myTransactions, me.id, openPanel]);

  useEffect(() => {
    if (!PLAYER_GROUP_CHAT_ENABLED) {
      setThreads((prev) => {
        let next = prev;
        for (const key of Object.keys(next)) {
          if (!isGroupThreadId(key)) continue;
          if (next === prev) next = { ...prev };
          delete next[key];
        }
        return next;
      });
      setExpandedStack((stack) => stack.filter((id) => !isGroupThreadId(id)));
      return;
    }
    const groups = myChatGroups;
    const groupMsgs = (game.groupMessages ?? []).filter((m) => groups.some((g) => g.id === m.groupId));
    const threadIds = groups.map((g) => groupThreadId(g.id));
    const mergeFx = { seenIds: [] as string[], pulseThreads: [] as string[] };

    setThreads((prev) => {
      let next = prev;
      for (const g of groups) {
        const tid = groupThreadId(g.id);
        const existing = next[tid];
        if (!existing) {
          if (next === prev) next = { ...prev };
          next[tid] = {
            playerId: tid,
            playerName: g.name,
            messages: [],
            expanded: false,
            unread: 0,
            threadKind: "group",
            groupId: g.id,
            groupKind: g.kind,
            ownerId: g.ownerId,
          };
        } else if (existing.playerName !== g.name || existing.ownerId !== g.ownerId) {
          if (next === prev) next = { ...prev };
          next[tid] = {
            ...existing,
            playerName: g.name,
            groupKind: g.kind,
            ownerId: g.ownerId,
          };
        }
      }
      for (const key of Object.keys(next)) {
        if (!isGroupThreadId(key)) continue;
        const gid = parseGroupThreadId(key);
        if (gid && !groups.some((g) => g.id === gid)) {
          if (next === prev) next = { ...prev };
          delete next[key];
        }
      }

      for (const gm of groupMsgs) {
        if (!groups.some((g) => g.id === gm.groupId)) continue;
        const tid = groupThreadId(gm.groupId);
        const existing = next[tid];
        if (!existing) continue;
        const { thread, effects } = mergeServerGroupMessageIntoThread(existing, gm, me.id, (id) =>
          isGroupMessageUnread(id, seenRef.current)
        );
        if (!effects.applied) continue;
        if (next === prev) next = { ...prev };
        next[tid] = thread;
        if (effects.seenIds.length) mergeFx.seenIds.push(...effects.seenIds);
        if (effects.bumpUnread && !effects.wasExpanded) mergeFx.pulseThreads.push(tid);
        if (gm.clientTempId && gm.fromId === me.id) {
          pendingOutRef.current.delete(gm.clientTempId);
        }
      }
      return next;
    });

    const validIds = new Set([...threadIds, ...peerPlayers.map((p) => p.id)]);
    setExpandedStack((stack) => pruneThreadIdLists(stack, validIds));

    if (mergeFx.seenIds.length) {
      persistSeen(markGroupMessagesSeen(seenRef.current, mergeFx.seenIds));
    }
    if (mergeFx.pulseThreads.length) {
      pulsePeerAttention(mergeFx.pulseThreads[mergeFx.pulseThreads.length - 1]);
    }
  }, [myChatGroups, game.groupMessages, me.id, peerPlayers, persistSeen, pulsePeerAttention]);

  const knownCustomGroupIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    knownCustomGroupIdsRef.current = new Set();
  }, [game.roomId]);

  useEffect(() => {
    if (!PLAYER_GROUP_CHAT_ENABLED) return;
    const groups = myCustomChatGroups;
    for (const g of groups) {
      if (g.kind !== "custom" || g.createdById !== me.id) continue;
      if (knownCustomGroupIdsRef.current.has(g.id)) continue;
      knownCustomGroupIdsRef.current.add(g.id);
      openPanel(groupThreadId(g.id), g.name);
    }
  }, [myCustomChatGroups, me.id, openPanel]);

  const appendOptimisticGroup = useCallback(
    (threadId: string, groupName: string, text: string, clientTempId: string) => {
      cancelCloseAnimation(threadId);
      const msg: ChatMessage = {
        id: clientTempId,
        clientTempId,
        direction: "out",
        amount: 0,
        note: text,
        status: "pending",
        timestamp: Date.now(),
        peerId: parseGroupThreadId(threadId) ?? undefined,
      };
      pendingOutRef.current.set(clientTempId, { peerId: threadId, sentAt: Date.now() });
      const { expandedStack: nextStack, evictedIds } = openThreadWithCap(
        expandedStackRef.current,
        [],
        threadId,
        maxOpenPanels
      );
      if (evictedIds.length > 0) {
        markIdsSeen(evictedIds, threadsRef.current);
      }
      setThreads((prev) => {
        const existing = prev[threadId];
        const next: Record<string, ChatThread> = {
          ...prev,
          [threadId]: {
            playerId: threadId,
            playerName: groupName,
            messages: sortMessages([...(existing?.messages ?? []), msg]),
            expanded: true,
            unread: 0,
            threadKind: "group",
            groupId: existing?.groupId ?? parseGroupThreadId(threadId) ?? undefined,
            groupKind: existing?.groupKind,
            ownerId: existing?.ownerId,
          },
        };
        for (const eid of evictedIds) {
          if (next[eid]?.expanded) next[eid] = { ...next[eid], expanded: false };
        }
        return next;
      });
      setExpandedStack(nextStack);
    },
    [cancelCloseAnimation, maxOpenPanels, markIdsSeen]
  );

  const ingestServerTx = useCallback(
    (tx: Transaction) => {
      if (!txInvolvesMe(tx, me.id)) return;
      if (knownTxIdsRef.current.has(tx.id)) return;
      knownTxIdsRef.current.add(tx.id);

      const peerId = tx.fromId === me.id ? tx.toId : tx.fromId;
      const peerName = tx.fromId === me.id ? tx.toName : tx.fromName;
      const serverMsg = msgFromTx(tx, me.id);

      if (tx.clientTempId) {
        pendingOutRef.current.delete(tx.clientTempId);
      }

      const ingestMeta = {
        seenMark: null as { id: string; status: string } | null,
        wasExpanded: false,
        bumpUnread: false,
      };

      setThreads((prev) => {
        const existing = prev[peerId];
        let messages = existing?.messages ?? [];

        if (messages.some((m) => m.txId === tx.id)) {
          return prev;
        }

        if (tx.fromId === me.id) {
          const idx = messages.findIndex((m) => isOptimisticMatchForTx(m, tx, me.id, peerId));
          if (idx >= 0) {
            const prevMsg = messages[idx];
            const upgraded: ChatMessage = {
              ...serverMsg,
              id: prevMsg.clientTempId || prevMsg.id,
              clientTempId: prevMsg.clientTempId || tx.clientTempId,
            };
            messages = messages.map((m, i) => (i === idx ? upgraded : m));
          } else {
            messages = [...messages, serverMsg];
          }
        } else {
          messages = [...messages, serverMsg];
        }

        ingestMeta.wasExpanded = existing?.expanded ?? false;
        const bumpUnread =
          !ingestMeta.wasExpanded && isTxUnreadForViewer(tx, me.id, seenRef.current);
        ingestMeta.bumpUnread = bumpUnread;
        const unread = (existing?.unread ?? 0) + (bumpUnread ? 1 : 0);

        if (ingestMeta.wasExpanded) {
          ingestMeta.seenMark = { id: tx.id, status: tx.status };
        }

        return {
          ...prev,
          [peerId]: {
            playerId: peerId,
            playerName: peerName,
            messages: sortMessages(messages),
            expanded: ingestMeta.wasExpanded,
            unread: ingestMeta.wasExpanded ? 0 : unread,
          },
        };
      });

      if (ingestMeta.seenMark) {
        persistSeen(markTransactionsSeen(seenRef.current, [ingestMeta.seenMark]));
      }

      if (!ingestMeta.wasExpanded && ingestMeta.bumpUnread) {
        pulsePeerAttention(peerId);
      }
    },
    [me.id, persistSeen, pulsePeerAttention]
  );

  const appendOptimisticOut = useCallback(
    (peerId: string, peerName: string, amount: number, note: string, clientTempId: string) => {
      cancelCloseAnimation(peerId);
      const msg = optimisticMessage(peerId, amount, note, clientTempId);
      pendingOutRef.current.set(clientTempId, { peerId, sentAt: Date.now() });
      const { expandedStack: nextStack, evictedIds } = openThreadWithCap(
        expandedStackRef.current,
        [],
        peerId,
        maxOpenPanels
      );
      if (evictedIds.length > 0) {
        markIdsSeen(evictedIds, threadsRef.current);
      }
      setThreads((prev) => {
        const existing = prev[peerId];
        const next: Record<string, ChatThread> = {
          ...prev,
          [peerId]: {
            playerId: peerId,
            playerName: peerName,
            messages: sortMessages([...(existing?.messages ?? []), msg]),
            expanded: true,
            unread: 0,
          },
        };
        for (const eid of evictedIds) {
          if (next[eid]?.expanded) next[eid] = { ...next[eid], expanded: false };
        }
        return next;
      });
      setExpandedStack(nextStack);
    },
    [cancelCloseAnimation, maxOpenPanels, markIdsSeen]
  );

  const markOptimisticFailed = useCallback((clientTempId: string) => {
    const pending = pendingOutRef.current.get(clientTempId);
    pendingOutRef.current.delete(clientTempId);
    if (!pending) return;
    const { peerId } = pending;
    setThreads((prev) => {
      const thread = prev[peerId];
      if (!thread) return prev;
      let changed = false;
      const messages = thread.messages.map((m) => {
        if (!m.txId && m.clientTempId === clientTempId && m.status === "pending") {
          changed = true;
          return { ...m, status: "failed" as const };
        }
        return m;
      });
      if (!changed) return prev;
      return { ...prev, [peerId]: { ...thread, messages } };
    });
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => {
      const now = Date.now();
      for (const [tempId, meta] of [...pendingOutRef.current.entries()]) {
        if (now - meta.sentAt >= OPTIMISTIC_TIMEOUT_MS) {
          markOptimisticFailed(tempId);
        }
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [markOptimisticFailed]);

  useEffect(() => {
    const onError = () => {
      let latest: { tempId: string; sentAt: number } | null = null;
      for (const [tempId, meta] of pendingOutRef.current.entries()) {
        if (!latest || meta.sentAt > latest.sentAt) {
          latest = { tempId, sentAt: meta.sentAt };
        }
      }
      if (latest) markOptimisticFailed(latest.tempId);
    };
    socket.on("error", onError);
    return () => {
      socket.off("error", onError);
    };
  }, [markOptimisticFailed]);

  useEffect(() => {
    for (const tx of myTransactions) {
      if (tx.status !== "pending" && respondingTxRef.current.has(tx.id)) {
        respondingTxRef.current.delete(tx.id);
        setRespondingTxIds(new Set(respondingTxRef.current));
      }

      if (!knownTxIdsRef.current.has(tx.id)) {
        ingestServerTx(tx);
        continue;
      }

      const peerId = tx.fromId === me.id ? tx.toId : tx.fromId;
      let shouldPulseCollapsed = false;
      setThreads((prev) => {
        const thread = prev[peerId];
        if (!thread) return prev;

        let changed = false;
        let unreadBump = false;
        let messages = thread.messages;
        let hasServerCopy = messages.some((m) => m.txId === tx.id);
        if (!hasServerCopy) {
          changed = true;
          messages = sortMessages([...messages, msgFromTx(tx, me.id)]);
          hasServerCopy = true;
          if (!thread.expanded && isTxUnreadForViewer(tx, me.id, seenRef.current)) {
            unreadBump = true;
          }
        }
        messages = messages.flatMap((m) => {
          if (m.txId === tx.id) {
            if (m.status !== tx.status) {
              changed = true;
              if (!thread.expanded && isTxUnreadForViewer(tx, me.id, seenRef.current)) {
                unreadBump = true;
              }
              return [{ ...m, status: tx.status, clientTempId: m.clientTempId || tx.clientTempId }];
            }
            return [m];
          }
          if (isOptimisticMatchForTx(m, tx, me.id, peerId)) {
            changed = true;
            if (hasServerCopy) return [];
            return [
              {
                ...msgFromTx(tx, me.id),
                id: m.clientTempId || m.id,
                clientTempId: m.clientTempId || tx.clientTempId,
              },
            ];
          }
          return [m];
        });

        if (!changed) return prev;

        let unread = thread.unread + (unreadBump ? 1 : 0);
        if (thread.expanded) {
          unread = 0;
          const nextSeen = markTransactionsSeen(seenRef.current, [{ id: tx.id, status: tx.status }]);
          if (nextSeen !== seenRef.current) {
            seenRef.current = nextSeen;
            saveChatSeen(game.roomId, me.id, nextSeen);
            setSeenRevision((v) => v + 1);
          }
        } else if (unreadBump) {
          shouldPulseCollapsed = true;
        }

        return {
          ...prev,
          [peerId]: { ...thread, messages: sortMessages(messages), unread },
        };
      });
      if (shouldPulseCollapsed) {
        pulsePeerAttention(peerId);
      }
    }
  }, [myTransactions, ingestServerTx, me.id, game.roomId, pulsePeerAttention]);

  const handleRespond = useCallback(
    (txId: string, accept: boolean) => {
      if (readOnly) return;
      if (respondingTxRef.current.has(txId)) return;
      const tx = myTransactions.find((t) => t.id === txId && t.status === "pending");
      if (!tx || tx.toId !== me.id) return;

      respondingTxRef.current.add(txId);
      setRespondingTxIds(new Set(respondingTxRef.current));

      const peerId = tx.fromId;
      cancelCloseAnimation(peerId);
      const { expandedStack: nextStack, evictedIds } = openThreadWithCap(
        expandedStackRef.current,
        [],
        peerId,
        maxOpenPanels
      );
      if (evictedIds.length > 0) {
        markIdsSeen(evictedIds, threadsRef.current);
      }
      setThreads((prev) => {
        const t = prev[peerId];
        if (!t) return prev;
        const next: Record<string, ChatThread> = {
          ...prev,
          [peerId]: {
            ...t,
            expanded: true,
            unread: 0,
            messages: sortMessages(
              t.messages.map((m) =>
                m.txId === txId ? { ...m, status: accept ? "accepted" : "rejected" } : m
              )
            ),
          },
        };
        for (const eid of evictedIds) {
          if (next[eid]?.expanded) next[eid] = { ...next[eid], expanded: false };
        }
        return next;
      });
      const nextSeen = markTransactionsSeen(seenRef.current, [
        { id: txId, status: accept ? "accepted" : "rejected" },
      ]);
      persistSeen(nextSeen);
      setExpandedStack(nextStack);
      socket.emit("respondTransaction", { txId, accept });
    },
    [me.id, myTransactions, persistSeen, readOnly, cancelCloseAnimation, maxOpenPanels, markIdsSeen]
  );

  const sendToPeer = useCallback(
    (peerId: string, peerName: string, amount: number, note: string) => {
      if (readOnly) return false;
      if (amount === 0 && !normalizeNoteInput(note)) return false;
      const message = sanitizeTransactionNote(note);
      const clientTempId = newClientTempId();
      const g = gameRef.current;
      const available = playerAvailableWealth(g, me);
      if (amount === 0) {
        appendOptimisticOut(peerId, peerName, 0, message, clientTempId);
        socket.emit("createTransaction", { toId: peerId, amount: 0, note: message, clientTempId });
        return true;
      }
      if (amount <= 0 || amount > available) return false;
      appendOptimisticOut(peerId, peerName, amount, message, clientTempId);
      socket.emit("createTransaction", { toId: peerId, amount, note: message, clientTempId });
      return true;
    },
    [appendOptimisticOut, me, readOnly]
  );

  const sendGroupMessage = useCallback(
    (threadId: string, text: string) => {
      if (!PLAYER_GROUP_CHAT_ENABLED || readOnly) return false;
      const groupId = parseGroupThreadId(threadId);
      if (!groupId || !normalizeNoteInput(text)) return false;
      const message = sanitizeTransactionNote(text);
      const group = gameRef.current.chatGroups?.find((g) => g.id === groupId);
      const clientTempId = newClientTempId();
      appendOptimisticGroup(threadId, group?.name ?? "群聊", message, clientTempId);
      socket.emit("sendGroupMessage", { groupId, text: message, clientTempId });
      return true;
    },
    [appendOptimisticGroup, readOnly]
  );

  const sendGroupMessageRef = useRef(sendGroupMessage);
  const sendToPeerRef = useRef(sendToPeer);
  const handleRespondRef = useRef(handleRespond);
  useEffect(() => {
    sendGroupMessageRef.current = sendGroupMessage;
    sendToPeerRef.current = sendToPeer;
    handleRespondRef.current = handleRespond;
  }, [sendGroupMessage, sendToPeer, handleRespond]);

  const onSendGroupStable = useCallback(
    (threadId: string, text: string) => sendGroupMessageRef.current(threadId, text),
    []
  );

  const handleCreateGroup = useCallback((memberIds: string[], name: string) => {
    if (!PLAYER_GROUP_CHAT_ENABLED) return;
    socket.emit("createChatGroup", { memberIds, name: name || undefined });
  }, []);

  const handleLeaveGroup = useCallback((groupId: string | undefined) => {
    if (!PLAYER_GROUP_CHAT_ENABLED) return;
    if (!groupId) return;
    socket.emit("leaveChatGroup", { groupId });
  }, []);

  const onSendStable = useCallback(
    (peerId: string, peerName: string, amount: number, note: string) =>
      sendToPeerRef.current(peerId, peerName, amount, note),
    []
  );

  const onRespondStable = useCallback((txId: string, accept: boolean) => {
    handleRespondRef.current(txId, accept);
  }, []);

  const onComposerFocus = useCallback(() => {}, []);

  const onComposerImeChange = useCallback(() => {}, []);

  const onComposerBlur = useCallback(() => {}, []);

  const respondingTxKey = useMemo(
    () => [...respondingTxIds].sort().join(","),
    [respondingTxIds]
  );

  const collapseHandlersById = useMemo(() => {
    const map: Record<string, () => void> = {};
    for (const id of railGroupIds) {
      map[id] = () => collapsePanel(id);
    }
    for (const id of railPeerIds) {
      map[id] = () => collapsePanel(id);
    }
    return map;
  }, [railGroupIds, railPeerIds, collapsePanel]);

  const visiblePanelSlots = useMemo(
    () =>
      buildVisiblePanelSlots(expandedStack, closingIds, closingSnapshot).filter((id) =>
        Boolean(threads[id])
      ),
    [expandedStack, closingIds, closingSnapshot, threads]
  );

  const activeExpandedCount = expandedStack.filter((id) => threads[id]?.expanded).length;
  const hasVisibleStage = visiblePanelSlots.length > 0;

  const showInboxHeader = dockSummary.totalAttention > 0 && !hasExpandedPanel && !hasVisibleStage;
  const inboxPreview =
    dockPreviewHint ??
    (dockSummary.latestAction
      ? `${dockSummary.latestAction.peerName}：${dockSummary.latestAction.preview}`
      : null);
  const inboxBadgeLabel = formatBadge(dockSummary.totalAttention);

  const renderPanelContent = (playerId: string, thread: ChatThread) => {
    if (thread.threadKind === "group" || isGroupThreadId(playerId)) {
      const chatGroup = thread.groupId
        ? game.chatGroups?.find((g) => g.id === thread.groupId)
        : undefined;
      const memberIds = chatGroup?.memberIds ?? [];
      const members: GroupMemberView[] = (
        thread.groupKind === "public" && memberIds.length === 0
          ? game.players
          : memberIds
              .map((id) => game.players.find((p) => p.id === id))
              .filter((p): p is Player => Boolean(p))
      ).map((p) => ({
        id: p.id,
        name: p.name,
        isMe: p.id === me.id,
        isAI: isAiPlayer(p),
        connected: p.connected,
        equippedTag: p.equippedTag ?? null,
      }));
      return (
        <GroupChatPanel
          thread={thread}
          members={members}
          displayMessages={thread.messages}
          draftsRef={draftsRef}
          aiChatStatuses={
            thread.groupId ? game.aiChatStatuses?.[`group:${thread.groupId}`] : undefined
          }
          tagImages={tagImages}
          onInspectTag={handleInspectTag}
          onCollapse={collapseHandlersById[playerId] ?? (() => collapsePanel(playerId))}
          onLeaveGroup={
            thread.groupKind === "custom" && thread.groupId
              ? () => handleLeaveGroup(thread.groupId)
              : undefined
          }
          onSend={onSendGroupStable}
          onComposerFocus={onComposerFocus}
          onComposerBlur={onComposerBlur}
          readOnly={readOnly}
        />
      );
    }

    const peerPlayer = game.players.find((p) => p.id === playerId);
    return (
      <ExpandedChatDockPanel
        playerId={playerId}
        thread={thread}
        myId={me.id}
        myTransactions={myTransactions}
        respondingTxKey={respondingTxKey}
        maxWealth={maxWealth}
        draftsRef={draftsRef}
        hasMoreOlder={showLoadOlderTx}
        loadingOlder={txLoadingOlder}
        onLoadOlder={loadOlderTransactions}
        onCollapse={collapseHandlersById[playerId] ?? (() => collapsePanel(playerId))}
        onRespond={onRespondStable}
        onSend={onSendStable}
        onComposerFocus={onComposerFocus}
        onComposerBlur={onComposerBlur}
        onComposerImeChange={onComposerImeChange}
        aiChatStatuses={game.aiChatStatuses?.[`peer:${playerId}`]}
        peerEquippedTag={peerPlayer?.equippedTag ?? null}
        tagImages={tagImages}
        onInspectTag={handleInspectTag}
        readOnly={readOnly}
      />
    );
  };

  return (
    <div
      ref={dockRef}
      className={`player-chat-dock${hasVisibleStage ? " player-chat-dock--expanded" : ""}${
        isCompactViewport ? " player-chat-dock--compact" : ""
      }`}
      aria-label={PLAYER_GROUP_CHAT_ENABLED ? "玩家私信、转账与群聊" : "玩家私信与转账"}
    >
      {hasVisibleStage && (
        <div
          className={`player-chat-stage${
            activeExpandedCount >= 2 ? " player-chat-stage--dual" : " player-chat-stage--single"
          }${activeExpandedCount === 0 ? " player-chat-stage--closing" : ""}`}
        >
          <div className="player-chat-stage-panels">
            {visiblePanelSlots.map((id) => {
              const thread = threads[id];
              if (!thread) return null;
              if (!PLAYER_GROUP_CHAT_ENABLED && (thread.threadKind === "group" || isGroupThreadId(id))) {
                return null;
              }
              const isClosing = closingIds.has(id) && !thread.expanded;
              const isHighlighted = highlightedId === id;
              return (
                <div
                  key={id}
                  className={`player-chat-panel-slot${isClosing ? " is-closing" : " is-open"}${
                    isHighlighted ? " is-highlighted" : ""
                  }`}
                >
                  {renderPanelContent(id, thread)}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {showInboxHeader && (
        <button
          type="button"
          className={`player-chat-inbox-header${inboxFlash ? " player-chat-inbox-header--flash" : ""}`}
          onClick={openLatestAttention}
          aria-live="polite"
          aria-label={`消息，${inboxBadgeLabel} 条待查看${dockSummary.totalPendingTransfers > 0 ? `，${dockSummary.totalPendingTransfers} 笔待确认转账` : ""}`}
        >
          <div className="player-chat-inbox-header__row">
            <span className="player-chat-inbox-header__title">消息</span>
            <span className="player-chat-inbox-header__count">{inboxBadgeLabel}</span>
            {dockSummary.totalPendingTransfers > 0 && (
              <span className="player-chat-inbox-header__pending">
                待确认 {formatBadge(dockSummary.totalPendingTransfers)}
              </span>
            )}
          </div>
          {inboxPreview ? (
            <div className="player-chat-inbox-header__preview">{inboxPreview}</div>
          ) : null}
        </button>
      )}

      <nav
        className="player-chat-rail"
        aria-label={PLAYER_GROUP_CHAT_ENABLED ? "群聊与私聊列表" : "玩家私聊列表"}
      >
        {PLAYER_GROUP_CHAT_ENABLED && (
          <>
            <div className="player-chat-rail-section player-chat-rail-section--group">
              <div className="player-chat-rail-label" aria-hidden="true">
                群聊
              </div>
              {!readOnly && (
                <button
                  type="button"
                  className="player-chat-minibar player-chat-minibar--action player-chat-minibar--create-group"
                  title={myCustomChatGroups.length === 0 ? "新建群聊" : "再建群聊"}
                  aria-label={myCustomChatGroups.length === 0 ? "新建群聊" : "再建群聊"}
                  onClick={() => setCreateGroupOpen(true)}
                >
                  <span className="player-chat-avatar player-chat-avatar--create-group">
                    <svg
                      width="19"
                      height="19"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                      <circle cx="9" cy="7" r="3.5" />
                      <line x1="19" y1="8" x2="19" y2="14" />
                      <line x1="16" y1="11" x2="22" y2="11" />
                    </svg>
                  </span>
                </button>
              )}
              {railGroupIds.map((gid) => {
                const thread = threads[gid];
                if (!thread) return null;
                const badge = thread.expanded ? 0 : thread.unread;
                const badgeLabel = formatBadge(badge);
                const isActive = thread.expanded;
                const minibarClass = [
                  "player-chat-minibar",
                  "player-chat-minibar--group",
                  isActive ? "is-active" : "",
                  badge > 0 ? "player-chat-minibar--attention" : "",
                  flashPeerId === gid ? "player-chat-minibar--flash" : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                const shortLabel =
                  thread.groupKind === "public"
                    ? "全场"
                    : thread.playerName.length <= 2
                      ? thread.playerName
                      : thread.playerName.slice(0, 2);

                return (
                  <button
                    key={gid}
                    type="button"
                    className={minibarClass}
                    title={
                      badge > 0
                        ? `${thread.playerName}（${badgeLabel} 条未读）`
                        : isActive
                          ? `${thread.playerName}（点击收起）`
                          : thread.playerName
                    }
                    aria-label={
                      badge > 0 ? `${thread.playerName}，${badgeLabel} 条未读` : thread.playerName
                    }
                    aria-pressed={isActive}
                    onClick={() => {
                      if (isActive) collapsePanel(gid);
                      else openPanel(gid, thread.playerName);
                    }}
                  >
                    <span
                      className={`player-chat-avatar player-chat-avatar--group ${
                        thread.groupKind === "public"
                          ? "player-chat-avatar--public"
                          : "player-chat-avatar--custom"
                      }`}
                    >
                      {shortLabel}
                    </span>
                    {badge > 0 && (
                      <span className="player-chat-badge player-chat-badge--minibar player-chat-badge--attention">
                        {badgeLabel}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="player-chat-rail-divider" aria-hidden="true" />
          </>
        )}

        <div className="player-chat-rail-section player-chat-rail-section--peer">
          {PLAYER_GROUP_CHAT_ENABLED && (
            <div className="player-chat-rail-label" aria-hidden="true">
              私聊
            </div>
          )}
          {railPeerIds.map((playerId) => {
            const thread = threads[playerId];
            if (!thread) return null;
            const attention = peerDockAttention(playerId, thread.unread, myTransactions, me.id);
            const badge = thread.expanded ? attention.pendingTransfers : attention.total;
            const badgeLabel = formatBadge(badge);
            const isActive = thread.expanded;
            const minibarClass = [
              "player-chat-minibar",
              "player-chat-minibar--peer",
              isActive ? "is-active" : "",
              badge > 0 ? "player-chat-minibar--attention" : "",
              flashPeerId === playerId ? "player-chat-minibar--flash" : "",
            ]
              .filter(Boolean)
              .join(" ");

            return (
              <button
                key={playerId}
                type="button"
                className={minibarClass}
                title={
                  badge > 0
                    ? `${thread.playerName}（${badgeLabel} 条待查看${
                        attention.pendingTransfers > 0
                          ? `，含 ${attention.pendingTransfers} 笔待确认转账`
                          : ""
                      }）`
                    : isActive
                      ? `${thread.playerName}（点击收起）`
                      : thread.playerName
                }
                aria-label={peerMinibarAriaLabel(thread.playerName, attention)}
                aria-pressed={isActive}
                onClick={() => {
                  if (isActive) collapsePanel(playerId);
                  else openPanel(playerId, thread.playerName);
                }}
              >
                <span className="player-chat-avatar player-chat-avatar--label player-chat-avatar--peer">
                  {thread.playerName.length <= 3
                    ? thread.playerName
                    : thread.playerName.slice(0, 2)}
                </span>
                {badge > 0 && (
                  <span className="player-chat-badge player-chat-badge--minibar player-chat-badge--attention">
                    {badgeLabel}
                  </span>
                )}
                {attention.pendingTransfers > 0 && (
                  <span className="player-chat-minibar__pending-dot" aria-hidden title="有待确认转账" />
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {PLAYER_GROUP_CHAT_ENABLED && (
        <CreateGroupModal
          open={createGroupOpen}
          meId={me.id}
          players={game.players}
          onClose={() => setCreateGroupOpen(false)}
          onCreate={handleCreateGroup}
        />
      )}
      <TagDetailModal
        selection={selectedTag}
        tagImages={tagImages}
        variant="brief"
        onClose={() => setSelectedTag(null)}
      />
    </div>
  );
};

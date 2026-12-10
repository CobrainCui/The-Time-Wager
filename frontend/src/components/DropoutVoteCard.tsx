import { useEffect, useState } from "react";
import { socket } from "../socket";
import type { DropoutChoice, DropoutVoteView } from "../types";

const OPTION_LABEL: Record<DropoutChoice, string> = {
  ai: "🤖 AI 接管",
  rebalance: "⚖️ 精力重新分配",
  wait: "⏳ 再等等",
};

/**
 * 掉线处理卡片（G4）：不挡操作的小卡片，游戏照常走。
 * 掉线本人 / AI / 讲解员不投票，服务端会再校验一次。
 */
export function DropoutVoteCard({
  vote,
  canVote,
}: {
  vote: DropoutVoteView | null | undefined;
  canVote: boolean;
}) {
  const [now, setNow] = useState(Date.now());
  const [voted, setVoted] = useState<string | null>(null);

  useEffect(() => {
    if (!vote) return;
    setVoted(null);
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [vote?.id]);

  if (!vote) return null;
  const remain = Math.max(0, Math.ceil((vote.endsAt - now) / 1000));
  const isForceStart = vote.reason === "force_start";

  const voteFor = (choice: DropoutChoice) => {
    socket.emit("dropoutVoteCast", { voteId: vote.id, choice });
    setVoted(choice);
  };

  return (
    <div className="dropout-vote-card" role="status" aria-live="polite">
      <div className="dropout-vote-head">
        <strong>
          {vote.targetName} {isForceStart ? "还没回来" : "已离线 3 分钟"}，怎么处理？
        </strong>
        <span>0:{String(remain).padStart(2, "0")}</span>
      </div>
      <div className="dropout-vote-options">
        {vote.options.map((choice) => (
          <button
            key={choice}
            type="button"
            className={`dropout-vote-btn${voted === choice ? " is-voted" : ""}`}
            disabled={!canVote}
            onClick={() => voteFor(choice)}
          >
            {OPTION_LABEL[choice]}
            <em>{vote.counts[choice] ?? 0}</em>
          </button>
        ))}
      </div>
      <div className="dropout-vote-foot">
        {vote.mode === "host"
          ? "房主 / 讲解员决定 · 30 秒不选按 AI 接管"
          : `已投 ${vote.castCount}/${vote.eligibleCount} · 过半即生效`}
        {!canVote && <span> · 你不需要参与这次决定</span>}
      </div>
    </div>
  );
}

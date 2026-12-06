import React, { useState } from "react";
import type { GameState, Player } from "../types";
import {
  buildTableSpectrumView,
  type SpectrumAxisKey,
  type SpectrumAxisView,
} from "../utils/personaSpectrum";

interface Props {
  game: GameState;
  me: Player;
  accent: string;
}

const POLE_COLORS: Record<
  SpectrumAxisKey,
  { left: string; right: string }
> = {
  time: { left: "#38bdf8", right: "#f59e0b" },
  risk: { left: "#34d399", right: "#fb7185" },
  rule: { left: "#60a5fa", right: "#c084fc" },
  socialPresence: { left: "#94a3b8", right: "#fbbf24" },
  socialStyle: { left: "#2dd4bf", right: "#e879f9" },
};

function arcPoint(cx: number, cy: number, r: number, value0to100: number) {
  // 0 => 180° (极左), 50 => 90° (正中), 100 => 0° (极右)
  const rad = ((180 - (value0to100 / 100) * 180) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy - r * Math.sin(rad),
    rad,
  };
}

function buildSweepPath(cx: number, cy: number, r: number, fromVal: number, toVal: number): string {
  const start = arcPoint(cx, cy, r, fromVal);
  const end = arcPoint(cx, cy, r, toVal);
  const sweepFlag = toVal >= fromVal ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 0 ${sweepFlag} ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function renderCompassGauge(
  axis: SpectrumAxisView,
  accent: string,
  showPeers: boolean
) {
  const poles = POLE_COLORS[axis.key];
  const val = axis.value;
  const cx = 130;
  const cy = 114;
  const rOuter = 88;
  const rInner = 68;
  const gradId = `dial-grad-${axis.key}`;

  const activeColor =
    val === null
      ? "#64748b"
      : val < 46
        ? poles.left
        : val > 54
          ? poles.right
          : accent;

  const isBalanced = val !== null && Math.abs(val - 50) <= 4;
  const sweepPath =
    val !== null && !isBalanced
      ? buildSweepPath(cx, cy, rOuter, 50, val)
      : null;

  // 锋利指针多边形（尖头在刻度圈内侧，尾部略过轴心）
  let needlePolygon = "";
  let needleTip: { x: number; y: number } | null = null;
  if (val !== null) {
    const ptTip = arcPoint(cx, cy, rOuter - 5, val);
    const ptTail = arcPoint(cx, cy, -10, val);
    const perpRad = ptTip.rad + Math.PI / 2;
    const baseHalf = 4.2;
    const b1x = cx + baseHalf * Math.cos(perpRad);
    const b1y = cy - baseHalf * Math.sin(perpRad);
    const b2x = cx - baseHalf * Math.cos(perpRad);
    const b2y = cy + baseHalf * Math.sin(perpRad);
    needleTip = { x: ptTip.x, y: ptTip.y };
    needlePolygon = `${ptTip.x.toFixed(2)},${ptTip.y.toFixed(2)} ${b1x.toFixed(2)},${b1y.toFixed(2)} ${ptTail.x.toFixed(2)},${ptTail.y.toFixed(2)} ${b2x.toFixed(2)},${b2y.toFixed(2)}`;
  }

  // 21 条精密表盘刻度（每 5% 一格，每 25% 加粗加长）
  const ticks = Array.from({ length: 21 }, (_, idx) => {
    const pct = idx * 5;
    const isMajor = pct % 25 === 0;
    const isCenter = pct === 50;
    const p1 = arcPoint(cx, cy, rOuter + (isCenter ? 6 : isMajor ? 4 : 2), pct);
    const p2 = arcPoint(cx, cy, rOuter - (isCenter ? 10 : isMajor ? 8 : 4), pct);
    return { pct, isMajor, isCenter, p1, p2 };
  });

  const leftActive = val !== null && val < 42;
  const rightActive = val !== null && val > 58;

  return (
    <div key={axis.key} className="gameover-compass-card">
      <div className="gameover-compass-card-accent" style={{ background: activeColor }} />
      <div className="gameover-compass-head">
        <span className="gameover-compass-title">{axis.title}</span>
        <span
          className={`gameover-spectrum-status-pill${
            axis.isDualHighlight ? " is-dual" : ""
          }${val === null ? " is-muted" : ""}`}
        >
          {axis.statusTag}
        </span>
      </div>

      <div className="gameover-compass-svg-wrap">
        <svg viewBox="0 0 260 134" className="gameover-compass-svg" aria-hidden="true">
          <defs>
            <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor={poles.left} stopOpacity="0.85" />
              <stop offset="50%" stopColor="#94a3b8" stopOpacity="0.35" />
              <stop offset="100%" stopColor={poles.right} stopOpacity="0.85" />
            </linearGradient>
          </defs>

          {/* 内盘微光扇区底面 */}
          <path
            d={`M ${cx - rOuter} ${cy} A ${rOuter} ${rOuter} 0 0 1 ${cx + rOuter} ${cy} Z`}
            fill="rgba(7, 11, 20, 0.55)"
            stroke="rgba(255,255,255,0.06)"
            strokeWidth="1"
          />

          {/* 精密双色外环底轨 */}
          <path
            d={`M ${cx - rOuter} ${cy} A ${rOuter} ${rOuter} 0 0 1 ${cx + rOuter} ${cy}`}
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth="6"
            opacity="0.28"
          />

          {/* 内层辅助仪表环 */}
          <path
            d={`M ${cx - rInner} ${cy} A ${rInner} ${rInner} 0 0 1 ${cx + rInner} ${cy}`}
            fill="none"
            stroke="rgba(148, 163, 184, 0.16)"
            strokeWidth="1"
          />

          {/* 21 道表盘刻度 */}
          {ticks.map((t) => (
            <line
              key={t.pct}
              x1={t.p1.x}
              y1={t.p1.y}
              x2={t.p2.x}
              y2={t.p2.y}
              stroke={
                t.isCenter
                  ? "rgba(255, 255, 255, 0.72)"
                  : t.isMajor
                    ? "rgba(226, 232, 240, 0.45)"
                    : "rgba(148, 163, 184, 0.24)"
              }
              strokeWidth={t.isCenter ? 2 : t.isMajor ? 1.4 : 0.9}
            />
          ))}

          {/* 从中轴 50% 向当前指针角度扫出的高亮扇弧 */}
          {sweepPath && (
            <path
              d={sweepPath}
              fill="none"
              stroke={activeColor}
              strokeWidth="6.5"
              strokeLinecap="butt"
              opacity="0.92"
            />
          )}

          {/* 勾选显示时：本局其他牌友外环刻点 */}
          {showPeers &&
            axis.peerPositions.map((pos, idx) => {
              const pOut = arcPoint(cx, cy, rOuter + 7, pos);
              const pIn = arcPoint(cx, cy, rOuter + 1, pos);
              return (
                <g key={idx}>
                  <line
                    x1={pIn.x}
                    y1={pIn.y}
                    x2={pOut.x}
                    y2={pOut.y}
                    stroke="rgba(226, 232, 240, 0.7)"
                    strokeWidth="1.4"
                  />
                  <circle
                    cx={pOut.x}
                    cy={pOut.y}
                    r="3.2"
                    fill="#0f172a"
                    stroke="rgba(226, 232, 240, 0.85)"
                    strokeWidth="1.3"
                  />
                </g>
              );
            })}

          {/* 锋利三角指针 + 发光针尖信标 + 金属轴心 */}
          {val !== null && needleTip ? (
            <>
              <polygon
                points={needlePolygon}
                fill={activeColor}
                stroke="rgba(255, 255, 255, 0.85)"
                strokeWidth="0.6"
              />
              <circle
                cx={needleTip.x}
                cy={needleTip.y}
                r="4.2"
                fill="#ffffff"
                stroke={activeColor}
                strokeWidth="2.2"
              />
              <circle
                cx={cx}
                cy={cy}
                r="7.5"
                fill="#0b1120"
                stroke={activeColor}
                strokeWidth="2.2"
              />
              <circle cx={cx} cy={cy} r="2.6" fill="#f8fafc" />
            </>
          ) : (
            <>
              <circle cx={cx} cy={cy} r="6" fill="#0b1120" stroke="#475569" strokeWidth="1.6" />
              <text
                x={cx}
                y={cy - 34}
                textAnchor="middle"
                fill="#64748b"
                fontSize="12"
                fontWeight="600"
              >
                未触发言语博弈
              </text>
            </>
          )}
        </svg>
      </div>

      <div className="gameover-compass-poles">
        <span
          className={leftActive ? "is-active" : undefined}
          style={leftActive ? { color: poles.left } : undefined}
        >
          {axis.leftLabel}
        </span>
        <span className="gameover-compass-mid-label">均衡</span>
        <span
          className={rightActive ? "is-active" : undefined}
          style={rightActive ? { color: poles.right } : undefined}
        >
          {axis.rightLabel}
        </span>
      </div>
    </div>
  );
}

export const PersonaSpectrumPanel: React.FC<Props> = ({ game, me, accent }) => {
  const [showPeers, setShowPeers] = useState(false);
  const view = buildTableSpectrumView(game.players, me.id);
  if (!view) {
    return <div className="gameover-empty-note">暂无行为数据</div>;
  }

  return (
    <div className="gameover-spectrum-panel" aria-label="本局行为仪表盘">
      <div className="gameover-spectrum-legend">
        <span className="gameover-spectrum-legend-title">
          双端均为平等风格，指针指明你本局的决策倾向
        </span>

        <div className="gameover-spectrum-controls">
          {view.peerCount > 0 && (
            <label className="gameover-peer-toggle">
              <input
                type="checkbox"
                checked={showPeers}
                onChange={(e) => setShowPeers(e.target.checked)}
              />
              <span>叠加本局其他牌友（{view.peerCount}人）</span>
            </label>
          )}
          {showPeers && view.peerCount > 0 && (
            <div className="gameover-spectrum-legend-dots">
              <span>
                <i className="gameover-spectrum-dot-sample is-me" style={{ background: accent }} />
                我
              </span>
              <span>
                <i className="gameover-spectrum-dot-sample is-peer" />
                牌友
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="gameover-compass-grid">
        {view.axes.map((axis) => renderCompassGauge(axis, accent, showPeers))}
      </div>

      <div className="gameover-spectrum-footer">
        <div className="gameover-spectrum-energy-block">
          <div className="gameover-spectrum-footer-head">
            <span>精力去向分布</span>
            {view.energyShares.hasEnergy ? (
              <span className="gameover-spectrum-energy-nums">
                <span className="gameover-spectrum-energy-key">
                  <i style={{ background: "#3b82f6" }} />
                  长线 {view.energyShares.longPct}%
                </span>
                <span className="gameover-spectrum-energy-key">
                  <i style={{ background: "#10b981" }} />
                  短线 {view.energyShares.shortPct}%
                </span>
                <span className="gameover-spectrum-energy-key">
                  <i style={{ background: "#f59e0b" }} />
                  风险 {view.energyShares.riskPct}%
                </span>
              </span>
            ) : (
              <span className="gameover-spectrum-energy-nums">本局未投入项目</span>
            )}
          </div>
          <div className="gameover-spectrum-energy-bar">
            {view.energyShares.hasEnergy && (
              <>
                <div style={{ width: `${view.energyShares.longPct}%`, background: "#3b82f6" }} />
                <div style={{ width: `${view.energyShares.shortPct}%`, background: "#10b981" }} />
                <div style={{ width: `${view.energyShares.riskPct}%`, background: "#f59e0b" }} />
              </>
            )}
          </div>
          <p className="gameover-spectrum-note">
            颜色条 = 你投入的精力里，长线项目（蓝）、短线项目（绿）、高风险项目（橙）各占多少。
          </p>
        </div>

        <div className="gameover-spectrum-eff-chip-wrap">
          <div className="gameover-spectrum-eff-chip">
            <span>收益转化效率</span>
            <strong>
              {view.efficiency.score}
              {view.efficiency.percentile != null && (
                <small>超 {view.efficiency.percentile}%</small>
              )}
            </strong>
          </div>
          <p className="gameover-spectrum-note">
            分数（满分 100）= 你把投入的精力换成收益的能力。
            {view.efficiency.percentile != null
              ? `“超 ${view.efficiency.percentile}%”= 本局牌友中有 ${view.efficiency.percentile}% 的人转化效率比你低。`
              : "本局人数不足 3 人，暂不显示排名。"}
          </p>
        </div>
      </div>
    </div>
  );
};

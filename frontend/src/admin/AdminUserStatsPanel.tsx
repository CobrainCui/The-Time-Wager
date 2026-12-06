import React, { useEffect, useState } from "react";
import { uiRem } from "../utils/typography";
import { type AdminUserStats, type FunnelCounts, fetchAdminUserStats } from "./adminAccountsApi";

const card: React.CSSProperties = {
  background: "var(--color-bg-card)",
  border: "1px solid var(--color-border)",
  borderRadius: "0.85rem",
  padding: "0.8rem 1rem",
};
const muted: React.CSSProperties = { color: "var(--color-text-muted)" };

function pct(a: number, b: number): string {
  return b > 0 ? `${Math.round((a / b) * 100)}%` : "—";
}

function fmt(ts: number): string {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const Stat: React.FC<{ label: string; value: React.ReactNode; hint: string }> = ({ label, value, hint }) => (
  <div style={card}>
    <div style={{ fontSize: uiRem(0.8), ...muted }}>{label}</div>
    <div style={{ fontSize: uiRem(1.7), fontWeight: 900, color: "#fbbf24", fontFamily: "var(--font-mono)" }}>
      {value}
    </div>
    <div style={{ fontSize: uiRem(0.72), ...muted }}>{hint}</div>
  </div>
);

const Section: React.FC<{ title: string; note?: string; children: React.ReactNode }> = ({
  title,
  note,
  children,
}) => (
  <section style={{ marginBottom: "1.4rem" }}>
    <h2 style={{ margin: "0 0 0.15rem", fontSize: uiRem(1.05), color: "#f8fafc" }}>{title}</h2>
    {note && <p style={{ margin: "0 0 0.6rem", fontSize: uiRem(0.76), ...muted }}>{note}</p>}
    {children}
  </section>
);

const grid: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(10.5rem, 1fr))",
  gap: "0.75rem",
};

const FunnelRow: React.FC<{ label: string; f: FunnelCounts }> = ({ label, f }) => (
  <tr style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
    <td style={{ padding: "0.55rem 0.8rem", fontWeight: 700 }}>{label}</td>
    <td style={{ padding: "0.55rem 0.8rem", textAlign: "right" }}>{f.visited}</td>
    <td style={{ padding: "0.55rem 0.8rem", textAlign: "right" }}>
      {f.joined} <span style={muted}>({pct(f.joined, f.visited)})</span>
    </td>
    <td style={{ padding: "0.55rem 0.8rem", textAlign: "right" }}>
      {f.started} <span style={muted}>({pct(f.started, f.visited)})</span>
    </td>
    <td style={{ padding: "0.55rem 0.8rem", textAlign: "right" }}>
      {f.completed} <span style={muted}>({pct(f.completed, f.visited)})</span>
    </td>
  </tr>
);

export const AdminUserStatsPanel: React.FC = () => {
  const [data, setData] = useState<AdminUserStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchAdminUserStats()
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "加载失败");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) return <div style={{ ...card, color: "#fca5a5", marginBottom: "1.2rem" }}>{error}</div>;
  if (!data) return <div style={{ ...card, ...muted, marginBottom: "1.2rem" }}>正在加载用户量数据…</div>;

  const { visitors: v, accounts: a, games: g } = data;
  const all = v.funnel.allTime;

  return (
    <div aria-label="用户量统计" style={{ marginBottom: "1.5rem" }}>
      <Section
        title="访客漏斗（含游客）"
        note={`统计从 ${fmt(v.trackingSince)} 开始记录；一个浏览器算一位访客，换浏览器或清缓存会重复计数，所以是估算值。只存匿名随机号，不记 IP 和昵称。`}
      >
        <div style={grid}>
          <Stat label="累计访客" value={v.totals.visitors} hint="来过网站的不同浏览器" />
          <Stat label="只看看" value={all.visited - all.joined} hint="打开过网站，从没进过房间" />
          <Stat label="进过房间没开局" value={all.joined - all.started} hint="进了房间但没打起来" />
          <Stat label="开局但没打完" value={all.started - all.completed} hint="开局了，没走到结算" />
          <Stat label="打完整局" value={all.completed} hint="至少完整打完过 1 局" />
          <Stat label="当前在线" value={v.liveNow} hint="此刻连着的页面数（含管理端）" />
          <Stat label="历史在线峰值" value={v.peakOnline.count} hint={`出现在 ${fmt(v.peakOnline.at)}`} />
          <Stat
            label="回访访客"
            value={v.totals.returning}
            hint={`在 2 个不同日期来过（占 ${pct(v.totals.returning, v.totals.visitors)}）`}
          />
        </div>
      </Section>

      <Section title="转化漏斗" note="括号里是占「来访」的百分比：越往右，说明越多人真的玩下去了。">
        <div style={{ ...card, padding: 0, overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: uiRem(0.84) }}>
            <thead>
              <tr style={{ ...muted, borderBottom: "1px solid var(--color-border)" }}>
                <th style={{ padding: "0.6rem 0.8rem", textAlign: "left" }}>范围</th>
                <th style={{ padding: "0.6rem 0.8rem", textAlign: "right" }}>来访</th>
                <th style={{ padding: "0.6rem 0.8rem", textAlign: "right" }}>进过房间</th>
                <th style={{ padding: "0.6rem 0.8rem", textAlign: "right" }}>开过局</th>
                <th style={{ padding: "0.6rem 0.8rem", textAlign: "right" }}>打完整局</th>
              </tr>
            </thead>
            <tbody>
              <FunnelRow label="今日" f={v.funnel.today} />
              <FunnelRow label="近 7 天" f={v.funnel.last7d} />
              <FunnelRow label="累计" f={v.funnel.allTime} />
              <FunnelRow label="累计 · 游客" f={v.funnel.guests} />
              <FunnelRow label="累计 · 登录用户" f={v.funnel.registered} />
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="近 14 天趋势" note="每天的不同访客数，以及其中进房、开局、打完的人数（北京时间 0 点切天）。">
        <div style={{ ...card, padding: 0, overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: uiRem(0.82) }}>
            <thead>
              <tr style={{ ...muted, borderBottom: "1px solid var(--color-border)" }}>
                {["日期", "访客", "进房", "开局", "打完", "在线峰值"].map((h, i) => (
                  <th key={h} style={{ padding: "0.55rem 0.8rem", textAlign: i === 0 ? "left" : "right" }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...v.trend].reverse().map((d) => (
                <tr key={d.date} style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                  <td style={{ padding: "0.45rem 0.8rem", fontFamily: "var(--font-mono)" }}>{d.date}</td>
                  <td style={{ padding: "0.45rem 0.8rem", textAlign: "right" }}>{d.visited}</td>
                  <td style={{ padding: "0.45rem 0.8rem", textAlign: "right" }}>{d.joined}</td>
                  <td style={{ padding: "0.45rem 0.8rem", textAlign: "right" }}>{d.started}</td>
                  <td style={{ padding: "0.45rem 0.8rem", textAlign: "right" }}>{d.completed}</td>
                  <td style={{ padding: "0.45rem 0.8rem", textAlign: "right" }}>{d.peakOnline}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="对局数据" note="来自对局存档，是精确数字（不含已作废的局）。">
        <div style={grid}>
          <Stat label="累计完赛局数" value={g.totalCompleted} hint="完整打到结算的局" />
          <Stat label="今日完赛" value={g.completedToday} hint="北京时间今天" />
          <Stat label="近 7 天完赛" value={g.completed7d} hint="含今天共 7 天" />
          <Stat label="平均每局时长" value={`${g.avgDurationMinutes} 分`} hint="开局到结算" />
          <Stat label="平均每局真人数" value={g.avgHumanPlayers} hint="其余座位是 AI" />
          <Stat label="单人 + AI 的局" value={g.soloHumanGames} hint="只有 1 个真人" />
          <Stat label="多真人的局" value={g.multiHumanGames} hint="2 个及以上真人" />
        </div>
      </Section>

      <Section title="注册账号" note="来自账号库，是精确数字（游客不在其中）。">
        <div style={grid}>
          <Stat label="注册用户总数" value={a.total} hint="累计注册账号" />
          <Stat label="今日新增" value={a.newToday} hint="今天 0 点起注册" />
          <Stat label="近 7 天新增" value={a.new7d} hint="最近 7 天注册" />
          <Stat label="近 7 天活跃" value={a.active7d} hint="最近 7 天登录过" />
          <Stat label="玩过至少 1 局" value={a.played} hint="有完赛记录的账号" />
          <Stat label="玩过 2 局以上" value={a.repeatPlayers} hint="愿意再来的老玩家" />
          <Stat label="注册后没玩过" value={a.neverPlayed} hint="注册了但没打完过" />
        </div>
      </Section>
    </div>
  );
};

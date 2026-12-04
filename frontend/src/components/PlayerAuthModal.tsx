import React, { useEffect, useState } from "react";
import {
  changePlayerPassword,
  clearPlayerAuthToken,
  loginPlayer,
  type PlayerAccount,
  registerPlayer,
  updatePlayerNickname,
} from "../api/playerAuth";
import { PasswordInput } from "./PasswordInput";

interface Props {
  open: boolean;
  account: PlayerAccount | null;
  initialTab?: "login" | "register";
  notice?: string | null;
  onClose: () => void;
  onAuthenticated: (account: PlayerAccount, mode?: "login" | "register") => void;
  onLoggedOut: () => void;
}

const PlayerAuthModalBody: React.FC<Omit<Props, "open">> = ({
  account,
  initialTab = "login",
  notice = null,
  onClose,
  onAuthenticated,
  onLoggedOut,
}) => {
  const [tab, setTab] = useState<"login" | "register">(initialTab);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmRegisterPassword, setConfirmRegisterPassword] = useState("");
  const [nickname, setNickname] = useState("");
  const [editNickname, setEditNickname] = useState(account?.nickname ?? "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setBusy(true);
    try {
      const res = await loginPlayer({ username, password });
      onAuthenticated(res.account, "login");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败，请重试");
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (password.length < 6) {
      setError("密码至少需要 6 位");
      return;
    }
    if (password !== confirmRegisterPassword) {
      setError("两次输入的密码不一致，请核对后再试");
      return;
    }
    setBusy(true);
    try {
      const res = await registerPlayer({
        username,
        password,
        nickname: nickname.trim() || username.trim().slice(0, 12),
      });
      onAuthenticated(res.account, "register");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "注册失败，请重试");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveNickname = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setBusy(true);
    try {
      const updated = await updatePlayerNickname(editNickname);
      onAuthenticated(updated);
      setSuccessMsg("默认昵称已更新");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (newPassword !== confirmPassword) {
      setError("两次输入的新密码不一致");
      return;
    }
    setBusy(true);
    try {
      const updated = await changePlayerPassword({ currentPassword, newPassword });
      onAuthenticated(updated);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setSuccessMsg("密码已修改，后续请使用新密码登录");
    } catch (err) {
      setError(err instanceof Error ? err.message : "修改密码失败");
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = () => {
    clearPlayerAuthToken();
    onLoggedOut();
    onClose();
  };

  const trimmedUsername = username.trim();

  return (
    <div
      className="modal-overlay"
      style={{ zIndex: 1100 }}
      role="dialog"
      aria-modal="true"
      aria-label={account ? "账号设置" : "玩家登录与注册"}
      onClick={onClose}
    >
      <div
        className="modal-box player-auth-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="modal-close-btn player-auth-close"
          onClick={onClose}
          aria-label="关闭"
        >
          ✕
        </button>

        {!account ? (
          <>
            <h2 className="player-auth-title">玩家账号</h2>
            <p className="player-auth-sub">
              登录后可自动记录你的每场战绩与历史复盘；不登录也可直接以游客身份开局。
            </p>
            {notice && <p className="player-auth-notice">{notice}</p>}

            <div className="player-auth-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "login"}
                className={tab === "login" ? "is-active" : ""}
                onClick={() => {
                  setTab("login");
                  setError(null);
                  setConfirmRegisterPassword("");
                }}
              >
                登录
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "register"}
                className={tab === "register" ? "is-active" : ""}
                onClick={() => {
                  setTab("register");
                  setError(null);
                  setConfirmRegisterPassword("");
                }}
              >
                注册新账号
              </button>
            </div>

            {tab === "login" ? (
              <form className="player-auth-form" onSubmit={(e) => void handleLogin(e)}>
                <label className="player-auth-field">
                  <span>用户名</span>
                  <input
                    className="input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="3–16 位用户名"
                    maxLength={16}
                    autoComplete="username"
                    required
                  />
                </label>
                <label className="player-auth-field">
                  <span>密码</span>
                  <PasswordInput
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="至少 6 位密码"
                    maxLength={64}
                    autoComplete="current-password"
                    required
                  />
                </label>
                {error && <p className="lobby-error" role="alert">{error}</p>}
                <button type="submit" className="btn btn-primary btn-full" disabled={busy}>
                  {busy ? "正在登录…" : "登录"}
                </button>
              </form>
            ) : (
              <form className="player-auth-form" onSubmit={(e) => void handleRegister(e)}>
                <label className="player-auth-field">
                  <span>用户名（不可重复）</span>
                  <input
                    className="input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="3–16 位中文、字母、数字或 _ . -"
                    maxLength={16}
                    autoComplete="username"
                    required
                  />
                  {trimmedUsername.length > 0 && (
                    <em className={`player-field-hint ${trimmedUsername.length >= 3 ? "player-field-hint--ok" : "player-field-hint--warn"}`}>
                      {trimmedUsername.length >= 3
                        ? `✓ 已输入 ${trimmedUsername.length}/16 位`
                        : `还差 ${3 - trimmedUsername.length} 个字符（至少 3 位）`}
                    </em>
                  )}
                </label>
                <label className="player-auth-field">
                  <span>默认昵称（开局时可修改为临时昵称）</span>
                  <input
                    className="input"
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value.slice(0, 12))}
                    placeholder="1–12 个字，例如：阿弈"
                    maxLength={12}
                    required
                  />
                </label>
                <label className="player-auth-field">
                  <span>密码</span>
                  <PasswordInput
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="至少 6 位"
                    maxLength={64}
                    autoComplete="new-password"
                    required
                  />
                  {password.length > 0 && (
                    <em className={`player-field-hint ${password.length >= 6 ? "player-field-hint--ok" : "player-field-hint--warn"}`}>
                      {password.length >= 6
                        ? "✓ 密码长度已达标"
                        : `还差 ${6 - password.length} 位（至少 6 位）`}
                    </em>
                  )}
                </label>
                <label className="player-auth-field">
                  <span>确认密码</span>
                  <PasswordInput
                    value={confirmRegisterPassword}
                    onChange={(e) => setConfirmRegisterPassword(e.target.value)}
                    placeholder="再输入一遍密码"
                    maxLength={64}
                    autoComplete="new-password"
                    required
                  />
                  {confirmRegisterPassword.length > 0 && (
                    <em className={`player-field-hint ${password === confirmRegisterPassword ? "player-field-hint--ok" : "player-field-hint--warn"}`}>
                      {password === confirmRegisterPassword
                        ? "✓ 两次密码一致"
                        : "两次输入的密码不一致"}
                    </em>
                  )}
                </label>
                <p className="player-auth-tip">
                  无需短信验证码，请妥善记住账号和密码；若不慎忘记，可联系管理员协助重置。
                </p>
                {error && <p className="lobby-error" role="alert">{error}</p>}
                <button type="submit" className="btn btn-primary btn-full" disabled={busy}>
                  {busy ? "正在创建…" : "注册并登录"}
                </button>
              </form>
            )}
          </>
        ) : (
          <>
            <h2 className="player-auth-title">我的账号</h2>
            <p className="player-auth-sub">
              用户名：<strong>@{account.username}</strong>（开局时仍可临时改用别的昵称，历史战绩都会记在这个账号下）
            </p>

            <form className="player-auth-form" onSubmit={(e) => void handleSaveNickname(e)}>
              <label className="player-auth-field">
                <span>默认昵称</span>
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  <input
                    className="input"
                    value={editNickname}
                    onChange={(e) => setEditNickname(e.target.value.slice(0, 12))}
                    maxLength={12}
                    required
                  />
                  <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                    保存
                  </button>
                </div>
              </label>
            </form>

            <hr style={{ border: "none", borderTop: "1px solid var(--color-border)", margin: "0.9rem 0" }} />

            <form className="player-auth-form" onSubmit={(e) => void handleChangePassword(e)}>
              <div style={{ fontSize: "0.92rem", fontWeight: 700, color: "var(--color-text-primary)" }}>
                修改密码
              </div>
              <label className="player-auth-field">
                <span>原密码</span>
                <PasswordInput
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  maxLength={64}
                  autoComplete="current-password"
                  required
                />
              </label>
              <label className="player-auth-field">
                <span>新密码（至少 6 位）</span>
                <PasswordInput
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  maxLength={64}
                  autoComplete="new-password"
                  required
                />
              </label>
              <label className="player-auth-field">
                <span>确认新密码</span>
                <PasswordInput
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  maxLength={64}
                  autoComplete="new-password"
                  required
                />
              </label>
              <button type="submit" className="btn btn-secondary btn-full" disabled={busy}>
                {busy ? "正在更新…" : "确认修改密码"}
              </button>
            </form>

            {error && <p className="lobby-error" role="alert">{error}</p>}
            {successMsg && <p className="player-auth-success" role="status">{successMsg}</p>}

            <button
              type="button"
              className="btn btn-danger btn-full"
              style={{ marginTop: "0.85rem" }}
              onClick={handleLogout}
            >
              退出登录（切回游客）
            </button>
          </>
        )}
      </div>
    </div>
  );
};

export const PlayerAuthModal: React.FC<Props> = ({ open, ...rest }) => {
  if (!open) return null;
  return (
    <PlayerAuthModalBody
      key={`${rest.account?.id ?? "guest"}-${rest.initialTab ?? "login"}`}
      {...rest}
    />
  );
};

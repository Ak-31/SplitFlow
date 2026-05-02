import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip,
  ResponsiveContainer, Cell, ReferenceLine,
} from "recharts";
import { authAPI, userAPI, groupAPI, expenseAPI, settlementAPI, dashboardAPI } from "./api";

// ─────────────────────────────────────────────────────────────────────────────
// § 1. ALGORITHM — Minimum Cash Flow (Greedy / Graph)
// ─────────────────────────────────────────────────────────────────────────────

const EPS = 0.005;

function netBalances(expenses, memberIds) {
  const bal = Object.fromEntries(memberIds.map(id => [id, 0]));
  for (const exp of expenses) {
    const payerId = exp.paid_by?.id || exp.paidBy;
    const amount = Number(exp.amount) || 0;
    if (Object.prototype.hasOwnProperty.call(bal, payerId))
      bal[payerId] += amount;
    for (const s of (exp.splits || [])) {
      const splitUserId = s.user?.id || s.userId;
      if (Object.prototype.hasOwnProperty.call(bal, splitUserId))
        bal[splitUserId] -= Number(s.amount) || 0;
    }
  }
  return bal;
}

function simplifyDebts(net) {
  const txns = [];
  const b = { ...net };
  for (let i = 0; i < 500; i++) {
    const ents = Object.entries(b);
    if (!ents.length) break;
    const maxC = ents.reduce((a, x) => x[1] > a[1] ? x : a, ents[0]);
    const maxD = ents.reduce((a, x) => x[1] < a[1] ? x : a, ents[0]);
    if (maxC[1] < EPS || Math.abs(maxD[1]) < EPS) break;
    const amt = Math.min(maxC[1], -maxD[1]);
    txns.push({ from: maxD[0], to: maxC[0], amount: +amt.toFixed(2) });
    b[maxC[0]] -= amt;
    b[maxD[0]] += amt;
  }
  return txns;
}

function directDebts(expenses) {
  const map = {};
  for (const exp of expenses) {
    const payerId = exp.paid_by?.id || exp.paidBy;
    for (const s of (exp.splits || [])) {
      const splitUserId = s.user?.id || s.userId;
      if (!splitUserId || splitUserId === payerId) continue;
      const k = `${splitUserId}||${payerId}`;
      map[k] = (map[k] ?? 0) + (Number(s.amount) || 0);
    }
  }
  return Object.entries(map)
    .filter(([, v]) => v > EPS)
    .map(([k, v]) => {
      const [from, to] = k.split("||");
      return { from, to, amount: +v.toFixed(2) };
    });
}

// ─────────────────────────────────────────────────────────────────────────────
// § 2. CONSTANTS & HELPERS
// ─────────────────────────────────────────────────────────────────────────────

const PALETTE = [
  "#2F9E8F", "#4F7EF7", "#F59E0B", "#E5534B", "#8B5CF6",
  "#EC4899", "#059669", "#F97316", "#0EA5E9", "#84CC16",
];

const genId = () => Math.random().toString(36).slice(2, 10);
const getInit = n => (n || "?").trim().split(/\s+/).map(p => p[0]?.toUpperCase() || "").join("").slice(0, 2);
const byId = (arr, id) => arr.find(x => x.id === id) || {};
const relDate = iso => {
  const d = Math.floor((Date.now() - new Date(iso)) / 864e5);
  if (d === 0) return "Today";
  if (d === 1) return "Yesterday";
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
};
const mapGroup = g => ({
  ...g,
  members: (g.members || []).map(m => ({ ...m, name: m.display_name || m.username, color: m.avatar_color || PALETTE[0] }))
});

// ─────────────────────────────────────────────────────────────────────────────
// § 3. DESIGN TOKENS + GLOBAL CSS
// ─────────────────────────────────────────────────────────────────────────────

const C = {
  bg: "#F7F8FA",
  surface: "#FFFFFF",
  sidebar: "#F3F4F7",
  border: "#E5E7EB",
  borderFaint: "#F0F1F3",
  primary: "#2F9E8F",
  primaryD: "#22796D",
  primaryL: "#E8F5F3",
  blue: "#4F7EF7",
  blueL: "#EEF2FF",
  red: "#DC2626",
  redL: "#FEF2F2",
  amber: "#D97706",
  amberL: "#FFFBEB",
  text: "#111827",
  textMd: "#4B5563",
  textSm: "#9CA3AF",
  shadow: "0 1px 3px rgba(0,0,0,0.07), 0 0 0 1px rgba(0,0,0,0.04)",
  shadowMd: "0 4px 16px rgba(0,0,0,0.09), 0 0 0 1px rgba(0,0,0,0.04)",
};

const GCSS = `
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap');

*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
html, body { height: 100%; }
body {
  background: ${C.bg};
  color: ${C.text};
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
  font-size: 14px;
  line-height: 1.6;
  -webkit-font-smoothing: antialiased;
}
input, select, textarea, button { font-family: inherit; }
::-webkit-scrollbar { width: 4px; height: 4px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: ${C.border}; border-radius: 99px; }

input[type=number]::-webkit-outer-spin-button,
input[type=number]::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
input[type=number] { -moz-appearance: textfield; }

@keyframes fadeUp  { from { opacity:0; transform:translateY(10px); } to { opacity:1; transform:translateY(0); } }
@keyframes fadeIn  { from { opacity:0; } to { opacity:1; } }
@keyframes shimmer { 0% { background-position:-400px 0; } 100% { background-position:400px 0; } }

.fu  { animation: fadeUp .22s ease both; }
.fu2 { animation: fadeUp .22s .07s ease both; }
.fu3 { animation: fadeUp .22s .14s ease both; }

/* ── BUTTONS ── */
.btn {
  display:inline-flex; align-items:center; gap:6px;
  padding:8px 16px; border-radius:8px; border:none;
  cursor:pointer; font-size:13.5px; font-weight:500;
  transition:all .15s ease; white-space:nowrap; line-height:1;
}
.btn:active  { transform:scale(0.98); }
.btn:disabled { opacity:.5; cursor:not-allowed; transform:none !important; }
.btn-p { background:${C.primary}; color:#fff; }
.btn-p:hover { background:${C.primaryD}; box-shadow:0 4px 12px rgba(47,158,143,.28); }
.btn-s { background:${C.surface}; color:${C.textMd}; border:1px solid ${C.border}; }
.btn-s:hover { background:${C.bg}; border-color:#D1D5DB; }
.btn-gh { background:transparent; color:${C.textMd}; padding:8px 12px; }
.btn-gh:hover { background:${C.bg}; }
.btn-sm { padding:6px 12px; font-size:12.5px; border-radius:6px; }
.btn-lg { padding:11px 22px; font-size:14.5px; font-weight:600; }

/* ── INPUTS ── */
.inp {
  width:100%; padding:9px 13px; border-radius:8px;
  border:1.5px solid ${C.border}; background:${C.surface};
  color:${C.text}; font-size:14px; outline:none;
  transition:border-color .15s, box-shadow .15s;
}
.inp:focus { border-color:${C.primary}; box-shadow:0 0 0 3px rgba(47,158,143,.1); }
.inp::placeholder { color:${C.textSm}; }

/* ── CARDS ── */
.card { background:${C.surface}; border-radius:12px; box-shadow:${C.shadow}; }
.card-hover { transition:box-shadow .15s, transform .15s; cursor:pointer; }
.card-hover:hover { box-shadow:${C.shadowMd}; transform:translateY(-1px); }

/* ── SIDEBAR NAV LINKS ── */
.nl {
  display:flex; align-items:center; gap:10px;
  padding:8px 12px; border-radius:8px;
  cursor:pointer; font-size:13.5px; font-weight:500;
  color:${C.textMd}; background:transparent; border:none;
  width:100%; text-align:left; transition:all .15s;
}
.nl:hover  { background:rgba(0,0,0,.05); color:${C.text}; }
.nl.active { background:${C.primaryL}; color:${C.primary}; font-weight:600; }

/* ── SEGMENT TABS ── */
.stab {
  padding:7px 14px; border-radius:7px; border:none;
  cursor:pointer; font-size:13px; font-weight:500;
  color:${C.textMd}; background:transparent; transition:all .15s;
}
.stab.on { background:${C.surface}; color:${C.text}; box-shadow:0 1px 3px rgba(0,0,0,.08); font-weight:600; }

/* ── TOGGLE GROUP ── */
.tg { display:flex; background:${C.bg}; border-radius:8px; padding:3px; gap:2px; border:1px solid ${C.border}; }
.tb {
  flex:1; padding:6px 14px; border-radius:6px; border:none;
  cursor:pointer; font-size:13px; font-weight:500;
  color:${C.textMd}; background:transparent; transition:all .15s;
}
.tb.on { background:${C.surface}; color:${C.primary}; box-shadow:0 1px 3px rgba(0,0,0,.08); font-weight:600; }

/* ── MODAL ── */
.mo {
  position:fixed; inset:0; background:rgba(0,0,0,.35);
  display:flex; align-items:center; justify-content:center;
  z-index:1000; padding:16px; backdrop-filter:blur(2px);
  animation:fadeIn .18s ease;
}
.md { background:${C.surface}; border-radius:16px; box-shadow:0 20px 60px rgba(0,0,0,.15); width:100%; max-width:480px; max-height:92vh; overflow-y:auto; }

/* ── MEMBER CHIP ── */
.mc {
  display:inline-flex; align-items:center; gap:5px;
  padding:4px 10px 4px 6px; border-radius:99px;
  background:${C.bg}; border:1px solid ${C.border};
  font-size:12.5px; font-weight:500; color:${C.textMd};
}
.mc button { background:none; border:none; cursor:pointer; color:${C.textSm}; font-size:16px; line-height:1; padding:0; }
.mc button:hover { color:${C.red}; }

/* ── FORM ── */
.lbl { display:block; font-size:12.5px; font-weight:500; color:${C.textMd}; margin-bottom:5px; }
.err { font-size:12px; color:${C.red}; margin-top:4px; }

/* ── TAB SLIDE ANIMATION ── */
@keyframes slideDown {
  from { opacity:0; transform:translateY(-10px); }
  to   { opacity:1; transform:translateY(0); }
}
.tab-content { animation: slideDown .2s ease forwards; }

/* ── SETTLE BUTTON ── */
.settle-btn {
  padding: 5px 14px; border-radius: 99px; border: 1.5px solid ${C.primary}66;
  background: ${C.primaryL}; color: ${C.primary}; font-size: 12.5px; font-weight: 600;
  cursor: pointer; transition: all .15s; flex-shrink: 0;
}
.settle-btn:hover { background: ${C.primary}; color: #fff; border-color: ${C.primary}; }
.settled-badge {
  padding: 4px 12px; border-radius: 99px; border: 1.5px solid ${C.border};
  background: ${C.bg}; color: ${C.textSm}; font-size: 12px; font-weight: 500;
  flex-shrink: 0;
}
`;

// ─────────────────────────────────────────────────────────────────────────────
// § 4. SHARED ATOMS
// ─────────────────────────────────────────────────────────────────────────────

function Avatar({ name = "?", color = "#2F9E8F", size = 32 }) {
  return (
    <div style={{
      width: size, height: size, borderRadius: "50%", flexShrink: 0,
      background: `${color}1A`, border: `1.5px solid ${color}40`,
      display: "flex", alignItems: "center", justifyContent: "center",
      fontSize: Math.floor(size * 0.37), fontWeight: 600, color,
      letterSpacing: "-0.3px", userSelect: "none",
    }}>
      {getInit(name)}
    </div>
  );
}

function EmptyState({ icon, title, sub, cta, ctaLabel }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "52px 24px", textAlign: "center" }}>
      <div style={{ width: 56, height: 56, borderRadius: 14, background: C.primaryL, display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 14, fontSize: 22 }}>
        {icon}
      </div>
      <h3 style={{ fontSize: 16, fontWeight: 600, color: C.text, marginBottom: 6 }}>{title}</h3>
      <p style={{ fontSize: 13.5, color: C.textMd, maxWidth: 280, lineHeight: 1.6, marginBottom: cta ? 20 : 0 }}>{sub}</p>
      {cta && <button className="btn btn-p" onClick={cta}>{ctaLabel}</button>}
    </div>
  );
}

function InfoBanner({ optimized, optCount, dirCount }) {
  return (
    <div style={{
      padding: "11px 14px", borderRadius: 10, marginBottom: 14,
      background: optimized ? C.primaryL : C.blueL,
      border: `1px solid ${optimized ? C.primary : C.blue}22`,
      display: "flex", alignItems: "flex-start", gap: 10,
    }}>
      <span style={{ fontSize: 16, flexShrink: 0, marginTop: 1 }}>{optimized ? "⚡" : "↔"}</span>
      <div>
        <p style={{ fontSize: 13, fontWeight: 600, color: C.text, marginBottom: 2 }}>
          {optimized ? "Simplified Debts — Minimum Cash Flow" : "Direct Debts — Raw Pairwise"}
        </p>
        <p style={{ fontSize: 12.5, color: C.textMd }}>
          {optimized
            ? `${optCount} optimized transaction${optCount !== 1 ? "s" : ""} (down from ${dirCount} direct debt${dirCount !== 1 ? "s" : ""})`
            : `${dirCount} raw transaction${dirCount !== 1 ? "s" : ""} — switch to Simplified to reduce`}
        </p>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// § 5. AUTH SCREEN
// ─────────────────────────────────────────────────────────────────────────────

function AuthScreen({ onLogin }) {
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }));

  const submit = async ev => {
    ev.preventDefault();
    setError("");
    if (!form.email || !form.password) { setError("Please fill all fields."); return; }
    if (mode === "signup" && !form.name.trim()) { setError("Name is required."); return; }
    if (form.password.length < 6) { setError("Password must be at least 6 characters."); return; }
    setLoading(true);

    const username = form.email.split("@")[0];

    try {
      if (mode === "signup") {
        await authAPI.register({
          username: username,
          email: form.email,
          display_name: form.name.trim(),
          password: form.password,
          password2: form.password,
        });
      }

      // Login to get tokens
      await authAPI.login(username, form.password);

      // Fetch user profile
      const user = await userAPI.me();
      onLogin(user);
    } catch (err) {
      console.error(err);
      const d = err.response?.data;
      const msg = d?.detail || d?.username?.[0] || d?.email?.[0] || d?.password?.[0] || "Authentication failed. Please check your credentials.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", display: "flex" }}>
      <style>{GCSS}</style>

      {/* Left brand panel */}
      <div style={{
        flex: 1, background: C.primary,
        display: "flex", flexDirection: "column", justifyContent: "center",
        padding: "48px 56px", minWidth: 0,
      }}>
        <div style={{ maxWidth: 380 }}>
          <p style={{ fontSize: 26, fontWeight: 700, color: "#fff", marginBottom: 12, letterSpacing: "-0.5px" }}>SplitFlow</p>
          <p style={{ fontSize: 15, color: "rgba(255,255,255,.82)", lineHeight: 1.75, marginBottom: 36 }}>
            The cleanest way to split expenses and settle up with the fewest transactions possible.
          </p>
          {[
            "Track shared costs across groups",
            "Auto-simplify debts with our algorithm",
            "Know exactly who owes what, instantly",
          ].map((t, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 13, color: "rgba(255,255,255,.88)", fontSize: 14 }}>
              <div style={{ width: 20, height: 20, borderRadius: "50%", background: "rgba(255,255,255,.2)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, flexShrink: 0 }}>✓</div>
              {t}
            </div>
          ))}
        </div>
      </div>

      {/* Right form panel */}
      <div style={{ width: 460, display: "flex", alignItems: "center", justifyContent: "center", padding: "32px 24px", background: C.surface }}>
        <div style={{ width: "100%", maxWidth: 340 }} className="fu">
          <div style={{ marginBottom: 28 }}>
            <h1 style={{ fontSize: 22, fontWeight: 700, color: C.text, marginBottom: 5, letterSpacing: "-0.3px" }}>
              {mode === "login" ? "Welcome back" : "Create account"}
            </h1>
            <p style={{ color: C.textMd, fontSize: 13.5 }}>
              {mode === "login" ? "Sign in to continue to SplitFlow" : "Get started in seconds"}
            </p>
          </div>

          <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {mode === "signup" && (
              <div>
                <label className="lbl">Full Name</label>
                <input className="inp" placeholder="Your name" value={form.name} onChange={set("name")} autoFocus />
              </div>
            )}
            <div>
              <label className="lbl">Email address</label>
              <input className="inp" type="email" placeholder="you@example.com" value={form.email} onChange={set("email")} autoFocus={mode === "login"} />
            </div>
            <div>
              <label className="lbl">Password</label>
              <input className="inp" type="password" placeholder="••••••••" value={form.password} onChange={set("password")} />
            </div>
            {error && (
              <div style={{ padding: "9px 12px", background: C.redL, borderRadius: 7, border: `1px solid ${C.red}20` }}>
                <p style={{ fontSize: 12.5, color: C.red }}>{error}</p>
              </div>
            )}
            <button type="submit" className="btn btn-p btn-lg" disabled={loading} style={{ width: "100%", justifyContent: "center", marginTop: 2 }}>
              {loading ? "Please wait…" : mode === "login" ? "Sign In" : "Create Account"}
            </button>
          </form>

          <p style={{ textAlign: "center", marginTop: 20, color: C.textMd, fontSize: 13.5 }}>
            {mode === "login" ? "No account? " : "Already have one? "}
            <button onClick={() => { setMode(m => m === "login" ? "signup" : "login"); setError(""); }}
              style={{ background: "none", border: "none", color: C.primary, fontWeight: 600, cursor: "pointer", fontSize: 13.5 }}>
              {mode === "login" ? "Sign up free" : "Sign in"}
            </button>
          </p>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// § 6. TOP NAV
// ─────────────────────────────────────────────────────────────────────────────

function TopNav({ user, groups, onQuickAdd }) {
  return (
    <header style={{
      position: "fixed", top: 0, left: 0, right: 0, height: 60,
      background: C.surface, borderBottom: `1px solid ${C.border}`,
      display: "flex", alignItems: "center", justifyContent: "space-between",
      padding: "0 20px", zIndex: 200,
      boxShadow: "0 1px 4px rgba(0,0,0,0.05)",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
        <div style={{ width: 30, height: 30, borderRadius: 8, background: C.primary, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
        </div>
        <span style={{ fontSize: 15, fontWeight: 700, color: C.text, letterSpacing: "-0.4px" }}>SplitFlow</span>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div title={user?.name} style={{
          width: 32, height: 32, borderRadius: "50%",
          background: `${C.primary}18`, border: `1.5px solid ${C.primary}35`,
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 12, fontWeight: 600, color: C.primary, cursor: "default",
        }}>
          {getInit(user?.name)}
        </div>
      </div>
    </header>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// § 7. SIDEBAR
// ─────────────────────────────────────────────────────────────────────────────

function Sidebar({ view, groups, onNav, onCreateGroup, collapsed, onToggle, onLogout, activeGroupId }) {
  return (
    <aside style={{
      position: "fixed", top: 60, left: 0, bottom: 0,
      width: collapsed ? 64 : 240,
      background: C.sidebar, borderRight: `1px solid ${C.border}`,
      transition: "width .22s ease", overflow: "hidden",
      display: "flex", flexDirection: "column", zIndex: 100,
    }}>
      <div style={{ flex: 1, padding: "12px 8px", overflowY: "auto" }}>

        {/* Primary nav */}
        {[
          {
            id: "dashboard", label: "Dashboard",
            icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></svg>,
          },
          {
            id: "groups", label: "Groups",
            icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>,
          },
        ].map(item => (
          <button key={item.id} className={`nl ${view === item.id ? "active" : ""}`}
            onClick={() => onNav(item.id)}
            style={{ justifyContent: collapsed ? "center" : "flex-start", marginBottom: 2 }}>
            <span style={{ flexShrink: 0 }}>{item.icon}</span>
            {!collapsed && <span>{item.label}</span>}
          </button>
        ))}

        {/* Create group */}
        <div style={{ margin: "10px 0 4px" }}>
          {!collapsed ? (
            <button className="btn btn-p btn-sm" onClick={onCreateGroup} style={{ width: "100%", justifyContent: "center", borderRadius: 8 }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              Create New Group
            </button>
          ) : (
            <button onClick={onCreateGroup} style={{
              width: "100%", padding: "8px", borderRadius: 8,
              border: `1.5px dashed ${C.border}`, background: "transparent",
              cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: C.primary,
            }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </button>
          )}
        </div>

        {/* Recent groups */}
        {!collapsed && groups.length > 0 && (
          <div style={{ marginTop: 16 }}>
            <p style={{ fontSize: 10.5, fontWeight: 600, color: C.textSm, padding: "0 12px", marginBottom: 5, letterSpacing: "0.08em", textTransform: "uppercase" }}>
              Your Groups
            </p>
            {groups.slice(0, 8).map((g, idx) => (
              <button key={g.id} className={`nl ${view === "group-detail" && activeGroupId === g.id ? "active" : ""}`}
                onClick={() => onNav("group-detail", g.id)} style={{ fontSize: 13.5 }}>
                <div style={{
                  width: 24, height: 24, borderRadius: 7, flexShrink: 0,
                  background: `${PALETTE[idx % PALETTE.length]}1A`,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 12, fontWeight: 700, color: PALETTE[idx % PALETTE.length],
                }}>
                  {g.name[0]?.toUpperCase()}
                </div>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Footer */}
      <div style={{ padding: "8px", borderTop: `1px solid ${C.border}`, flexShrink: 0 }}>
        <button className="nl" onClick={onLogout} style={{ justifyContent: collapsed ? "center" : "flex-start", color: C.red, marginBottom: 2 }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" />
          </svg>
          {!collapsed && <span style={{ fontSize: 13 }}>Sign Out</span>}
        </button>
        <button className="nl" onClick={onToggle} style={{ justifyContent: collapsed ? "center" : "flex-start" }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
            style={{ flexShrink: 0, transform: collapsed ? "rotate(180deg)" : "none", transition: "transform .22s" }}>
            <polyline points="15 18 9 12 15 6" />
          </svg>
          {!collapsed && <span style={{ fontSize: 13 }}>Collapse</span>}
        </button>
      </div>
    </aside>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// § 8. DASHBOARD VIEW
// ─────────────────────────────────────────────────────────────────────────────

function DashboardView({ user, groups, expenses, onNav, onCreateGroup }) {
  const globalNet = useMemo(() => {
    const net = {};
    groups.forEach(g => {
      const ids = g.members.map(m => m.id);
      const nb = netBalances(expenses.filter(e => (e.group || e.groupId) === g.id), ids);
      ids.forEach(id => { net[id] = (net[id] || 0) + (nb[id] || 0); });
    });
    return net;
  }, [groups, expenses]);

  const myBal = globalNet[user?.id] || 0;
  const totalSpent = expenses.reduce((s, e) => s + Number(e.amount), 0);
  const recentExp = [...expenses].sort((a, b) => new Date(b.created_at || b.createdAt) - new Date(a.created_at || a.createdAt)).slice(0, 8);

  const allMembers = useMemo(() => {
    const map = {};
    groups.forEach(g => g.members.forEach(m => { if (!map[m.id]) map[m.id] = m; }));
    return Object.values(map);
  }, [groups]);

  const chartData = allMembers.map(m => ({
    name: getInit(m.name),
    fullName: m.name,
    value: +(globalNet[m.id] || 0).toFixed(2),
    color: m.color,
  }));

  if (groups.length === 0) {
    return (
      <div className="fu" style={{ padding: "40px 32px" }}>
        <div style={{ marginBottom: 28 }}>
          <p style={{ color: C.textMd, fontSize: 14, marginBottom: 4 }}>Welcome,</p>
          <h1 style={{ fontSize: 26, fontWeight: 700, color: C.text, letterSpacing: "-0.5px" }}>{user?.name}</h1>
        </div>
        <div className="card">
          <EmptyState icon="👥" title="No groups yet" sub="Create a group to start tracking shared expenses with friends, family, or colleagues." cta={onCreateGroup} ctaLabel="Create your first group" />
        </div>
      </div>
    );
  }

  return (
    <div className="fu" style={{ padding: "32px" }}>
      <div style={{ marginBottom: 24 }}>
        <p style={{ color: C.textMd, fontSize: 13.5, marginBottom: 3 }}>Welcome back,</p>
        <h1 style={{ fontSize: 26, fontWeight: 700, color: C.text, letterSpacing: "-0.5px" }}>{user?.name}</h1>
      </div>

      {/* Stat cards */}
      <div className="fu2" style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 14, marginBottom: 22 }}>
        {[
          { label: "Your net balance", value: `${myBal >= 0 ? "+" : "−"}₹${Math.abs(myBal).toFixed(2)}`, sub: myBal >= 0 ? "You are owed overall" : "You owe overall", color: myBal >= 0 ? C.primary : C.red },
          { label: "Active groups", value: groups.length, sub: `${expenses.length} expense${expenses.length !== 1 ? "s" : ""} recorded`, color: C.blue },
          { label: "Total tracked", value: `₹${totalSpent.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`, sub: "Across all groups", color: C.amber },
        ].map((c, i) => (
          <div key={i} className="card" style={{ padding: "18px 20px" }}>
            <p style={{ fontSize: 11.5, fontWeight: 500, color: C.textSm, marginBottom: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>{c.label}</p>
            <p style={{ fontSize: 22, fontWeight: 700, color: c.color, marginBottom: 3 }}>{c.value}</p>
            <p style={{ fontSize: 12.5, color: C.textMd }}>{c.sub}</p>
          </div>
        ))}
      </div>

      {/* Chart + activity feed */}
      <div className="fu3" style={{ display: "grid", gridTemplateColumns: "1fr 310px", gap: 16, marginBottom: 22 }}>
        <div className="card" style={{ padding: "20px 22px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
            <h2 style={{ fontSize: 14.5, fontWeight: 600, color: C.text }}>Balance Overview</h2>
            <span style={{ fontSize: 12, color: C.textSm }}>All groups combined</span>
          </div>
          {chartData.some(d => d.value !== 0) ? (
            <ResponsiveContainer width="100%" height={196}>
              <BarChart data={chartData} barSize={36}>
                <XAxis dataKey="name" tick={{ fill: C.textMd, fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: C.textSm, fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={v => `₹${v}`} width={58} />
                <Tooltip content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const v = payload[0].value;
                  return (
                    <div style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 8, padding: "8px 12px", fontSize: 12.5, boxShadow: C.shadow }}>
                      <p style={{ color: C.textMd, marginBottom: 2 }}>{payload[0].payload.fullName}</p>
                      <p style={{ color: v >= 0 ? C.primary : C.red, fontWeight: 600 }}>
                        {v >= 0 ? "+" : "−"}₹{Math.abs(v).toFixed(2)}
                      </p>
                    </div>
                  );
                }} cursor={{ fill: "rgba(0,0,0,.03)" }} />
                <ReferenceLine y={0} stroke={C.border} />
                <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                  {chartData.map((d, i) => <Cell key={i} fill={d.value >= 0 ? C.primary : C.red} fillOpacity={0.82} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div style={{ height: 196, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <p style={{ color: C.textSm, fontSize: 13.5 }}>Add expenses to see balances</p>
            </div>
          )}
        </div>

        <div className="card" style={{ padding: "20px", display: "flex", flexDirection: "column" }}>
          <h2 style={{ fontSize: 14.5, fontWeight: 600, color: C.text, marginBottom: 14, flexShrink: 0 }}>Recent Activity</h2>
          {recentExp.length === 0 ? (
            <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <p style={{ color: C.textSm, fontSize: 13 }}>No activity yet</p>
            </div>
          ) : (
            <div style={{ overflowY: "auto", flex: 1, display: "flex", flexDirection: "column" }}>
              {recentExp.map((exp, i) => {
                const grpId = exp.group || exp.groupId;
                const grp = byId(groups, grpId);
                const payerObj = exp.paid_by || {};
                const payerId = payerObj.id || exp.paidBy;
                const payer = { name: payerObj.display_name || payerObj.username || "?", color: payerObj.avatar_color || C.primary };
                const mine = exp.splits?.find(s => (s.user?.id || s.userId) === user?.id);
                const isMe = payerId === user?.id;
                return (
                  <div key={exp.id} style={{
                    display: "flex", alignItems: "center", gap: 10,
                    paddingBottom: 10, marginBottom: 10,
                    borderBottom: i < recentExp.length - 1 ? `1px solid ${C.borderFaint}` : "none",
                  }}>
                    <Avatar name={payer?.name || "?"} color={payer?.color || C.primary} size={28} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ fontSize: 13, fontWeight: 500, color: C.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{exp.description}</p>
                      <p style={{ fontSize: 11.5, color: C.textSm }}>{grp?.name} · {relDate(exp.created_at || exp.createdAt)}</p>
                    </div>
                    {mine && (
                      <span style={{ fontSize: 12.5, fontWeight: 600, color: isMe ? C.primary : C.red, flexShrink: 0 }}>
                        {isMe ? "+" : "−"}₹{Number(mine.amount).toFixed(2)}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Groups shortcut grid */}
      <div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <h2 style={{ fontSize: 14.5, fontWeight: 600, color: C.text }}>Your Groups</h2>
          <button className="btn btn-gh btn-sm" onClick={() => onNav("groups")} style={{ color: C.primary, fontSize: 13 }}>View all</button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
          {groups.map((g, idx) => {
            const gExp = expenses.filter(e => (e.group || e.groupId) === g.id);
            const nb = netBalances(gExp, g.members.map(m => m.id));
            const myB = nb[user?.id] || 0;
            const col = PALETTE[idx % PALETTE.length];
            return (
              <button key={g.id} onClick={() => onNav("group-detail", g.id)} className="card card-hover"
                style={{ padding: "16px", border: `1px solid ${C.border}`, textAlign: "left", background: C.surface, width: "100%" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 10 }}>
                  <div style={{ width: 34, height: 34, borderRadius: 9, background: `${col}18`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16, fontWeight: 700, color: col, flexShrink: 0 }}>
                    {g.name[0]?.toUpperCase()}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <p style={{ fontSize: 13.5, fontWeight: 600, color: C.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{g.name}</p>
                    <p style={{ fontSize: 12, color: C.textSm }}>{g.members.length} members</p>
                  </div>
                </div>
                <p style={{ fontSize: 16, fontWeight: 700, color: myB >= 0 ? C.primary : C.red }}>
                  {myB >= 0 ? "+" : "−"}₹{Math.abs(myB).toFixed(2)}
                </p>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// § 9. GROUPS VIEW
// ─────────────────────────────────────────────────────────────────────────────

function GroupsView({ groups, user, expenses, onNav, onCreateGroup }) {
  return (
    <div className="fu" style={{ padding: "32px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 24 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700, color: C.text, letterSpacing: "-0.4px" }}>Groups</h1>
          <p style={{ fontSize: 13.5, color: C.textMd, marginTop: 2 }}>Manage all your shared expense groups</p>
        </div>
        <button className="btn btn-p" onClick={onCreateGroup}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          New Group
        </button>
      </div>

      {groups.length === 0 ? (
        <div className="card">
          <EmptyState icon="👥" title="No groups yet" sub="Groups let you track shared expenses with specific sets of people." cta={onCreateGroup} ctaLabel="Create Group" />
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 14 }}>
          {groups.map((g, idx) => {
            const gExp = expenses.filter(e => (e.group || e.groupId) === g.id);
            const total = gExp.reduce((s, e) => s + Number(e.amount), 0);
            const nb = netBalances(gExp, g.members.map(m => m.id));
            const myB = nb[user?.id] || 0;
            const col = PALETTE[idx % PALETTE.length];
            return (
              <button key={g.id} onClick={() => onNav("group-detail", g.id)} className="card card-hover"
                style={{ padding: "20px", border: `1px solid ${C.border}`, textAlign: "left", background: C.surface, width: "100%" }}>
                <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 14 }}>
                  <div style={{ width: 42, height: 42, borderRadius: 11, background: `${col}18`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 19, fontWeight: 700, color: col, flexShrink: 0 }}>
                    {g.name[0]?.toUpperCase()}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <h3 style={{ fontSize: 15, fontWeight: 600, color: C.text, marginBottom: 2 }}>{g.name}</h3>
                    <p style={{ fontSize: 12.5, color: C.textSm }}>{g.members.length} members · {gExp.length} expense{gExp.length !== 1 ? "s" : ""}</p>
                  </div>
                  <div style={{ textAlign: "right", flexShrink: 0 }}>
                    <p style={{ fontSize: 15, fontWeight: 700, color: myB >= 0 ? C.primary : C.red }}>{myB >= 0 ? "+" : "−"}₹{Math.abs(myB).toFixed(2)}</p>
                    <p style={{ fontSize: 11.5, color: C.textSm }}>your balance</p>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <div style={{ display: "flex" }}>
                    {g.members.slice(0, 5).map((m, i) => (
                      <div key={m.id} style={{ marginLeft: i ? -7 : 0, zIndex: 5 - i }}>
                        <Avatar name={m.name} color={m.color} size={24} />
                      </div>
                    ))}
                    {g.members.length > 5 && (
                      <div style={{ width: 24, height: 24, borderRadius: "50%", background: C.bg, border: `1px solid ${C.border}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, color: C.textSm, marginLeft: -7 }}>
                        +{g.members.length - 5}
                      </div>
                    )}
                  </div>
                  <span style={{ fontSize: 12.5, color: C.textSm }}>₹{total.toLocaleString("en-IN", { maximumFractionDigits: 0 })} total</span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// § 10. GROUP DETAIL VIEW
// ─────────────────────────────────────────────────────────────────────────────

function GroupDetailView({ group, user, expenses, onAddExpense }) {
  const [tab, setTab] = useState("expenses");
  const [optimized, setOptimized] = useState(true);
  const [settledSet, setSettledSet] = useState(new Set());

  const memberIds = group.members.map(m => m.id);
  const txnKey = (t) => `${t.from}>${t.to}>${t.amount.toFixed(2)}`;

  const handleSettle = (t) => {
    setSettledSet(prev => {
      const next = new Set(prev);
      const key = txnKey(t);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };
  // Base net balances from expenses
  const rawNb = useMemo(() => netBalances(expenses, memberIds), [expenses, memberIds]);

  // Derive ALL possible transactions so we can compute settled adjustments
  const txnsOpt = useMemo(() => simplifyDebts(rawNb), [rawNb]);
  const txnsDir = useMemo(() => directDebts(expenses), [expenses]);

  // Adjust balances for settled transactions
  const nb = useMemo(() => {
    const adj = { ...rawNb };
    const allTxns = [...txnsOpt, ...txnsDir];
    allTxns.forEach(t => {
      if (settledSet.has(txnKey(t))) {
        adj[t.from] = (adj[t.from] || 0) + t.amount;
        adj[t.to] = (adj[t.to] || 0) - t.amount;
      }
    });
    return adj;
  }, [rawNb, settledSet, txnsOpt, txnsDir]);

  const txns = optimized ? txnsOpt : txnsDir;
  const totalSpent = expenses.reduce((s, e) => s + Number(e.amount), 0);

  return (
    <div className="fu" style={{ padding: "32px" }}>
      {/* Header */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 22 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 13 }}>
          <div style={{ width: 44, height: 44, borderRadius: 12, background: C.primaryL, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, fontWeight: 700, color: C.primary }}>
            {group.name[0]?.toUpperCase()}
          </div>
          <div>
            <h1 style={{ fontSize: 21, fontWeight: 700, color: C.text, letterSpacing: "-0.4px" }}>{group.name}</h1>
            <p style={{ fontSize: 13, color: C.textSm, marginTop: 1 }}>
              {group.members.length} members · {expenses.length} expense{expenses.length !== 1 ? "s" : ""} · ₹{totalSpent.toLocaleString("en-IN", { maximumFractionDigits: 0 })} total
            </p>
          </div>
        </div>
        <button className="btn btn-p" onClick={onAddExpense}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          Add Expense
        </button>
      </div>

      {/* Member balances */}
      <div className="card" style={{ padding: "18px 20px", marginBottom: 18 }}>
        <h2 style={{ fontSize: 13.5, fontWeight: 600, color: C.text, marginBottom: 12 }}>Member Balances</h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {group.members.map(m => {
            const b = nb[m.id] || 0;
            const isMe = m.id === user?.id;
            return (
              <div key={m.id} style={{
                display: "flex", alignItems: "center", gap: 8,
                padding: "8px 12px", borderRadius: 8,
                background: b >= 0 ? C.primaryL : C.redL,
                border: `1px solid ${b >= 0 ? C.primary : C.red}1A`,
              }}>
                <Avatar name={m.name} color={m.color} size={27} />
                <div>
                  <p style={{ fontSize: 12.5, fontWeight: 500, color: C.text }}>{m.name}{isMe ? " (you)" : ""}</p>
                  <p style={{ fontSize: 13, fontWeight: 700, color: b >= 0 ? C.primary : C.red }}>
                    {b >= 0 ? "+" : "−"}₹{Math.abs(b).toFixed(2)}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
        <div style={{ display: "flex", background: C.bg, borderRadius: 9, padding: 3, gap: 2, border: `1px solid ${C.border}` }}>
          <button className={`stab ${tab === "expenses" ? "on" : ""}`} onClick={() => setTab("expenses")}>Expenses</button>
          <button className={`stab ${tab === "settle" ? "on" : ""}`} onClick={() => setTab("settle")}>Settle Up</button>
        </div>
        {tab === "settle" && (
          <div className="tg">
            <button className={`tb ${!optimized ? "on" : ""}`} onClick={() => setOptimized(false)}>Direct Debt</button>
            <button className={`tb ${optimized ? "on" : ""}`} onClick={() => setOptimized(true)}>Simplified</button>
          </div>
        )}
      </div>

      {/* ── Expenses tab ── */}
      {tab === "expenses" && (
        <div className="tab-content">
          {expenses.length === 0 ? (
            <div className="card">
              <EmptyState icon="💸" title="No expenses yet" sub="Add the first expense for this group." cta={onAddExpense} ctaLabel="Add Expense" />
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {[...expenses].sort((a, b) => new Date(b.date) - new Date(a.date)).map(exp => {
                const payerObj = exp.paid_by || {};
                const payer = { name: payerObj.display_name || payerObj.username || "?", color: payerObj.avatar_color || C.primary };
                const mine = exp.splits?.find(s => (s.user?.id || s.userId) === user?.id);
                const isMyPay = payerObj.id === user?.id;
                return (
                  <div key={exp.id} className="card" style={{ padding: "13px 16px", display: "flex", alignItems: "center", gap: 12 }}>
                    <Avatar name={payer?.name || "?"} color={payer?.color || C.primary} size={36} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ fontSize: 14, fontWeight: 600, color: C.text, marginBottom: 2 }}>{exp.description}</p>
                      <p style={{ fontSize: 12.5, color: C.textMd }}>
                        Paid by <span style={{ color: payer?.color, fontWeight: 500 }}>{payer?.name}</span>
                        {" "}· {new Date(exp.date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                      </p>
                    </div>
                    <div style={{ textAlign: "right", flexShrink: 0 }}>
                      <p style={{ fontSize: 15, fontWeight: 700, color: C.text }}>₹{Number(exp.amount).toFixed(2)}</p>
                      {mine && (
                        <p style={{ fontSize: 12, color: isMyPay ? C.primary : C.red, fontWeight: 500 }}>
                          {isMyPay ? "you paid" : `you owe ₹${Number(mine.amount).toFixed(2)}`}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── Settle tab ── */}
      {tab === "settle" && (
        <div className="tab-content">
          <InfoBanner optimized={optimized} optCount={txnsOpt.length} dirCount={txnsDir.length} />
          {txns.length === 0 ? (
            <div className="card">
              <EmptyState icon="🎉" title="All settled up!" sub="No outstanding debts in this group." />
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {[...txns]
                .sort((a, b) => {
                  const aS = settledSet.has(txnKey(a)) ? 1 : 0;
                  const bS = settledSet.has(txnKey(b)) ? 1 : 0;
                  return aS - bS;
                })
                .map((t, i) => {
                  const from = group.members.find(m => m.id === t.from);
                  const to = group.members.find(m => m.id === t.to);
                  const isFromMe = t.from === user?.id;
                  const isToMe = t.to === user?.id;
                  const isSettled = settledSet.has(txnKey(t));
                  return (
                    <div key={i} className="card" style={{
                      padding: "14px 18px", display: "flex", alignItems: "center", gap: 12,
                      border: `1px solid ${isSettled ? C.border : isFromMe ? C.red : isToMe ? C.primary : C.border}22`,
                      opacity: isSettled ? 0.6 : 1,
                      transition: "opacity .3s",
                    }}>
                      <Avatar name={from?.name || "?"} color={from?.color || C.red} size={36} />
                      <div style={{ flex: 1 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                          <span style={{ fontSize: 14, fontWeight: 600, color: isSettled ? C.textMd : isFromMe ? C.red : C.text }}>
                            {isFromMe ? "You" : from?.name}
                          </span>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={C.textSm} strokeWidth="2" strokeLinecap="round">
                            <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
                          </svg>
                          <span style={{ fontSize: 14, fontWeight: 600, color: isSettled ? C.textMd : isToMe ? C.primary : C.text }}>
                            {isToMe ? "You" : to?.name}
                          </span>
                        </div>
                        <p style={{ fontSize: 12, color: C.textSm, marginTop: 2 }}>
                          {isSettled
                            ? "Settled ✔"
                            : isFromMe
                              ? "You need to pay"
                              : `${from?.name?.split(" ")[0]} pays ${isToMe ? "you" : to?.name?.split(" ")[0]}`}
                        </p>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                        {optimized && !isSettled && (
                          <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 99, background: C.primaryL, color: C.primary }}>simplified</span>
                        )}
                        <span style={{ fontSize: 16, fontWeight: 700, color: isSettled ? C.textSm : C.text }}>₹{t.amount.toFixed(2)}</span>
                        {isSettled
                          ? <span className="settled-badge">✔ Settled</span>
                          : <button className="settle-btn" onClick={() => handleSettle(t)}>Settle</button>
                        }
                      </div>
                      <Avatar name={to?.name || "?"} color={to?.color || C.primary} size={36} />
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// § 10.5 CUSTOM DATE PICKER
// ─────────────────────────────────────────────────────────────────────────────

function CustomDatePicker({ value, onChange }) {
  const [isOpen, setIsOpen] = useState(false);
  const [viewDate, setViewDate] = useState(new Date(value || Date.now()));
  const popRef = useRef();

  useEffect(() => {
    const handleDown = (e) => {
      if (popRef.current && !popRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    if (isOpen) document.addEventListener("mousedown", handleDown);
    return () => document.removeEventListener("mousedown", handleDown);
  }, [isOpen]);

  const toLocalISO = (d) => {
    const tzOffset = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - tzOffset).toISOString().split("T")[0];
  };

  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const daysInPrev = new Date(year, month, 0).getDate();

  const startOffset = (firstDay + 6) % 7;

  const grid = [];
  for (let i = startOffset - 1; i >= 0; i--) {
    grid.push({ day: daysInPrev - i, isCurrent: false, date: new Date(year, month - 1, daysInPrev - i) });
  }
  for (let i = 1; i <= daysInMonth; i++) {
    grid.push({ day: i, isCurrent: true, date: new Date(year, month, i) });
  }
  const rem = grid.length % 7;
  if (rem !== 0) {
    for (let i = 1; i <= 7 - rem; i++) {
      grid.push({ day: i, isCurrent: false, date: new Date(year, month + 1, i) });
    }
  }

  const todayStr = toLocalISO(new Date());
  const valStr = value;

  const onSelect = (d) => {
    setViewDate(new Date(d));
    onChange(toLocalISO(d));
  };

  const shiftMonth = (d) => {
    setViewDate(new Date(year, month + d, 1));
  };

  const quickSelect = (daysAdd) => {
    const d = new Date();
    d.setDate(d.getDate() + daysAdd);
    onChange(toLocalISO(d));
    setViewDate(d);
  };

  const getMonthName = (m) => ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m];

  return (
    <div style={{ position: "relative", width: "100%" }} ref={popRef}>
      <div
        onClick={() => setIsOpen(true)}
        className="inp"
        style={{ cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "space-between" }}
      >
        <span>{new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.textMd} strokeWidth="2" strokeLinecap="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
      </div>

      {isOpen && (
        <div style={{
          position: "absolute", top: "calc(100% + 8px)", left: 0, zIndex: 100,
          background: C.surface, borderRadius: 16, padding: "20px",
          boxShadow: C.shadowMd, width: 340, border: `1px solid ${C.border}`
        }}>
          {/* Quick links */}
          <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
            <button type="button" onClick={() => quickSelect(0)} style={{ flex: 1, padding: "8px", background: C.primaryL, color: C.primary, border: `1.5px solid ${C.primary}44`, borderRadius: 8, fontWeight: 600, cursor: "pointer" }}>Today</button>
            <button type="button" onClick={() => quickSelect(1)} style={{ flex: 1, padding: "8px", background: C.bg, color: C.textMd, border: "none", borderRadius: 8, fontWeight: 500, cursor: "pointer" }}>Tomorrow</button>
            <button type="button" onClick={() => quickSelect(7)} style={{ flex: 1, padding: "8px", background: C.bg, color: C.textMd, border: "none", borderRadius: 8, fontWeight: 500, cursor: "pointer" }}>Next week</button>
          </div>

          {/* Header */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, background: C.bg, borderRadius: 12, padding: "6px" }}>
            <button type="button" onClick={() => shiftMonth(-1)} style={{ width: 32, height: 32, background: C.surface, border: "none", borderRadius: 8, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: C.shadow }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.textMd} strokeWidth="2.5" strokeLinecap="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
            </button>
            <span style={{ fontSize: 15, fontWeight: 700, color: C.text }}>{getMonthName(month)}, {year}</span>
            <button type="button" onClick={() => shiftMonth(1)} style={{ width: 32, height: 32, background: C.surface, border: "none", borderRadius: 8, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: C.shadow }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.textMd} strokeWidth="2.5" strokeLinecap="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
            </button>
          </div>

          {/* Grid */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: "4px", marginBottom: "16px", textAlign: "center" }}>
            {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map(d => (
              <div key={d} style={{ fontSize: 13, fontWeight: 500, color: C.textMd, paddingBottom: 8 }}>{d}</div>
            ))}
            {grid.map((d, i) => {
              const dStr = toLocalISO(d.date);
              const isSel = dStr === valStr;
              const isToday = dStr === todayStr;
              return (
                <button
                  type="button"
                  key={i}
                  onClick={() => onSelect(d.date)}
                  style={{
                    height: 36, display: "flex", alignItems: "center", justifyContent: "center",
                    fontSize: 14, fontWeight: isSel || isToday ? 600 : 500,
                    cursor: "pointer", background: isSel ? C.primary : "transparent",
                    color: isSel ? "#fff" : d.isCurrent ? C.text : C.textSm,
                    border: isToday && !isSel ? `2px solid ${C.primaryL}` : "none",
                    borderRadius: 10,
                  }}
                >
                  {d.day}
                </button>
              );
            })}
          </div>

          {/* Actions */}
          <div style={{ display: "flex", gap: 12 }}>
            <button type="button" onClick={() => setIsOpen(false)} style={{ flex: 1, padding: "12px", background: C.surface, border: `1px solid ${C.border}`, borderRadius: 10, fontWeight: 600, color: C.textMd, cursor: "pointer", fontSize: 14.5 }}>Cancel</button>
            <button type="button" onClick={() => setIsOpen(false)} style={{ flex: 1, padding: "12px", background: C.primary, border: "none", borderRadius: 10, fontWeight: 600, color: "#fff", cursor: "pointer", fontSize: 14.5 }}>Enter</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// § 11. ADD EXPENSE VIEW
// ─────────────────────────────────────────────────────────────────────────────

function AddExpenseView({ group, user, onAdd, onCancel }) {
  const members = group.members;

  const [desc, setDesc] = useState("");
  const [amount, setAmount] = useState("");
  const [paidBy, setPaidBy] = useState(user?.id || members[0]?.id);
  const [date, setDate] = useState(new Date().toISOString().split("T")[0]);
  const [splitMode, setSplitMode] = useState("equal");
  const [selected, setSelected] = useState(new Set(members.map(m => m.id)));
  const [exactAmts, setExactAmts] = useState({});
  const [pcts, setPcts] = useState({});
  const [errors, setErrors] = useState({});

  const selArr = members.filter(m => selected.has(m.id));
  const totalAmt = parseFloat(amount) || 0;

  const computedSplits = useMemo(() => {
    if (splitMode === "equal") {
      const n = selArr.length;
      if (!n) return [];
      const each = +(totalAmt / n).toFixed(2);
      const rem = +(totalAmt - each * (n - 1)).toFixed(2);
      return selArr.map((m, i) => ({ userId: m.id, amount: i === 0 ? rem : each }));
    }
    if (splitMode === "exact")
      return selArr.map(m => ({ userId: m.id, amount: parseFloat(exactAmts[m.id]) || 0 }));
    return selArr.map(m => ({ userId: m.id, amount: +((parseFloat(pcts[m.id]) || 0) / 100 * totalAmt).toFixed(2) }));
  }, [splitMode, selArr, totalAmt, exactAmts, pcts]);

  const splitTotal = computedSplits.reduce((s, x) => s + x.amount, 0);
  const pctTotal = selArr.reduce((s, m) => s + (parseFloat(pcts[m.id]) || 0), 0);
  const splitValid = selArr.length > 0 && (
    splitMode === "equal" ||
    (splitMode === "exact" && Math.abs(splitTotal - totalAmt) < 0.02) ||
    (splitMode === "percent" && Math.abs(pctTotal - 100) < 0.5)
  );

  const submit = () => {
    const e = {};
    if (!desc.trim()) e.desc = "Description is required";
    if (!totalAmt || totalAmt <= 0) e.amount = "Enter a valid amount";
    if (selArr.length === 0) e.sel = "Select at least one member";
    if (!splitValid) e.split = splitMode === "exact"
      ? `Amounts must sum to ₹${totalAmt.toFixed(2)}`
      : "Percentages must sum to 100%";
    setErrors(e);
    if (Object.keys(e).length) return;
    onAdd({ description: desc.trim(), amount: totalAmt, paidBy, date, splitType: splitMode, splits: computedSplits });
  };

  const toggle = id => setSelected(s => {
    const ns = new Set(s);
    ns.has(id) ? ns.delete(id) : ns.add(id);
    return ns;
  });

  return (
    <div className="fu" style={{ padding: "32px" }}>
      <button onClick={onCancel} style={{ display: "flex", alignItems: "center", gap: 5, background: "none", border: "none", color: C.textMd, cursor: "pointer", fontSize: 13.5, marginBottom: 18, padding: 0 }}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="15 18 9 12 15 6" /></svg>
        Back to {group.name}
      </button>
      <h1 style={{ fontSize: 21, fontWeight: 700, color: C.text, letterSpacing: "-0.4px", marginBottom: 22 }}>Add Expense</h1>

      {/* Two-column layout */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, alignItems: "start" }}>

        {/* LEFT: Expense Details + Add Expense button */}
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="card" style={{ padding: "20px 22px" }}>
            <h2 style={{ fontSize: 13.5, fontWeight: 600, color: C.text, marginBottom: 16 }}>Expense Details</h2>
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <label className="lbl">Description</label>
                <input className="inp" placeholder="What was this expense?" value={desc} onChange={e => setDesc(e.target.value)} autoFocus />
                {errors.desc && <p className="err">{errors.desc}</p>}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div>
                  <label className="lbl">Amount</label>
                  <div style={{ position: "relative" }}>
                    <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: C.textMd, fontSize: 15, fontWeight: 500, pointerEvents: "none", userSelect: "none" }}>₹</span>
                    <input className="inp" type="number" placeholder="0.00" value={amount} onChange={e => setAmount(e.target.value)} style={{ paddingLeft: 28 }} />
                  </div>
                  {errors.amount && <p className="err">{errors.amount}</p>}
                </div>
                <div>
                  <label className="lbl">Date</label>
                  <CustomDatePicker value={date} onChange={setDate} />
                </div>
              </div>
              <div>
                <label className="lbl">Paid by</label>
                <select className="inp" value={paidBy} onChange={e => setPaidBy(e.target.value)} style={{ appearance: "none", WebkitAppearance: "none" }}>
                  {members.map(m => <option key={m.id} value={m.id}>{m.name}{m.id === user?.id ? " (you)" : ""}</option>)}
                </select>
              </div>
            </div>
          </div>

          {/* Add Expense button below Details */}
          <button className="btn btn-p btn-lg" onClick={submit} style={{ width: "100%", justifyContent: "center", padding: "13px" }}>Add Expense</button>
        </div>

        {/* RIGHT: Split card + Cancel button */}
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="card" style={{ padding: "20px 22px" }}>
            <h2 style={{ fontSize: 13.5, fontWeight: 600, color: C.text, marginBottom: 14 }}>Split</h2>

            {/* Mode selector */}
            <div style={{ display: "flex", background: C.bg, borderRadius: 8, padding: 3, gap: 2, border: `1px solid ${C.border}`, marginBottom: 16 }}>
              {[["equal", "Equally"], ["exact", "Exact Amounts"], ["percent", "By %"]].map(([id, lbl]) => (
                <button key={id} className={`stab ${splitMode === id ? "on" : ""}`} onClick={() => setSplitMode(id)} style={{ flex: 1 }}>{lbl}</button>
              ))}
            </div>

            {errors.sel && <p className="err" style={{ marginBottom: 8 }}>{errors.sel}</p>}

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {members.map(m => {
                const isSel = selected.has(m.id);
                const split = computedSplits.find(s => s.userId === m.id);
                return (
                  <div key={m.id} style={{
                    display: "flex", alignItems: "center", gap: 10,
                    padding: "9px 12px", borderRadius: 8,
                    border: `1px solid ${isSel ? C.primary + "44" : C.border}`,
                    background: isSel ? C.primaryL : C.surface,
                    transition: "all .15s",
                  }}>
                    <input type="checkbox" checked={isSel} onChange={() => toggle(m.id)}
                      style={{ accentColor: C.primary, width: 15, height: 15, flexShrink: 0, cursor: "pointer" }} />
                    <Avatar name={m.name} color={m.color} size={28} />
                    <span style={{ flex: 1, fontSize: 13.5, fontWeight: 500, color: isSel ? C.text : C.textSm }}>
                      {m.name}{m.id === user?.id ? " (you)" : ""}
                    </span>

                    {isSel && splitMode === "equal" && split && (
                      <span style={{ fontSize: 14, fontWeight: 600, color: C.primary }}>₹{split.amount.toFixed(2)}</span>
                    )}

                    {isSel && splitMode === "exact" && (
                      <div style={{ position: "relative", width: 90, flexShrink: 0 }}>
                        <span style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: C.textMd, fontSize: 13, pointerEvents: "none" }}>₹</span>
                        <input className="inp" type="number" placeholder="0.00"
                          value={exactAmts[m.id] ?? ""}
                          onChange={e => setExactAmts(p => ({ ...p, [m.id]: e.target.value }))}
                          style={{ paddingLeft: 24, height: 34, fontSize: 13 }} />
                      </div>
                    )}

                    {isSel && splitMode === "percent" && (
                      <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                        <div style={{ position: "relative", width: 68 }}>
                          <input className="inp" type="number" placeholder="0"
                            value={pcts[m.id] ?? ""}
                            onChange={e => setPcts(p => ({ ...p, [m.id]: e.target.value }))}
                            style={{ paddingRight: 22, height: 34, fontSize: 13 }} />
                          <span style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)", color: C.textSm, fontSize: 12, pointerEvents: "none" }}>%</span>
                        </div>
                      </div>
                    )}

                    {!isSel && <span style={{ fontSize: 12, color: C.textSm, fontStyle: "italic" }}>excluded</span>}
                  </div>
                );
              })}
            </div>

            {/* Validation summary */}
            <div style={{
              marginTop: 12, padding: "9px 13px", borderRadius: 8,
              background: splitValid && selArr.length ? C.primaryL : "#FFFBEB",
              border: `1px solid ${splitValid && selArr.length ? C.primary : C.amber}22`,
              display: "flex", justifyContent: "space-between", alignItems: "center",
            }}>
              <span style={{ fontSize: 12.5, color: C.textMd }}>
                {splitMode === "equal" && `Split equally among ${selArr.length}`}
                {splitMode === "exact" && "Sum of amounts"}
                {splitMode === "percent" && "Sum of percentages"}
              </span>
              <span style={{ fontSize: 13, fontWeight: 600, color: splitValid && selArr.length ? C.primary : C.amber }}>
                {splitMode === "equal" && `₹${totalAmt.toFixed(2)}`}
                {splitMode === "exact" && `₹${splitTotal.toFixed(2)} / ₹${totalAmt.toFixed(2)}`}
                {splitMode === "percent" && `${pctTotal.toFixed(1)}% / 100%`}
                {" "}{splitValid && selArr.length ? "✓" : "⚠"}
              </span>
            </div>
            {errors.split && <p className="err" style={{ marginTop: 6 }}>{errors.split}</p>}
          </div>

          {/* Cancel button below Split — same width as split card */}
          <button className="btn btn-s" onClick={onCancel} style={{ width: "100%", justifyContent: "center", padding: "13px", fontSize: 14 }}>Cancel</button>
        </div>

      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// § 12. CREATE GROUP MODAL
// ─────────────────────────────────────────────────────────────────────────────

function CreateGroupModal({ user, onClose, onCreate }) {
  const [name, setName] = useState("");
  const [memberInput, setMemberInput] = useState("");
  const [members, setMembers] = useState([]);
  const [error, setError] = useState("");
  const inputRef = useRef(null);

  const addMember = () => {
    const n = memberInput.trim();
    if (!n) return;
    if (members.some(m => m.name.toLowerCase() === n.toLowerCase())) { setError("Already added"); return; }
    setMembers(p => [...p, { id: genId(), name: n, color: PALETTE[(p.length + 1) % PALETTE.length] }]);
    setMemberInput("");
    setError("");
    inputRef.current?.focus();
  };

  const submit = () => {
    if (!name.trim()) { setError("Group name is required"); return; }
    const me = { id: user.id, name: user.name, color: PALETTE[0] };
    onCreate({ name: name.trim(), members: [me, ...members] });
  };

  return (
    <div className="mo" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="md fu">
        {/* Header */}
        <div style={{ padding: "20px 24px 16px", borderBottom: `1px solid ${C.border}`, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <h2 style={{ fontSize: 17, fontWeight: 700, color: C.text, letterSpacing: "-0.3px" }}>Create New Group</h2>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: C.textSm, fontSize: 22, lineHeight: 1, padding: "0 2px" }}>×</button>
        </div>

        {/* Body */}
        <div style={{ padding: "18px 24px", display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <label className="lbl">Group Name</label>
            <input className="inp" placeholder="e.g. Goa Trip, Apartment, Office Lunch" value={name}
              onChange={e => { setName(e.target.value); setError(""); }} autoFocus />
          </div>

          <div>
            <label className="lbl">Add Members</label>
            <p style={{ fontSize: 12.5, color: C.textSm, marginBottom: 8 }}>Type a name and press Enter or click Add.</p>
            <div style={{ display: "flex", gap: 8 }}>
              <input ref={inputRef} className="inp" placeholder="Member name" value={memberInput}
                onChange={e => { setMemberInput(e.target.value); setError(""); }}
                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addMember(); } }} />
              <button className="btn btn-s" onClick={addMember} style={{ flexShrink: 0 }}>Add</button>
            </div>
            {error && <p className="err" style={{ marginTop: 5 }}>{error}</p>}
          </div>

          {/* Members preview */}
          <div>
            <p style={{ fontSize: 12.5, color: C.textSm, marginBottom: 8 }}>
              Members — <span style={{ fontWeight: 600, color: C.text }}>{1 + members.length}</span>
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              <div className="mc" style={{ background: C.primaryL, borderColor: `${C.primary}30` }}>
                <Avatar name={user.name} color={PALETTE[0]} size={18} />
                <span style={{ color: C.primary, fontWeight: 600 }}>{user.name} (you)</span>
              </div>
              {members.map(m => (
                <div key={m.id} className="mc">
                  <Avatar name={m.name} color={m.color} size={18} />
                  <span>{m.name}</span>
                  <button onClick={() => setMembers(p => p.filter(x => x.id !== m.id))}>×</button>
                </div>
              ))}
            </div>
          </div>


        </div>

        {/* Footer */}
        <div style={{ padding: "14px 24px", borderTop: `1px solid ${C.border}`, display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button className="btn btn-s" onClick={onClose}>Cancel</button>
          <button className="btn btn-p" onClick={submit}>Create Group</button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// § 13. ROOT APP
// ─────────────────────────────────────────────────────────────────────────────

export default function App() {
  const [isAuth, setIsAuth] = useState(false);
  const [user, setUser] = useState(null);
  const [groups, setGroups] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [view, setView] = useState("dashboard");
  const [groupId, setGroupId] = useState(null);
  const [collapsed, setCollapsed] = useState(false);
  const [showModal, setShowModal] = useState(false);

  const SW = collapsed ? 64 : 240;

  useEffect(() => {
    const init = async () => {
      const token = localStorage.getItem("access_token");
      if (token) {
        try {
          const u = await userAPI.me();
          setUser({ ...u, name: u.display_name || u.username, color: u.avatar_color || PALETTE[0] });
          setIsAuth(true);
        } catch (err) {
          authAPI.logout();
        }
      }
    };
    init();
  }, []);

  useEffect(() => {
    if (isAuth) {
      groupAPI.list().then(gs => setGroups(gs.map(mapGroup))).catch(console.error);
    }
  }, [isAuth]);

  useEffect(() => {
    if (isAuth && groupId) {
      expenseAPI.list(groupId).then(setExpenses).catch(console.error);
    }
  }, [isAuth, groupId]);

  const onNav = useCallback((v, gId = null) => {
    setView(v);
    if (gId) setGroupId(gId);
  }, []);

  const onLogin = useCallback((u) => {
    setUser({ ...u, name: u.display_name || u.username, color: u.avatar_color || PALETTE[0] });
    setIsAuth(true);
  }, []);

  const onLogout = useCallback(() => {
    authAPI.logout();
    setIsAuth(false);
    setUser(null);
    setGroups([]);
    setExpenses([]);
    setView("dashboard");
    setGroupId(null);
  }, []);

  const onCreateGroup = useCallback(async data => {
    try {
      const member_ids = [];
      for (const m of data.members) {
        if (m.id.length < 30 && m.id !== user?.id) {
          const num = Math.floor(Math.random() * 90000) + 10000;
          const ghost = await authAPI.register({
            username: `ghost_${num}`,
            email: `ghost_${num}@local.com`,
            display_name: m.name,
            password: "GhostPassword123!",
            password2: "GhostPassword123!"
          });
          member_ids.push(ghost.id);
        } else {
          member_ids.push(m.id);
        }
      }

      const newGroup = await groupAPI.create({
        name: data.name,
        icon: "👥",
        category: "Other",
        member_ids: member_ids
      });

      setGroups(p => [...p, mapGroup(newGroup)]);
      setShowModal(false);
      setGroupId(newGroup.id);
      setView("group-detail");
    } catch (err) {
      console.error("Group creation failed:", err);
      alert("Failed to create group.");
    }
  }, [user]);

  const onAddExpense = useCallback(async data => {
    try {
      const backendSplits = data.splits.map(s => ({
        user: s.userId,
        amount: s.amount.toString(),
        is_payer: s.userId === data.paidBy
      }));

      // Backend requires exactly one split with is_payer=true
      if (!backendSplits.some(s => s.is_payer)) {
        backendSplits.push({
          user: data.paidBy,
          amount: "0.00",
          is_payer: true
        });
      }

      const newExp = await expenseAPI.create({
        group: groupId,
        description: data.description,
        amount: data.amount.toString(),
        paid_by: data.paidBy,
        category: "Other",
        split_type: data.splitType || "equal",
        date: data.date,
        splits: backendSplits
      });

      setGroups(p => [...p]); // Trigger any necessary updates
      setExpenses(p => [...p, newExp]);
      setView("group-detail");
    } catch (err) {
      console.error("Failed to add expense:", err.response?.data || err);
      alert("Failed to add expense. Please check your inputs.");
    }
  }, [groupId]);

  const onQuickAdd = useCallback(() => {
    const target = groupId || groups[0]?.id;
    if (!target) return;
    setGroupId(target);
    setView("add-expense");
  }, [groupId, groups]);

  if (!isAuth) return <AuthScreen onLogin={onLogin} />;

  const activeGroup = groups.find(g => g.id === groupId);
  const groupExpenses = expenses.filter(e => (e.group || e.groupId) === groupId);

  return (
    <div style={{ display: "flex", minHeight: "100vh", background: C.bg }}>
      <style>{GCSS}</style>

      <TopNav user={user} groups={groups} onQuickAdd={onQuickAdd} />

      <Sidebar
        view={view}
        activeGroupId={groupId}
        groups={groups}
        onNav={onNav}
        onCreateGroup={() => setShowModal(true)}
        collapsed={collapsed}
        onToggle={() => setCollapsed(c => !c)}
        onLogout={onLogout}
      />

      <main style={{
        flex: 1,
        marginTop: 60,
        marginLeft: SW,
        minHeight: "calc(100vh - 60px)",
        transition: "margin-left .22s ease",
        overflowY: "auto",
      }}>
        {view === "dashboard" && (
          <DashboardView user={user} groups={groups} expenses={expenses} onNav={onNav} onCreateGroup={() => setShowModal(true)} />
        )}
        {view === "groups" && (
          <GroupsView groups={groups} user={user} expenses={expenses} onNav={onNav} onCreateGroup={() => setShowModal(true)} />
        )}
        {view === "group-detail" && activeGroup && (
          <GroupDetailView group={activeGroup} user={user} expenses={groupExpenses} onAddExpense={() => setView("add-expense")} />
        )}
        {view === "add-expense" && activeGroup && (
          <AddExpenseView group={activeGroup} user={user} onAdd={onAddExpense} onCancel={() => setView("group-detail")} />
        )}
      </main>

      {showModal && (
        <CreateGroupModal user={user} onClose={() => setShowModal(false)} onCreate={onCreateGroup} />
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { Routes, Route, Link, useLocation } from "react-router-dom";
import Dashboard from "./pages/Dashboard";
import InstancePage from "./pages/InstancePage";
import Settings from "./pages/Settings";
import AuthPage from "./pages/AuthPage";
import Logo from "./components/Logo";
import ThemeToggle from "./components/ThemeToggle";
import { ToastProvider } from "./components/Toast";
import { ConfirmProvider } from "./components/ConfirmDialog";
import { AuthProvider, useAuth } from "./components/AuthProvider";
import { api } from "./lib/api";

function NavIcon({ d }: { d: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

const ICONS = {
  databases: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  tokens: "M15 7a4 4 0 1 1-3.9 5H3v3h3v3h3v-3h2.1A4 4 0 0 1 15 7z",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  docs: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z",
};

function Shell() {
  const { loading, user, logout } = useAuth();
  const location = useLocation();
  const [version, setVersion] = useState<string | null>(null);
  const [host, setHost] = useState<string>(window.location.hostname);

  useEffect(() => {
    if (!user) return;
    api.getConfig().then((c) => setVersion(c.version ?? null)).catch(() => undefined);
    api
      .getDeploymentSettings()
      .then((s) => s.publicHost && setHost(s.publicHost))
      .catch(() => undefined);
  }, [user]);

  if (loading) return null;
  // No anonymous-access mode — a signed-in user is always required. AuthPage
  // decides between sign in, sign up and first-boot superadmin setup.
  if (!user) return <AuthPage />;

  const path = location.pathname;
  const onDatabases = path === "/" || path.startsWith("/instances/");
  const onSettings = path === "/settings" && location.hash !== "#tokens";
  const onTokens = path === "/settings" && location.hash === "#tokens";

  return (
    <div className="app-shell">
      <header className="topbar">
        <Link to="/" className="brand">
          <Logo size={18} />
          Wharf
        </Link>
        <span className="topbar-sep" aria-hidden="true">/</span>
        <span className="topbar-context" title="This deployment">
          {host}
        </span>
        <span className="topbar-spacer" />
        <a className="topbar-link" href="https://wharf.drk1rd.com/docs/install/" target="_blank" rel="noreferrer">
          Docs
        </a>
        <ThemeToggle />
        <div className="topbar-user" title={user.email}>
          <span className="avatar" aria-hidden="true">
            {user.email.slice(0, 1).toUpperCase()}
          </span>
          <span className="topbar-email">{user.email}</span>
          {user.isSuperadmin && <span className="pill pill-muted">admin</span>}
          <button className="ghost small" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>
      <aside className="sidebar">
        <nav className="sidebar-nav" aria-label="Main">
          <p className="nav-section">Resources</p>
          <Link to="/" className={`sidebar-link ${onDatabases ? "active" : ""}`}>
            <NavIcon d={ICONS.databases} />
            Databases
          </Link>
          <p className="nav-section">Account</p>
          <Link to="/settings#tokens" className={`sidebar-link ${onTokens ? "active" : ""}`}>
            <NavIcon d={ICONS.tokens} />
            Access tokens
          </Link>
          <Link to="/settings" className={`sidebar-link ${onSettings ? "active" : ""}`}>
            <NavIcon d={ICONS.settings} />
            Settings
          </Link>
        </nav>
        <span className="sidebar-spacer" />
        <div className="sidebar-footer">
          <a href="https://wharf.drk1rd.com/docs/mcp/" target="_blank" rel="noreferrer" className="sidebar-link">
            <NavIcon d={ICONS.docs} />
            MCP for agents
          </a>
          {version && <span className="sidebar-version mono">v{version}</span>}
        </div>
      </aside>
      <main className="content">
        <div className="content-inner">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/instances/:id" element={<InstancePage />} />
            <Route path="/settings" element={<Settings />} />
          </Routes>
        </div>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <AuthProvider>
          <Shell />
        </AuthProvider>
      </ConfirmProvider>
    </ToastProvider>
  );
}

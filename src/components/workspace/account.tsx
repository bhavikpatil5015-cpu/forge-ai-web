import { useSignal } from "./realtime";
import { useMemo, useState, useEffect } from "react";
import Link from "next/link";
import {
  BrainCircuit,
  Code2,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Info,
  LogOut,
  Moon,
  RefreshCw,
  Search,
  Shield,
  Sliders,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  User,
} from "lucide-react";
import { api } from "@/lib/cloud";
import { Button } from "@/components/ui/button";
import { loadProjects } from "@/lib/dev-workspace";
import { History, Pages } from "./projects";
import type { OriveloState, Update } from "@/lib/workspace";

export function Account({
  user,
  admin,
  signOutOnly = false,
}: {
  user: string;
  admin: boolean;
  signOutOnly?: boolean;
}) {
  const [error, setError] = useState("");
  async function action(action: string) {
    if (
      action === "delete" &&
      window.prompt(
        "Permanently delete all cloud data and your account? Type DELETE.",
      ) !== "DELETE"
    )
      return;
    try {
      await api(
        user,
        "auth",
        "POST",
        { action },
        { "x-confirm-delete": action === "delete" ? "DELETE" : "" },
      );
      try {
        sessionStorage.removeItem("forge:" + user + ":current");
        sessionStorage.removeItem("forge:" + user + ":mode");
        localStorage.removeItem("forge:" + user + ":selection");
      } catch {
        /* Ignore storage restrictions on logout. */
      }
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("orivelo-web-auth");
        channel.postMessage({ type: "signed-out" });
        channel.close();
      }
      window.location.replace("/auth");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div style={{ display: "grid", gap: 10, marginTop: 16 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {admin && (
          <Button asChild variant="outline" size="sm">
            <a href="/admin">Orivelo Console (Admin)</a>
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => void action("logout")}>
          <LogOut size={14} />
          Sign out
        </Button>
        {!signOutOnly && (
          <Button variant="danger" size="sm" onClick={() => void action("delete")}>
            <Trash2 size={14} />
            Delete account
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" style={{ color: "var(--danger)", fontSize: 12.5, margin: 0 }}>
          {error}
        </p>
      )}
    </div>
  );
}

type FileItem = { id: string; name: string; bytes: number };
type Category =
  | "general"
  | "account"
  | "intelligence"
  | "development"
  | "execution"
  | "capabilities"
  | "privacy"
  | "about";

const categories: { id: Category; label: string; icon: typeof User }[] = [
  { id: "general", label: "General", icon: Sliders },
  { id: "account", label: "Account", icon: User },
  { id: "intelligence", label: "Intelligence", icon: BrainCircuit },
  { id: "development", label: "Development", icon: Code2 },
  { id: "execution", label: "Execution", icon: Terminal },
  { id: "capabilities", label: "Capabilities", icon: Sparkles },
  { id: "privacy", label: "Data & Privacy", icon: Shield },
  { id: "about", label: "About", icon: Info },
];

function fileIcon(name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".csv")) return FileSpreadsheet;
  if (lower.endsWith(".md")) return FileCode2;
  return FileText;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

export function Settings({
  user,
  state,
  update,
  imported,
  importLegacy,
  clear,
  isAdmin = false,
  email = "",
  syncState = "synced",
  syncError = "",
  onRetrySync,
}: {
  user: string;
  state: OriveloState;
  update: Update;
  imported: boolean;
  importLegacy: () => Promise<void>;
  clear?: () => void;
  isAdmin?: boolean;
  email?: string;
  syncState?: "loading" | "saving" | "synced" | "error" | "offline";
  syncError?: string;
  onRetrySync?: () => void;
}) {
  const [category, setCategory] = useState<Category>("general");
  const [deployInfo, setDeployInfo] = useState<{
    version: string;
    shortCommit: string;
    branch: string;
    environment: string;
    builtAt: string;
    dirty?: boolean;
  } | null>(null);
  const [modelStatus, setModelStatus] = useState<{
    activeProvider: string;
    freeOnly: boolean;
    source: string;
    defaultModel: string | null;
    freeCount: number;
  } | null>(null);
  useEffect(() => {
    if (category !== "intelligence" || modelStatus) return;
    let active = true;
    fetch("/api/models", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setModelStatus({
          activeProvider: String(data.activeProvider ?? "none"),
          freeOnly: Boolean(data.freeOnly),
          source: String(data.source ?? "fallback-allowlist"),
          defaultModel: data.defaultModel ?? null,
          freeCount: Array.isArray(data.models)
            ? data.models.filter((m: { free?: boolean }) => m.free).length
            : 0,
        });
      })
      .catch(() => {
        /* Keep unavailable state honest */
      });
    return () => {
      active = false;
    };
  }, [category, modelStatus]);
  useEffect(() => {
    if (category !== "about" || deployInfo) return;
    let active = true;
    fetch("/api/version", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data?.version) setDeployInfo(data);
      })
      .catch(() => {
        /* Leave unavailable state honest */
      });
    return () => {
      active = false;
    };
  }, [category, deployInfo]);
  const [page, setPage] = useState(0);
  const [files, setFiles] = useState<FileItem[]>([]);
  const [fileQuery, setFileQuery] = useState("");
  const [fileSort, setFileSort] = useState<"name" | "size">("name");
  const [preview, setPreview] = useState<{ name: string; text: string } | null>(
    null,
  );
  const [loadingFiles, setLoadingFiles] = useState(true);
  const [error, setError] = useState("");
  const filesRevision = useSignal(user, "files");
  const [usage, setUsage] = useState("Loading usage…");

  const localProjects = useMemo(() => {
    if (typeof window === "undefined") return [];
    return loadProjects(`forge:dev-projects:${user}`);
  }, [user]);

  useEffect(() => {
    let live = true;
    Promise.all([
      api(user, "records?table=attachments&page=" + page),
      api(user, "records?table=usage_records"),
    ])
      .then(
        ([list, rows]: [
          FileItem[],
          { input_tokens: number | null; output_tokens: number | null }[],
        ]) => {
          if (live) {
            setFiles(list);
            setLoadingFiles(false);
            setUsage(
              rows.length +
                " recent completed calls · " +
                rows.reduce(
                  (n, r) => n + (r.input_tokens ?? 0) + (r.output_tokens ?? 0),
                  0,
                ) +
                " reported tokens",
            );
          }
        },
      )
      .catch(() => {
        if (live) {
          setLoadingFiles(false);
          setError("Unable to load account records.");
        }
      });
    return () => {
      live = false;
    };
  }, [user, page, filesRevision]);

  const visibleFiles = useMemo(() => {
    const q = fileQuery.trim().toLowerCase();
    const list = files.filter((f) => !q || f.name.toLowerCase().includes(q));
    return [...list].sort((a, b) =>
      fileSort === "size" ? b.bytes - a.bytes : a.name.localeCompare(b.name),
    );
  }, [files, fileQuery, fileSort]);

  async function exportData() {
    setError("");
    try {
      const data = await api(user, "records?table=export");
      for (const file of data.attachments)
        file.text = (await api(user, "files?id=" + file.id)).text;
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "orivelo-workspace.json";
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("Export failed. Please retry.");
    }
  }

  const syncBadge =
    syncState === "error" ? (
      <button
        type="button"
        className="sync-pill error"
        onClick={onRetrySync}
        title={syncError || "Retry cloud sync"}
      >
        <RefreshCw size={11} />
        <span>Sync paused · Retry</span>
      </button>
    ) : (
      <span className={`sync-pill ${syncState}`}>
        <span className="sync-dot" aria-hidden="true" />
        <span>
          {syncState === "saving"
            ? "Saving…"
            : syncState === "loading"
              ? "Connecting…"
              : "Synced"}
        </span>
      </span>
    );

  return (
    <div className="settings-layout">
      <nav className="settings-nav" aria-label="Settings categories">
        {categories.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={`settings-nav-btn ${category === id ? "active" : ""}`}
            onClick={() => setCategory(id)}
            aria-current={category === id ? "true" : undefined}
          >
            <Icon size={15} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <div className="settings-content">
        {error && (
          <p
            role="alert"
            className="auth-status is-error"
            style={{ margin: 0 }}
          >
            {error}
          </p>
        )}

        {category === "general" && (
          <div className="card task-panel">
            <h3>General</h3>
            <p className="muted">
              Appearance, response language, and default instructions.
            </p>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Appearance</strong>
                <span>Switch between dark charcoal and light neutral surfaces.</span>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  update((s) => ({
                    ...s,
                    theme: state.theme === "dark" ? "light" : "dark",
                  }))
                }
              >
                {state.theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
                {state.theme === "dark" ? "Light mode" : "Dark mode"}
              </Button>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Cloud sync</strong>
                <span>
                  {syncState === "error"
                    ? syncError || "Cloud sync unavailable. Working locally."
                    : "Background synchronization across your signed-in sessions."}
                </span>
              </div>
              {syncBadge}
            </div>
            <div className="settings-row" style={{ alignItems: "flex-start" }}>
              <div className="settings-row-info" style={{ flex: 1 }}>
                <strong>Language</strong>
                <span>Preferred response language sent with AI requests.</span>
              </div>
              <input
                className="field"
                style={{ maxWidth: 220 }}
                aria-label="Response language"
                maxLength={48}
                value={state.language ?? "English"}
                onChange={(e) => {
                  const language = e.target.value;
                  update((s) =>
                    s.language === state.language ? { ...s, language } : s,
                  );
                }}
              />
            </div>
            <div style={{ paddingTop: 12 }}>
              <label style={{ display: "grid", gap: 6, fontSize: 13 }}>
                <strong>Response instructions</strong>
                <textarea
                  className="field"
                  rows={3}
                  maxLength={1200}
                  placeholder="Optional guidance for tone, formatting, or level of detail."
                  value={state.instructions ?? ""}
                  onChange={(e) => {
                    const instructions = e.target.value;
                    update((s) =>
                      s.instructions === state.instructions
                        ? { ...s, instructions }
                        : s,
                    );
                  }}
                />
              </label>
            </div>
            <div className="settings-row" style={{ marginTop: 12 }}>
              <div className="settings-row-info">
                <strong>Reduced motion</strong>
                <span>Follows your browser&apos;s prefers-reduced-motion setting automatically.</span>
              </div>
              <span className="pill pill-success">Automatic</span>
            </div>
          </div>
        )}

        {category === "account" && (
          <div className="card task-panel">
            <h3>Account</h3>
            <p className="muted">
              Manage your profile identity and signed-in session.
            </p>
            <label style={{ display: "grid", gap: 6, fontSize: 13 }}>
              <span>Display name</span>
              <input
                className="field"
                aria-label="Display name"
                maxLength={100}
                value={state.name}
                onChange={(e) => {
                  const name = e.target.value;
                  update((s) => (s.name === state.name ? { ...s, name } : s));
                }}
              />
            </label>
            <div className="settings-row" style={{ marginTop: 12 }}>
              <div className="settings-row-info">
                <strong>Verified email</strong>
                <span>{email || "Authenticated via Supabase"}</span>
              </div>
              <span className="pill pill-success">Verified</span>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Password recovery</strong>
                <span>Reset your password from the sign-in screen.</span>
              </div>
              <Button asChild variant="outline" size="sm">
                <Link href="/auth?mode=reset">Update</Link>
              </Button>
            </div>
            <Account user={user} admin={isAdmin} signOutOnly />
          </div>
        )}

        {category === "intelligence" && (
          <div className="card task-panel">
            <h3>Intelligence</h3>
            <p className="muted">
              Server-side inference configuration and context controls.
            </p>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Models &amp; providers</strong>
                <span>
                  Managed strictly on the server (e.g. Kado Managed Free). API
                  keys are never exposed to the browser.
                </span>
              </div>
              <span className="pill pill-accent">Server-managed</span>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Provider &amp; sponsored disclosures</strong>
                <span>
                  When Kado is connected, prompts and selected document excerpts
                  are sent to Kado using a pseudonymous identifier; responses
                  may include disclosed sponsored offers.
                </span>
              </div>
              <span className="pill">Disclosed</span>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Recent usage</strong>
                <span>{usage}</span>
              </div>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Memory &amp; context sharing</strong>
                <span>Include recent messages in the same thread on AI calls.</span>
              </div>
              <input
                type="checkbox"
                aria-label="Include recent chat history in AI requests"
                checked={state.shareContext !== false}
                onChange={(e) => {
                  const shareContext = e.target.checked;
                  update((s) => ({ ...s, shareContext }));
                }}
                style={{ width: 18, height: 18, accentColor: "var(--accent)" }}
              />
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Agent behavior</strong>
                <span>Structured planning and optional read-only web research.</span>
              </div>
              <span className="pill">Read-only</span>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Inference provider</strong>
                <span>
                  {modelStatus
                    ? modelStatus.activeProvider === "openrouter"
                      ? `OpenRouter active (${modelStatus.source === "live-openrouter" ? "live catalog" : "verified allowlist"}, ${modelStatus.freeCount} free models)`
                      : modelStatus.activeProvider === "none"
                        ? "No inference key configured in this environment."
                        : `${modelStatus.activeProvider} active`
                    : "Checking provider status…"}
                </span>
              </div>
              <span className="pill">
                {modelStatus?.freeOnly ? "Free-only" : modelStatus ? "Standard" : "…"}
              </span>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Orivelo Cortex</strong>
                <span>Static local project checks work inside Code Studio. Cross-project memory graphs are not enabled yet.</span>
              </div>
              <span className="pill pill-accent">Static only</span>
            </div>
          </div>
        )}

        {category === "development" && (
          <div className="card task-panel">
            <h3>Development</h3>
            <p className="muted">
              Code Studio editor, local storage, and checkpoint defaults.
            </p>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Local Code Studio projects</strong>
                <span>
                  {localProjects.length} project{localProjects.length === 1 ? "" : "s"} currently stored in this browser.
                </span>
              </div>
              <span className="pill">Browser-local</span>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Editor &amp; auto-save</strong>
                <span>CodeMirror 6 with syntax highlighting, folding, search/replace, and automatic local persistence on change.</span>
              </div>
              <span className="pill pill-success">Enabled</span>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Checkpoints &amp; rollback</strong>
                <span>Retains up to 20 snapshots per project locally with automatic safety checkpoint before restore.</span>
              </div>
              <span className="pill pill-success">Enabled</span>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>ZIP import &amp; export</strong>
                <span>Validated local archive import and client-side ZIP export with traversal protection.</span>
              </div>
              <span className="pill pill-success">Enabled</span>
            </div>
          </div>
        )}

        {category === "execution" && (
          <div className="card task-panel">
            <h3>Execution</h3>
            <p className="muted">
              Runtime availability and isolation boundaries.
            </p>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>QuickJS browser runtime</strong>
                <span>Runs synchronous standalone JavaScript inside an isolated WebAssembly worker with stdout, stderr, and exit codes.</span>
              </div>
              <span className="pill pill-success">Local only</span>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Sandboxed website preview</strong>
                <span>Isolated iframe with blocked external navigation, CSS, and constrained synchronous JS.</span>
              </div>
              <span className="pill pill-success">Enabled</span>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Remote shell, Node.js &amp; network</strong>
                <span>Container execution, package installs, filesystem access, and outbound network requests are unavailable.</span>
              </div>
              <span className="pill">Unavailable</span>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Workflow &amp; patch approvals</strong>
                <span>Manual confirmation required before running saved workflows or applying reviewed fixes.</span>
              </div>
              <span className="pill pill-accent">Always required</span>
            </div>
          </div>
        )}

        {category === "capabilities" && (
          <div className="card task-panel">
            <h3>Capabilities</h3>
            <p className="muted">
              Current runtime permissions and template availability.
            </p>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Supported local tools</strong>
                <span>CodeMirror editor, file tree, search, diffs, checkpoints, static Cortex, ZIP import/export, QuickJS runner.</span>
              </div>
              <span className="pill pill-success">Available</span>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>External connectors &amp; web browsing</strong>
                <span>Public queries use Tavily when configured. Browser Run is limited to approved sites. Shell and MCP are disabled.</span>
              </div>
              <span className="pill">Optional</span>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Skills templates</strong>
                <span>Reusable prompt templates are listed in the Skills view.</span>
              </div>
              <span className="pill pill-accent">Templates only</span>
            </div>
          </div>
        )}

        {category === "privacy" && (
          <>
            <div className="card task-panel">
              <h3>File Manager</h3>
              <p className="muted">
                Private UTF-8 TXT, MD, and CSV attachments (max 64 KiB each).
              </p>

              <div className="file-toolbar">
                <div style={{ position: "relative", flex: 1, minWidth: 180 }}>
                  <Search
                    size={14}
                    style={{
                      position: "absolute",
                      left: 10,
                      top: "50%",
                      transform: "translateY(-50%)",
                      color: "var(--muted)",
                      pointerEvents: "none",
                    }}
                  />
                  <input
                    className="field"
                    style={{ paddingLeft: 32 }}
                    aria-label="Search private files"
                    placeholder="Search files…"
                    value={fileQuery}
                    onChange={(e) => setFileQuery(e.target.value)}
                  />
                </div>
                <select
                  className="field"
                  style={{ width: 130, flex: "none" }}
                  aria-label="Sort files"
                  value={fileSort}
                  onChange={(e) =>
                    setFileSort(e.target.value === "size" ? "size" : "name")
                  }
                >
                  <option value="name">Sort: Name</option>
                  <option value="size">Sort: Size</option>
                </select>
              </div>

              {loadingFiles ? (
                <p className="muted" style={{ fontSize: 13 }}>
                  Loading files…
                </p>
              ) : visibleFiles.length === 0 ? (
                <p className="muted" style={{ fontSize: 13 }}>
                  {fileQuery
                    ? "No matching files found."
                    : "No private files uploaded yet. Attach files from the chat composer."}
                </p>
              ) : (
                <div className="file-list">
                  {visibleFiles.map((file) => {
                    const Icon = fileIcon(file.name);
                    return (
                      <div className="file-row" key={file.id}>
                        <div className="file-row-meta">
                          <Icon
                            size={15}
                            style={{ color: "var(--accent)", flex: "none" }}
                          />
                          <div style={{ minWidth: 0 }}>
                            <div className="file-row-name">{file.name}</div>
                            <div className="file-row-size">
                              {formatBytes(file.bytes)}
                            </div>
                          </div>
                        </div>
                        <div className="file-row-actions">
                          <button
                            type="button"
                            className="iconbtn"
                            title="Preview"
                            aria-label={`Preview ${file.name}`}
                            onClick={async () => {
                              try {
                                const res = await api(
                                  user,
                                  "files?id=" + file.id,
                                );
                                setPreview({ name: file.name, text: res.text });
                              } catch {
                                setError("Preview unavailable.");
                              }
                            }}
                          >
                            <Eye size={14} />
                          </button>
                          <button
                            type="button"
                            className="iconbtn"
                            title="Download"
                            aria-label={`Download ${file.name}`}
                            onClick={async () => {
                              try {
                                const response = await fetch(
                                  "/api/files?download=1&id=" + file.id,
                                  {
                                    headers: { "x-forge-user": user },
                                    cache: "no-store",
                                  },
                                );
                                if (!response.ok) throw Error();
                                const href = URL.createObjectURL(
                                  await response.blob(),
                                );
                                const link = document.createElement("a");
                                link.href = href;
                                link.download = file.name;
                                link.click();
                                setTimeout(() => URL.revokeObjectURL(href), 1000);
                              } catch {
                                setError("Download failed. Please try again.");
                              }
                            }}
                          >
                            <Download size={14} />
                          </button>
                          <button
                            type="button"
                            className="iconbtn"
                            title="Delete"
                            aria-label={`Delete ${file.name}`}
                            onClick={async () => {
                              if (
                                window.confirm(
                                  `Permanently delete "${file.name}"?`,
                                )
                              )
                                try {
                                  await api(user, "files", "DELETE", {
                                    id: file.id,
                                  });
                                  setFiles((old) =>
                                    old.filter((x) => x.id !== file.id),
                                  );
                                  setPreview((p) =>
                                    p?.name === file.name ? null : p,
                                  );
                                } catch {
                                  setError("Delete failed.");
                                }
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div style={{ marginTop: 10 }}>
                <Pages {...{ page, setPage, count: files.length }} />
              </div>

              {preview && (
                <div style={{ marginTop: 14 }}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <strong style={{ fontSize: 12.5 }}>
                      Preview: {preview.name}
                    </strong>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => setPreview(null)}
                    >
                      Close
                    </button>
                  </div>
                  <pre>{preview.text}</pre>
                </div>
              )}
            </div>

            <div className="card task-panel">
              <h3>Data &amp; Privacy</h3>
              <div className="settings-row">
                <div className="settings-row-info">
                  <strong>Cloud synchronization</strong>
                  <span>
                    {syncState === "error"
                      ? syncError || "Cloud sync paused. Retrying when connected."
                      : "Backed by Supabase with real-time invalidation signals."}
                  </span>
                </div>
                {syncBadge}
              </div>
              <div className="settings-row">
                <div className="settings-row-info">
                  <strong>AI provider &amp; sponsored content</strong>
                  <span>
                    When Kado is connected, prompts and selected document
                    excerpts are sent to Kado; responses may include disclosed
                    sponsored offers.
                  </span>
                </div>
                <span className="pill">Notice</span>
              </div>
              <div className="settings-row">
                <div className="settings-row-info">
                  <strong>Export workspace data</strong>
                  <span>Download conversations, projects, and file text as JSON.</span>
                </div>
                <Button variant="outline" size="sm" onClick={() => void exportData()}>
                  <Download size={14} /> Export JSON
                </Button>
              </div>
              {!imported && (
                <div className="settings-row">
                  <div className="settings-row-info">
                    <strong>Import legacy browser workspace</strong>
                    <span>Copy older localStorage records to this account.</span>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (
                        window.confirm(
                          "Only import browser data that belongs to you. Copy it to this signed-in account? Existing cloud records take priority.",
                        )
                      )
                        void importLegacy();
                    }}
                  >
                    Import
                  </Button>
                </div>
              )}
              {clear && (
                <div className="settings-row">
                  <div className="settings-row-info">
                    <strong>Clear conversations &amp; tasks</strong>
                    <span>Reset cloud conversations and Dev Team assignments.</span>
                  </div>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      if (
                        window.confirm(
                          "Delete all conversations and reset task assignments?",
                        )
                      ) {
                        clear();
                      }
                    }}
                  >
                    <Trash2 size={13} /> Clear
                  </Button>
                </div>
              )}
              <div className="settings-row">
                <div className="settings-row-info">
                  <strong>Active sessions</strong>
                  <span>Multi-device session revocation UI is not available on web yet.</span>
                </div>
                <span className="pill">Unavailable</span>
              </div>
              <div className="settings-row">
                <div className="settings-row-info">
                  <strong>Delete account</strong>
                  <span>Permanently delete your account and all cloud records.</span>
                </div>
                <Account user={user} admin={false} />
              </div>
            </div>
            <History user={user} />
          </>
        )}

        {category === "about" && (
          <div className="card task-panel">
            <h3>About Orivelo AI Web</h3>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Version</strong>
                <span>
                  {deployInfo
                    ? `v${deployInfo.version} · ${deployInfo.shortCommit}${deployInfo.dirty ? " (local edits)" : ""} · ${deployInfo.environment} · ${deployInfo.branch}`
                    : "Checking live build metadata…"}
                </span>
                {deployInfo?.builtAt && (
                  <span style={{ fontSize: 11, color: "var(--muted)" }}>
                    Built {deployInfo.builtAt}
                  </span>
                )}
              </div>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Privacy &amp; Terms</strong>
                <span>Review data handling and usage summary on the home page.</span>
              </div>
              <Button asChild variant="outline" size="sm">
                <Link href="/#legal">View summary</Link>
              </Button>
            </div>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Help &amp; feedback</strong>
                <span>Check FAQ for runtime limits and account recovery details.</span>
              </div>
              <Button asChild variant="outline" size="sm">
                <Link href="/#faq">Open FAQ</Link>
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

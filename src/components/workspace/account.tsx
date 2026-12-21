import { useSignal } from "./realtime";
import { useState, useEffect } from "react";
import { api } from "@/lib/cloud";
import { Button } from "@/components/ui/button";
import { History, Pages } from "./projects";
import type { ForgeState, Update } from "@/lib/workspace";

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
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("forge-web-auth");
        channel.postMessage("changed");
        channel.close();
      }
      window.location.replace("/auth");
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <div className="forge-panel">
      {admin && (
        <a className="btn" href="/admin">
          Administration
        </a>
      )}
      <Button onClick={() => action("logout")}>Sign out</Button>
      {!signOutOnly && (
        <Button variant="outline" onClick={() => action("delete")}>
          Delete account
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
type FileItem = { id: string; name: string; bytes: number };
export function Settings({
  user,
  state,
  update,
  imported,
  importLegacy,
}: {
  user: string;
  state: ForgeState;
  update: Update;
  imported: boolean;
  importLegacy: () => Promise<void>;
}) {
  const [page, setPage] = useState(0),
    [files, setFiles] = useState<FileItem[]>([]),
    [preview, setPreview] = useState(""),
    [error, setError] = useState("");
  const filesRevision = useSignal(user, "files");
  const [usage, setUsage] = useState("");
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
            setUsage(
              rows.length +
                " most recent completed calls · " +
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
        if (live) setError("Unable to load account records.");
      });
    return () => {
      live = false;
    };
  }, [user, page, filesRevision]);
  async function exportData() {
    try {
      const data = await api(user, "records?table=export");
      for (const file of data.attachments)
        file.text = (await api(user, "files?id=" + file.id)).text;
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "forge-workspace.json";
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("Export failed. Please retry.");
    }
  }
  return (
    <div className="forge-panel">
      <div className="card task-panel">
        <h3>Conversation preferences</h3>
        <label>
          Response language
          <input
            className="field"
            maxLength={48}
            value={state.language ?? "English"}
            onChange={(e) => {
              const language = e.target.value;
              update((s) =>
                s.language === state.language ? { ...s, language } : s,
              );
            }}
          />
        </label>
        <label>
          Instructions
          <textarea
            className="field"
            maxLength={1200}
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
        <label>
          <input
            type="checkbox"
            checked={state.shareContext !== false}
            onChange={(e) => {
              const shareContext = e.target.checked;
              update((s) => ({ ...s, shareContext }));
            }}
          />{" "}
          Include recent chat history in AI requests
        </label>
        <p>{usage}</p>
        <Button onClick={exportData}>Export my data</Button>{" "}
        {!imported && (
          <Button
            variant="outline"
            onClick={() => {
              if (
                window.confirm(
                  "Only import browser data that belongs to you. Copy it to this signed-in account? Existing cloud records take priority.",
                )
              )
                void importLegacy();
            }}
          >
            Import local workspace
          </Button>
        )}
      </div>
      <div className="card task-panel">
        <h3>Private files</h3>
        {files.map((file) => (
          <div key={file.id}>
            <button
              className="iconbtn"
              onClick={async () => {
                try {
                  setPreview((await api(user, "files?id=" + file.id)).text);
                } catch {
                  setError("Preview unavailable.");
                }
              }}
            >
              {file.name} · {file.bytes} bytes
            </button>
            <button
              className="iconbtn"
              onClick={async () => {
                try {
                  const response = await fetch(
                    "/api/files?download=1&id=" + file.id,
                    { headers: { "x-forge-user": user }, cache: "no-store" },
                  );
                  if (!response.ok) throw Error();
                  const href = URL.createObjectURL(await response.blob());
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
              Download
            </button>
            <button
              className="iconbtn"
              onClick={async () => {
                if (window.confirm("Delete this private file?"))
                  try {
                    await api(user, "files", "DELETE", { id: file.id });
                    setFiles((old) => old.filter((x) => x.id !== file.id));
                    setPreview("");
                  } catch {
                    setError("Delete failed.");
                  }
              }}
            >
              Delete
            </button>
          </div>
        ))}
        <Pages {...{ page, setPage, count: files.length }} />
        {preview && <pre>{preview}</pre>}
      </div>
      {error && <p role="alert">{error}</p>}
      <History user={user} />
    </div>
  );
}

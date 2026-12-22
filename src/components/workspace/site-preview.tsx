import { useState, useEffect, useMemo } from "react";
import { preview } from "@/lib/preview";
import { RuntimeManager } from "@/lib/runtime-manager";
import type { ProjectFile } from "@/lib/dev-workspace";

export default function SitePreview({ files }: { files: ProjectFile[] }) {
  const [width, size] = useState(1280),
    [version, reload] = useState(0),
    [changes, setChanges] = useState({}),
    [status, set] = useState("Loading…"),
    [output, log] = useState("");
  const plan = useMemo(() => {
    try {
      return preview(files, changes);
    } catch (e) {
      return String(e);
    }
  }, [files, changes]);
  useEffect(() => {
    const manager = new RuntimeManager();
    let mounted = true;
    async function run() {
      try {
        const p = preview(files);
        if (!p.hasJS) return;
        const r = await manager.execute(
          { path: "preview.js", content: p.code, updatedAt: 0 },
          p.stdin,
        );
        if (!mounted) return;
        const lines = r.stdout.split("\n");
        log(
          lines.filter((l) => !l.startsWith("@DOM:")).join("\n") +
            r.stderr +
            "QuickJS exit " +
            r.exitCode +
            (r.truncated ? " · truncated" : ""),
        );
        const dom = lines.find((l) => l.startsWith("@DOM:"));
        if (dom) {
          const values = JSON.parse(dom.slice(5));
          if (values && typeof values === "object") setChanges(values);
        }
      } catch (e) {
        if (mounted) log(String(e));
      }
    }
    void run();
    return () => {
      mounted = false;
      manager.cancel();
    };
  }, [files, version]);
  if (typeof plan === "string") return <p role="alert">{plan}</p>;
  return (
    <div className="studio-pane">
      <div className="studio-tabs">
        {[1280, 768, 375].map((w, i) => (
          <button
            className={"studio-tab " + (width === w ? "active" : "")}
            key={w}
            onClick={() => size(w)}
          >
            {["Desktop", "Tablet", "Mobile"][i]}
          </button>
        ))}
        <button
          className="studio-tab"
          onClick={() => {
            set("Loading…");
            setChanges({});
            log("");
            reload(version + 1);
          }}
        >
          Restart / reload
        </button>
      </div>
      <p>
        {status} · {width}px · CSS + synchronous JS (getElementById textContent
        only)
      </p>
      {plan.missing.length > 0 && (
        <p>Missing or blocked resources · {plan.missing.join(", ")}</p>
      )}
      <div style={{ overflow: "auto" }}>
        <iframe
          title="Project preview"
          key={version}
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={plan.html}
          onLoad={() => set("Loaded")}
          onError={() => set("Load failed")}
          style={{ width, height: 480, background: "white", border: 0 }}
        />
      </div>
      <pre>{output}</pre>
    </div>
  );
}

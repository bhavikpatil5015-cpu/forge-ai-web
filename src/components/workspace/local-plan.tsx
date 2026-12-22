import { useState } from "react";
import { choices, projectMemory } from "@/lib/project-memory";
import { preparePlan } from "@/lib/planning";
import { reviewProject } from "@/lib/tools";
import type { DevProject } from "@/lib/dev-workspace";

export function LocalPlan({
  user,
  project,
  request,
  memory,
}: {
  user: string;
  project: DevProject;
  request: string;
  memory: ReturnType<typeof projectMemory>;
}) {
  const [notes, setNotes] = useState(() => memory.read(user, project.id));
  const [result, setResult] = useState<{
    project: DevProject;
    request: string;
    text: string;
  }>();
  const [stage, setStage] = useState("");
  async function plan() {
    const show = async (message: string) => {
      setStage(message);
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    try {
      await show("Understanding requirements");
      const goal = request.trim() || "Review existing project for defects";
      await show("Analyzing project context");
      const { info, report, selected } = reviewProject(
        project.files,
        goal,
        true,
      );
      await show("Preparing and validating plan");
      const plan = preparePlan(goal, info, memory.read(user, project.id, goal));
      const text = Object.entries({
        ...plan,
        inspectedWith: selected,
        languages: report.languages.map((l) => l.name),
        symbols: info.snippets.flatMap((s) => s.symbols).slice(0, 12),
      })
        .map(([k, v]) => k + " · " + (Array.isArray(v) ? v.join("\n  ") : v))
        .join("\n");
      setResult({ project, request, text });
    } catch {
      setResult({
        project,
        request,
        text: "Could not validate the project or plan. Check file paths and limits.",
      });
    } finally {
      setStage("");
    }
  }
  return (
    <div>
      <button
        type="button"
        className="btn btn-sm"
        disabled={!!stage}
        onClick={plan}
      >
        Prepare local plan
      </button>
      <span role="status">{stage}</span>
      <details>
        <summary>
          Project memory · this workspace session ({notes.length}/12)
        </summary>
        <select
          aria-label="Remember project note"
          disabled={!!stage}
          value=""
          onChange={(e) => {
            memory.save(user, project.id, e.target.value);
            setNotes(memory.read(user, project.id));
            setResult(undefined);
          }}
        >
          <option disabled value="">
            Remember a note
          </option>
          {Object.entries(choices).map(([key, values]) => (
            <optgroup label={key} key={key}>
              {values.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </optgroup>
          ))}
        </select>
        <p>{notes.join(" · ")}</p>
        <button
          type="button"
          className="btn btn-sm"
          disabled={!!stage}
          onClick={() => {
            memory.clear(user, project.id);
            setNotes([]);
            setResult(undefined);
          }}
        >
          Forget project notes
        </button>
      </details>
      {result?.project === project && result.request === request && (
        <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          Proposed plan · no changes made{"\n"}
          {result.text}
        </pre>
      )}
    </div>
  );
}

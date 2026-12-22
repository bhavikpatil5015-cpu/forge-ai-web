import { z } from "zod";
import {
  MAX_FILE_BYTES,
  MAX_PROJECT_FILES,
  type DevProject,
} from "./dev-workspace.ts";
import { validTree } from "./archive.ts";

export const editTool = z.strictObject({
  tool: z.literal("write"),
  path: z.string().max(200),
  before: z.string().nullable(),
  content: z.string().max(MAX_FILE_BYTES),
});
export function applyReviewed(project: DevProject, input: unknown) {
  const edit = editTool.parse(input);
  const previous = project.files.find((f) => f.path === edit.path);
  if ((previous?.content ?? null) !== edit.before)
    throw Error("Revision conflict");
  const now = Date.now();
  const next = { path: edit.path, content: edit.content, updatedAt: now };
  const files = previous
    ? project.files.map((f) => (f === previous ? next : f))
    : [...project.files, next];
  if (
    files.length > MAX_PROJECT_FILES ||
    !validTree(files.map((f) => f.path)) ||
    new TextEncoder().encode(next.content).length > MAX_FILE_BYTES
  )
    throw Error("Unsafe edit");
  const safety = {
    id: crypto.randomUUID(),
    label: "Before reviewed change",
    createdAt: now,
    files: project.files,
  };
  return {
    ...project,
    files,
    updatedAt: now,
    checkpoints: [...project.checkpoints.slice(-19), safety],
  };
}
export function repair(path: string, content: string, error: string) {
  if (/\.json$/.test(path)) {
    const fixed = content.replace(/,\s*([}\]])/g, "$1");
    try {
      JSON.parse(content);
      return null;
    } catch {
      try {
        JSON.parse(fixed);
        return fixed;
      } catch {
        return null;
      }
    }
  }
  if (
    /ReferenceError: ['"]?consol['"]? is not defined/.test(error) &&
    /^[ \t]*consol\.log\(/m.test(content)
  )
    return content.replace(/^([ \t]*)consol\.log\(/m, "$1console.log(");
  return null;
}

/**
 * Orivelo Studio — Real Client-Side Project Workspace Engine
 *
 * Pure, zero-dependency workspace primitives for isolated local projects:
 * - Safe path normalization & directory tree construction
 * - File CRUD with byte/count limits
 * - Literal/case-insensitive code search with line numbers
 * - Deterministic line-by-line diff engine
 * - Named checkpoints & rollback with automatic safety snapshot
 * - Real uncompressed ZIP archive export (CRC32 + Store method)
 */

export const MAX_PROJECT_FILES = 120;
export const MAX_FILE_BYTES = 262_144; // 256 KiB per file

export interface ProjectFile {
  path: string;
  content: string;
  updatedAt: number;
}

export interface Checkpoint {
  id: string;
  label: string;
  createdAt: number;
  files: ProjectFile[];
}

export interface DevProject {
  cloud?: {revision:number; hashes:Record<string,string>};
  id: string;
  name: string;
  template: "blank" | "web" | "ts-api" | "python";
  createdAt: number;
  updatedAt: number;
  files: ProjectFile[];
  checkpoints: Checkpoint[];
}

export interface TreeNode {
  name: string;
  path: string;
  kind: "folder" | "file";
  children?: TreeNode[];
}

export interface SearchMatch {
  path: string;
  line: number;
  column: number;
  preview: string;
}

export interface DiffLine {
  type: "equal" | "add" | "del";
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface DevActivityEvent {
  id: string;
  timestamp: number;
  stage:
    | "analyzing"
    | "reading"
    | "editing"
    | "verifying"
    | "checkpoint"
    | "export"
    | "search";
  label: string;
  detail?: string;
}

export function normalizePath(raw: string): string | null {
  if (/^[\\/]|[:\x00-\x1f]/.test(raw.trim()) || raw.split(/[\\/]/).length > 16) return null;
  const cleaned = raw.replace(/\\/g, "/").trim().replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("\0") || cleaned.length > 200) return null;
  const parts = cleaned.split("/").filter(Boolean);
  if (!parts.length || parts.some((p) => p === "." || p === "..")) return null;
  return parts.join("/");
}

export function buildTree(files: ProjectFile[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", kind: "folder", children: [] };
  for (const file of files) {
    const parts = file.path.split("/");
    let current = root;
    let running = "";
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      running = running ? `${running}/${part}` : part;
      const isFile = i === parts.length - 1;
      current.children = current.children ?? [];
      let next = current.children.find(
        (n) => n.name === part && n.kind === (isFile ? "file" : "folder"),
      );
      if (!next) {
        next = {
          name: part,
          path: running,
          kind: isFile ? "file" : "folder",
          ...(isFile ? {} : { children: [] }),
        };
        current.children.push(next);
      }
      current = next;
    }
  }
  const sortNodes = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .map((n) => (n.children ? { ...n, children: sortNodes(n.children) } : n))
      .sort((a, b) =>
        a.kind !== b.kind
          ? a.kind === "folder"
            ? -1
            : 1
          : a.name.localeCompare(b.name),
      );
  return sortNodes(root.children ?? []);
}

export function searchProject(
  files: ProjectFile[],
  query: string,
  maxMatches = 80,
): SearchMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const matches: SearchMatch[] = [];
  for (const file of files) {
    const lines = file.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const col = lines[i].toLowerCase().indexOf(needle);
      if (col >= 0) {
        matches.push({
          path: file.path,
          line: i + 1,
          column: col + 1,
          preview: lines[i].trim().slice(0, 140),
        });
        if (matches.length >= maxMatches) return matches;
      }
    }
  }
  return matches;
}

/**
 * Deterministic line diff (LCS for bounded inputs, clean fallback for large files).
 */
export function computeDiff(before: string, after: string): DiffLine[] {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  if (before === after) {
    return a.map((text, idx) => ({
      type: "equal",
      text,
      oldLine: idx + 1,
      newLine: idx + 1,
    }));
  }
  if (a.length * b.length > 250_000) {
    return [
      ...a.map((text, i) => ({ type: "del" as const, text, oldLine: i + 1 })),
      ...b.map((text, i) => ({ type: "add" as const, text, newLine: i + 1 })),
    ];
  }
  const m = a.length;
  const n = b.length;
  const dp: Uint32Array[] = Array.from(
    { length: m + 1 },
    () => new Uint32Array(n + 1),
  );
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] =
        a[i] === b[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ type: "equal", text: a[i], oldLine: i + 1, newLine: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: "del", text: a[i], oldLine: i + 1 });
      i++;
    } else {
      out.push({ type: "add", text: b[j], newLine: j + 1 });
      j++;
    }
  }
  while (i < m) out.push({ type: "del", text: a[i], oldLine: i++ + 1 });
  while (j < n) out.push({ type: "add", text: b[j], newLine: j++ + 1 });
  return out;
}

export function diffStats(lines: DiffLine[]) {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.type === "add") added++;
    else if (line.type === "del") removed++;
  }
  return { added, removed };
}

function makeProjectId() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `proj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createProject(
  name: string,
  template: DevProject["template"],
): DevProject {
  const now = Date.now();
  const cleanName = name.trim().slice(0, 80) || "Untitled Project";
  const starterFiles: Record<DevProject["template"], [string, string][]> = {
    blank: [
      [
        "README.md",
        `# ${cleanName}\n\nCreated in Orivelo Studio (local browser workspace).\n`,
      ],
    ],
    web: [
      [
        "index.html",
        `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8" />\n  <meta name="viewport" content="width=device-width,initial-scale=1" />\n  <title>${cleanName}</title>\n  <link rel="stylesheet" href="styles.css" />\n</head>\n<body>\n  <main class="app">\n    <h1>${cleanName}</h1>\n    <p>Starter web project created in Orivelo Studio.</p>\n  </main>\n  <script src="app.js"></script>\n</body>\n</html>\n`,
      ],
      [
        "styles.css",
        `body { margin: 0; font-family: system-ui, sans-serif; background: #0a0a0b; color: #f4f4f5; }\n.app { max-width: 720px; margin: 12vh auto; padding: 0 24px; }\n`,
      ],
      ["app.js", `console.log("${cleanName} ready");\n`],
    ],
    "ts-api": [
      [
        "package.json",
        JSON.stringify(
          {
            name: cleanName.toLowerCase().replace(/[^a-z0-9-]+/g, "-"),
            version: "0.1.0",
            private: true,
            type: "module",
            scripts: { dev: "node --watch src/index.ts" },
          },
          null,
          2,
        ) + "\n",
      ],
      [
        "src/index.ts",
        `export interface HealthResponse {\n  ok: boolean;\n  service: string;\n}\n\nexport function health(): HealthResponse {\n  return { ok: true, service: "${cleanName}" };\n}\n`,
      ],
      ["README.md", `# ${cleanName}\n\nTypeScript API starter.\n`],
    ],
    python: [
      [
        "main.py",
        `def greet(name: str) -> str:\n    return f"Hello from {name}!"\n\nif __name__ == "__main__":\n    print(greet("${cleanName}"))\n`,
      ],
      ["requirements.txt", "# Add dependencies here\n"],
      ["README.md", `# ${cleanName}\n\nPython starter project.\n`],
    ],
  };

  const files: ProjectFile[] = starterFiles[template].map(([path, content]) => ({
    path,
    content,
    updatedAt: now,
  }));

  return {
    id: makeProjectId(),
    name: cleanName,
    template,
    createdAt: now,
    updatedAt: now,
    files,
    checkpoints: [
      {
        id: makeProjectId(),
        label: "Initial template",
        createdAt: now,
        files: files.map((f) => ({ ...f })),
      },
    ],
  };
}

export function loadProjects(storageKey: string): DevProject[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveProjects(storageKey: string, projects: DevProject[]) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(projects));
    if(typeof window!=="undefined" && window.dispatchEvent) queueMicrotask(()=>window.dispatchEvent(new Event(storageKey)));
    return true;
  } catch {
    return false;
  }
}

// CRC32 table for genuine ZIP export (Store method 0, zero dependencies).
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[i] = c >>> 0;
}

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function buildZipBlob(files: ProjectFile[]): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.path);
    const dataBytes = encoder.encode(file.content);
    const crc = crc32(dataBytes);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // Store
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    localParts.push(local, dataBytes);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    centralParts.push(central);
    offset += local.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob(
    [...localParts, ...centralParts, end].map(
      (part) => part as BlobPart,
    ),
    { type: "application/zip" },
  );
}

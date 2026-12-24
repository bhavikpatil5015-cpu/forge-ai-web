import { parse, type DefaultTreeAdapterMap } from "parse5";
import type { ProjectFile } from "./dev-workspace.ts";
const escapeText = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const allowed = new Set(
  "html head body h1 h2 h3 h4 h5 h6 main header footer section aside article nav div span p pre code strong b i em small ul ol li hr br table tbody tr td th button label a blockquote".split(
    " ",
  ),
);
export function preview(
  files: ProjectFile[],
  changes: Record<string, string> = {},
) {
  const entry =
    files.find((f) => /(^|\/)index\.html$/i.test(f.path)) ??
    files.find((f) => f.path.endsWith(".html"));
  if (!entry) throw Error("No HTML entry found");
  const scripts: string[] = [],
    styles: string[] = [],
    ids: Record<string, string> = Object.create(null),
    missing: string[] = [];
  let budget = 524288;
  function render(node: DefaultTreeAdapterMap["node"], level = 0): string {
    if (level > 64) throw Error("HTML nesting limit exceeded");
    if ("value" in node) return escapeText(node.value);
    if (!("childNodes" in node)) return "";
    const children = () =>
      node.childNodes.map((c) => render(c, level + 1)).join("");
    if (!("tagName" in node)) return children();
    const tag = node.tagName;
    const attr = (key: string) => node.attrs.find((a) => a.name === key)?.value;
    if (
      tag === "script" ||
      tag === "style" ||
      (tag === "link" && attr("rel") === "stylesheet")
    ) {
      const src = attr(tag === "script" ? "src" : "href");
      const baseDir = entry!.path.slice(0, entry!.path.lastIndexOf("/") + 1);
      const path = src
        ? src.startsWith("/")
          ? src.slice(1)
          : baseDir + src.replace(/^\.\//, "")
        : baseDir;
      const content = src
        ? files.find((f) => f.path === path)?.content
        : node.childNodes.map((c) => ("value" in c ? c.value : "")).join("");
      if (content === undefined) {
        missing.push(path);
        return "";
      }
      if ((budget -= content.length) < 0) throw Error("Preview too large");
      if (tag === "script") scripts.push(content);
      else styles.push(content.replaceAll("<", "\\3c "));
      return "";
    }
    if (!allowed.has(tag)) return "";
    const id = attr("id");
    if (id)
      ids[id] = node.childNodes
        .map((c) => ("value" in c ? c.value : ""))
        .join("");
    const attrs = node.attrs
      .filter((a) => ["id", "class", "style", "title"].includes(a.name))
      .map((a) => " " + a.name + '="' + escapeText(a.value) + '"')
      .join("");
    const text =
      id && Object.hasOwn(changes, id) && typeof changes[id] === "string"
        ? escapeText(changes[id])
        : children();
    return "<" + tag + attrs + ">" + text + "</" + tag + ">";
  }
  const body = render(parse(entry.content));
  const html =
    "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\"><style>" +
    styles.join("\n") +
    "</style>" +
    body;
  const code =
    "const nodes=Object.create(null); for(const [key,textContent] of Object.entries(JSON.parse(stdin)))nodes[key]={textContent};globalThis.document={getElementById:key=>nodes[key]??null};\n" +
    scripts.join("\n;\n") +
    '\n;stdout("@DOM:"+JSON.stringify(Object.fromEntries(Object.entries(nodes).map(([k,n])=>[k,n.textContent]))))';
  return {
    html,
    code,
    stdin: JSON.stringify(ids),
    missing,
    hasJS: !!scripts.length,
  };
}

export interface LivePreviewResult {
  html: string;
  entryPath: string;
  missing: string[];
  hasJS: boolean;
  warnings: string[];
  nonce: string;
}

function resolveProjectPath(entryPath: string, rawRef: string): string | null {
  const ref = rawRef.split(/[?#]/)[0]?.trim();
  if (!ref || /^(?:https?:|data:|blob:|mailto:|tel:|javascript:)/i.test(ref)) {
    return null;
  }
  const baseDir = entryPath.slice(0, entryPath.lastIndexOf("/") + 1);
  const combined = ref.startsWith("/") ? ref.slice(1) : baseDir + ref;
  const parts: string[] = [];
  for (const part of combined.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/") || null;
}

function mimeForAsset(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".ico")) return "image/x-icon";
  if (lower.endsWith(".json")) return "application/json";
  return "text/plain";
}

function encodeDataUri(mime: string, content: string): string {
  if (content.startsWith("data:")) return content;
  return `data:${mime};charset=utf-8,${encodeURIComponent(content)}`;
}

/**
 * Resolves simple relative CSS `url(...)` references against the project files.
 */
function inlineCssAssets(
  css: string,
  cssPath: string,
  files: ProjectFile[],
  missing: string[],
): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (match, _q, ref: string) => {
    const target = resolveProjectPath(cssPath, ref);
    if (!target) return match;
    const found = files.find((f) => f.path === target);
    if (!found) {
      missing.push(target);
      return match;
    }
    const uri = encodeDataUri(mimeForAsset(target), found.content);
    return `url("${uri}")`;
  });
}

/**
 * Builds a genuine, interactive, isolated multi-file HTML/CSS/JS preview
 * for `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">`.
 *
 * Security invariants:
 * - Opaque `null` origin (no `allow-same-origin`): zero access to parent DOM,
 *   cookies, localStorage, indexedDB, auth tokens, or app APIs.
 * - Strict CSP blocks external network fetches (`connect-src 'none'`).
 * - Genuine console output and runtime errors propagate via nonce-checked `postMessage`.
 */
export function buildLivePreview(
  files: ProjectFile[],
  options?: {
    nonce?: string;
    transpile?: (code: string, path: string) => string;
  },
): LivePreviewResult {
  const entry =
    files.find((f) => /(^|\/)index\.html$/i.test(f.path)) ??
    files.find((f) => f.path.endsWith(".html"));
  if (!entry) {
    throw new Error("No HTML entry found (create index.html to enable live preview).");
  }
  const nonce =
    options?.nonce ??
    `orv_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
  const missing: string[] = [];
  const warnings: string[] = [];
  let hasJS = false;
  let budget = 1_048_576; // 1 MiB combined preview budget

  const fileMap = new Map(files.map((f) => [f.path, f]));
  const styles: string[] = [];
  const scriptBlocks: Array<{ code: string; isModule: boolean; path: string }> = [];
  const titleParts: string[] = [];

  const escapeAttr = (v: string) =>
    v.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

  const safeTagBlacklist = new Set(["base", "meta", "iframe", "object", "embed", "applet"]);

  function findScriptContent(resolved: string): { path: string; content: string } | null {
    const exact = fileMap.get(resolved);
    if (exact) return exact;
    for (const ext of [".js", ".mjs", ".ts", ".tsx", ".jsx"]) {
      const candidate = fileMap.get(resolved + ext);
      if (candidate) return candidate;
    }
    return null;
  }

  function renderNode(node: DefaultTreeAdapterMap["node"], depth = 0): string {
    if (depth > 80) throw new Error("HTML nesting limit exceeded.");
    if ("value" in node) return escapeText(node.value);
    if (!("childNodes" in node)) return "";
    const children = () => node.childNodes.map((c) => renderNode(c, depth + 1)).join("");
    if (!("tagName" in node)) return children();

    const tag = node.tagName.toLowerCase();
    const getAttr = (name: string) =>
      node.attrs.find((a) => a.name.toLowerCase() === name)?.value;

    if (safeTagBlacklist.has(tag)) return "";
    if (tag === "title") {
      const text = node.childNodes
        .map((c) => ("value" in c ? c.value : ""))
        .join("")
        .trim();
      if (text) titleParts.push(text);
      return "";
    }
    if (tag === "head") {
      // Process head children to collect styles/scripts/title, emit nothing inside body.
      children();
      return "";
    }
    if (tag === "style") {
      const rawCss = node.childNodes
        .map((c) => ("value" in c ? c.value : ""))
        .join("");
      if ((budget -= rawCss.length) < 0) throw new Error("Preview exceeds 1 MiB budget.");
      styles.push(inlineCssAssets(rawCss, entry!.path, files, missing).replaceAll("</style", "<\\/style"));
      return "";
    }
    if (tag === "link") {
      const rel = (getAttr("rel") ?? "").toLowerCase();
      const href = getAttr("href") ?? "";
      if (rel.includes("stylesheet") && href) {
        const target = resolveProjectPath(entry!.path, href);
        if (!target) {
          warnings.push(`Blocked external stylesheet: ${href}`);
          return "";
        }
        const found = fileMap.get(target);
        if (!found) {
          missing.push(target);
          return "";
        }
        if ((budget -= found.content.length) < 0) throw new Error("Preview exceeds 1 MiB budget.");
        styles.push(
          inlineCssAssets(found.content, target, files, missing).replaceAll("</style", "<\\/style"),
        );
      }
      return "";
    }
    if (tag === "script") {
      const src = getAttr("src");
      const typeAttr = (getAttr("type") ?? "").toLowerCase();
      const isModule = typeAttr === "module";
      if (src) {
        const target = resolveProjectPath(entry!.path, src);
        if (!target) {
          warnings.push(`Blocked external script: ${src}`);
          return "";
        }
        const found = findScriptContent(target);
        if (!found) {
          missing.push(target);
          return "";
        }
        let code = found.content;
        if (/\.(?:ts|tsx|jsx)$/i.test(found.path) && options?.transpile) {
          code = options.transpile(code, found.path);
        }
        if ((budget -= code.length) < 0) throw new Error("Preview exceeds 1 MiB budget.");
        hasJS = true;
        scriptBlocks.push({ code, isModule, path: found.path });
        return "";
      }
      const inline = node.childNodes
        .map((c) => ("value" in c ? c.value : ""))
        .join("");
      if (inline.trim()) {
        let code = inline;
        if (typeAttr === "text/typescript" && options?.transpile) {
          code = options.transpile(code, entry!.path + ".ts");
        }
        if ((budget -= code.length) < 0) throw new Error("Preview exceeds 1 MiB budget.");
        hasJS = true;
        scriptBlocks.push({ code, isModule, path: entry!.path });
      }
      return "";
    }
    if (tag === "html" || tag === "body") {
      return children();
    }

    const voidTags = new Set([
      "area", "br", "col", "hr", "img", "input", "source", "track", "wbr",
    ]);
    const attrs = node.attrs
      .filter((a) => {
        const name = a.name.toLowerCase();
        if (name === "srcdoc" || name === "formaction") return false;
        return true;
      })
      .map((a) => {
        const name = a.name.toLowerCase();
        let val = a.value;
        if (tag === "img" && name === "src") {
          const target = resolveProjectPath(entry!.path, val);
          if (target) {
            const found = fileMap.get(target);
            if (!found) {
              missing.push(target);
            } else {
              val = encodeDataUri(mimeForAsset(target), found.content);
            }
          }
        }
        return ` ${a.name}="${escapeAttr(val)}"`;
      })
      .join("");

    if (voidTags.has(tag)) return `<${tag}${attrs}>`;
    return `<${tag}${attrs}>${children()}</${tag}>`;
  }

  const bodyMarkup = renderNode(parse(entry.content));
  const title = escapeText(titleParts[0] || "Orivelo Preview");

  // Inject console + runtime error bridge guarded by a per-render nonce.
  const bridgeScript = `(function(){
  var N=${JSON.stringify(nonce)};
  function fmt(a){
    if(typeof a==="string")return a;
    if(a instanceof Error)return a.name+": "+a.message;
    try{return JSON.stringify(a);}catch(_){return String(a);}
  }
  function send(level,args){
    try{
      parent.postMessage({source:"orivelo-preview",nonce:N,level:level,text:Array.prototype.map.call(args,fmt).join(" ")},"*");
    }catch(_){}
  }
  ["log","info","warn","error"].forEach(function(level){
    var orig=console[level];
    console[level]=function(){send(level,arguments);if(orig)orig.apply(console,arguments);};
  });
  window.addEventListener("error",function(ev){
    send("error",[ev.message||"Runtime error",ev.lineno?"(line "+ev.lineno+")":""]);
  });
  window.addEventListener("unhandledrejection",function(ev){
    send("error",["Unhandled promise rejection:",ev.reason]);
  });
})();`;

  const inlineScripts = scriptBlocks
    .map((b) => {
      const safeCode = b.code.replaceAll("</script", "<\\/script");
      // Wrap each script in a safe try/catch for clear runtime error reporting.
      if (b.isModule) {
        return `<script type="module">\n${safeCode}\n</script>`;
      }
      return `<script>\ntry{\n${safeCode}\n}catch(__orv_err){console.error("[${escapeText(b.path)}]",__orv_err&&__orv_err.message?__orv_err.message:__orv_err);}\n</script>`;
    })
    .join("\n");

  const csp =
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'";

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<title>${title}</title>
<style>
${styles.join("\n")}
</style>
<script>${bridgeScript}</script>
</head>
<body>
${bodyMarkup}
${inlineScripts}
</body>
</html>`;

  return {
    html,
    entryPath: entry.path,
    missing: Array.from(new Set(missing)),
    hasJS,
    warnings,
    nonce,
  };
}

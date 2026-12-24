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

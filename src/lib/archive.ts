import {
  crc32,
  normalizePath,
  MAX_PROJECT_FILES,
  MAX_FILE_BYTES,
  type ProjectFile,
} from "./dev-workspace.ts";

function requireZip(ok: unknown): asserts ok {
  if (!ok)
    throw Error(
      "Unsafe, unsupported or corrupt ZIP. Use UTF-8 text sources only.",
    );
}
export function validTree(paths: string[]) {
  const names = new Set(paths.map((p) => p.toLowerCase()));
  return (
    names.size === paths.length &&
    paths.every(
      (p) =>
        normalizePath(p) === p &&
        !p
          .split("/")
          .some(
            (_, i, a) => i && names.has(a.slice(0, i).join("/").toLowerCase()),
          ),
    )
  );
}
export async function unpack(file: Blob) {
  requireZip(file.size <= 2097152 && file.size >= 22);
  const bytes = new Uint8Array(await file.arrayBuffer()),
    view = new DataView(bytes.buffer);
  const u = (i: number) => view.getUint16(i, true),
    n = (i: number) => view.getUint32(i, true);
  const end = bytes.length - 22;
  requireZip(
    n(end) === 0x06054b50 &&
      !n(end + 4) &&
      !u(end + 20) &&
      u(end + 8) === u(end + 10) &&
      u(end + 10) <= MAX_PROJECT_FILES,
  );
  const start = n(end + 16);
  requireZip(start + n(end + 12) === end);
  let i = start,
    total = 0;
  const decode = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const files: ProjectFile[] = [];
  for (let j = 0; j < u(end + 10); j++) {
    const method = u(i + 10),
      size = n(i + 24),
      packed = n(i + 20),
      local = n(i + 42),
      mode = u(i + 40),
      flags = u(i + 8);
    const name = decode.decode(bytes.subarray(i + 46, i + 46 + u(i + 28)));
    const offset = local + 30 + u(local + 26) + u(local + 28);
    requireZip(
      n(i) === 0x02014b50 &&
        n(local) === 0x04034b50 &&
        !(flags & ~0x80e) &&
        [0, 8].includes(method) &&
        u(local + 8) === method &&
        u(local + 6) === flags &&
        offset + packed <= start &&
        decode.decode(
          bytes.subarray(local + 30, local + 30 + u(local + 26)),
        ) === name,
    );
    const dir = name.endsWith("/"),
      path = dir ? name.slice(0, -1) : name;
    requireZip(
      normalizePath(path) === path &&
        !(mode & 0xf000 && (mode & 0xf000) !== (dir ? 0x4000 : 0x8000)) &&
        !/(^|\/)(\.git|\.env(?:\..*)?|node_modules|\.ssh)(\/|$)/i.test(path),
    );
    const checksum = n(i + 16);
    i += 46 + u(i + 28) + u(i + 30) + u(i + 32);
    if (dir) {
      requireZip(!size);
      continue;
    }
    requireZip(
      !(mode & 0o111) &&
        /\.(?:[cm]?[jt]sx?|py|html?|css|scss|vue|svelte|json|md|txt|toml|ya?ml|sql|rs|go|java|c|cpp|h|xml|lock|gitignore)$/i.test(
          path,
        ) &&
        size <= MAX_FILE_BYTES &&
        (total += size) <= 1572864 &&
        size <= packed * 150,
    );
    const data = bytes.subarray(offset, offset + packed);
    let output: Uint8Array = data;
    if (method === 8) {
      const reader = new Blob([data])
        .stream()
        .pipeThrough(new DecompressionStream("deflate-raw"))
        .getReader();
      output = new Uint8Array(size);
      let used = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          requireZip(used + value.length <= size);
          output.set(value, used);
          used += value.length;
        }
        requireZip(used === size);
      } finally {
        await reader.cancel();
      }
    }
    requireZip(
      output.length === size &&
        crc32(output) === checksum &&
        !output.includes(0),
    );
    files.push({ path, content: decode.decode(output), updatedAt: Date.now() });
  }
  requireZip(i === end && files.length && validTree(files.map((f) => f.path)));
  return files;
}

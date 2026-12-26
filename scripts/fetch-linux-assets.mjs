#!/usr/bin/env node
/**
 * Orivelo Linux Engine — Opt-in Static Asset Downloader & Integrity Generator
 *
 * Downloads official open-source v86 (BSD-2-Clause) + SeaBIOS/VGABIOS +
 * minimal Buildroot Linux kernel/initramfs into `public/linux/` for
 * Cloudflare Workers Static Assets hosting (zero paid infrastructure).
 *
 * Usage:
 *   node scripts/fetch-linux-assets.mjs
 *
 * Guarantees:
 * - Never runs automatically during `pnpm install` or `pnpm build`.
 * - Enforces Cloudflare's 25 MiB per-file static asset limit.
 * - Computes SHA-256 digests and writes `public/linux/manifest.json`.
 */

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const CLOUDFLARE_MAX_BYTES = 25 * 1024 * 1024;
const OUT_DIR = path.resolve(process.cwd(), "public/linux");

const ASSETS = [
  {
    id: "loader",
    file: "libv86.js",
    url: "https://copy.sh/v86/build/libv86.js",
    license: "BSD-2-Clause",
    required: true,
  },
  {
    id: "wasm",
    file: "v86.wasm",
    url: "https://copy.sh/v86/build/v86.wasm",
    license: "BSD-2-Clause",
    required: true,
  },
  {
    id: "bios",
    file: "seabios.bin",
    url: "https://copy.sh/v86/bios/seabios.bin",
    license: "LGPL-3.0",
    required: true,
  },
  {
    id: "vgabios",
    file: "vgabios.bin",
    url: "https://copy.sh/v86/bios/vgabios.bin",
    license: "LGPL-2.1",
    required: true,
  },
  {
    id: "kernel",
    file: "buildroot-bzimage.bin",
    url: "https://i.copy.sh/buildroot-bzimage.bin",
    license: "GPL-2.0",
    required: true,
  },
];

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const manifestAssets = [];
  let totalBytes = 0;

  for (const spec of ASSETS) {
    process.stdout.write(`Downloading ${spec.file} ... `);
    const res = await fetch(spec.url);
    if (!res.ok) {
      throw new Error(`Failed to download ${spec.url}: HTTP ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0) {
      throw new Error(`Downloaded empty file for ${spec.file}`);
    }
    if (buf.byteLength > CLOUDFLARE_MAX_BYTES) {
      throw new Error(
        `${spec.file} (${buf.byteLength} bytes) exceeds Cloudflare 25 MiB limit.`,
      );
    }
    const sha256 = createHash("sha256").update(buf).digest("hex");
    writeFileSync(path.join(OUT_DIR, spec.file), buf);
    totalBytes += buf.byteLength;
    console.log(
      `${(buf.byteLength / 1024).toFixed(1)} KiB (sha256:${sha256.slice(0, 12)}…)`,
    );

    manifestAssets.push({
      id: spec.id,
      file: spec.file,
      url: `/linux/${spec.file}`,
      expectedBytes: buf.byteLength,
      sha256,
      license: spec.license,
      required: spec.required,
    });
  }

  const manifest = {
    version: "1.0.0",
    engine: "v86",
    distribution: "Buildroot Linux (BusyBox ash)",
    totalExpectedBytes: totalBytes,
    assets: manifestAssets,
  };

  writeFileSync(
    path.join(OUT_DIR, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  console.log(
    `\nDone! Installed ${manifestAssets.length} assets (${(totalBytes / (1024 * 1024)).toFixed(2)} MiB total) to public/linux/.`,
  );
}

main().catch((err) => {
  console.error("\nError:", err instanceof Error ? err.message : err);
  process.exit(1);
});

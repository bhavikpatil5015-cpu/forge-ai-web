/** Only immutable Alpine APK artifacts may use ranged downloads. Each relay
 * request retains its original byte limit; the assembled artifact is bounded. */
export const APK_CHUNK_BYTES = 8 * 1024 * 1024;
export const APK_ARTIFACT_BYTES = 64 * 1024 * 1024;

export function isRangedApk(url: URL): boolean {
  return url.hostname === "dl-cdn.alpinelinux.org" && !url.search && !url.hash &&
    /^\/alpine\/v3\.25\/(main|community)\/x86\/[a-zA-Z0-9][a-zA-Z0-9._+~-]{0,199}\.apk$/.test(url.pathname);
}
export function parseApkOffset(raw: string): number | null {
  if (!/^(0|[1-9][0-9]{0,8})$/.test(raw)) return null;
  const offset = Number(raw);
  return offset < APK_ARTIFACT_BYTES && offset % APK_CHUNK_BYTES === 0 ? offset : null;
}
export function parseApkRange(raw: string | null, offset: number) {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(raw ?? "");
  if (!match) return null;
  const [start, end, total] = match.slice(1).map(Number);
  if (![start, end, total].every(Number.isSafeInteger) || start !== offset ||
      total <= start || total > APK_ARTIFACT_BYTES ||
      end !== Math.min(total - 1, start + APK_CHUNK_BYTES - 1)) return null;
  return { total, length: end - start + 1 };
}

import { BUILD_META } from "./build-meta.generated.ts";

export function versionPayload(expectedRaw?: string | null) {
  const expected = expectedRaw?.trim() || null;
  const currentCommit: string = BUILD_META.commit;
  const mismatch =
    expected !== null &&
    currentCommit !== "unknown" &&
    !currentCommit.startsWith(expected) &&
    expected !== BUILD_META.shortCommit;
  return {
    ...BUILD_META,
    expectedCommit: expected,
    mismatch,
  };
}

export const VERSION_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
} as const;

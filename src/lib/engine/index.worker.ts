import { get, set } from "idb-keyval";
import { index, query, type Index } from "./graph";
self.onmessage = async ({ data: { key, files, tool, q, budget } }) => {
  try {
    const old =
      tool === "refresh_index"
        ? []
        : await get<Index>(key).catch(() => undefined);
    const rows = await index(files, old, (done, total) =>
      self.postMessage({ progress: done + "/" + total }),
    );
    let cached = true;
    if (!old || old.length !== rows.length || rows.some((r, i) => r !== old[i]))
      await set(key, rows).catch(() => {
        cached = false;
      });
    self.postMessage({
      result:
        tool === "index_project" || tool === "refresh_index"
          ? { indexed: rows.length, cached }
          : query(rows, files, tool, q, budget),
    });
  } catch {
    self.postMessage({ error: "CodeGraph failed. Retry refresh_index." });
  }
};

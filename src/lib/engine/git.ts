import FS from "@isomorphic-git/lightning-fs";
import * as git from "isomorphic-git";
import { eligible } from "./graph.ts";
import { computeDiff, type DevProject } from "../dev-workspace.ts";

const stores = new Map<string, FS>();
// Build Git objects directly. Never check out repository-controlled paths on the host.
export async function localGit(
  user: string,
  p: DevProject,
  op: string,
  value: string,
) {
  const key = JSON.stringify(["orivelo-git", user, p.id]);
  return navigator.locks.request(key, async () => {
    const fs = stores.get(key) ?? new FS(key);
    if (stores.size > 8) stores.clear();
    stores.set(key, fs);
    const repo = { dir: "/", fs };
    if (op === "git_init") {
      await git.init({ ...repo, defaultBranch: "main" });
      return git.currentBranch(repo);
    }
    const branch = await git.currentBranch(repo);
    if (!branch) throw Error("Initialize a local repository first");
    if (op === "git_branches")
      return { branch, branches: await git.listBranches(repo) };
    if (op === "git_branch") {
      if (!/^[a-zA-Z][\w-]{0,60}$/.test(value)) throw Error("Invalid branch");
      await git.branch({ ...repo, ref: value });
      return git.listBranches(repo);
    }
    const head = await git.resolveRef({ ...repo, ref: "HEAD" }).catch((e) => {
      if (e.code === "NotFoundError") return;
      throw e;
    });
    if (op === "git_log") return head ? git.log({ ...repo, depth: 30 }) : [];
    if (op === "git_restore") {
      if (!/^[a-f0-9]{40}$/.test(value)) throw Error("Commit id required");
      await git.readCommit({ ...repo, oid: value });
      const paths = await git.listFiles({ ...repo, ref: value });
      return Promise.all(
        paths.map(async (path) => ({
          path,
          updatedAt: Date.now(),
          content: new TextDecoder().decode(
            (await git.readBlob({ ...repo, oid: value, filepath: path })).blob,
          ),
        })),
      );
    }
    const files = p.files.filter(eligible);
    if (files.length !== p.files.length)
      throw Error("Remove excluded or sensitive files before using local Git");
    const paths = head ? await git.listFiles({ ...repo, ref: head }) : [];
    const changes = [];
    for (const path of new Set([...paths, ...files.map((f) => f.path)])) {
      const before =
        head && paths.includes(path)
          ? new TextDecoder().decode(
              (await git.readBlob({ ...repo, oid: head, filepath: path })).blob,
            )
          : undefined;
      const after = files.find((f) => f.path === path)?.content;
      if (before !== after)
        changes.push({
          path,
          status:
            before === undefined
              ? "added"
              : after === undefined
                ? "deleted"
                : "modified",
          diff:
            op === "git_diff"
              ? computeDiff(before ?? "", after ?? "")
              : undefined,
        });
    }
    if (op !== "git_commit") return changes;
    if (!value.trim() || !changes.length)
      throw Error("A message and changes are required");
    async function tree(prefix: string): Promise<string> {
      const entries = [];
      const names = new Set(
        files
          .filter((f) => f.path.startsWith(prefix))
          .map((f) => f.path.slice(prefix.length).split("/")[0]),
      );
      for (const path of names) {
        const file = files.find((f) => f.path === prefix + path);
        entries.push(
          file
            ? {
                path,
                type: "blob" as const,
                mode: "100644",
                oid: await git.writeBlob({
                  ...repo,
                  blob: new TextEncoder().encode(file.content),
                }),
              }
            : {
                path,
                type: "tree" as const,
                mode: "040000",
                oid: await tree(prefix + path + "/"),
              },
        );
      }
      return git.writeTree({ ...repo, tree: entries });
    }
    return git.commit({
      ...repo,
      tree: await tree(""),
      message: value,
      author: { name: "Orivelo Local", email: "local@localhost" },
    });
  });
}

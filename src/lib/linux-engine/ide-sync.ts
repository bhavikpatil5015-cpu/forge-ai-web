/** Three-way pull: retain unsynced IDE edits, never silently overwrite conflicts.
 * The caller commits only after checking the current IDE project revision. */
export function mergeLinuxFiles<T extends { path: string; content: string; updatedAt: number }>(
  baseline: ReadonlyArray<T>, ide: ReadonlyArray<T>, guest: ReadonlyArray<T>,
): { files: T[]; conflicts: string[] } {
  const old = new Map(baseline.map(file => [file.path, file]));
  const local = new Map(ide.map(file => [file.path, file]));
  const remote = new Map(guest.map(file => [file.path, file]));
  const paths = new Set([...old.keys(), ...local.keys(), ...remote.keys()]);
  const files: T[] = [], conflicts: string[] = [];
  for (const path of paths) {
    const base = old.get(path), editor = local.get(path), linux = remote.get(path);
    if (editor?.content !== base?.content && linux?.content !== base?.content && editor?.content !== linux?.content) {
      conflicts.push(path);
    }
    const selected = linux?.content === base?.content ? editor : linux;
    if (selected) files.push(selected);
  }
  return { files, conflicts };
}

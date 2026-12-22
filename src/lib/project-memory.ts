// Deliberately closed vocabulary. Never persist prompts, source, credentials or output.
export const choices = {
  Preference: [
    "Prefer concise steps",
    "Prefer Hindi explanations",
    "Prefer English explanations",
  ],
  Requirement: [
    "Support offline use",
    "Require keyboard access",
    "Preserve the public API",
  ],
  Architecture: ["Use server rendering", "Keep data local", "Use a REST API"],
  Progress: ["Design reviewed", "Tests pending", "Migration pending"],
  Resolution: [
    "Resolved import mismatch",
    "Resolved hydration error",
    "Resolved schema mismatch",
  ],
  Summary: [
    "Discussed login flow",
    "Discussed database design",
    "Discussed mobile layout",
  ],
};
export function projectMemory() {
  const scopes = new Map<string, string[]>();
  const key = (user: string, project: string) => {
    if (!user || !project) throw Error("Missing memory scope");
    return JSON.stringify([user, project]);
  };
  return {
    save(user: string, project: string, note: string) {
      if (!Object.values(choices).flat().includes(note))
        throw Error("Unsupported note");
      const id = key(user, project);
      scopes.set(
        id,
        [...new Set([note, ...(scopes.get(id) ?? [])])].slice(0, 12),
      );
      if (scopes.size > 20) scopes.delete(scopes.keys().next().value!);
    },
    read(user: string, project: string, query = "") {
      const words = query.toLowerCase().match(/[a-z]{3,}/g) ?? [];
      const score = (s: string) =>
        words.filter((w) => s.toLowerCase().includes(w)).length;
      return [...(scopes.get(key(user, project)) ?? [])].sort(
        (a, b) => score(b) - score(a),
      );
    },
    clear(user: string, project: string) {
      scopes.delete(key(user, project));
    },
  };
}

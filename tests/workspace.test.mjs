import test from "node:test";
import assert from "node:assert/strict";
import { WorkspaceStore, decode } from "../src/lib/storage.ts";
import {
  initialState,
  addPrompt,
  deliver,
  selection,
  draftKey,
  promptFor,
  Pending,
  copyResponse,
} from "../src/lib/workspace.ts";
function tabs(raw = null) {
  let tail = Promise.resolve();
  const lock = (_, work) => (tail = tail.then(work));
  const storage = {
    getItem: () => raw,
    setItem: (_, value) => {
      raw = value;
    },
  };
  const a = new WorkspaceStore(storage, lock),
    b = new WorkspaceStore(storage, lock);
  a.refresh();
  b.refresh();
  return { a, b, storage };
}
const prompt = (id) => ({ id, role: "user", content: id, createdAt: 1 });
const reply = (id) => ({
  id: "reply-" + id,
  role: "assistant",
  content: "answer " + id,
  createdAt: 2,
  replyTo: id,
});
const create =
  (id, mode = "assistant") =>
  (s) =>
    addPrompt(s, id, mode, prompt(id), true);
const seed = create("agent", "agent")(create("assistant")(initialState));
test("stale tabs editing tasks, chat and theme converge without losing edits", async () => {
  const { a, b } = tabs();
  await Promise.all([
    a.update(create("first")),
    b.update((s) => ({ ...s, tasks: s.tasks.slice(1) })),
    a.update((s) => ({ ...s, theme: "dark" })),
  ]);
  a.refresh();
  b.refresh();
  assert.deepEqual(a.read(), b.read());
  assert.equal(a.read().state.tasks.length, 6);
  assert.equal(a.read().state.conversations[0].id, "first");
  assert.equal(a.read().state.theme, "dark");
});
test("concurrent sends survive and replies stay next to their prompts", async () => {
  const { a, b } = tabs(JSON.stringify(seed));
  const send = (id) => (s) => addPrompt(s, "agent", "agent", prompt(id), false);
  await Promise.all([a.update(send("a")), b.update(send("b"))]);
  await b.update((s) => deliver(s, "agent", reply("b")));
  await a.update((s) => deliver(s, "agent", reply("a")));
  assert.deepEqual(
    a.read().state.conversations[0].messages.map((m) => m.id),
    ["agent", "a", "reply-a", "b", "reply-b"],
  );
});
test("migration preserves existing tasks, modes, messages and settings", async () => {
  const { a, storage } = tabs(JSON.stringify(seed));
  await a.update((s) => s);
  assert.deepEqual(decode(storage.getItem()), {
    version: 2,
    revision: 1,
    state: seed,
  });
});
for (const raw of [
  "{",
  JSON.stringify({ ...seed, conversations: [null] }),
  JSON.stringify({ ...seed, tasks: [{}] }),
  JSON.stringify({ version: 3, state: seed }),
  JSON.stringify({
    ...seed,
    conversations: [{ ...seed.conversations[0], messages: [null] }],
  }),
]) {
  test("corrupt or unknown data is protected " + raw.slice(-25), async () => {
    const { a, storage } = tabs(raw);
    await a.update(create("temporary"));
    assert.ok(a.read().warning);
    assert.equal(storage.getItem(), raw);
  });
}
test("quota failure keeps unsaved state and original disk copy", async () => {
  const raw = JSON.stringify(seed);
  const { a, storage } = tabs(raw);
  storage.setItem = () => {
    throw new DOMException("full", "QuotaExceededError");
  };
  await a.update(create("unsaved"));
  a.refresh();
  assert.match(a.read().warning, /full/);
  assert.equal(a.read().state.conversations.length, 3);
  assert.equal(storage.getItem(), raw);
});
test("access and serialization errors do not break the session", async () => {
  const { a, b, storage } = tabs();
  await a.update((s) => ({ ...s, unexpected: 1n }));
  assert.ok(a.read().warning);
  assert.equal(storage.getItem(), null);
  storage.getItem = () => {
    throw Error("denied");
  };
  b.refresh();
  assert.ok(b.read().warning);
});
test("restore the selected agent even with stale assistant fallback", () => {
  assert.equal(selection(seed, "agent", "assistant").mode, "agent");
  assert.equal(selection(seed, "gone", "assistant").id, null);
});
test("drafts and attachments use distinct conversation and empty-mode keys", () => {
  const keys = ["a", "b", null, null].map((id, i) =>
    draftKey(id, i === 3 ? "agent" : "assistant"),
  );
  const drafts = new Map(
    keys.map((k, i) => [k, { text: String(i), files: [i] }]),
  );
  assert.equal(drafts.size, 4);
  assert.deepEqual(drafts.get("a"), { text: "0", files: [0] });
});
test("late response updates only its origin and cannot revive deleted chats", () => {
  const next = deliver(seed, "assistant", reply("assistant"));
  assert.equal(next.conversations[0].messages.length, 1);
  assert.equal(next.conversations[1].messages.length, 2);
  assert.deepEqual(
    deliver(initialState, "assistant", reply("assistant")),
    initialState,
  );
});
test("regenerating an earlier legacy reply replaces only that response", () => {
  const original = reply("agent");
  delete original.replyTo;
  const messages = [prompt("agent"), original, prompt("later"), reply("later")];
  const state = {
    ...seed,
    conversations: [{ ...seed.conversations[0], messages }],
  };
  assert.equal(promptFor(messages, original).id, "agent");
  const replacement = { ...reply("agent"), id: "new" };
  const next = deliver(state, "agent", replacement, original);
  assert.deepEqual(next.conversations[0].messages, [
    messages[0],
    replacement,
    ...messages.slice(2),
  ]);
  assert.deepEqual(deliver(next, "agent", reply("agent"), original), next);
});
test("generation is independent, duplicate-safe and cancellable", () => {
  const pending = new Pending(),
    a = pending.begin("a"),
    b = pending.begin("b");
  assert.equal(pending.begin("a"), undefined);
  pending.cancelMissing(new Set(["b"]));
  assert.ok(a.aborted);
  assert.ok(!b.aborted);
  pending.finish("b", b);
  assert.ok(pending.begin("b"));
});
test("clipboard rejection never reports success", async (t) => {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async () => {
        throw Error("denied");
      },
    },
  });
  t.after(() => {
    delete navigator.clipboard;
  });
  assert.match(await copyResponse("hi"), /failed/);
});
test("recovery exposes intact records without replacing damaged storage", () => {
  const raw = JSON.stringify({
    ...seed,
    conversations: [null, ...seed.conversations],
  });
  const { a, storage } = tabs(raw);
  assert.deepEqual(a.read().state, seed);
  assert.ok(a.read().warning);
  assert.equal(storage.getItem(), raw);
});
test("a stale profile edit cannot overwrite a newer name", async () => {
  const { a, b } = tabs();
  const previous = b.read().state.name;
  await a.update((s) => ({ ...s, name: "Newer" }));
  await b.update((s) => (s.name === previous ? { ...s, name: "Stale" } : s));
  assert.equal(b.read().state.name, "Newer");
  assert.match(b.read().warning, /Another tab/);
});

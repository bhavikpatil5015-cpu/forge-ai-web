import test from "node:test";
import assert from "node:assert/strict";
import { CloudStore } from "../src/lib/cloud.ts";
import { addPrompt, deliver, initialState } from "../src/lib/workspace.ts";

const prompt = (id) => ({ id, role: "user", content: id, createdAt: 1 });
const create = (id) => (state) =>
  addPrompt(state, id, "assistant", prompt(id), true);

test("startup outage reconnect retains queued chat and existing cloud history", async (t) => {
  let online = false;
  let remote = { revision: 3, state: create("existing")(initialState), imported: false };
  let writes = 0;
  t.mock.method(globalThis, "fetch", async (_, options) => {
    if (!online) throw new Error("offline");
    if (options.method === "GET") return Response.json(remote);
    const data = JSON.parse(options.body);
    assert.equal(data.revision, remote.revision);
    remote = { ...remote, state: data.state, revision: remote.revision + 1 };
    writes++;
    return Response.json({ revision: remote.revision });
  });
  const store = new CloudStore("owner");
  await store.refresh();
  await store.update(create("queued"));
  await store.update((state) => deliver(state, "queued", {
    id: "reply", role: "assistant", content: "answer", createdAt: 2, replyTo: "queued",
  }));
  assert.equal(store.read().syncState, "error");
  online = true;
  await store.refresh();
  assert.equal(store.read().syncState, "synced");
  assert.equal(writes, 1);
  assert.deepEqual(new Set(remote.state.conversations.map((c) => c.id)), new Set(["existing", "queued"]));
  assert.deepEqual(remote.state.conversations.find((c) => c.id === "queued").messages.map((m) => m.id), ["queued", "reply"]);
  await store.refresh();
  assert.equal(writes, 1);
});

test("failed reconnect write keeps queued edits until retry", async (t) => {
  let readAvailable = false, writeAvailable = false;
  let remote = { revision: 1, state: create("remote")(initialState), imported: false };
  t.mock.method(globalThis, "fetch", async (_, options) => {
    if (!readAvailable) throw new Error("offline");
    if (options.method === "GET") return Response.json(remote);
    if (!writeAvailable) return Response.json({ error: "offline" }, { status: 503 });
    const data = JSON.parse(options.body);
    remote = { ...remote, state: data.state, revision: remote.revision + 1 };
    return Response.json({ revision: remote.revision });
  });
  const store = new CloudStore("owner");
  await store.refresh();
  await store.update(create("queued"));
  readAvailable = true;
  await store.refresh();
  assert.equal(store.read().syncState, "error");
  assert.equal(store.read().saving, true);
  assert.equal(store.read().state.conversations.length, 2);
  writeAvailable = true;
  await store.flush();
  assert.equal(store.read().syncState, "synced");
  assert.equal(remote.state.conversations.length, 2);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { initialState, addPrompt } from "../src/lib/workspace.ts";
test("PostgreSQL migration, grants, owner isolation, CAS, import, quotas", async () => {
  const db = new PGlite();
  try {
    const a = crypto.randomUUID(),
      b = crypto.randomUUID();
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls; create schema auth; create schema storage;
create table auth.users(id uuid primary key);insert into auth.users values('${a}'),('${b}');
create function auth.uid() returns uuid language sql as $$select current_setting('test.uid')::uuid$$;
grant usage on schema auth to authenticated;
create table storage.buckets(id text,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
create table storage.objects(bucket_id text,name text);alter table storage.objects enable row level security;
grant usage on schema storage to authenticated;grant select on storage.objects to authenticated;
insert into storage.objects values('forge-private','${a}/file');`);
    for (const file of readdirSync("supabase/migrations").sort())
      await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
    const scalar = async (sql, ...params) =>
      Object.values((await db.query(sql, params)).rows[0])[0];
    const state = addPrompt(
      initialState,
      "chat",
      "agent",
      { id: "one", content: "private", createdAt: 1, role: "user" },
      true,
    );
    const save = (rev, imp) =>
      scalar(
        "select public.forge_save($1,$2,$3,$4)",
        a,
        rev,
        JSON.stringify(state),
        imp,
      );
    await db.exec("set role service_role");
    assert.equal(await save(0, true), 1);
    assert.equal(await save(0, false), -1);
    assert.equal(await save(1, true), -1);
    assert.deepEqual(
      (await scalar("select forge_read($1,-1)", a)).state.conversations,
      state.conversations.map((conversation) => ({
        ...conversation,
        pinned: false,
      })),
    );
    state.conversations[0] = {
      ...state.conversations[0],
      pinned: true,
      project: "Regression project",
    };
    assert.equal(await save(1, false), 2);
    assert.deepEqual(
      (await scalar("select forge_read($1,-1)", a)).state.conversations,
      state.conversations,
    );
    const id = crypto.randomUUID();
    const reserve = (key) =>
      scalar("select forge_reserve($1,$2,'agent')", a, key);
    assert.equal(await reserve(id), "ok");
    assert.equal(await reserve(id), "duplicate");
    assert.equal(await reserve(crypto.randomUUID()), "ok");
    assert.equal(await reserve(crypto.randomUUID()), "busy");
    await db.exec(
      "update agent_tasks set status='done';update usage_limits set daily=1",
    );
    assert.equal(await reserve(crypto.randomUUID()), "limited");
    await db.exec(`set role authenticated; set test.uid='${a}'`);
    assert.equal(await scalar("select count(*) from messages"), 1);
    assert.equal(await scalar("select count(*) from storage.objects"), 1);
    const push = (rev, patch, del = false) =>
      scalar(
        "select studio_push('p','demo',$1,$2,$3)",
        rev,
        JSON.stringify(patch),
        del,
      );
    const v = await push(0, { "a.js": "one", "b.js": "two" });
    await assert.rejects(push(0, {}), /Revision conflict/);
    await assert.rejects(push(v, { "../bad": "x" }), /Invalid path/);
    await assert.rejects(
      push(v, { "a.js": "x".repeat(262145) }),
      /Invalid file/,
    );
    await assert.rejects(push(v, { "A.js": "bad" }), /Duplicate path/);
    await assert.rejects(
      push(
        v,
        Object.fromEntries(
          Array.from({ length: 121 }, (_, i) => [i + ".js", ""]),
        ),
      ),
      /Project quota/,
    );
    const v2 = await push(v, { "a.js": "three" });
    const job = crypto.randomUUID(),
      child = crypto.randomUUID();
    const task = (id, action, parent = null) =>
      scalar(
        "select engine_task('p',$1,$2,$3,'{}',$4)",
        id,
        action,
        v2,
        parent,
      );
    assert.equal(await task(job, "request"), "waiting");
    assert.equal(await task(job, "approve"), "queued");
    assert.equal(await task(job, "enqueue"), "queued");
    assert.equal(await task(job, "pause"), "paused");
    assert.equal(await task(child, "enqueue", job), "queued");
    await assert.rejects(db.exec("select engine_tick()"), /permission denied/);
    await db.exec("set role service_role");
    assert.equal(await scalar("select engine_tick()"), null);
    await db.exec("set role authenticated");
    assert.equal(await task(job, "resume"), "queued");
    await db.exec("set role service_role");
    await db.exec("begin; select engine_tick(); rollback");
    assert.equal(await scalar("select engine_tick()"), job);
    assert.equal(await scalar("select engine_tick()"), child);
    await db.exec("set role authenticated");
    assert.equal(
      await scalar(
        "select count(*) from engine_jobs where checkpoint is not null",
      ),
      2,
    );
    const cancel = crypto.randomUUID(),
      dependent = crypto.randomUUID();
    assert.equal(await task(cancel, "enqueue"), "queued");
    assert.equal(await task(dependent, "enqueue", cancel), "queued");
    assert.equal(await task(cancel, "cancel"), "cancelled");
    await db.exec("set role service_role");
    assert.equal(await scalar("select engine_tick()"), dependent);
    await db.exec("set role authenticated");
    assert.equal(
      await scalar("select state from engine_jobs where id=$1", dependent),
      "failed",
    );
    assert.ok(
      (await scalar(
        "select version from workspace_signals where topic='operations'",
      )) > 0,
    );
    await assert.rejects(
      db.exec("update engine_jobs set state='completed'"),
      /permission denied/,
    );
    const files = await scalar("select files from studio_projects");
    assert.equal(files["a.js"].previous, "one");
    assert.equal(files["b.js"].content, "two");
    await assert.rejects(
      db.exec("delete from studio_projects"),
      /permission denied/,
    );
    await db.exec(`set test.uid='${b}'`);
    assert.equal(await scalar("select count(*) from studio_projects"), 0);
    assert.equal(await scalar("select count(*) from engine_jobs"), 0);
    await assert.rejects(push(v2, {}, true), /Revision conflict/);
    await db.exec(`set test.uid='${a}'`);
    assert.equal(await push(v2, {}, true), 0);
    let current = 0;
    for (let i = 0; i < 27; i++) current = await push(current, {});
    await assert.rejects(push(current, {}), /Write rate limited/);
    await assert.rejects(
      db.exec("select * from studio_limits"),
      /permission denied/,
    );
    await db.exec(`set test.uid='${b}'`);
    for (const table of [
      "messages",
      "profiles",
      "conversations",
      "storage.objects",
      "agent_tasks",
      "agent_assignments",
    ])
      assert.equal(await scalar("select count(*) from " + table), 0);
    await assert.rejects(save(1, false), /permission denied/);
    await assert.rejects(db.exec("delete from messages"), /permission denied/);
    await db.exec("set role anon");
    await assert.rejects(
      db.exec("select * from messages"),
      /permission denied/,
    );
  } finally {
    await db.close();
  }
});

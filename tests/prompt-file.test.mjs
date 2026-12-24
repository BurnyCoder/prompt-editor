// Tests for loading, saving and undo, against a fake server that keeps files in memory.
// The promise under test: no edit is lost, and outside changes are never overwritten without asking.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

// prompt-file.js listens to the page. Node has no page, so give it empty stand-ins. Vue comes first, because
// it would try to build real elements if it found a document while loading.
await import("../src/prompt_editor/static/vendor/vue.esm-browser.prod.js");
const listeners = {};
globalThis.window = { addEventListener: (type, listener) => (listeners[type] = listener) };
globalThis.document = { addEventListener() {}, hidden: false };
const { usePrompts } = await import("../src/prompt_editor/static/prompt-file.js");

const server = {
  files: {}, // id -> { prompt, version }, or { broken: true, version }
  delays: {}, // "GET /id" -> milliseconds, to put requests in a chosen order
  write: (id, text) => (server.files[id] = { prompt: makePrompt(id, text), version: `v${++server.count}` }),
  text: (id) => server.files[id]?.prompt.blocks[0].text,
  count: 0,
  running: true,
};

function makePrompt(name, text) {
  return { name, variants: [], blocks: [{ labels: ["universal"], text }] };
}

globalThis.fetch = async (url, { method = "GET", body } = {}) => {
  if (!server.running) throw new TypeError("Failed to fetch");
  const id = decodeURIComponent(url.split("/")[3] ?? "");
  await sleep(server.delays[`${method} ${id}`] ?? 0);
  const reply = (status, content) => ({ status, ok: status < 400, json: async () => structuredClone(content) });
  const file = server.files[id];
  if (method === "GET" && !id) return reply(200, Object.entries(server.files).map(([key, { error = null }]) => ({ id: key, name: key, error })));
  if (method === "PUT") {
    const request = JSON.parse(body);
    if ((file?.version ?? null) !== request.version) return reply(409, { detail: "changed", version: file?.version ?? null });
    server.files[id] = { prompt: request.prompt, version: `v${++server.count}` };
    return reply(200, { version: server.files[id].version });
  }
  if (!file || file.error) return reply(404, { detail: "missing" });
  if (method === "DELETE") return delete server.files[id] && reply(204);
  return file.broken ? reply(422, { detail: "broken" }) : reply(200, file);
};

const sleep = (time) => new Promise((resolve) => setTimeout(resolve, time));
const saved = () => sleep(600); // A little more than the save delay.
let files;
const shown = () => files.state.prompt.blocks[0].pieces[0].text;
const type = (text) => files.change({ ...files.state.prompt, blocks: [{ key: 1, pieces: [{ labels: ["universal"], text }] }] });

beforeEach(async () => {
  server.files = {};
  server.delays = {};
  server.write("a", "text a");
  server.write("b", "text b");
  files = usePrompts();
  await files.refreshList();
  await files.open("a");
});

test("typing while a save is running saves both", async () => {
  server.delays["PUT a"] = 100;
  type("one");
  await sleep(550); // The first save has started and is waiting for the server.
  type("two");
  await sleep(900);
  assert.equal(server.text("a"), "two");
  assert.equal(files.state.status, "Saved");
});

test("switching right after typing saves first", async () => {
  type("typed");
  await files.open("b");
  assert.equal(server.text("a"), "typed");
  assert.equal(shown(), "text b");
});

test("typing while the save before a switch is running still saves and switches", async () => {
  server.delays["PUT a"] = 50;
  type("one");
  const opening = files.open("b");
  await sleep(20);
  type("two");
  await opening;
  assert.equal(server.text("a"), "two");
  assert.equal(shown(), "text b");
});

test("an outside change is never overwritten without asking", async () => {
  server.write("a", "outside");
  type("mine");
  await saved();
  assert.equal(server.text("a"), "outside");
  assert.ok(files.state.conflict);

  await files.reload();
  assert.equal(shown(), "outside");
  files.undo();
  assert.equal(shown(), "mine");
  await saved();
  assert.equal(server.text("a"), "mine");
});

test("keeping my version works even if the outside file is broken or deleted", async () => {
  server.files.a = { broken: true, version: "x" };
  type("mine");
  await saved();
  await files.overwrite();
  assert.equal(server.text("a"), "mine");

  delete server.files.a;
  type("mine again");
  await saved();
  await files.overwrite();
  assert.equal(server.text("a"), "mine again");
});

test("keeping my version asks again if the file changed once more", async () => {
  server.write("a", "outside 1");
  type("mine");
  await saved();
  server.write("a", "outside 2");
  await files.overwrite();
  assert.equal(server.text("a"), "outside 2");
  assert.ok(files.state.conflict);
});

test("coming back to the page picks up outside changes", async () => {
  server.write("a", "outside");
  await listeners.focus();
  assert.equal(shown(), "outside");
});

test("coming back to the page saves edits that could not be saved before", async () => {
  server.running = false;
  type("mine");
  await saved();
  assert.match(files.state.status, /Not saved.*isn't running/);
  server.running = true;
  await listeners.focus();
  assert.equal(server.text("a"), "mine");
  assert.equal(files.state.status, "Saved");
});

test("a file with an unusable name shows the reason from the list", async () => {
  server.files["100% mine#1"] = { error: "bad file name" };
  await files.refreshList();
  await files.open("100% mine#1");
  assert.equal(files.state.error, "bad file name");
});

test("opening another prompt while outside changes load never mixes the two", async () => {
  server.write("a", "outside");
  server.delays["GET a"] = 60;
  const check = listeners.focus();
  await sleep(90); // One request for a may be done and another one running.
  await files.open("b");
  await check;
  await sleep(100);
  assert.equal(files.state.id, "b");
  assert.equal(shown(), "text b");
});

test("typing while outside changes load is not replaced", async () => {
  server.write("a", "outside");
  server.delays["GET a"] = 60;
  const check = listeners.focus();
  await sleep(90);
  const before = shown();
  type("typed");
  await check;
  await sleep(100);
  // Either the change had arrived before the typing, or the typing stays and causes a conflict.
  assert.equal(shown(), "typed", `was ${before}`);
});

test("deleting, creating and duplicating refuse to drop unsaved edits", async () => {
  server.write("a", "outside");
  type("mine");
  await saved();
  await assert.rejects(files.remove(), /saved/);
  await assert.rejects(files.create("New"), /saved/);
  assert.equal(server.text("a"), "outside");
  assert.equal(shown(), "mine");
});

test("deleting saves the last edit first and then opens another prompt", async () => {
  type("last edit");
  await files.remove();
  assert.equal(server.files.a, undefined);
  assert.equal(shown(), "text b");
});

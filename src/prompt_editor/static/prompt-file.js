// Loads and saves prompts, and keeps the undo history.
//
// Global context: app.js calls usePrompts() once and draws the state it returns. Every edit goes
// through change(), so saving and undo can't be forgotten. The server side is app.py and storage.py.

import { shallowReactive } from "./vendor/vue.esm-browser.prod.js";
import { UNIVERSAL, fromFile, toFile, uniqueId } from "./prompt-model.js";

const SAVE_DELAY = 500; // Milliseconds without typing before a save.
const TYPING_PAUSE = 1000; // Typing without a pause this long is undone in one step.
const UNDO_STEPS = 200;

let nextKey = 1;

/** Give each block a key that stays the same while it is edited, so Vue keeps its text box and caret. */
export function withKey(block) {
  return { ...block, key: nextKey++ };
}

/** Call the web API for one prompt, or for the list without an id. Errors carry the server's message and
 *  status code, and after a conflict the version the file has now. */
async function request(id, options = {}) {
  const path = id === undefined ? "" : `/${encodeURIComponent(id)}`;
  let response;
  try {
    response = await fetch(`/api/prompts${path}`, { headers: { "Content-Type": "application/json" }, ...options });
  } catch {
    throw new Error("the app isn't running. Start it again with: uv run prompt-editor");
  }
  if (response.status === 204) return null;
  const body = await response.json();
  if (response.ok) return body;
  // FastAPI reports a rejected request as a list of problems, and the app's own errors as text.
  const detail = Array.isArray(body.detail) ? body.detail.map((problem) => problem.msg).join("; ") : body.detail;
  throw Object.assign(new Error(detail), { status: response.status, version: body.version });
}

export function usePrompts() {
  // shallowReactive: prompts are never changed in place, only replaced, so Vue needn't look inside them.
  // https://vuejs.org/api/reactivity-advanced.html#shallowreactive
  const state = shallowReactive({
    list: [], // { id, name, error } for each file
    id: null, // the open prompt
    prompt: null, // its content, or null while loading or if the file is broken
    error: "", // why the open file can't be read
    status: "", // what the save line shows
    conflict: false, // the file changed outside the app while there were unsaved edits
    undoCount: 0,
    redoCount: 0,
  });
  let version = null; // The file version this page last saw. The server refuses saves based on an older one.
  let unsaved = false;
  let saveProblem = ""; // Why the last save failed.
  let outsideVersion = null; // After a conflict: the version of the file that was found instead.
  let timer;
  let queue = Promise.resolve(); // Saves run one after another, so each one knows the newest version.
  let undoStack = [];
  let redoStack = [];
  let lastTyping = { key: null, time: 0 };

  function show(prompt) {
    state.prompt = prompt;
    state.undoCount = undoStack.length;
    state.redoCount = redoStack.length;
  }

  /** Replace the prompt and save it. typingKey groups fast typing in one field into one undo step. */
  function change(prompt, typingKey = null) {
    const now = Date.now();
    const sameBurst = typingKey !== null && typingKey === lastTyping.key && now - lastTyping.time < TYPING_PAUSE;
    if (!sameBurst) undoStack = [...undoStack, state.prompt].slice(-UNDO_STEPS);
    lastTyping = { key: typingKey, time: now };
    redoStack = [];
    show(prompt);
    saveSoon();
  }

  /** Step back (undo) or forward (redo): take the prompt from one stack and put the current one on the other. */
  function step(from, to) {
    if (from.length === 0) return;
    to.push(state.prompt);
    lastTyping = { key: null, time: 0 };
    show(from.pop());
    saveSoon();
  }

  function saveSoon() {
    unsaved = true;
    if (!state.conflict) state.status = "Saving…";
    clearTimeout(timer);
    timer = setTimeout(save, SAVE_DELAY);
  }

  /** Save now if needed. Resolves to true if nothing is left to save. */
  function save() {
    clearTimeout(timer);
    queue = queue.then(write);
    return queue;
  }

  async function write() {
    if (!unsaved) return true;
    if (state.conflict) return false;
    unsaved = false; // Edits made during the request set it to true again.
    try {
      const body = JSON.stringify({ prompt: toFile(state.prompt), version });
      ({ version } = await request(state.id, { method: "PUT", body }));
      const { id, prompt } = state;
      state.list = state.list.map((item) => (item.id === id ? { ...item, name: prompt.name } : item));
      if (unsaved) return write();
      state.status = "Saved";
      return true;
    } catch (error) {
      unsaved = true;
      state.conflict = error.status === 409;
      outsideVersion = error.version;
      saveProblem = error.message;
      state.status = `Not saved: ${saveProblem}`;
      return false;
    }
  }

  /** Save before leaving the open prompt. Fails if that isn't possible, so that no edit is lost. */
  async function saveOrFail() {
    if (!(await save())) throw new Error(`Your last edits aren't saved yet: ${saveProblem}`);
  }

  function accept(file) {
    version = file.version;
    const prompt = fromFile(file.prompt);
    show({ ...prompt, blocks: prompt.blocks.map(withKey) });
  }

  /** Show the file's content in place of the page's. Undo brings the page's version back. */
  function replaceWith(file) {
    clearTimeout(timer);
    undoStack = [...undoStack, state.prompt];
    redoStack = [];
    unsaved = false;
    state.conflict = false;
    state.status = "Reloaded";
    accept(file);
  }

  async function refreshList() {
    state.list = await request();
  }

  /** Open another prompt. Stays on the current one if that can't be saved, so no edit is lost. */
  async function open(id) {
    if (!(await save())) return;
    undoStack = [];
    redoStack = [];
    Object.assign(state, { id, prompt: null, error: "", status: "", undoCount: 0, redoCount: 0 });
    try {
      const file = await request(id);
      if (state.id === id) accept(file); // Skip if another prompt was opened in the meantime.
    } catch (error) {
      // For a file whose name can't be used, the server finds no prompt, but the list knows the reason.
      const reason = error.status === 404 && state.list.find((item) => item.id === id)?.error;
      if (state.id === id) state.error = reason || error.message;
    }
  }

  /** Save a new prompt and open it. Without content it starts as one empty Universal block. */
  async function create(name, content = { variants: [], templates: [], blocks: [{ labels: [UNIVERSAL], text: "" }] }) {
    await saveOrFail();
    await refreshList();
    const id = uniqueId(name, state.list.map((item) => item.id), "prompt");
    await request(id, { method: "PUT", body: JSON.stringify({ prompt: { ...content, name }, version: null }) });
    await refreshList();
    await open(id);
  }

  /** Move the open prompt to the trash folder and open the first of the others. */
  async function remove() {
    await saveOrFail(); // The copy in the trash should have the last edits too.
    await request(state.id, { method: "DELETE" });
    await refreshList();
    if (state.list.length > 0) await open(state.list[0].id);
    else Object.assign(state, { id: null, prompt: null, error: "", status: "" });
  }

  /** After a conflict: take the file's content. */
  async function reload() {
    const { id } = state;
    try {
      const file = await request(id);
      if (state.id === id) replaceWith(file);
    } catch (error) {
      state.status = `Not reloaded: ${error.message}`;
    }
  }

  /** After a conflict: replace the file with what the page shows. The server refuses again if the file
   *  changed once more, so only the version you were told about is replaced. */
  async function overwrite() {
    version = outsideVersion;
    state.conflict = false;
    await save();
  }

  /** When you come back to the page, pick up files that changed in the meantime. */
  async function checkOutsideChanges() {
    try {
      await refreshList();
      if (state.id && state.error) await open(state.id);
      if (!state.prompt || !(await save())) return; // An earlier save may have failed, so try again.
      const { id, prompt } = state;
      const file = await request(id);
      // Every edit makes a new prompt object. A different one means you typed or switched in the meantime.
      if (state.prompt === prompt && file.version !== version) replaceWith(file);
    } catch {
      // The next save reports the problem, with a way to solve it.
    }
  }

  window.addEventListener("focus", checkOutsideChanges);
  document.addEventListener("visibilitychange", () => document.hidden && save());
  // Ask before closing the page while something isn't saved:
  // https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeunload_event
  window.addEventListener("beforeunload", (event) => unsaved && event.preventDefault());

  return {
    state, change, refreshList, open, create, remove, reload, overwrite,
    undo: () => step(undoStack, redoStack),
    redo: () => step(redoStack, undoStack),
  };
}

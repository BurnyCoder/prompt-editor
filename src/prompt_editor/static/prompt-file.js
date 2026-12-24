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

/** Call the web API. Errors carry the server's message and the status code. */
async function request(path, options = {}) {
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
  throw Object.assign(new Error(detail), { status: response.status });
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
      ({ version } = await request(`/${state.id}`, { method: "PUT", body }));
      if (!unsaved) state.status = "Saved";
      const { id, prompt } = state;
      state.list = state.list.map((item) => (item.id === id ? { ...item, name: prompt.name } : item));
      return !unsaved;
    } catch (error) {
      unsaved = true;
      state.conflict = error.status === 409;
      state.status = `Not saved: ${error.message}`;
      return false;
    }
  }

  function accept(file) {
    version = file.version;
    const prompt = fromFile(file.prompt);
    show({ ...prompt, blocks: prompt.blocks.map(withKey) });
  }

  async function refreshList() {
    state.list = await request("");
  }

  /** Open another prompt. Stays on the current one if that can't be saved, so no edit is lost. */
  async function open(id) {
    if (!(await save())) return;
    undoStack = [];
    redoStack = [];
    Object.assign(state, { id, prompt: null, error: "", status: "", undoCount: 0, redoCount: 0 });
    try {
      const file = await request(`/${id}`);
      if (state.id === id) accept(file); // Skip if another prompt was opened in the meantime.
    } catch (error) {
      if (state.id === id) state.error = error.message;
    }
  }

  /** Save a new prompt and open it. Without content it starts as one empty Universal block. */
  async function create(name, content = { variants: [], blocks: [{ labels: [UNIVERSAL], text: "" }] }) {
    if (!(await save())) return;
    await refreshList();
    const id = uniqueId(name, state.list.map((item) => item.id), "prompt");
    await request(`/${id}`, { method: "PUT", body: JSON.stringify({ prompt: { ...content, name }, version: null }) });
    await refreshList();
    await open(id);
  }

  /** Move the open prompt to the trash folder and open the first of the others. */
  async function remove() {
    clearTimeout(timer);
    await queue;
    await request(`/${state.id}`, { method: "DELETE" });
    unsaved = false;
    state.conflict = false;
    await refreshList();
    if (state.list.length > 0) await open(state.list[0].id);
    else Object.assign(state, { id: null, prompt: null, error: "", status: "" });
  }

  /** After a conflict: take the file's content. Undo brings the page's own version back. */
  async function reload() {
    try {
      const file = await request(`/${state.id}`);
      clearTimeout(timer);
      undoStack = [...undoStack, state.prompt];
      redoStack = [];
      unsaved = false;
      state.conflict = false;
      state.status = "Reloaded";
      accept(file);
    } catch (error) {
      state.status = `Not reloaded: ${error.message}`;
    }
  }

  /** After a conflict: replace the file with what the page shows. */
  async function overwrite() {
    try {
      const file = await request(`/${state.id}`).catch((error) => {
        if (error.status === 404) return { version: null }; // Deleted outside the app: create it again.
        throw error;
      });
      version = file.version;
      state.conflict = false;
      await save();
    } catch (error) {
      state.status = `Not saved: ${error.message}`;
    }
  }

  /** When you come back to the page, pick up files that changed in the meantime. */
  async function checkOutsideChanges() {
    try {
      await refreshList();
      if (state.error) await open(state.id);
      if (!state.prompt || unsaved || state.conflict) return;
      const { id } = state;
      const known = version;
      const file = await request(`/${id}`);
      const untouched = state.id === id && !unsaved && version === known;
      if (untouched && file.version !== known) await reload();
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

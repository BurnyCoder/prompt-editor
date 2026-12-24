// Draws the page and connects it to the prompt logic.
//
// Global context: index.html holds the layout. prompt-model.js does the thinking, prompt-file.js
// loads, saves and undoes, and block-editor.js shows one block. Vue runs without a build step:
// https://vuejs.org/guide/quick-start.html#using-vue-from-cdn

import { computed, createApp, nextTick, onMounted, reactive, ref, watch } from "./vendor/vue.esm-browser.prod.js";
import { BlockEditor } from "./block-editor.js";
import { usePrompts, withKey } from "./prompt-file.js";
import {
  UNIVERSAL, addVariant, blockText, compose, editText, isIncluded, labelState, moveVariant, relabel,
  removeVariant, snapToLines, toFile, updateVariant,
} from "./prompt-model.js";

/** Remember a choice in this browser. It isn't part of the prompt, so it doesn't belong in the file. */
const memory = {
  read: (name, fallback) => JSON.parse(localStorage.getItem(`prompt-editor:${name}`)) ?? fallback,
  write: (name, value) => localStorage.setItem(`prompt-editor:${name}`, JSON.stringify(value)),
};

function setup() {
  const files = usePrompts();
  const { state, change } = files;
  const view = reactive({
    tickedIds: [],
    mode: memory.read("mode", "merged"), // or "separate"
    onlyIncluded: false,
    activeKey: null, // the block the label bar belongs to
    selection: [0, 0], // selected text in that block
    labelMessage: "",
    newLabel: "",
    copied: null, // { title, message } for the output that was just copied
    dropTarget: null, // { key, after } while dragging a block
  });

  // ---------- Variants and output ----------

  const variants = computed(() => state.prompt?.variants ?? []);
  // In variant order, not in the order of ticking. This also skips variants that no longer exist.
  const ticked = computed(() => variants.value.map(({ id }) => id).filter((id) => view.tickedIds.includes(id)));
  const groups = computed(() => {
    const byGroup = new Map();
    for (const variant of variants.value) byGroup.set(variant.group, [...(byGroup.get(variant.group) ?? []), variant]);
    return [...byGroup].map(([name, members]) => ({ name, members }));
  });
  /** Name and colour of each label. Steps of 137.5 degrees (the golden angle) keep neighbours apart. */
  const looks = computed(() => ({
    [UNIVERSAL]: { name: "Universal" },
    ...Object.fromEntries(variants.value.map(({ id, name }, index) => [id, { name, hue: (145 + index * 137.5) % 360 }])),
  }));

  const merged = computed(() => compose(state.prompt?.blocks ?? [], ticked.value));
  const outputs = computed(() => {
    const names = ticked.value.map((id) => looks.value[id].name);
    if (view.mode === "merged" || names.length === 0) {
      return [{ title: names.join(" + ") || "Universal text only", text: merged.value.text }];
    }
    return ticked.value.map((id, index) => ({ title: names[index], text: compose(state.prompt.blocks, [id]).text }));
  });

  async function copy({ title, text }, event) {
    const shown = event.target.closest(".output").querySelector("pre");
    const done = await navigator.clipboard.writeText(text).then(() => true, () => copySelected(shown));
    view.copied = { title, message: done ? "Copied" : "Press Ctrl+C" };
    setTimeout(() => (view.copied = null), done ? 1500 : 5000);
  }
  /** Some browsers block the clipboard call above. Selecting the text and copying it, as a person would, may still
   *  work. If not, the text stays selected, so Ctrl+C does. */
  function copySelected(element) {
    getSelection().selectAllChildren(element);
    return document.execCommand("copy"); // https://developer.mozilla.org/en-US/docs/Web/API/Document/execCommand
  }

  watch(() => view.mode, (mode) => memory.write("mode", mode));
  watch(() => view.tickedIds, (ids) => state.prompt && memory.write(`ticked:${state.id}`, ids));
  watch(() => state.id, (id) => {
    view.tickedIds = memory.read(`ticked:${id}`, []);
    view.activeKey = null;
    memory.write("open", id);
  });

  // ---------- Blocks ----------

  const blocks = computed(() => state.prompt?.blocks ?? []);
  const isVisible = (block) =>
    !view.onlyIncluded || block.key === view.activeKey || block.pieces.some((piece) => isIncluded(piece, ticked.value));
  const setBlocks = (next, typingKey) => change({ ...state.prompt, blocks: next }, typingKey);
  const textBox = (key) => document.querySelector(`[data-block-key="${key}"]`);

  function edit(index, text, caret) {
    const block = editText(blocks.value[index], text, caret);
    view.selection = [caret, caret];
    setBlocks(blocks.value.with(index, block), `block ${block.key}`);
  }

  async function insertBlock(index, block) {
    const added = withKey(block);
    setBlocks(blocks.value.toSpliced(index, 0, added));
    await nextTick();
    textBox(added.key)?.focus();
  }
  const addBlock = (index) => insertBlock(index, { pieces: [{ labels: [UNIVERSAL], text: "" }] });

  function moveBlock(from, to) {
    if (to < 0 || to >= blocks.value.length || to === from) return;
    const block = blocks.value[from];
    setBlocks(blocks.value.toSpliced(from, 1).toSpliced(to, 0, block));
  }

  function blockAction(index, action) {
    const actions = {
      up: () => moveBlock(index, index - 1),
      down: () => moveBlock(index, index + 1),
      add: () => addBlock(index + 1),
      duplicate: () => insertBlock(index + 1, blocks.value[index]),
      delete: () => setBlocks(blocks.value.toSpliced(index, 1)),
    };
    actions[action]();
  }

  // Drag and drop: https://developer.mozilla.org/en-US/docs/Web/API/HTML_Drag_and_Drop_API
  let draggedKey = null;
  function startDrag(key, event) {
    draggedKey = key;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", ""); // Firefox only starts a drag that carries data.
    event.dataTransfer.setDragImage(event.target.closest(".block"), 0, 0);
  }
  function dragOver(key, event) {
    if (draggedKey === null) return;
    event.preventDefault(); // Allows dropping here.
    const { top, height } = event.currentTarget.getBoundingClientRect();
    view.dropTarget = { key, after: event.clientY > top + height / 2 };
  }
  function drop() {
    const position = (key) => blocks.value.findIndex((block) => block.key === key);
    if (draggedKey !== null && view.dropTarget) {
      const from = position(draggedKey);
      const target = position(view.dropTarget.key) + (view.dropTarget.after ? 1 : 0);
      moveBlock(from, target > from ? target - 1 : target); // Taking the block out shifts later ones by one.
    }
    endDrag();
  }
  function endDrag() {
    draggedKey = null;
    view.dropTarget = null;
  }

  // ---------- Label bar ----------

  const activeIndex = computed(() => blocks.value.findIndex((block) => block.key === view.activeKey));
  const activeBlock = computed(() => blocks.value[activeIndex.value]);
  const hasSelection = computed(() => view.selection[1] > view.selection[0]);
  /** The text the label bar changes: the selection, or the whole block if nothing is selected. */
  const labelRange = computed(() => {
    const text = blockText(activeBlock.value);
    return hasSelection.value ? snapToLines(text, ...view.selection) : [0, text.length];
  });
  const labelOptions = computed(() =>
    activeBlock.value
      ? Object.entries(looks.value).map(([id, look]) => ({ id, ...look, state: labelState(activeBlock.value, ...labelRange.value, id) }))
      : [],
  );

  // The browser reports every selection change here, by mouse or keyboard. Moving on to the label bar
  // keeps the last selection: https://developer.mozilla.org/en-US/docs/Web/API/Document/selectionchange_event
  document.addEventListener("selectionchange", () => {
    const box = document.activeElement;
    if (!box?.dataset.blockKey) return;
    view.activeKey = Number(box.dataset.blockKey);
    view.selection = [box.selectionStart, box.selectionEnd];
    view.labelMessage = "";
  });

  function setLabel({ id, state: before }, event) {
    const changed = relabel(activeBlock.value, ...labelRange.value, id, before !== "on");
    view.labelMessage = changed ? "" : "Text always needs a label. Tick another one first, and it can replace this one.";
    if (changed) setBlocks(blocks.value.with(activeIndex.value, changed));
    // The browser has already flipped the checkbox, also if the change was refused, so set it to the truth.
    nextTick(() => (event.target.checked = labelOptions.value.find((option) => option.id === id)?.state === "on"));
  }

  /** Add a variant from the label bar and label the text with it, as one undo step. */
  function addLabel() {
    try {
      const group = variants.value.at(-1)?.group ?? "Variants";
      const { prompt, id } = addVariant(state.prompt, { name: view.newLabel, group });
      const block = relabel(activeBlock.value, ...labelRange.value, id, true);
      change({ ...prompt, blocks: prompt.blocks.with(activeIndex.value, block) });
      view.tickedIds = [...view.tickedIds, id]; // Ticked, so the text doesn't vanish from the output.
      view.newLabel = "";
      view.labelMessage = "";
    } catch (error) {
      view.labelMessage = error.message;
    }
  }

  async function labelWholeBlock(key) {
    view.activeKey = key;
    view.selection = [0, 0];
    await nextTick();
    focusLabelBar();
  }
  const focusLabelBar = () => document.querySelector(".label-bar input")?.focus();

  function backToText() {
    const box = textBox(view.activeKey);
    const selection = view.selection; // Focusing changes it, so keep the old one.
    box?.focus();
    box?.setSelectionRange(...selection);
  }

  // ---------- Dialogs ----------

  const dialogBox = ref(null);
  const dialog = reactive({ kind: null, error: "" });
  /** Show a dialog: "prompt" (new prompt), "variant" (add or change one) or "confirm". */
  async function showDialog(kind, fields) {
    Object.assign(dialog, { kind, error: "", afterwards: null, ...fields });
    await nextTick();
    dialogBox.value.showModal();
  }
  /** Run the dialog's action. If it fails, the dialog stays open and shows why. */
  async function submitDialog() {
    try {
      await dialog.action();
      dialogBox.value.close();
      dialog.afterwards?.(); // Last, because closing puts the focus back where it was before.
    } catch (error) {
      dialog.error = error.message;
    }
  }

  const newPrompt = () =>
    showDialog("prompt", {
      name: "",
      action: async () => {
        if (dialog.name.trim() === "") throw new Error("The prompt needs a name.");
        await files.create(dialog.name.trim());
      },
      afterwards: () => document.querySelector("[data-block-key]")?.focus(),
    });

  const duplicatePrompt = () => files.create(`${state.prompt.name} copy`, toFile(state.prompt));

  const deletePrompt = () =>
    showDialog("confirm", {
      title: "Delete this prompt?",
      message: "Its file moves to the .trash folder inside your prompts folder, so you can still get it back.",
      button: "Delete prompt",
      action: files.remove,
    });

  const newVariant = (group) =>
    showDialog("variant", {
      id: null, name: "", group, copyOf: "",
      action: () => {
        const { prompt, id } = addVariant(state.prompt, dialog);
        change(prompt);
        view.tickedIds = [...view.tickedIds, id];
      },
    });

  const editVariant = ({ id, name, group }) =>
    showDialog("variant", { id, name, group, action: () => change(updateVariant(state.prompt, id, dialog)) });

  function deleteVariant(id) {
    const { prompt, removedTexts } = removeVariant(state.prompt, id);
    const count = removedTexts.filter((text) => text.trim() !== "").length;
    const lost = count === 1 ? "1 piece of text has" : `${count} pieces of text have`;
    dialogBox.value.close();
    showDialog("confirm", {
      title: `Delete ${looks.value[id].name}?`,
      message: count === 0
        ? "No text is lost, because all of its text has other labels too."
        : `${lost} only this label and will be deleted too. Text with other labels stays. You can undo this.`,
      button: "Delete variant",
      action: () => change(prompt),
    });
  }

  // ---------- Keyboard and start ----------

  document.addEventListener("keydown", (event) => {
    if (event.altKey && event.key.toLowerCase() === "l" && activeBlock.value) {
      event.preventDefault();
      focusLabelBar();
    }
    // Small input fields keep the browser's own undo. Everywhere else, use the undo history of the prompt.
    const inField = event.target.matches?.("input:not([type=checkbox], [type=radio])");
    if (!(event.ctrlKey || event.metaKey) || inField || dialogBox.value?.open) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    event.preventDefault();
    if (key === "y" || event.shiftKey) files.redo();
    else files.undo();
  });

  onMounted(async () => {
    try {
      await files.refreshList();
      const last = memory.read("open", null);
      const first = state.list.find((item) => item.id === last) ?? state.list[0];
      if (first) await files.open(first.id);
    } catch (error) {
      state.error = error.message;
    }
  });

  return {
    ...files, view, variants, ticked, groups, looks, merged, outputs, copy, blocks, isVisible, edit, addBlock,
    blockAction, startDrag, dragOver, drop, endDrag, activeIndex, activeBlock, hasSelection, labelRange, labelOptions,
    setLabel, addLabel, labelWholeBlock, backToText, dialog, dialogBox, submitDialog, newPrompt, duplicatePrompt,
    deletePrompt, newVariant, editVariant, deleteVariant,
    renamePrompt: (name) => name.trim() && change({ ...state.prompt, name }, "name"),
    shiftVariant: (id, step) => change(moveVariant(state.prompt, id, step)),
  };
}

createApp({ components: { BlockEditor }, setup }).mount("#app");

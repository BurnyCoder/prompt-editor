// The prompt logic: composing the output, labelling text, and changing variants.
//
// Global context: app.js and block-editor.js draw the page and call these functions. Nothing here
// touches the page or the network, so tests/prompt-model.test.mjs can run it in plain Node.
//
// Shape in memory: a prompt has variants, templates and blocks. A block has pieces, and each piece is some text
// with its labels. Most blocks have one piece. Labelling a few words splits a block into several.
// Every function returns a new object and leaves its input unchanged, so undo can keep old prompts.

/** The built-in label for text that is always included. Also defined in models.py. */
export const UNIVERSAL = "universal";

// ---------- Reading and writing the file format ----------

/** Convert the file format, a flat list where "continues" joins blocks, to blocks with pieces. */
export function fromFile(file) {
  const blocks = [];
  for (const { labels, text, continues } of file.blocks) {
    if (continues && blocks.length > 0) blocks.at(-1).pieces.push({ labels, text });
    else blocks.push({ pieces: [{ labels, text }] });
  }
  return { ...file, blocks };
}

/** The reverse of fromFile. */
export function toFile({ name, variants, templates, blocks }) {
  const flat = blocks.flatMap(({ pieces }) =>
    pieces.map(({ labels, text }, index) => (index === 0 ? { labels, text } : { labels, continues: true, text })),
  );
  return { name, variants, templates, blocks: flat };
}

// ---------- Composing the output ----------

/** Text is included if any of its labels is ticked. Universal always counts as ticked. */
export function isIncluded(piece, ticked) {
  return piece.labels.some((label) => label === UNIVERSAL || ticked.includes(label));
}

/**
 * Build the prompt for the ticked variants.
 * Text with several ticked labels is visited once, so it appears once. A block whose text already
 * appeared is left out. used and repeats hold the indexes of the blocks that are in and left out that way.
 */
export function compose(blocks, ticked) {
  const texts = new Set(); // A Set keeps insertion order, so it is both the output and the "seen" list.
  const used = new Set();
  const repeats = new Set();
  blocks.forEach((block, index) => {
    const included = block.pieces.filter((piece) => isIncluded(piece, ticked));
    // Drop blank lines at the start and any space at the end. Indentation of the first line stays.
    const text = joinTexts(included).replace(/^(?:[^\S\n]*\n)+/, "").trimEnd();
    if (text === "") return;
    (texts.has(text) ? repeats : used).add(index);
    texts.add(text);
  });
  return { text: [...texts].join("\n\n"), used, repeats };
}

/** The indexes of blocks to mark as repeats. With several outputs, one that is used anywhere isn't one. */
export function repeatedBlocks(outputs) {
  const all = new Set(outputs.flatMap(({ repeats }) => [...repeats]));
  for (const { used } of outputs) used.forEach((index) => all.delete(index));
  return all;
}

/** The full text of a block, whatever is ticked. */
export function blockText(block) {
  return joinTexts(block.pieces);
}

function joinTexts(pieces) {
  return pieces.map((piece) => piece.text).join("");
}

// ---------- Labelling text ----------

/**
 * Add (on=true) or remove a label for the text from start to end, splitting pieces where needed.
 * Returns null if that would leave some text without a label, which is never allowed.
 */
export function relabel(block, start, end, label, on) {
  if (isEmpty(block)) {
    const labels = withLabel(block.pieces[0].labels, label, on);
    return labels && { ...block, pieces: [{ labels, text: "" }] };
  }
  const pieces = [];
  for (const { piece, from, to } of cut(block, start, end)) {
    const labels = from < to ? withLabel(piece.labels, label, on) : piece.labels;
    if (labels === null) return null;
    pieces.push(
      { labels: piece.labels, text: piece.text.slice(0, from) },
      { labels, text: piece.text.slice(from, to) },
      { labels: piece.labels, text: piece.text.slice(to) },
    );
  }
  return { ...block, pieces: tidy(pieces) };
}

/** Say whether all ("on"), none ("off") or some ("mixed") of the text from start to end has a label. */
export function labelState(block, start, end, label) {
  const selected = cut(block, start, end).filter(({ from, to }) => from < to || isEmpty(block));
  const count = selected.filter(({ piece }) => piece.labels.includes(label)).length;
  if (count === 0) return "off";
  return count === selected.length ? "on" : "mixed";
}

/**
 * Extend a selection of whole lines over the line break that follows, and over the blank line after a
 * whole paragraph. Leaving the lines out then leaves no gap. Other selections stay as they are.
 */
export function snapToLines(text, start, end) {
  const startsLine = start === 0 || text[start - 1] === "\n";
  if (!startsLine || end <= start || text[end] !== "\n") return [start, end];
  const startsParagraph = start === 0 || text.slice(0, start).endsWith("\n\n");
  return [start, startsParagraph && text[end + 1] === "\n" ? end + 2 : end + 1];
}

/**
 * For each piece, give the part of it that lies between start and end. from and to count from the
 * piece's own start, and pieceEnd counts from the start of the block.
 */
function cut(block, start, end) {
  let position = 0;
  return block.pieces.map((piece) => {
    const { length } = piece.text;
    const inPiece = (offset) => Math.min(Math.max(offset - position, 0), length);
    const part = { piece, from: inPiece(start), to: inPiece(end), pieceEnd: position + length };
    position += length;
    return part;
  });
}

function isEmpty(block) {
  return blockText(block) === "";
}

/** Return the labels after ticking or unticking one, or null if none would be left. */
function withLabel(labels, label, on) {
  if (!on) {
    const rest = labels.filter((other) => other !== label);
    return rest.length > 0 ? rest : null;
  }
  if (label === UNIVERSAL) return [UNIVERSAL]; // Universal stands alone: always included covers every variant.
  if (labels.includes(label)) return labels;
  return [...labels.filter((other) => other !== UNIVERSAL), label];
}

/** Drop empty pieces and join neighbours with the same labels. An empty block keeps one empty piece. */
function tidy(pieces) {
  const result = [];
  for (const piece of pieces) {
    const last = result.at(-1);
    if (piece.text === "") continue;
    if (last && haveSameLabels(last, piece)) result[result.length - 1] = { ...last, text: last.text + piece.text };
    else result.push(piece);
  }
  return result.length > 0 ? result : pieces.slice(0, 1);
}

function haveSameLabels(a, b) {
  return a.labels.length === b.labels.length && a.labels.every((label) => b.labels.includes(label));
}

// ---------- Typing ----------

/**
 * Carry a change of a block's text over to its pieces, keeping their labels.
 * The browser only reports the whole new text and the caret, so this works out which part changed.
 */
export function editText(block, newText, caret) {
  const oldText = blockText(block);
  // After typing, pasting or deleting, everything behind the caret is unchanged. Undo can put the caret
  // elsewhere, and then the longest common ending is used.
  let kept = newText.length - caret;
  if (kept > oldText.length || !oldText.endsWith(newText.slice(caret))) {
    kept = commonLength(oldText, newText, (text, index) => text[text.length - 1 - index]);
  }
  const start = Math.min(
    commonLength(oldText, newText, (text, index) => text[index]),
    oldText.length - kept,
    newText.length - kept,
  );
  const end = oldText.length - kept;
  const inserted = newText.slice(start, newText.length - kept);

  const parts = cut(block, start, end);
  // Replaced text passes its labels on to the new text. Without a selection, the text before the caret does.
  const replaced = parts.findIndex(({ from, to }) => from < to);
  const beforeCaret = parts.findIndex((part) => start <= part.pieceEnd);
  const target = replaced >= 0 ? replaced : beforeCaret;
  const pieces = parts.map(({ piece, from, to }, index) => ({
    ...piece,
    text: piece.text.slice(0, from) + (index === target ? inserted : "") + piece.text.slice(to),
  }));
  return { ...block, pieces: tidy(pieces) };
}

/** Count how many characters two texts share, reading them with the given function. */
function commonLength(a, b, read) {
  const limit = Math.min(a.length, b.length);
  let length = 0;
  while (length < limit && read(a, length) === read(b, length)) length += 1;
  return length;
}

// ---------- Variants ----------

/** Add a variant. With copyOf, text labelled with that variant gets the new label too. Returns { prompt, id }. */
export function addVariant(prompt, { name, group, copyOf }) {
  const id = uniqueId(name, [UNIVERSAL, ...prompt.variants.map((variant) => variant.id)], "variant");
  const variant = { id, ...checkVariant(prompt, id, { name, group }) };
  const copyLabel = (labels) => (copyOf && labels.includes(copyOf) ? [...labels, id] : labels);
  return { id, prompt: { ...prompt, variants: [...prompt.variants, variant], blocks: mapLabels(prompt.blocks, copyLabel) } };
}

/** Rename a variant or move it to another group. Its id stays, so its labelled text does too. */
export function updateVariant(prompt, id, changes) {
  const checked = checkVariant(prompt, id, changes);
  return { ...prompt, variants: prompt.variants.map((variant) => (variant.id === id ? { id, ...checked } : variant)) };
}

/** Swap a variant with its neighbour in the same group. step is -1 for earlier and 1 for later. */
export function moveVariant(prompt, id, step) {
  const variants = [...prompt.variants];
  const from = variants.findIndex((variant) => variant.id === id);
  let to = from + step;
  while (variants[to] && variants[to].group !== variants[from].group) to += step;
  if (!variants[to]) return prompt;
  [variants[from], variants[to]] = [variants[to], variants[from]];
  return { ...prompt, variants };
}

/** Delete a variant, also from templates. Text with no other label goes with it, and is returned so the page can
 *  warn first. */
export function removeVariant(prompt, id) {
  const pieces = prompt.blocks.flatMap((block) => block.pieces);
  const removedTexts = pieces.filter(({ labels }) => labels.length === 1 && labels[0] === id).map(({ text }) => text);
  const blocks = mapLabels(prompt.blocks, (labels) => labels.filter((label) => label !== id))
    .map((block) => ({ ...block, pieces: block.pieces.filter((piece) => piece.labels.length > 0) }))
    .filter((block) => block.pieces.length > 0)
    .map((block) => ({ ...block, pieces: tidy(block.pieces) }));
  const variants = prompt.variants.filter((variant) => variant.id !== id);
  const templates = prompt.templates.map((template) => ({
    ...template,
    variants: template.variants.filter((other) => other !== id),
  }));
  return { prompt: { ...prompt, variants, templates, blocks }, removedTexts };
}

/** Turn a name into an id that isn't taken: "C++" becomes "c", or "c-2" if "c" exists. */
export function uniqueId(name, taken, fallback) {
  // NFKD splits "é" into "e" and an accent, and the next steps drop the accent:
  // https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/normalize
  const plain = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const base = plain.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || fallback;
  let id = base;
  for (let number = 2; taken.includes(id); number += 1) id = `${base}-${number}`;
  return id;
}

/** Return the cleaned name and group, or throw an error that can be shown to the user as it is. */
function checkVariant(prompt, id, { name, group }) {
  const clean = checkName(name, "variant", prompt.variants.filter((variant) => variant.id !== id));
  if (haveSameName(clean, UNIVERSAL)) throw new Error("Universal is built in, so a variant can't use that name.");
  return { name: clean, group: group.trim() || "Variants" };
}

/** Return the name without spaces around it, or throw an error if it is empty or one of the others has it. */
function checkName(name, kind, others) {
  const clean = name.trim();
  if (clean === "") throw new Error(`The ${kind} needs a name.`);
  if (others.some((other) => haveSameName(other.name, clean))) {
    throw new Error(`There is already a ${kind} named ${clean}.`);
  }
  return clean;
}

function haveSameName(a, b) {
  return a.toLowerCase() === b.toLowerCase();
}

/** Apply a function to the labels of every piece. */
function mapLabels(blocks, change) {
  return blocks.map((block) => ({
    ...block,
    pieces: block.pieces.map((piece) => ({ ...piece, labels: change(piece.labels) })),
  }));
}

// ---------- Templates: saved choices of ticked variants. Their names are unique, so they need no ids. ----------

export function addTemplate(prompt, { name, variants }) {
  const template = { name: checkName(name, "template", prompt.templates), variants };
  return { ...prompt, templates: [...prompt.templates, template] };
}

/** Replace the name and variants of the template that is called oldName so far. */
export function updateTemplate(prompt, oldName, { name, variants }) {
  const others = prompt.templates.filter((template) => template.name !== oldName);
  const changed = { name: checkName(name, "template", others), variants };
  return { ...prompt, templates: prompt.templates.map((template) => (template.name === oldName ? changed : template)) };
}

export function removeTemplate(prompt, name) {
  return { ...prompt, templates: prompt.templates.filter((template) => template.name !== name) };
}

/** Say whether exactly the template's variants are ticked. */
export function isTicked({ variants }, ticked) {
  return variants.length === ticked.length && variants.every((id) => ticked.includes(id));
}

// Tests for the prompt logic, run with Node's built-in test runner: node --test "tests/*.test.mjs"
// https://nodejs.org/api/test.html
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  UNIVERSAL, addTemplate, addVariant, blockText, compose, editText, fromFile, isIncluded, isTicked, labelState,
  moveVariant, relabel, removeTemplate, removeVariant, repeatedBlocks, snapToLines, toFile, updateTemplate,
  updateVariant,
} from "../src/prompt_editor/static/prompt-model.js";

const VARIANTS = [
  { id: "python", name: "Python", group: "Languages" },
  { id: "javascript", name: "JavaScript", group: "Languages" },
  { id: "ai-research", name: "AI research", group: "Setups" },
];

/** Build a prompt from [text, ...labels] rows, one block each. */
function makePrompt(...rows) {
  return {
    name: "Test",
    variants: structuredClone(VARIANTS),
    templates: [],
    blocks: rows.map(([text, ...labels]) => ({ pieces: [{ labels, text }] })),
  };
}

/** Small repeatable random generator (mulberry32), so a failure can be reproduced. */
function randomFrom(seed) {
  return (limit) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * limit);
  };
}

/** Check every label rule the server also enforces. */
function assertValidLabels(prompt) {
  const ids = prompt.variants.map((variant) => variant.id);
  for (const block of prompt.blocks) {
    assert.ok(block.pieces.length > 0, "block without text pieces");
    for (const { labels } of block.pieces) {
      assert.ok(labels.length > 0, "text without a label");
      assert.equal(new Set(labels).size, labels.length, "duplicate label");
      assert.ok(!labels.includes(UNIVERSAL) || labels.length === 1, "Universal mixed with others");
      for (const label of labels) assert.ok(label === UNIVERSAL || ids.includes(label), `unknown ${label}`);
    }
  }
}

test("ticked variants are combined in editor order, and Universal is always included", () => {
  const prompt = makePrompt(["Simple code.", UNIVERSAL], ["Use Vite.", "javascript"], ["Use uv.", "python"]);
  assert.equal(compose(prompt.blocks, []).text, "Simple code.");
  assert.equal(compose(prompt.blocks, ["python"]).text, "Simple code.\n\nUse uv.");
  assert.equal(compose(prompt.blocks, ["python", "javascript"]).text, "Simple code.\n\nUse Vite.\n\nUse uv.");
});

test("text with two labels appears once when both are ticked", () => {
  const prompt = makePrompt(["Use uv.", "python", "ai-research"]);
  assert.equal(compose(prompt.blocks, ["python"]).text, "Use uv.");
  assert.equal(compose(prompt.blocks, ["ai-research"]).text, "Use uv.");
  assert.equal(compose(prompt.blocks, ["python", "ai-research"]).text, "Use uv.");
});

test("two blocks with the same text give it once, and the second is reported as a repeat", () => {
  const prompt = makePrompt(["Test it.", "python"], ["Use Vite.", "javascript"], ["Test it.\n", "javascript"]);
  const both = compose(prompt.blocks, ["python", "javascript"]);
  assert.equal(both.text, "Test it.\n\nUse Vite.");
  assert.deepEqual([...both.repeats], [2]);
  assert.equal(compose(prompt.blocks, ["javascript"]).text, "Use Vite.\n\nTest it.");
});

test("empty and blank blocks leave no gap, and indentation is kept", () => {
  const prompt = makePrompt(["A", UNIVERSAL], ["", UNIVERSAL], [" \n ", UNIVERSAL], ["\n    code", UNIVERSAL]);
  assert.equal(compose(prompt.blocks, []).text, "A\n\n    code");
});

test("labelling words inside a sentence adds no line breaks", () => {
  const [block] = makePrompt(["Test it in a browser now.", UNIVERSAL]).blocks;
  const labelled = relabel(block, 7, 20, "javascript", true);
  assert.deepEqual(labelled.pieces, [
    { labels: [UNIVERSAL], text: "Test it" },
    { labels: ["javascript"], text: " in a browser" },
    { labels: [UNIVERSAL], text: " now." },
  ]);
  assert.equal(compose([labelled], ["javascript"]).text, "Test it in a browser now.");
  assert.equal(compose([labelled], []).text, "Test it now.");
});

test("random selections: ticked gives the original, unticked removes it, Universal restores it", () => {
  const random = randomFrom(1);
  const words = ["use", "uv", " ", "\n", "\n\n", "é", "- x", "."];
  for (let round = 0; round < 3000; round += 1) {
    const text = Array.from({ length: 1 + random(12) }, () => words[random(words.length)]).join("");
    const [block] = makePrompt([text, UNIVERSAL]).blocks;
    const start = random(text.length);
    const end = start + 1 + random(text.length - start);
    const labelled = relabel(block, start, end, "python", true);
    const without = makePrompt([text.slice(0, start) + text.slice(end), UNIVERSAL]).blocks;
    assert.equal(blockText(labelled), text);
    assert.equal(compose([labelled], ["python"]).text, compose([block], []).text);
    assert.equal(compose([labelled], []).text, compose(without, []).text);
    assert.deepEqual(relabel(labelled, start, end, UNIVERSAL, true).pieces, block.pieces);
  }
});

test("the last label can't be removed, and Universal and variants replace each other", () => {
  const [block] = makePrompt(["Text", "python"]).blocks;
  const all = [0, 4];
  assert.equal(relabel(block, ...all, "python", false), null);
  const both = relabel(block, ...all, "javascript", true);
  assert.deepEqual(both.pieces[0].labels, ["python", "javascript"]);
  assert.deepEqual(relabel(both, ...all, "python", false).pieces[0].labels, ["javascript"]);
  const universal = relabel(both, ...all, UNIVERSAL, true);
  assert.deepEqual(universal.pieces[0].labels, [UNIVERSAL]);
  assert.equal(relabel(universal, ...all, UNIVERSAL, false), null);
  assert.deepEqual(relabel(universal, ...all, "python", true).pieces[0].labels, ["python"]);
});

test("an empty block can be labelled", () => {
  const [block] = makePrompt(["", UNIVERSAL]).blocks;
  assert.deepEqual(relabel(block, 0, 0, "python", true).pieces, [{ labels: ["python"], text: "" }]);
});

test("a label is on, off or mixed for a selection", () => {
  const block = { pieces: [{ labels: ["python"], text: "ab" }, { labels: ["python", "javascript"], text: "cd" }] };
  assert.equal(labelState(block, 0, 4, "python"), "on");
  assert.equal(labelState(block, 0, 4, "javascript"), "mixed");
  assert.equal(labelState(block, 0, 2, "javascript"), "off");
  assert.equal(labelState(block, 2, 4, "javascript"), "on");
});

test("selecting whole lines takes the line break too, so leaving them out leaves no gap", () => {
  const cut = (text, part) => {
    const start = text.indexOf(part);
    const [from, to] = snapToLines(text, start, start + part.length);
    return text.slice(0, from) + text.slice(to);
  };
  assert.equal(cut("- a\n- b\n- c", "- b"), "- a\n- c");
  assert.equal(cut("One\n\nTwo\n\nThree", "Two"), "One\n\nThree");
  assert.equal(cut("Test it now", "it "), "Test now");
  assert.equal(cut("One two\nThree", "two"), "One \nThree");
});

test("typing changes only the text around the caret and keeps labels", () => {
  const block = { pieces: [{ labels: [UNIVERSAL], text: "ab" }, { labels: ["python"], text: "bc" }] };
  // Typing "b" at the end of the first piece must not land in the second, although the letters look alike.
  assert.deepEqual(editText(block, "abbbc", 3).pieces.map((piece) => piece.text), ["abb", "bc"]);
  assert.deepEqual(editText(block, "xabbc", 1).pieces.map((piece) => piece.text), ["xab", "bc"]);
  assert.deepEqual(editText(block, "abbcx", 5).pieces.map((piece) => piece.text), ["ab", "bcx"]);
  // Replacing a selection across both pieces: the new text joins the first.
  assert.deepEqual(editText(block, "aXc", 2).pieces.map((piece) => piece.text), ["aX", "c"]);
  // Replacing exactly the labelled text keeps its label.
  assert.deepEqual(editText(block, "abXY", 4).pieces.map((piece) => piece.text), ["ab", "XY"]);
  // Deleting a labelled piece removes it. Deleting everything keeps one empty, labelled piece.
  assert.deepEqual(editText(block, "ab", 2).pieces, [{ labels: [UNIVERSAL], text: "ab" }]);
  assert.deepEqual(editText(block, "", 0).pieces, [{ labels: [UNIVERSAL], text: "" }]);
});

test("random edits always give exactly the typed text", () => {
  const random = randomFrom(2);
  let block = { pieces: [{ labels: [UNIVERSAL], text: "aabb" }, { labels: ["python"], text: "bbaa" }] };
  for (let round = 0; round < 3000; round += 1) {
    const text = blockText(block);
    const from = random(text.length + 1);
    const to = text.length > 30 ? text.length : from + random(text.length - from + 1);
    const typed = "ab".repeat(random(3));
    const next = text.slice(0, from) + typed + text.slice(to);
    // Now and then report a wrong caret, as undo in the browser can.
    const caret = random(10) === 0 ? random(next.length + 1) : from + typed.length;
    block = editText(block, next, caret);
    assert.equal(blockText(block), next);
    if (random(5) === 0 && next.length > 1) block = relabel(block, 0, 1 + random(next.length), "python", true);
    if (random(5) === 0 && next.length > 1) block = relabel(block, 0, 1 + random(next.length), UNIVERSAL, true);
  }
});

test("a new variant can be empty or a copy that adds labels, not text", () => {
  const prompt = makePrompt(["Simple.", UNIVERSAL], ["Preregister.", "ai-research"], ["Use uv.", "python", "ai-research"]);
  const { prompt: withEmpty, id } = addVariant(prompt, { name: "Math", group: "Setups" });
  assert.equal(id, "math");
  assert.equal(compose(withEmpty.blocks, ["math"]).text, "Simple.");

  const { prompt: copied } = addVariant(prompt, { name: "Robotics", group: "Setups", copyOf: "ai-research" });
  assert.equal(copied.blocks.length, prompt.blocks.length);
  assert.equal(compose(copied.blocks, ["robotics"]).text, compose(prompt.blocks, ["ai-research"]).text);
  assert.equal(compose(copied.blocks, ["robotics", "ai-research"]).text, compose(prompt.blocks, ["ai-research"]).text);
});

test("variant names must be unique, not empty and not Universal, and any alphabet works", () => {
  const prompt = makePrompt(["Text", UNIVERSAL]);
  assert.throws(() => addVariant(prompt, { name: " PYTHON ", group: "G" }), /already a variant named/);
  assert.throws(() => addVariant(prompt, { name: "universal", group: "G" }), /built in/);
  assert.throws(() => addVariant(prompt, { name: "  ", group: "G" }), /needs a name/);
  assert.throws(() => updateVariant(prompt, "python", { name: "JavaScript", group: "G" }), /already a variant named/);

  let current = prompt;
  const ids = ["数学", "Математика", "C", "C++", "C#", "Référence"].map((name) => {
    const added = addVariant(current, { name, group: "G" });
    current = added.prompt;
    return added.id;
  });
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[a-z0-9-]+$/);
  assert.equal(ids.at(-1), "reference");
});

test("renaming or moving a variant keeps its text", () => {
  const prompt = makePrompt(["Use uv.", "python"]);
  const renamed = updateVariant(prompt, "python", { name: "Python 3", group: "Setups" });
  assert.equal(compose(renamed.blocks, ["python"]).text, "Use uv.");
  assert.deepEqual(renamed.variants[0], { id: "python", name: "Python 3", group: "Setups" });
  const names = (value) => value.variants.map((variant) => variant.name);
  assert.deepEqual(names(moveVariant(prompt, "python", 1)), ["JavaScript", "Python", "AI research"]);
  // It only moves within its group, so moving past the end changes nothing.
  assert.deepEqual(names(moveVariant(prompt, "javascript", 1)), names(prompt));
});

test("deleting a variant deletes only text that no other label keeps", () => {
  const prompt = makePrompt(["Simple.", UNIVERSAL], ["Use uv.", "python"], ["Seeds.", "python", "ai-research"]);
  const { prompt: after, removedTexts } = removeVariant(prompt, "python");
  assert.deepEqual(removedTexts, ["Use uv."]);
  assert.equal(compose(after.blocks, ["ai-research"]).text, "Simple.\n\nSeeds.");
  assertValidLabels(after);
});

test("the file format round-trips and matches what the server expects", () => {
  const file = {
    name: "Test",
    variants: VARIANTS,
    templates: [{ name: "Study", variants: ["python", "ai-research"] }],
    blocks: [
      { labels: [UNIVERSAL], text: "Test it" },
      { labels: ["python"], continues: true, text: " well" },
      { labels: ["python"], text: "Use uv." },
    ],
  };
  const prompt = fromFile(file);
  assert.deepEqual(prompt.blocks.map((block) => block.pieces.length), [2, 1]);
  assert.deepEqual(toFile(prompt), file);
  // A first block marked as continuing has nothing to continue, so it simply starts the first block.
  assert.equal(fromFile({ ...file, blocks: [{ labels: [UNIVERSAL], continues: true, text: "A" }] }).blocks.length, 1);
});

test("after any sequence of operations every text still has a valid label", () => {
  const random = randomFrom(3);
  for (let round = 0; round < 200; round += 1) {
    let prompt = makePrompt(["Simple code here.", UNIVERSAL], ["Use uv.", "python"], ["Seeds.", "python", "ai-research"]);
    for (let step = 0; step < 25; step += 1) {
      const labels = [UNIVERSAL, ...prompt.variants.map((variant) => variant.id)];
      const pick = (items) => items[random(items.length)];
      const action = random(4);
      if (action === 0 && prompt.variants.length < 8) {
        const copyOf = random(2) ? pick(labels.slice(1)) : undefined;
        prompt = addVariant(prompt, { name: `New ${round} ${step}`, group: "Setups", copyOf }).prompt;
      } else if (action === 1 && random(3) === 0 && prompt.variants.length > 0) {
        prompt = removeVariant(prompt, pick(labels.slice(1))).prompt;
      } else if (prompt.blocks.length > 0) {
        const index = random(prompt.blocks.length);
        const { length } = blockText(prompt.blocks[index]);
        const start = random(length);
        const changed = relabel(prompt.blocks[index], start, start + 1 + random(length - start), pick(labels), random(3) > 0);
        if (changed) prompt = { ...prompt, blocks: prompt.blocks.with(index, changed) };
      }
      assertValidLabels(prompt);
    }
  }
});

test("isIncluded dims exactly the text that is left out", () => {
  assert.ok(isIncluded({ labels: [UNIVERSAL], text: "" }, []));
  assert.ok(isIncluded({ labels: ["python", "javascript"], text: "" }, ["javascript"]));
  assert.ok(!isIncluded({ labels: ["python"], text: "" }, ["javascript"]));
});

test("a block counts as a repeat only if no output uses it", () => {
  const { blocks } = makePrompt(["Same.", "python"], ["Same.", "javascript"], ["Other.", "ai-research"]);
  const merged = [compose(blocks, ["python", "javascript"])];
  const separate = [compose(blocks, ["python"]), compose(blocks, ["javascript"])];
  assert.deepEqual([...repeatedBlocks(merged)], [1]);
  assert.deepEqual([...repeatedBlocks(separate)], []);
});

test("templates remember ticked variants by name, and can be changed and deleted", () => {
  const before = makePrompt(["All.", UNIVERSAL]);
  const saved = addTemplate(before, { name: " Web app ", variants: ["javascript"] });
  assert.deepEqual(saved.templates, [{ name: "Web app", variants: ["javascript"] }]);
  assert.deepEqual(before.templates, [], "the input stays unchanged, so undo works");

  // Renaming to the same name in other letters is fine, and the order of the templates stays.
  const two = addTemplate(saved, { name: "Study", variants: ["ai-research"] });
  const changed = updateTemplate(two, "Web app", { name: "WEB APP", variants: ["python", "javascript"] });
  assert.deepEqual(changed.templates.map(({ name }) => name), ["WEB APP", "Study"]);
  assert.deepEqual(changed.templates[0].variants, ["python", "javascript"]);
  assert.deepEqual(removeTemplate(changed, "WEB APP").templates.map(({ name }) => name), ["Study"]);
});

test("template names must be unique and not empty", () => {
  const prompt = addTemplate(makePrompt(["All.", UNIVERSAL]), { name: "Study", variants: [] });
  assert.throws(() => addTemplate(prompt, { name: "  ", variants: [] }), /needs a name/);
  assert.throws(() => addTemplate(prompt, { name: "STUDY ", variants: [] }), /already a template named STUDY/);
  const two = addTemplate(prompt, { name: "Other", variants: [] });
  assert.throws(() => updateTemplate(two, "Other", { name: "study", variants: [] }), /already a template/);
});

test("deleting a variant takes it out of the templates, and renaming it changes nothing", () => {
  const prompt = addTemplate(makePrompt(["All.", UNIVERSAL]), { name: "Study", variants: ["python", "ai-research"] });
  assert.deepEqual(removeVariant(prompt, "python").prompt.templates, [{ name: "Study", variants: ["ai-research"] }]);
  assert.deepEqual(updateVariant(prompt, "python", { name: "Py", group: "G" }).templates, prompt.templates);
});

test("a template is in use when exactly its variants are ticked, in any order", () => {
  const template = { name: "Study", variants: ["python", "ai-research"] };
  assert.ok(isTicked(template, ["ai-research", "python"]));
  assert.ok(!isTicked(template, ["python"]));
  assert.ok(!isTicked(template, ["python", "ai-research", "javascript"]));
});

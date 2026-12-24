// Checks the content of the starter prompt by composing it exactly as the page does.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

import { blockText, compose, fromFile } from "../src/prompt_editor/static/prompt-model.js";

// Node can't read YAML, so the project's own Python turns the file into JSON.
const toJson = "import json, yaml; print(json.dumps(yaml.safe_load(open('prompts/coding.yaml', encoding='utf-8'))))";
const prompt = fromFile(JSON.parse(execFileSync("uv", ["run", "--no-sync", "python", "-c", toJson], { encoding: "utf-8" })));
const ids = prompt.variants.map((variant) => variant.id);
const output = (...ticked) => compose(prompt.blocks, ticked).text;

/** Every way to tick the variants, including none and all. */
const combinations = Array.from({ length: 2 ** ids.length }, (_, bits) => ids.filter((_, index) => bits & (1 << index)));

test("no combination of variants repeats a block", () => {
  for (const ticked of combinations) {
    const { text, repeats } = compose(prompt.blocks, ticked);
    assert.equal(repeats.size, 0, `repeated block for ${ticked}`);
    for (const block of prompt.blocks) {
      const part = compose([block], ticked).text;
      if (part !== "") assert.equal(text.split(part).length, 2, `${ticked}: "${part.slice(0, 60)}" must appear once`);
    }
  }
});

test("no combination leaves a heading without text", () => {
  for (const ticked of combinations) assert.doesNotMatch(output(...ticked), /^## .*\s*(?=\n## |$(?![\s\S]))/m, `${ticked}`);
});

test("uv is only for Python setups, and React only for JavaScript and web", () => {
  const having = (phrase) => ids.filter((id) => output(id).includes(phrase));
  assert.deepEqual(having("Use uv."), ["python", "ai-research", "ai-engineering", "python-scripting"]);
  assert.deepEqual(having("React"), ["javascript", "web-dev"]);
});

test("every variant adds text of its own", () => {
  for (const id of ids) assert.ok(output(id).length > output().length, id);
});

test("no block is empty", () => {
  for (const block of prompt.blocks) assert.notEqual(blockText(block).trim(), "");
});

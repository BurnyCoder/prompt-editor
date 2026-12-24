// Checks the content of the two included prompts by composing them exactly as the page does.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

import { blockText, compose, fromFile } from "../src/prompt_editor/static/prompt-model.js";

// Node can't read YAML, so the project's own Python turns the files into JSON.
const toJson = `
import json, yaml
print(json.dumps([yaml.safe_load(open(f"prompts/{name}.yaml", encoding="utf-8")) for name in ["coding", "claude-md-full"]]))`;
const files = JSON.parse(execFileSync("uv", ["run", "--no-sync", "python", "-c", toJson], { encoding: "utf-8" }));

for (const prompt of files.map(fromFile)) {
  const ids = prompt.variants.map((variant) => variant.id);
  const output = (...ticked) => compose(prompt.blocks, ticked).text;
  /** Every way to tick the variants, including none and all. */
  const combinations = Array.from({ length: 2 ** ids.length }, (_, bits) => ids.filter((_, index) => bits & (1 << index)));

  test(`${prompt.name}: no combination of variants repeats a block`, () => {
    for (const ticked of combinations) {
      const { text, repeats } = compose(prompt.blocks, ticked);
      assert.equal(repeats.size, 0, `repeated block for ${ticked}`);
      for (const block of prompt.blocks) {
        const part = compose([block], ticked).text;
        if (part !== "") assert.equal(text.split(part).length, 2, `${ticked}: "${part.slice(0, 60)}" must appear once`);
      }
    }
  });

  test(`${prompt.name}: no combination leaves a heading without text, or text without its heading`, () => {
    for (const ticked of combinations) {
      assert.doesNotMatch(output(...ticked), /^## .*\s*(?=\n## |$(?![\s\S]))/m, `${ticked}`);
      for (const block of prompt.blocks.filter((block) => blockText(block).startsWith("## "))) {
        assert.match(compose([block], ticked).text, /^(## |$(?![\s\S]))/, `${ticked}`);
      }
    }
  });

  test(`${prompt.name}: every variant adds text of its own`, () => {
    for (const id of ids) assert.ok(output(id).length > output().length, id);
  });

  test(`${prompt.name}: no block is empty`, () => {
    for (const block of prompt.blocks) assert.notEqual(blockText(block).trim(), "");
  });

  test(`${prompt.name}: no combination repeats a sentence or leaves a gap where words are left out`, () => {
    for (const ticked of combinations) {
      const text = output(...ticked);
      // A space before a comma is only a gap after a plain word. After links and paths the original has some.
      assert.doesNotMatch(text, /\S {2,}\S|\s[a-z]+ [,.;:](?!\w)|, ?[,.]|\( |\band (?:and|etc)\b/, `${ticked}`);
      for (const section of text.split(/^(?=## )/m)) {
        // The run order of AI research repeats some steps on purpose, once per round of training.
        if (section.startsWith("## Order of work") && ticked.includes("ai-research")) continue;
        const lines = section.split("\n").filter((line) => line.trim() !== "");
        assert.equal(new Set(lines).size, lines.length, `${ticked}: a line appears twice in ${lines[0]}`);
      }
    }
  });

  test(`${prompt.name}: AI research keeps the specialised wording, and other setups get the general one`, () => {
    const original = "literature review of papers, GitHub repos, Hugging Face, Kaggle, guides, forums";
    const general = "literature review of papers, GitHub repos, guides, forums";
    for (const ticked of combinations) {
      const special = ticked.includes("ai-research") || ticked.includes("ai-engineering");
      assert.ok(output(...ticked).includes(special ? original : general), `${ticked}`);
      assert.ok(!output(...ticked).includes(special ? general : original), `${ticked}`);
    }
  });

  test(`${prompt.name}: every combination ends its order of work with a critical review of its own work`, () => {
    for (const ticked of combinations) {
      const order = output(...ticked).split("## Order of work\n\n")[1]?.split("\n\n## ")[0] ?? "";
      assert.match(order, /^(?:First|When)/, `${ticked}: the first step must not start with "After that"`);
      assert.ok(order.includes("red team yourself, adversarially review yourself."), `${ticked}`);
      assert.equal(order.includes("Like a NeurIPS reviewer."), ticked.includes("ai-research"), `${ticked}`);
      // A single-file script shouldn't get a reports folder.
      const onlyScript = ticked.every((id) => id === "python-scripting");
      assert.equal(order.includes("reports/reviews folder"), !onlyScript, `${ticked}`);
    }
  });

  test(`${prompt.name}: uv is only for Python setups, and React only for JavaScript and web`, () => {
    const having = (phrase) => ids.filter((id) => output(id).includes(phrase));
    assert.deepEqual(having("Use uv."), ["python", "ai-research", "ai-engineering", "python-scripting"]);
    // The full CLAUDE.md doesn't mention React, and so has no JavaScript variant either.
    assert.deepEqual(having("React"), ids.includes("javascript") ? ["javascript", "web-dev"] : []);
  });
}

test("the Everything template gives the complete CLAUDE.md", () => {
  const { blocks, templates } = fromFile(files[1]);
  const { variants } = templates.find(({ name }) => name === "Everything");
  // Composing drops spaces at the end of a block, and nothing else.
  assert.equal(compose(blocks, variants).text, blocks.map((block) => blockText(block).trimEnd()).join("\n\n"));
});

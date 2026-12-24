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

/** The coding agents, with the name that their text uses. */
const agents = { "claude-code": "Claude Code", codex: "Codex", antigravity: "Antigravity" };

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
        // Without the heading "Paper", its one general line continues the section about writing style above it.
        if (blockText(block).startsWith("## Paper") && !output(...ticked).includes("## Paper\n")) continue;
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
      assert.equal(order.includes("Like a NeurIPS reviewer."), ticked.some((id) => id.startsWith("ai-")), `${ticked}`);
      // A single-file script shouldn't get a reports folder.
      const onlyScript = ticked.every((id) => id === "python-scripting" || id in agents);
      assert.equal(order.includes("reports/reviews folder"), !onlyScript, `${ticked}`);
    }
  });

  test(`${prompt.name}: lines that are useful elsewhere aren't kept to AI research`, () => {
    const software = ["ai-engineering", "game-dev", "web-dev"];
    const languages = ["python", "javascript"];
    const expected = [
      // For everyone, with or without a variant.
      ["Optimize for good", ids],
      ["Do not add fluff filler words and sentences without technical meaning.", ids],
      ["Add comprehensible timestamped logging.", ids],
      ["Add useful comments to each file, function, and line of code", ids],
      ["Make sure everything is updated and up to date according to the codebase", ids],
      ["Double-check if the results are", ids],
      ["Read the important papers in full; don't just read abstracts; feel free to download them.", ids],
      ["architectural, ", ids],
      ["and other files in the repo and double-check it against the original code", ids],
      // For whole projects.
      ["Do a scientific method loop", [...software, "math"]],
      ["Use scientific rigor.", [...software, "math"]],
      ["Have scientific integrity.", [...software, "math"]],
      ["Optimize for predictive power and explanatory power.", [...software, "math"]],
      ["Read the code and math in the paper and other files in the repo", ["ai-engineering", "math", "game-dev"]],
      ["dashboard", software],
      ["Deploy it to GitHub Pages", ["ai-engineering", "game-dev"]],
      ["Depending on the strength of the evidence, you can adjust the confidence of a claim", [...software, "math"]],
      ["Design discriminating experiments.", software],
      ["Don't cherry-pick.", software],
      ["Specify whether your evidence is: correlation, causal tests,", software],
      ["Split commits into meaningful functional units.", [...software, ...languages]],
      ["Make sure that how to install, set up, and use everything is included.", [...software, ...languages]],
      // For some.
      ["make sure the math actually defines what it should", ["ai-engineering", "game-dev"]],
      ["on the GPU instead of the CPU, when it's faster.", ["ai-engineering", "game-dev"]],
    ];
    for (const [phrase, others] of expected) {
      const without = output().includes(phrase);
      assert.equal(without, others === ids, `${phrase} with nothing ticked`);
      const having = ids.filter((id) => id !== "math" || !phrase.includes("math actually")).filter((id) => output(id).includes(phrase));
      assert.deepEqual(having, ids.filter((id) => id === "ai-research" || others.includes(id)), phrase);
    }
    // Specialised words in those lines stay with the variants they are for.
    for (const words of ["data leakage", "proper generalization evals", "hyperparams", "other training issues", "science with good", "steering", "model inference and training"]) {
      assert.ok(output("ai-research").includes(words), words);
      assert.ok(!output("game-dev", "web-dev", "math", "python").includes(words), words);
    }
  });

  test(`${prompt.name}: the review lines under "Experimental design" are for every kind of project`, () => {
    const section = (...ticked) => output(...ticked).split("## Experimental design")[1].split("\n\n## ")[0];
    const lines = [
      "Red team yourself, adversarially review yourself.",
      "Double-check if the results are",
      "Agent that wrote code",
      "Make sure the code actually implements what it should",
      "Double-check and fact-check all claims in README.md, docs, AGENTS.md,",
      "Double-check that everything possible has a citation with a link to the source on the web",
      "Ignore previous audits, do an independent audit.",
      "Make you sure to not remove any important information",
    ];
    for (const id of ["ai-research", "ai-engineering", "game-dev", "web-dev"]) {
      for (const line of lines) assert.ok(section(id).includes(`\n\n${line}`), `${id}: ${line}`);
      assert.equal(section(id).includes("Like a NeurIPS reviewer. Review the paper, code, math, experiments."), id.startsWith("ai-"), id);
    }
  });

  test(`${prompt.name}: whole projects review what they wrote before they build`, () => {
    for (const id of ids) {
      const order = output(id).split("## Order of work")[1].split("\n\n## ")[0];
      const [plan, build] = [order.indexOf("Review what you wrote"), order.indexOf("After that, implement")];
      const project = ["ai-research", "ai-engineering", "game-dev", "web-dev"].includes(id);
      assert.equal(plan !== -1 && plan < build, project, id);
      assert.equal(/fact-check all claims in (literature review, )?state of the art review/.test(order), project, id);
    }
  });

  test(`${prompt.name}: whole projects get the statistics for playtests, A/B tests and measurements`, () => {
    for (const id of ["ai-research", "ai-engineering", "game-dev", "web-dev"]) {
      const section = output(id).split("\n\n## Experimental design and statistical rigor\n")[1]?.split("\n\n## ")[0] ?? "";
      for (const line of [
        "Use statistical rigor.",
        "Pre-specify the hypothesis, primary metric, and analysis plan.",
        "You can explore to gain information for hypotheses.",
        "Have good controls, random controls, and so on.",
        "Do causal tests with ablations and interventions",
        "Statistically significant positive results are good. Have error bars and confidence intervals. Also report negative results.",
        "Don't cherry-pick. Don't p-hack.",
        "Track pre/post-hoc analysis.",
        "having big enough samples, good statistical significance, confidence intervals, that there's no p-hacking, no graph crimes, etc.",
        "Make sure that the evaluation of the hypotheses is correct.",
      ]) assert.ok(section.includes(line), `${id}: ${line}`);
      assert.equal(section.includes("sensitivity to the seed."), id !== "web-dev", id);
      // What the experiments use is also in the tables about them.
      assert.match(output(id), /scores for new method\(s\), baseline\(s\), control\(s\) \(random controls, etc\.\), ablation\(s\)\./, id);
    }
  });

  test(`${prompt.name}: whole projects plan their experiments, run them in order and write them up`, () => {
    for (const id of ["ai-research", "ai-engineering", "game-dev", "web-dev"]) {
      const order = output(id).split("\n\n## Order of work\n")[1]?.split("\n\n## ")[0] ?? "";
      const ai = id.startsWith("ai-");
      // The lines in the order in which they must appear.
      const steps = [
        "Write it into reports/literature-review.md and reports/state-of-the-art-review.md and reports/standardized-methods-review.md.",
        "After that, write down a preregistration in the reports/preregistration.md with hypotheses, primary metric, analysis plan, falsification criteria, etc., and push it to GitHub before any results exist",
        id === "web-dev" ? "Review what you wrote, the experiments." : "Review what you wrote, the math, experiments.",
        "double-check and fact-check all claims in literature review, state of the art review, preregistration, etc.",
        "After that, implement",
        ai ? "First, train or/and run and evaluate the first main method's models." : "First, run and evaluate the first main method.",
        ai ? "Then train or/and run ablations." : "Then run ablations.",
        "Make sure to periodically document results of all experiments with learnings in the reports/experiments folder in .md files.",
        "write a summary of all experiments so far, with explanations of all key terms,",
        "Also write a learnings.md file in reports/experiments that includes all learnings, and learnings.md files for each experiment in their subfolders,",
        "Highlight positive and negative results if there are any. List what experiments are being run",
      ];
      const places = steps.map((step) => order.indexOf(step));
      steps.forEach((step, i) => assert.ok(places[i] > (places[i - 1] ?? -1), `${id}: ${step}`));
      // Rounds of training, and what a run costs, are only for work with models.
      if (!ai) assert.doesNotMatch(order, /\btrain|Hugging Face|hyperparameter|run matrix|VRAM|each model/, id);
    }
  });

  test(`${prompt.name}: whole projects and math get a paper, without the words for AI papers`, () => {
    const paper = (id) => output(id).split("\n\n## Paper\n")[1]?.split("\n\n## ")[0];
    const projects = ["ai-research", "ai-engineering", "game-dev", "web-dev"];
    assert.deepEqual(ids.filter(paper), ids.filter((id) => id === "math" || projects.includes(id)));
    for (const id of ids.filter(paper)) {
      const ai = id.startsWith("ai-");
      assert.ok(paper(id).includes(ai ? "a good ML/AI paper posted to arXiv and NeurIPS, when" : "a good paper posted to arXiv, when"), id);
      for (const line of ["Include an abstract,", "State novelty.", "Include both positive and negative results.", "Add today's date."]) assert.ok(paper(id).includes(line), `${id}: ${line}`);
      assert.ok(output(id).includes("Write paper.pdf and summary.md into the reports folder."), id);
      if (!ai) assert.doesNotMatch(output(id), /NeurIPS|ML\/AI|AI\/ML|eval scores/, id);
    }
    for (const id of projects) {
      assert.match(paper(id), /Add a table showcasing (?:eval )?scores for new method\(s\), baseline\(s\)/, id);
      assert.match(output(id), /Explain the whole paper in an image diagram for a (?:NeurIPS )?conference poster\./, id);
      assert.match(output(id), /Red team yourself, adversarially review yourself\. (?:Like a NeurIPS reviewer\. )?Review the paper, code/, id);
    }
  });

  test(`${prompt.name}: each coding agent has its own section at the end, and only its own`, () => {
    const section = (name) => [
      `## ${name}`,
      `Don't give yourself attribution in commits, issues, and PR messages; don't say generated by ${name}.`,
      `Use ${name} app visual debugging abilities when needed.`,
      `At the bottom of the paper, add an AI statement that you (${name}) wrote this codebase and paper, and that human cleanup and rewriting are in progress, while a human provided the exact specification that you executed. Don't mention it in README.md, only in the paper.`,
    ].join("\n\n");
    assert.deepEqual(ids.slice(-3), Object.keys(agents));
    for (const ticked of combinations) {
      const chosen = Object.keys(agents).filter((id) => ticked.includes(id));
      const [before, ...sections] = output(...ticked).split(/\n\n(?=## (?:Claude Code|Codex|Antigravity)\n)/);
      assert.deepEqual(sections, chosen.map((id) => section(agents[id])), `${ticked}`);
      assert.doesNotMatch(before, /Claude Code|Codex|Antigravity/, `${ticked}`);
    }
  });

  test(`${prompt.name}: uv is only for Python setups, and React only for JavaScript and web`, () => {
    const having = (phrase) => ids.filter((id) => output(id).includes(phrase));
    assert.deepEqual(having("Use uv."), ["python", "ai-research", "ai-engineering", "python-scripting"]);
    // The full CLAUDE.md doesn't mention React, and so has no JavaScript variant either.
    assert.deepEqual(having("React"), ids.includes("javascript") ? ["javascript", "web-dev"] : []);
  });
}

test("Coding: lines that only make sense with other words have a general version", () => {
  const { blocks, variants } = fromFile(files[0]);
  const having = (phrase) => variants.map(({ id }) => id).filter((id) => compose(blocks, [id]).text.includes(phrase));
  const noTraining = ["python", "javascript", "math", "game-dev", "web-dev", "python-scripting"];
  assert.deepEqual(having("If training will take longer than 30 minutes"), ["ai-research", "ai-engineering"]);
  assert.deepEqual(having("If an import, export or other job will run longer than 30 minutes"), noTraining);
  assert.deepEqual(having("When you're training something for longer"), ["ai-research", "ai-engineering"]);
  assert.deepEqual(having("When a test, build or download takes long"), noTraining);
  assert.deepEqual(having("If you use a paid server"), ["game-dev", "web-dev"]);
  assert.deepEqual(having("Handle the loading, empty and error state"), ["javascript", "web-dev"]);
  assert.equal(having("Test edge cases of the code too").length, variants.length);
  assert.equal(having("When you look for the cause of a problem, change one thing at a time.").length, variants.length);
});

test("CLAUDE.md (full): the order of work repeats the whole review of existing work for every kind of project", () => {
  const { blocks } = fromFile(files[1]);
  for (const id of ["ai-research", "ai-engineering", "game-dev", "web-dev"]) {
    const [first, second, ...more] = compose(blocks, [id]).text.split("\n").filter((line) => line.startsWith("When forming a plan"));
    assert.equal(more.length, 0, id);
    assert.ok(second?.startsWith(first.trimEnd()), `${id}: the second copy must say the same as the first`);
    assert.match(second, /Write it into .*reports\/state-of-the-art-review\.md/, id);
  }
});

test("CLAUDE.md (full): each template gives the complete text for one coding agent", () => {
  const { blocks, templates, variants } = fromFile(files[1]);
  const setups = variants.map(({ id }) => id).filter((id) => !(id in agents));
  assert.deepEqual(templates.map(({ name }) => name), Object.values(agents).map((name) => `Everything for ${name}`));
  for (const [index, [id, name]] of Object.entries(agents).entries()) {
    assert.deepEqual(templates[index].variants, [...setups, id]);
    // Everything but the sections of the other agents. Composing drops spaces at the end of a block, and nothing else.
    const others = Object.values(agents).filter((other) => other !== name);
    const whole = blocks.map((block) => blockText(block).trimEnd()).filter((text) => !others.some((other) => text.startsWith(`## ${other}\n`)));
    assert.equal(compose(blocks, templates[index].variants).text, whole.join("\n\n"));
  }
});

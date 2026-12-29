# Prompt editor

If you use AI tools, you probably keep prompts that are almost the same. A Python prompt and a JavaScript prompt both say "write simple code", but only one says "use uv" and only the other says "use React". With separate copies, every change to the common part has to be made several times.

This app keeps them as one prompt. You label its text: **Universal** for text that always applies, or one or more **variants** such as Python or Web dev. Then you tick the variants you need and copy the finished prompt. Combinations you use often can be saved as templates.

It runs on your own computer. Each prompt is a readable text file in a folder you choose, and nothing is sent anywhere.

![The editor: templates and variant checkboxes at the top, labelled text in the middle, the finished prompt on the right](docs/screenshot.jpg)

## Start

You need [uv](https://docs.astral.sh/uv/getting-started/installation/), which also installs Python if it's missing.

**On Windows**, double-click `Start Prompt Editor.cmd` in the project folder. Keep the command window open while you use the editor.

You can also clone and start the app from a terminal on any platform.

```
git clone https://github.com/BurnyCoder/prompt-editor
cd prompt-editor
uv run prompt-editor
```

The page opens at http://127.0.0.1:8765. Stop the app with Ctrl+C in the terminal.

## Use

| To do this | Do that |
|---|---|
| Get a prompt | Tick variants on top, then **Copy** on the right |
| Get one prompt per variant | Switch the output from **Merged** to **Separate** |
| Save what's ticked | **+ Save ticked as template**, then give it a name |
| Tick a saved combination again | Click the template |
| Rename, update or delete a template | ✎ on the template |
| Label part of a text | Select it, then tick a label in the bar at the bottom, or type a new one |
| Label a whole block | Click the labels under it |
| Add your own variant | **+ Add** next to a group. It can start with the same text as an existing variant |
| Rename, move or delete a variant | ✎ on the variant |
| Write a new prompt | **+ New prompt**, then type or paste. It starts as one Universal block |
| Undo or redo | Ctrl+Z, Ctrl+Y |
| Switch to a light page | **Light mode** under the list of prompts |
| Label without a mouse | Shift+arrows to select, Alt+L to reach the labels, Esc to go back |

Changes are saved as you type.

### Label rules

- Every text has at least one label. The last one can't be removed, only replaced.
- Universal text is always included, so Universal can't be combined with other labels.
- Text can have several labels. If more than one of them is ticked, the text still appears only once.
- Labels, variant names and template names can't be duplicated within a prompt.
- If two blocks with the same text end up in the same output, the second is left out and marked as a repeat.

For example, with "Use uv." labelled Python and AI research:

| Ticked | "Use uv." appears |
|---|---|
| nothing | not at all |
| Python | once |
| AI research | once |
| both | once |

## The included prompts

`prompts/coding.yaml` is a Coding prompt with eleven variants:

- **Languages:** Python, JavaScript
- **Setups:** AI research, AI engineering, Math, Game dev, Web dev, Basic Python scripting
- **Coding agents:** Claude Code, Codex, Antigravity

Tick a setup and the coding agent you use to get a complete prompt. [Where its text comes from](docs/starter-prompt-sources.md)

`prompts/claude-md-full.yaml` is the complete `CLAUDE.md` that most of the Coding prompt was made from. It has the same variants and labels as Coding, except JavaScript, which it doesn't mention. It has a template with everything for each coding agent. **Everything for Claude Code** gives the whole file, and the other two do the same for Codex and Antigravity.

In both, much of the text was written for AI research. Where it is useful elsewhere too, the other variants get it without the specialised words. For example, only the AI variants search "Hugging Face, Kaggle" in the review of existing work. AI research always gives the original wording, also when you tick it together with others.

Both contain the author's own name, email and folder paths. Change those before you use the prompts yourself.

## Your files

Prompts are YAML files in `prompts/`, one per prompt. You can also edit them with other tools. If a file changes while you have unsaved edits, the app asks which version to keep instead of overwriting it. Deleted prompts move to `prompts/.trash/`. [File format](docs/file-format.md)

**Git ignores your own prompts.** Only `coding.yaml` and `claude-md-full.yaml` are tracked, so your prompts aren't published if you push a copy of this repo. Changes to those two are.

To keep a history of private prompts, put them in a private repo. Copy `.env.example` to `.env` and set:

| Setting | Meaning | Default |
|---|---|---|
| `PROMPTS_DIR` | Folder with the prompts | `prompts` |
| `PORT` | Port of the page | `8765` |

## How it works

```mermaid
flowchart LR
  subgraph Browser
    page["Page<br>app.js, block-editor.js"] --> model["Label and output logic<br>prompt-model.js"]
    page --> file["Saving and undo<br>prompt-file.js"]
  end
  subgraph Python
    api["Web API<br>app.py"] --> rules["Label rules<br>models.py"]
    api --> store["File access<br>storage.py"]
  end
  file <-->|"prompt and file version"| api
  store <--> yaml[("prompts/*.yaml")]
  model --> out["Finished prompt"]
```

1. The page asks the Python server for a prompt and gets its content and a version, which is a fingerprint of the file.
2. Ticking, labelling and composing all happen in the page, so the output updates at once.
3. Half a second after your last change, the page sends the prompt back with the version it knows. The server checks the label rules, refuses the save if the file has a different version by now, and otherwise replaces the file.

Including text if any of its labels is selected is the rule that [DITA](https://docs.oasis-open.org/dita/dita/v1.3/os/part1-base/archSpec/base/filtering.html), a standard for technical documentation, uses for the same problem.

**Built with** [FastAPI](https://fastapi.tiangolo.com/), [Pydantic](https://docs.pydantic.dev/), [PyYAML](https://pyyaml.org/) and [Vue](https://vuejs.org/guide/quick-start.html#using-vue-from-cdn). Vue is included in the repo, so the app works offline and needs no build step.

The server only accepts connections from your own computer. Log messages go to the terminal and to `logs/prompt-editor.log`.

## Develop

The tests need [Node.js](https://nodejs.org/) for the page's logic. There are no Node packages to install.

```
uv run pytest
node --test "tests/*.test.mjs"
```

## Similar tools

- [Composr](https://github.com/knid/composr) builds prompts from blocks with conditions. It needs a database and an account service.
- [Promptmetheus](https://docs.promptmetheus.com/prompts) has variants for each block instead of for the whole prompt.
- [Prompd](https://github.com/prompd/prompd-app) is a desktop app in which prompts inherit from each other.

## To do

- Search in and across prompts
- Placeholders to fill in when copying, such as a project name
- Save the output straight to a file such as `CLAUDE.md` or `AGENTS.md`

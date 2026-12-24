# File format

Each prompt is one YAML file, `prompts/<id>.yaml`. The id may contain `a-z`, `0-9` and `-`. The app picks it from the name when you create the prompt, and renaming the prompt later keeps the file name.

```yaml
name: Coding
variants:
- {id: python, name: Python, group: Languages}
- {id: web-dev, name: Web dev, group: Setups}
templates:
- name: Python web app
  variants: [python, web-dev]
blocks:
- labels: [universal]
  text: Write simple code.
- labels: [python]
  text: |-
    ## Python

    Use uv.
- labels: [universal]
  text: Test every change
- labels: [web-dev]
  continues: true
  text: ' in a real browser'
- labels: [universal]
  continues: true
  text: ' before you finish.'
```

With Web dev ticked, this gives:

```
Write simple code.

Test every change in a real browser before you finish.
```

## Fields

| Field | Meaning |
|---|---|
| `name` | Name shown in the app |
| `variants` | The checkboxes, in the order they are shown |
| `variants[].id` | Used in `labels`. Unique, with the same characters as a file id |
| `variants[].name` | Shown in the app. Unique, ignoring upper and lower case |
| `variants[].group` | Heading the checkbox appears under |
| `templates` | Saved combinations of ticked variants. Leave it out if there are none |
| `templates[].name` | Shown in the app. Unique, ignoring upper and lower case |
| `templates[].variants` | Ids of the variants it ticks. `[]` gives the Universal text only |
| `blocks` | The text, in the order of the output |
| `blocks[].labels` | `[universal]`, or one or more variant ids |
| `blocks[].text` | The text itself, usually Markdown |
| `blocks[].continues` | `true` joins the text to the block before it without a blank line. Leave it out otherwise |

The last three entries of the example are one block in the app. That is how a few labelled words inside a sentence are stored.

## Good to know

- A file that breaks a rule isn't changed. The app shows what is wrong, for example "block 2 has no label". It counts every entry under `blocks`, including those with `continues`.
- An entry can't have the same key twice, such as two `text` lines. Many YAML readers would silently drop the first one, so the app reports it instead.
- YAML comments are lost when the app saves the file.
- Which variants are ticked right now is stored in your browser, not in the file. Templates are in the file.

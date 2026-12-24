# Where the starter prompt's text comes from

Most of `prompts/coding.yaml` comes from the author's own instructions for coding agents, in their original wording. The full original is in `prompts/claude-md-full.yaml`. One paragraph that repeated an earlier section now refers to it instead. Some variants leave out words that only fit AI work.

Six sentences are general versions of specialised ones that couldn't just be shortened:

| New sentence | Based on | Variants |
|---|---|---|
| Resume an import, export or other job that runs longer than 30 minutes | Resuming training | All but AI research and AI engineering |
| Check on a test, build or download that takes long | Checking on training | All but AI research and AI engineering |
| Remove a paid server that isn't needed anymore | Removing a RunPod pod | Game dev, Web dev |
| Explain the whole project in an image diagram | Explaining the paper in one | AI engineering, Game dev, Web dev |
| Test edge cases of the code | Looking for counterexamples (Math) | Universal |
| Change one thing at a time when looking for a cause | Comparing versions (AI engineering) | Universal |

These sections are new. Facts were checked against the linked pages in December 2026. Everything without a link is general advice.

| Section | Statement | Source |
|---|---|---|
| Python scripts | `uv init --script`, `uv add --script` and `uv run` for single-file scripts with inline dependencies | [uv: running scripts](https://docs.astral.sh/uv/guides/scripts/) |
| JavaScript | `npm create vite@latest` with a template | [Vite: getting started](https://vite.dev/guide/) |
| JavaScript | Vite doesn't check types, so run `tsc --noEmit` | [Vite: features](https://vite.dev/guide/features.html) |
| JavaScript | `npm ci` fails instead of changing the lock file | [npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci) |
| Web development | WCAG 2.2, level AA | [W3C: WCAG overview](https://www.w3.org/WAI/standards-guidelines/wcag/) |
| Web development | Limits for the three Core Web Vitals, met by 75% of visits | [web.dev: Web Vitals](https://web.dev/articles/vitals) |
| Web development | Validate input on the server | [OWASP: input validation](https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html) |
| Game development | Multiply speeds by delta, and move physics bodies in `_physics_process` | [Godot: idle and physics processing](https://docs.godotengine.org/en/stable/tutorials/scripting/idle_and_physics_processing.html) |
| Game development | Input actions instead of fixed keys | [Godot: input events](https://docs.godotengine.org/en/stable/tutorials/inputs/inputevent.html) |
| Math | `simplify(a - b) == 0` instead of `a == b`, and `Rational(1, 2)` for fractions | [SymPy: gotchas](https://docs.sympy.org/latest/tutorials/intro-tutorial/gotchas.html) |
| AI engineering | Evals close to real use, with edge cases, graded automatically, many rather than few | [Claude docs: develop tests](https://platform.claude.com/docs/en/test-and-evaluate/develop-tests) |

React, TypeScript and Godot are starting choices. Change them to what you use.

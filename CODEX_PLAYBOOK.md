# Codex playbook for FDM Miniature Print Prep

Updated for the editor foundation release · 26 November 2026

Keep [PROJECT_SPEC.md](PROJECT_SPEC.md) at the GitHub repository root as the source of truth for product scope and acceptance criteria. Use this playbook to set up Codex and write one milestone prompt at a time. The prompts below are ready to paste when you are ready to open the corresponding task.

## Set up the repository instructions

Once you put these documents in the repo, paste the following block into the root `AGENTS.md`. If the repo already has one, merge in the relevant rules. Keep this file short and add real setup and test commands as the repository develops. Codex reads applicable `AGENTS.md` files when it starts a session. [OpenAI guide to AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md)

~~~markdown
# Project instructions

- Read PROJECT_SPEC.md and the current GitHub issue or task brief before editing. The spec owns product requirements. The issue selects the work and its acceptance criteria for this session.
- Deliver the smallest complete change that meets the brief. Preserve unrelated behavior and existing work. Use the current repository conventions.
- Keep geometry, file I/O, and support algorithms testable without the UI. Keep model processing on device and long mesh jobs off the main UI thread.
- Define the expected behavior and regression fixture before changing mesh logic. Cover units, transforms, handling of invalid input, and cancellation wherever the change affects them.
- Use the repository's recorded commands for formatting, lint, type checks, tests, and build. Verify through the normal import/edit/export path when applicable. Label every check that was skipped or could not run.
- Record performance claims with the fixture, hardware, browser, settings, and observed results. Treat simulated data and physical print observations as distinct evidence.
- Keep credentials, printer profiles containing private fields, and unlicensed model files outside the repository. Respect the project dependency and CI security practices.
- If evidence challenges an acceptance criterion, report it with a concrete alternative. Change the criterion only when the product decision is confirmed.
- Hand off with the outcome, changed files, checks run, and any remaining blocker. Keep proposed follow-up scope in the issue.
~~~

## Work one issue at a time

1. **Frame the task.** Specify the outcome, relevant files, evidence, constraints, and finish condition. Reference the spec by filename and section. Add an example input and expected output for geometry work.
2. **Use the current repo state.** Have Codex inspect existing code, checks, and recent changes before selecting an approach. Record the base commit or branch in the issue when it matters for reproducing results.
3. **Choose a useful increment.** Use one branch and one reviewable PR per change. For research, compare alternatives on the same case. For implementation, deliver one working path through the app.
4. **Verify before merging.** Review the diff and the actual test and benchmark results. For mesh work, keep the smallest failing fixture plus one realistic model where licensing permits. For supports, attach slicer observations and physical print results to the issue.
5. **Resume from GitHub.** Keep the spec current, record technical decisions with evidence in the repo, and leave unresolved work in issues. Carry the last verified result and any failure reproduction into the next Codex session. Change the spec in the same PR if the accepted requirement changes.

For day-to-day work, start with **GPT‑6.2 Sol at Medium**. Use **GPT‑6.2 Astra at High** for a specific kernel decision, repeated geometry failure, support algorithm design, or a milestone review with evidence to inspect. Open a fresh session for a focused review when you want an independent read of the diff. [OpenAI model selection guide](https://developers.openai.com/api/docs/guides/model-selection)

## Reusable milestone prompt

~~~text
Read AGENTS.md if present, PROJECT_SPEC.md, and the issue below. Inspect
the current repo and work within the scope of this task.

Issue and milestone: [issue link or milestone from PROJECT_SPEC.md]
Outcome: [one user-visible result or one decision supported by evidence]
Scope: [what this task includes and which behavior it should preserve]
Relevant context: [files, tests, decisions, and known issues]
Fixture or failure: [file/version, reproduction, observed vs expected]
Constraints: [supported inputs, performance budget, boundaries]

Done when:
1. [Observable acceptance criterion.]
2. [Regression or integration check, including expected result.]
3. [Required benchmark, slicer verification, or review evidence.]

Inspect first. Report any mismatch between the brief and the existing
code before making unrelated changes. Implement the smallest complete
increment. Run the applicable checks. Summarize the outcome, changed
files, exact checks and results, and remaining issues. When a criterion
is unverified, state exactly what evidence is missing.
~~~

For an iteration after a failed attempt, keep the same issue and append the actual fixture, command or UI steps, observed result, expected result, and the last verified commit. Ask Codex to isolate the cause and verify a focused correction. If the fix reveals a design tradeoff, add a short decision with the options, evidence, and consequence. Use the updated issue on the next attempt. [OpenAI guide to defining goals and finish conditions](https://developers.openai.com/cookbook/examples/codex/using_goals_in_codex)

## Paste-ready prompt · Manual hybrid-support pilot

~~~text
Read PROJECT_SPEC.md, AGENTS.md, and docs/CODE-MAP.md. Start from the current
test_branch. Define one manual placement workflow and a fixture with a face,
fingers, or folds that could be scarred during support removal.

Reuse world millimeters and the Z = 0 build plate. Propose editable tapered
contacts, clearance checks, and one shared path to the plate. Keep model and
support geometry independently selectable and exportable together in 3MF.

Record the fixture, reference printer profile, and expected toolpaths before
implementing. Verify edit, cancel, undo, and export through the browser. In
OrcaSlicer, confirm units, named objects, placement, and support clearances.
Compare physical print results only after defining the stock and tuned organic
baselines. Record which observations are from code, toolpaths, or prints.
~~~

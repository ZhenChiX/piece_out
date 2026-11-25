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

## Branch workflow

- Use `test_branch` for routine development and testing. Base task branches on `test_branch` and target it in routine pull requests.
- Reserve `main` for major milestones and deployments. Promote verified changes from `test_branch` through a pull request when a milestone or deployment is ready.

## Development commands

- Use the Node version in `.nvmrc`. Run `npm ci` and `npm run dev` from the repository root.
- Run `npm test`, `npm run build`, and `npm run test:browser` for the prototype. See `docs/M0-PROTOTYPE.md` for the dense benchmark and `docs/CODE-MAP.md` for module ownership.
- Document units, input/output shape, ownership, and assumptions when adding or changing geometry interfaces. Update the code map when files or responsibilities move.

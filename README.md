# FDM Miniature Print Prep

A browser-based tool for preparing detailed miniatures for FDM printing. The workflow is to open a mesh, inspect its scale and surface, adjust mesh density, split it into parts that print in better orientations, and export the results to a slicer. An experimental support tool will combine shared FDM-style branches with tapered, resin-inspired contact tips.

**Status** · M0 prototype. Open a binary STL, choose an X/Y/Z plane, and download two capped pieces. The roadmap and reference-machine release gates still apply.

[Project requirements and acceptance criteria](PROJECT_SPEC.md) · [Codex and GitHub workflow](CODEX_PLAYBOOK.md) · [Code map](docs/CODE-MAP.md) · [M0 procedure and results](docs/M0-PROTOTYPE.md)

## Run the prototype

Use Node 24.22.3 from `.nvmrc`. Work on `test_branch`.

~~~sh
npm ci
npm run dev
~~~

Open the address Vite prints. Select **Load sample** or open a closed binary STL. Choose the file's units before opening it, then set the cutting plane axis and position. Select **Split model** and download each side. Result coordinates and downloaded STL values use millimeters.

Run `npm test` for geometry checks, `npm run build` for strict type checks and a production build, and `npm run test:browser` for the production Chromium smoke test. On Linux the test defaults to `/usr/bin/chromium`. Set `CHROMIUM_PATH` to the executable if needed. If the cloud npm cache is outside a writable path, run `npm ci --cache /tmp/piece-out-npm`.

## Intended workflow

1. Open a binary or ASCII STL or a supported 3MF Core model from disk.
2. Check millimeter dimensions, triangle count, connected shells, and mesh health. Orient the model and preview any density change.
3. Split with a global plane. Later milestones add bounded local planes, curve and freehand cutters with depth previews, shell separation, and suggested cuts for connected meshes.
4. Export named pieces to STL or 3MF. Verify final orientation and toolpaths in OrcaSlicer.
5. In the hybrid support pilot, place tapered tips and export the support geometry alongside the print parts. Compare real prints against stock and tuned organic supports.

## Proposed tech stack

| Layer | Proposed choice | How it will be used |
| --- | --- | --- |
| App and build | **TypeScript, React, Vite, CSS** | Strict typing and a static production build. React owns the editor controls and UI state. Three.js owns rendering and camera interaction. [Vite](https://vite.dev/guide/) |
| 3D viewport | **Three.js** with WebGL and OrbitControls | Render a responsive preview, select parts, and show cutter gizmos and placement. Keep the editor's full-resolution mesh in a separate geometry layer. [Three.js](https://threejs.org/docs/) |
| Background work | **Web Workers, typed arrays, transferable buffers** | Perform parsing, analysis, cutting and exporting away from the main UI thread. Manage ownership of large buffers across stages. Benchmark with a worker configuration that runs without cross-origin isolation. [Vite worker bundling](https://vite.dev/guide/features.html#web-workers) |
| Solid geometry | **Manifold WASM** as the first kernel candidate | Test full-resolution plane splits, caps, and Boolean cutters on supported closed meshes. Measure conversion cost, peak memory, edge cases, and cancellation recovery before committing. [Manifold JavaScript/WASM API](https://manifoldcad.org/docs/jsapi/modules/manifold.html) |
| Mesh density | **meshoptimizer** as the decimation candidate, plus shape-preserving triangle subdivision | Compare target count, boundary preservation, deviation and mesh validity. Keep subdivision explicit and within the output budget. [Meshoptimizer JS API](https://github.com/zeux/meshoptimizer/blob/master/js/README.md) |
| STL | **Three.js STLLoader** as the initial parsing reference, with a worker-side I/O adapter | Validate size, counts, and units handling before handing geometry to the editor. Benchmark the reference path against a lean typed-array reader if conversion or memory overhead is material. Export binary STL with a unit convention documented in the spec. [STLLoader](https://threejs.org/docs/pages/STLLoader.html) |
| 3MF Core | **fflate** and a worker-compatible event-driven XML parser such as **saxes** as initial candidates | Read bounded ZIP/XML streams. Resolve the mesh, unit, component and build transforms in an explicit 3MF adapter, and verify supported round trips against OrcaSlicer. Evaluate the parser and writer on large 3MF fixtures before selecting them. [3MF Core](https://3mf.io/spec/core-v1-3-0/) · [fflate](https://github.com/101arrowz/fflate) · [saxes](https://github.com/lddubeau/saxes) |
| Quality and delivery | **Vitest, Playwright, ESLint, Prettier, GitHub Actions** | Geometry and file I/O unit tests, browser smoke tests, lint and formatting, locked builds, and release artifacts. Use OrcaSlicer and physical prints for integration and print-quality evidence. [Vitest](https://vitest.dev/guide/) · [Playwright CI](https://playwright.dev/docs/ci) |
| Hosting | **GitHub Pages** for static hosting where the repo and visibility fit, plus a downloadable static release | Serve the app assets over HTTP(S). Keep model processing on the user's machine. [Vite's Pages setup](https://vite.dev/guide/static-deploy.html#github-pages) · [GitHub Pages availability](https://docs.github.com/en/pages/quickstart) |

Start with one repo, one browser app and a small set of TypeScript modules for file I/O, mesh operations and validation, editor state, viewport tools, and supports. Keep dependencies at those boundaries so a geometry or parser change leaves the UI contract stable. Introduce a specialized library when fixtures demonstrate a need.

### Large mesh design

The editor will keep indexed geometry and stage-dependent buffers in the worker where practical. The viewport can use a lighter representation during interaction, while the full-resolution mesh remains available for a committed cut or export. Jobs report progress where measurable and return a usable editor state after cancellation. For a non-interruptible WASM operation, evaluate terminating the job's worker and recovering the last committed state within the memory budget.

Measure with 2M and 3M decoded-triangle fixtures, including a valid dense miniature and a multi-object or instanced 3MF. Record the hardware and browser, first usable view, orbit frame rate, cut and export times, peak memory, and repeated operation reliability. If Manifold misses the gate, examine file conversion and buffer copies before evaluating a specialized plane-cut path. Keep later advanced operations behind their own measured limits. Detailed gates live in the [project spec](PROJECT_SPEC.md#large-mesh-release-gate).

## Dependency and offline policy

| Stage | Dependency path |
| --- | --- |
| Development | Install Node.js and npm locally. Resolve dependencies from the npm registry with the committed `package-lock.json`. Pin the Node version once scaffolding starts. |
| CI and release | Use `npm ci`, run checks, and build one versioned static artifact. Keep the lockfile, dependency licenses, and release source commit available for review. [npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci/) |
| App runtime | Serve app JavaScript, worker scripts, WASM binaries and any required static assets from the same deployment. Use system fonts. Keep models and generated files on the device. Pages visitors open the site with a supported browser. |
| Local fallback | Download the same tagged static release while it is available. Unzip it and serve it from a loopback static HTTP server. The built release needs the browser and a local HTTP server, including during a hosting outage. |

Keep dependencies in the package manifest and lockfile. Bundle the runtime dependencies into the built artifact. Exclude `node_modules` from Git and keep production artifacts attached to tagged releases. Review dependency updates in their own PR when practical. If offline *rebuilding* becomes a requirement, plan a separate dependency cache or mirror. The downloadable build covers offline *use*.

Run a browser smoke test against the production build with requests to other origins blocked. Import, cut and export a reference fixture and verify that worker scripts and WASM load from the same site. Test deployment under a GitHub Pages project path and at localhost for the downloadable release. Confirm URL resolution for lazy-loaded chunks as well as the initial page. [Vite asset and worker handling](https://vite.dev/guide/features.html)

## Roadmap

| Milestone | Deliverable | Release evidence |
| --- | --- | --- |
| **M0 · Feasibility** | Plan the benchmark, then run a narrow import → plane cut → export spike after implementation starts. Select the file I/O approach and geometry kernel from measurements. | 2M/3M test results, reproducible fixtures, memory observations, and a short technical decision record. |
| **M1 · Inspect and edit density** | STL and supported 3MF Core round trips, dimensions, shells, mesh health, orientation, subdivision, and decimation. | Dense import, consistent units, supported geometry preservation, and density regression fixtures. |
| **M2 · First useful release** | Full-resolution global plane cuts, printable piece exports, undo, and cancellation. | Closed cuts, volume tolerance and successful OrcaSlicer import. Verify the hosted build and the local fallback. |
| **M3 · More cut tools** | Bounded local planes, curve cuts, freehand cuts, shell extraction, and previewable auto-split suggestions. Evaluate geometry-only OBJ import after the required formats pass. | Tool-specific fixtures such as removing an arm while preserving the cape behind it. |
| **M4 · Hybrid supports** | Editable tapered tips and shared branches. Evaluate automatic placement and routing after the manual pilot. | Slicer toolpath checks and repeatable physical print results against stock and tuned organic supports. |

## Development and release checks

Use pull requests to run formatting, lint, strict type checking, Vitest tests, a production build, and targeted Playwright checks. Include geometry validity, format round trips, malformed input handling, and the standard import → cut → export smoke path as features land. Keep the heavy 3M benchmark on a documented reference machine and record results at the milestones that depend on it. Use the published release artifact for deployment and retain the previous tagged artifact for rollback.

The [M0 procedure and results](docs/M0-PROTOTYPE.md) tracks the current prototype, its checks, and the remaining reference-machine validation. The [code map](docs/CODE-MAP.md) shows where to make changes.

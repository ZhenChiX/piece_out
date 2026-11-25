# FDM Miniature Print Prep

Draft v0.1 · 25 November 2026

## Product goal

Build a standalone website that helps a hobbyist prepare detailed miniatures for FDM printing. The user opens a print mesh, inspects it, adjusts mesh density if needed, splits it into pieces that can be printed in better orientations, and exports it to their existing slicer. A later release adds editable hybrid supports to reduce visible damage from support removal while maintaining print reliability.

Target the solo developer and one primary user first. Start with the user's Windows desktop and a current Edge or Chrome release. The app runs in the browser and processes files locally. A static deployment serves the app. GitHub holds the source and runs CI/CD. OrcaSlicer is the reference integration for checking exports and generated support toolpaths. Printer toolpath generation, direct printer control, user accounts, and cloud mesh processing are outside the initial scope.

## Formats and scale

| Priority | Format | Supported workflow |
| --- | --- | --- |
| Required | STL, binary and ASCII | Import geometry and export pieces as binary STL. Show the millimeter assumption on import and allow correction before cutting. |
| Required | 3MF Core | Import mesh geometry, units, build items, component instances, and transforms. Export geometry with explicit units and separate named pieces or support objects in one build. Verify reference-slicer compatibility. |
| Next format | OBJ | Geometry-only import after STL and 3MF pass. Triangulate supported faces, confirm scale, and document how materials and textures are handled. |
| Backlog | PLY and other formats | Add a format when a realistic print workflow and representative files justify it. |

Show a compatibility message when a required 3MF extension is unsupported. Tell the user when an optional extension or slicer-specific metadata will be omitted. Preserve geometry, units, and placement through the supported round trip. A 3MF file exported by a slicer can carry profiles and custom data, so document exactly which parts of the package survive. [3MF Core Specification](https://3mf.io/spec/core-v1-3-0/)

Measure model size in **decoded triangles**. For a multi-object 3MF, count the effective triangles across placed instances in the active job. Test at about **2 million and 3 million triangles**. The 3 million target applies to opening and inspecting models, one global plane cut on valid meshes, and exporting both pieces. Density edits, bounded and custom cuts, and support generation must also be profiled on dense models before their respective releases. Publish the measured per-operation envelope. Cutting caps and added supports increase output size, so define a separate working-memory and output budget before the first editor release.

## Core Basic · Inspect and adjust mesh density

- Orbit, pan, zoom, frame and isolate a selection. Show dimensions in millimeters, triangle count, and connected shells when analysis completes. Offer a quick visual check of surface shape and a mesh health summary for defects the app can reliably detect.
- Keep the imported mesh available for reset. Use a lightweight preview for interaction where helpful and show which mesh will actually be exported.
- **Reduce triangles** with a target count or percentage and a preview. Preserve boundaries and sharp details within the supported algorithm's limits. Report achieved triangle count and, where available, sampled surface deviation in millimeters. Before committing, show the consequence of exceeding the agreed detail tolerance.
- **Increase triangles** with shape-preserving subdivision first. Offer an explicit count or level within the mesh budget. Increasing density gives editing tools more triangles to work with. It cannot recover surface detail missing from the source. Surface smoothing or remeshing can be evaluated as separate modes with an explicit preview.
- Show the affected area and any new mesh validity issue before an operation is accepted. Editing operations support undo and preserve the current project if cancelled or rejected.

## Core 1 · Split meshes into printable parts

| Tool | Defined behavior | Release example |
| --- | --- | --- |
| Global plane | Cut all targeted geometry with an adjustable plane. Cap both sides, keep or discard either side explicitly, and export remaining pieces separately. | Split a torso on an angled plane and open both closed pieces in the reference slicer. |
| Local plane | Scope the plane to a selected shell or a bounded 3D region. Preview the affected geometry and make clear whether the region fully separates a piece. | Separate an arm while leaving the cape and the rest of the torso intact. |
| Curve cut | Define a cutter with an editable spline in a working view. Start with a bounded contour projected through a user-controlled depth interval. Preview the actual 3D cutter and its intersection. | Follow a shoulder seam without cutting geometry behind it. |
| Freehand cut | Draw a contour by hand and convert it into an editable cutter with a visible projection direction and near/far depth. Surface and depth preview are required before commit. | Freehand-detach an accessory with thin parts in front of a larger shell. |
| Auto split | First extract disconnected shells and let the user discard tiny fragments. Then propose a small set of previewable candidate cuts for connected meshes using a stated goal such as build-volume fit or reducing overhangs. The user accepts each proposal. | Separate loose parts with one action and suggest a usable cut for a model too large for the chosen build volume. |

Use closed, exportable pieces as the expected result for supported closed input. On clean partition cuts, check the sum of output volumes against input volume within a documented, scale-aware tolerance. Test orientation, positive volume, edge incidence, cap closure, and preservation of unaffected geometry. Flag tangencies, ambiguous selections, and invalid meshes with an actionable result. Imported meshes with defects can still be inspected when safe to load. Repairs that change shape require an explicit preview and user action.

## Core 2 · Hybrid supports for FDM miniatures

- Use stable shared FDM-style trunks and branches with short, tapered contact tips inspired by resin supports. Make tips editable individually. Let the user place, move, remove, and block contact points, including protected face or texture regions.
- Define one supported printer, nozzle, filament and layer-height profile for the first validation. Expose tip minimum size, contact clearance, and branch constraints as profile parameters. Check the route to the build plate or another valid anchor, branch clearance, and whether the supports can be removed from the printed piece.
- Prototype manual tips and branches first. Export the model and support geometry as distinct objects with preserved placement. Verify in the reference slicer how those objects are interpreted and whether the expected clearances, toolpaths and contact points survive. A rendered needle alone is insufficient evidence of printability.
- Compare the same parts on the same machine and orientation using stock organic supports, tuned organic supports and the hybrid prototype. Include at least three representative details across test pieces, such as a face, fingers, and cloth folds. Record tip failures, print completion, cleanup time, and visible scarring. Agree on the pass threshold before printing. Require a repeatable improvement in scarring with acceptable reliability before promoting the feature to stable.
- Add automatic contact placement, branch merging and routing once the manual prototype passes. Provide a preview and keep edits when possible. Revalidate contacts if a subsequent cut or transform changes the target surface. [OrcaSlicer tree support settings](https://github.com/OrcaSlicer/OrcaSlicer/wiki/support_settings_tree)

## Large-mesh release gate

Run the same versioned procedure on the owner's reference PC. Record CPU, RAM, GPU, browser and version, input format and size, decoded triangles, settings, and observed memory. Use licensed representative minis as well as reproducible synthetic fixtures. Start with a clean browser session and record three runs per fixture.

| Measure | Initial target for the milestone that owns it |
| --- | --- |
| Load and inspect | First usable view within 20 seconds on the 3M reference files. Report time to complete background diagnostics separately. |
| Interactive viewport | At least 30 FPS median during a fixed orbit of the dense model using the default preview. |
| Global cut and export | One representative full-resolution cut within 60 seconds, then export both pieces successfully. Record export time separately for STL and 3MF. |
| Reliability | Complete three import → cut → export cycles without reloading the tab. On supported long jobs, show progress and provide cancellation. Cancelling returns control and preserves the last committed state. |
| Memory | Record peak memory and post-cancel behavior. Set a numerical working-memory budget using the benchmark before signing off the global-cut release. Test failure recovery above that budget. |

These time and frame targets are **starting budgets, pending measurements**. They apply to the reference fixtures and machine, with performance on other devices reported separately. If a stage misses them, record the result and propose a concrete change before revising the target. Keep the 3M benchmark visible after launch so a fast demo on a small mesh never stands in for dense-mesh coverage.

## Architecture and quality

- Keep one repo and a small set of modules with clear responsibilities: file I/O, geometry and validation, editor state and history, viewer/tools, support generation, and test fixtures. Keep file parsing and geometry callable without the UI. Use a worker for expensive jobs with progress, cancellation and bounded memory. Keep rendering data and the authoritative editable mesh distinct.
- Evaluate TypeScript, Three.js and an existing geometry kernel such as Manifold WASM against real inputs. Select the kernel after measuring dense cuts, memory, and behavior on common miniature mesh defects. Record its license and the reason for choosing it. [Manifold](https://github.com/elalish/manifold)
- Treat imported files as untrusted. Validate counts, indices, coordinates, transforms and archive expansion before expensive work. Limit 3MF archive depth and extracted bytes, and keep mesh references within the package. Keep imported geometry and metadata on device by default.
- Start CI with locked dependencies, formatting, lint, strict type checks, geometry unit tests, file round trips, and a browser smoke test as soon as the path exists. Include narrow regression fixtures for thin walls, degenerate faces, plane-through-edge cases, invalid input and cancellation. Use a small fixture set on pull requests and the full large-mesh suite at scheduled or release checkpoints when the runner supports it.
- Deploy successful builds through GitHub Actions. Use pull requests for review, minimal workflow permissions, pinned third-party actions, and a tagged production release with a known rollback version. Confirm bundled assets and dependencies are distributable. [GitHub Actions secure use](https://docs.github.com/en/actions/reference/security/secure-use)

## Milestones and sign-off

| Milestone | Evidence required to close it |
| --- | --- |
| M0 · Validate feasibility | A supported-format table, a representative fixture list, a candidate-kernel plan, and a reproducible 2M/3M benchmark procedure. Use a narrow technical spike once implementation is authorized. Compare candidates before committing to the architecture. |
| M1 · Import, inspect, density | STL and 3MF Core round trips, inspection at target scale, and verified shape-preserving subdivision and decimation on representative fixtures. |
| M2 · Global plane and export | One complete full-resolution workflow on the dense reference fixtures. Verify cap closure, volume tolerance, import into OrcaSlicer, and interactive cancellation. This is the first useful release. |
| M3 · Scoped, curved and automatic splits | Add local plane, curve, freehand and auto split as separate issues with their own fixtures. Ship disconnected-shell separation before connected-mesh cut suggestions. |
| M4 · Hybrid support pilot | Compare manual hybrid supports to both baselines and document a repeatable print result. Add automatic placement and routing only after the manual design proves viable. |

Still to confirm: reference PC RAM, example models and their licenses, exact first printer profile, and the tolerances for mesh fidelity and print comparison. Capture these in the relevant milestone issue. Change the acceptance criteria in this spec when a product decision changes. Log durable technical decisions with the evidence and rationale so later sessions can review them.

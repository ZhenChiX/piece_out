# FDM Miniature Print Prep

Release baseline v0.2 · 26 November 2026

## Product goal

Build a standalone website that helps a hobbyist prepare detailed miniatures for FDM printing. The user opens a print mesh, inspects and repairs it, splits it into pieces, and positions those pieces for an existing slicer. The next product milestone adds editable hybrid supports to reduce visible damage from support removal while maintaining print reliability.

Target the solo developer and one primary user first. Start with the user's Windows desktop and a current Edge or Chrome release. The app runs in the browser and processes files locally. The app builds to static assets. GitHub holds the source, with routine development on `test_branch` and verified milestones on `main`. OrcaSlicer is the reference integration for checking exports and generated support toolpaths. Printer toolpath generation, direct printer control, user accounts, and cloud mesh processing are outside the initial scope.

## Formats and scale

| Format | Import | Export |
| --- | --- | --- |
| STL | Binary and ASCII. Choose the scale before opening. | Binary STL per part using millimeter coordinates. |
| 3MF | Meshes, declared units, build items, and Production Extension references to other model parts in the same archive. Expand transformed instances into separate editable parts. | One millimeter build with separate named meshes and their placed geometry. |
| STEP | Evaluate a CAD tessellation adapter with an explicit chord and angle tolerance. | Mesh exports are the verified handoff. Evaluate STEP output separately if a solid CAD representation becomes a product requirement. |

Show a compatibility message when a required 3MF extension is unsupported. Tell the user when an optional extension or slicer-specific metadata will be omitted. Preserve geometry, units, and placement through the supported round trip. A 3MF file exported by a slicer can carry profiles and custom data, so document exactly which parts of the package survive. [3MF Core Specification](https://3mf.io/spec/core-v1-3-0/)

Cap external uploads at 300 MB per STL or 3MF file. A binary STL at that size contains about six million facets. Track decoded geometry for performance and memory measurements. Apply package expansion and retained scene budgets independently of the file size limit.

## Inspection, placement, and future mesh density controls

- Orbit, pan, zoom, frame and isolate a selection. Show dimensions in millimeters, triangle count, and connected shells when analysis completes. Offer a quick visual check of surface shape and a mesh health summary for defects the app can reliably detect.
- Show full geometry by default and offer lightweight previews for navigation. Keep full geometry for edits and exports. Support manual placement using an outside flat face or a supporting envelope plane on the Z = 0 plate, vertical drop, numeric poses, and undo. Later orientation suggestions should account for support contact and preserve explicit approval.
- **Reduce triangles** with a target count or percentage and a preview. Preserve boundaries and sharp details within the supported algorithm's limits. Report achieved triangle count and, where available, sampled surface deviation in millimeters. Before committing, show the consequence of exceeding the agreed detail tolerance.
- **Increase triangles** with shape-preserving subdivision first. Offer an explicit count or level within the mesh budget. Increasing density gives editing tools more triangles to work with. It cannot recover surface detail missing from the source. Surface smoothing or remeshing can be evaluated as separate modes with an explicit preview.
- Show the affected area and any new mesh validity issue before an operation is accepted. Editing operations support undo and preserve the current project if cancelled or rejected.

## Split meshes into printable parts

| Tool | Defined behavior | Release example |
| --- | --- | --- |
| Global plane | Cut all targeted geometry with an adjustable plane. Cap both sides, keep or discard either side explicitly, and export remaining pieces separately. | Split a torso on an angled plane and open both closed pieces in the reference slicer. |
| Local plane | Use a resizable rectangle to enclose the complete seams to cut. Keep every unselected crossing connected to its original piece, even when a piece extends across the plane. | Split at the waist while hanging arms stay attached to the torso. |
| Contour | Track only the material seams picked on the model. Group a hollow section's outer and inner rims. Let the user adjust the display margin. If detaching the piece requires another seam, highlight it for confirmation before enabling Split. | Separate an arm while keeping the nearby cape joined. For a part with two attachments, confirm the second seam before splitting. |
| Guided plane | Expose Global, Local, and Contour placement in the Cutter dock. Use the viewport stroke or place a plane directly. Keep the plane and detach side editable. | Draw across a torso for a full split or across a visible part of an arm to detach it. |
| Cut connector | Keep cut faces flat by default. Enable a round peg, square key or tapered peg and a matching socket before splitting one closed model. Offer automatic placement and direct manual placement. Check the actual seam, cavities, wall thickness, closure and fit. Commit the cut and joint as one edit. | Preview a locating peg on the highlighted pieces and export them aligned. |
| Surface outline | Confirm 3 to 24 points on the visible surface of the selected model. Keep their 3D anchors when orbiting and project the outline into the first drawing view. Set the near and far depth in millimeters and preview both closed outputs. | Detach an accessory while preserving a body behind it. |
| Curve cut | Explore smooth outlines and an open bent seam with defined endpoints. Preview the 3D cutting surface and verify closure on both sides. | Follow a shoulder seam with a visibly curved boundary. |
| Freehand cut | Draw a contour by hand and convert it into an editable cutter with a visible projection direction and near/far depth. Surface and depth preview are required before commit. | Freehand-detach an accessory with thin parts in front of a larger shell. |
| Auto split | First extract disconnected shells and let the user discard tiny fragments. Then propose a small set of previewable candidate cuts for connected meshes using a stated goal such as build-volume fit or reducing overhangs. The user accepts each proposal. | Separate loose parts with one action and suggest a usable cut for a model too large for the chosen build volume. |

Use two-color guides during movement. Global shades the existing surface. Local and Contour show the cut zone, and Surface outline shows the depth bounds. After movement settles, automatically validate the full mesh and any connector. Show the resulting pieces in solid colors and enable **Split model** for those same assets.

Use closed, exportable pieces as the expected result for supported closed input. On clean partition cuts, check the sum of output volumes against input volume within a documented, scale-aware tolerance. Test orientation, positive volume, edge incidence, cap closure, and preservation of unaffected geometry. Flag tangencies, ambiguous selections, and invalid meshes with an actionable result. Imported meshes with defects remain inspectable when safe to load. Show topology counts and preview each repair. Offer **Apply repair** for a closed candidate and **Apply cleanup** when at least one diagnostic count improves and the rest stay the same. Keep the remaining defects visible. A mixed selection can cut its closed parts while open parts stay in the scene.

For one open part, offer an explicit Global or Local cut after conservative cleanup. Require complete, consistently wound seams before capping both sides. A Global cut checks the entire cross-section. A Local cut checks every seam of the components it detaches and preserves triangles outside that cut. Mark retained topology defects on the resulting pieces and flag them at export.

## Tree supports for FDM miniatures

- Preview shared FDM-style trunks and branches with short, tapered contact tips inspired by resin supports. Route from the build plate, check clearance against the scene, and report unreachable contacts. Use posed full-resolution geometry for the overhang threshold, measured area, and generation. [OrcaSlicer tree support settings](https://github.com/OrcaSlicer/OrcaSlicer/wiki/support_settings_tree)
- Offer **Organic** as a separate style with curved branches that terminate directly below the surface. Route compatible contacts through shared forks, preserve the top gap across branch caps, and expose contact diameter, trunk diameter, branch lean, and merge reach in the editor. Hybrid retains its own settings for the tapered needles.
- Offer one default action that compares feasible plate poses by routed coverage and estimated support volume. Prefer poses with zero support demand. Manual preparation keeps the chosen pose. Coarsen large contact grids within the preview budget and show the spacing used. Keep valid partial previews and mark missed contacts in red. Offer Light, Balanced and Strong presets for 0.2 mm and 0.4 mm nozzles. Group geometry controls in Advanced settings with suggested slider ranges and numeric limits. The slicer owns the print profile. Make Apply one undoable edit and discard proposed geometry on cancel.
- Prepare one linked support mesh per selected model when routes are available. Check spacing across the posed scene and apply a batch in one undoable edit. Export paired model and support meshes as separate named parts in a 3MF assembly or individual STLs in common world coordinates. Remove a linked support in the same revision when its target geometry or pose changes.
- Define one printer, nozzle, filament, and layer-height profile for physical validation. Check branch stiffness, adhesion, toolpaths, tip extrusion, the sliced contact gap, and removal. Add layer overlap and bridge analysis, editable contact points, and protected regions before calling support generation stable.
- Compare the same parts on the same machine and orientation using stock organic supports, tuned organic supports and the hybrid prototype. Include at least three representative details across test pieces, such as a face, fingers, and cloth folds. Record tip failures, print completion, cleanup time, and visible scarring. Agree on the pass threshold before printing. Require a repeatable improvement in scarring with acceptable reliability before promoting the feature to stable.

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
- Use TypeScript, Three.js and Manifold WASM for the editor baseline. Measure dense cuts, memory and representative miniature defects before changing the kernel or the release envelope. [Manifold](https://github.com/elalish/manifold)
- Treat imported files as untrusted. Validate counts, indices, coordinates, transforms and archive expansion before expensive work. Limit 3MF archive depth and extracted bytes, and keep mesh references within the package. Keep imported geometry and metadata on device by default.
- Start CI with locked dependencies, formatting, lint, strict type checks, geometry unit tests, file round trips, and a browser smoke test as soon as the path exists. Include narrow regression fixtures for thin walls, degenerate faces, plane-through-edge cases, invalid input and cancellation. Use a small fixture set on pull requests and the full large-mesh suite at scheduled or release checkpoints when the runner supports it.
- Use pull requests and GitHub Actions to verify the build. Cloudflare Pages builds previews from development and CMS branches and deploys the verified production branch. Use minimal workflow permissions, pinned third-party actions, and a tagged production release with a known rollback version. Confirm bundled assets and dependencies are distributable. [GitHub Actions secure use](https://docs.github.com/en/actions/reference/security/secure-use) · [Publishing workflow](docs/PUBLIC-SITE-CMS.md)

## Roadmap and sign-off

| Milestone | User-facing outcome | Evidence |
| --- | --- | --- |
| Editor foundation · v0.2 | Open STL or 3MF. Inspect, repair, orient by face, cut globally or locally, and export in the same working session. | Reproduce the three-edge repair, verify closed cuts and named placed exports, run the desktop workflows, and record dense fixture results. Keep Windows reference-PC and real-miniature observations with release evidence. |
| Hybrid-support prototype | Prepare selected parts with automatic placement or manual poses. Preview slope-based contacts, branches, and tapered needles. Export separate named meshes. | Check contact spacing, route clearance, undo, and exported topology on reproducible fixtures. |
| Public site and content editing | Explain the workflow at `/`, open print prep at `/app/`, and edit public content with a live desktop and mobile preview at `/admin/`. | Preview unsaved text and images with the public layout, save a change, build it, and check the print-prep entry. |
| Hosted public beta | Serve the site and editor from the production URL, with hybrid supports described as a prototype. | Connect Cloudflare Pages, review the branch preview, and confirm one real CMS draft, publish, and revert. Run a representative import, cut, and export on the reference Windows PC. |
| Editable support pilot | Place, move, or block contacts and add bridge and layer checks. Compare placement candidates using stability, reachable contacts, and protected detail. | Choose a reference printer and profile. Verify toolpaths and compare removal, scars, and print completion against stock and tuned organic supports. |
| Mesh and cutting refinements | Add shell separation, measured density edits, and deeper control over seams and shaped cuts. Evaluate STEP import as a separate CAD feasibility task. | Use part-specific fixtures for each operation. Measure detail preservation, closure and performance at the supported scale. |

As of 29 November 2026, the initial public beta is about 85–90% ready. The editor baseline and content workflow have local browser coverage. The remaining launch gates are the hosted publish and the reference desktop check. The editable support pilot follows the beta and has a separate sign-off on actual toolpaths and print results. [Launch checks](docs/PUBLIC-SITE-CMS.md#hosted-beta-sign-off) · [Editor release evidence](docs/EDITOR-RELEASE.md)

The original numbered milestones remain historical records. Keep representative miniature files private unless their license permits distribution. Confirm the first printer profile and print-quality tolerances with the support pilot.

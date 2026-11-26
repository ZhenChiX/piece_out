# Code map

Use `test_branch` for routine development and testing. Promote verified milestones or deployments to `main` by pull request. [Repository instructions](../AGENTS.md)

## File structure

~~~text
piece_out/
├── AGENTS.md                 Task, style, verification, and branch instructions
├── PROJECT_SPEC.md           Product scope and milestone acceptance criteria
├── CODEX_PLAYBOOK.md         Task planning and review workflow
├── README.md                 Project overview and development entry point
├── docs/
│   ├── CODE-MAP.md           File layout, ownership, and change guide
│   ├── DESKTOP-EDITING.md   Interaction design, phase evidence, and format sequence
│   ├── EDITOR-UPDATE.md      Editor controls, import limits, and validation
│   ├── LOCAL-SETUP.md        Native and Docker setup, checks, and troubleshooting
│   └── M0-PROTOTYPE.md       Spike procedure, evidence, and remaining decisions
├── index.html                Browser entry HTML
├── package.json              Commands and pinned dependencies
├── package-lock.json         Exact dependency resolution for npm ci
├── tsconfig.json             Strict TypeScript configuration
├── vite.config.js            Relative assets and ES module worker build
├── src/
│   ├── main.tsx              Mounts the React editor
│   ├── style.css             Workspace layout, colors, and control states
│   ├── ui/
│   │   ├── App.tsx           Editor controls, scene transactions, and downloads
│   │   ├── InspectorFields.tsx  Commit numeric XYZ and region edits on Enter or blur
│   │   ├── Icon.tsx          Shared interface icons
│   │   ├── Viewport.tsx      Rendering, camera, selection shading, and cutter display
│   │   ├── viewportTools.ts  Pointer routing, gizmos, live poses, and captured drags
│   │   ├── scene.ts          Part IDs, memory-bounded history, and plane defaults
│   │   └── useMeshJobs.ts    Worker transactions, cancellation, and errors
│   └── mesh/
│       ├── budget.ts        Retained asset accounting and limits
│       ├── types.ts         Units, bounds, geometry, and worker message contracts
│       ├── mesh.worker.ts   Import → prepare → split → export orchestration
│       ├── stl.ts           Binary STL I/O, exact welding, and size limits
│       ├── kernel.ts        Manifold adapter and split validity checks
│       ├── plane.ts         Shared preset basis, rotation, projections, and signed plane offsets
│       ├── localCut.ts      Scoped caps and connected-half selection
│       ├── repair.ts        Edge diagnostics and bounded topology repair
│       ├── preview.ts       Exact display geometry and lightweight view buffers
│       ├── sample.ts        Built-in lathed STL fixture
│       └── transform.ts     Pivot-relative rotation, world translation, and bounds
└── scripts/
    ├── fixture.mjs           Deterministic small and dense STL fixture generator
    ├── editor-interactions.mjs  Mouse focus, transformed exports, and desktop viewport checks
    ├── stl-evidence.mjs      Independent checks of exported STL bytes
    ├── geometry.test.mjs    Geometry and invalid-input tests without the UI
    └── browser-smoke.mjs    Production smoke tests and dense Chromium benchmark
~~~

## Where to make changes

| Change | Start here | Verify |
| --- | --- | --- |
| Add ASCII STL or a new format | Add an adapter in `src/mesh/`, then change worker dispatch and the file picker. STL and 3MF have different unit rules. | Round-trip geometry, placement, units, malformed inputs, and file-size limits. |
| Change caps, allowable mesh defects, or cut tolerance | `kernel.ts` for partition validation, `repair.ts` for edge diagnostics and cleanup, and `stl.ts` for exact indexing and binary limits. | Inspect exported topology, winding, bounds, and volume with independent fixtures. |
| Change plane orientation or footprint | `mesh/plane.ts` defines the frame and placement. `kernel.ts` performs global splits. `localCut.ts` measures seam footprints in that frame. | Rotate and translate the prong fixture, then independently inspect exported caps and neighboring geometry. |
| Change mouse focus, movement, or resizing | `ui/viewportTools.ts` resolves ownership and returns live poses. `Viewport.tsx` draws the handles. `App.tsx` commits scene edits. | Run the mouse-driven production tests, including Shift selection, Escape during a drag, and group export. |
| Change preview quality or mesh memory cost | `preview.ts` owns display simplification. `stl.ts` owns parser allocations. The scene owns immutable full-resolution assets. The worker owns temporary kernel allocations. | Record timings, memory, output volume, and viewport responsiveness on both dense fixtures. |
| Add undo, cancellation behavior, or persistent state | `scene.ts` owns history and asset accounting. `useMeshJobs.ts` owns cancellation and worker lifecycle. | Cancel an active job, confirm the last result persists, then run a second cut. |
| Change layout, labels, or downloads | `App.tsx`, `style.css`, and `Viewport.tsx`. | Run the production project-path smoke test and verify filenames and both downloads. |

## Data and ownership

1. **Import.** The UI passes an immutable browser `File` and a conversion factor in millimeters per file unit. The worker validates the limits and decodes float32 XYZ positions, uint32 triangle indices, and bounds. Exact coincident positions share indices.
2. **Inspect.** Manifold checks whether the input is a closed solid that can be cut. The worker calculates edge diagnostics for rejected inputs. The viewport receives exact indexed draw geometry and a compact preview. Their appearance is independent of the worker's full-resolution edit input.
3. **Rotate and cut.** Each part has a stable ID, display name, original filename, immutable asset, XYZ rotation in degrees, and world translation in mm. The viewport and worker rotate about the same bounds-center pivot before translating. The cutter has an axis preset, optional XYZ rotation and in-plane center, and a signed offset along its unit normal. Global mode splits intersected parts. Local mode selects complete cap footprints inside a world-space rectangle. Both validate piece status and volumes before committing. Generated assets keep only the equations of surviving cap surfaces. The worker transforms those equations on a recut and the detailed renderer assigns exact outward normals to matching facets.
4. **Repair or export.** Repair returns an inspectable proposal and report that the user can apply if it passes validation. Export returns the original millimeter file when there is no transform. Otherwise the worker writes the full posed mesh in millimeters.
5. **Commit and recover.** A worker handles one job and is terminated after completion or cancellation. The scene owns the retained files and buffer references. Undo and redo share unchanged assets and restore named scene revisions. Undoing a cut also restores its cutter draft.

The STL encoder accepts interleaved kernel vertex properties using the supplied stride. Source and exact preview positions have a stride of three. Keep future precision conversions explicit at this boundary.

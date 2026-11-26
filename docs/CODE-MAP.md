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
│   │   ├── Icon.tsx          Shared interface icons
│   │   ├── Viewport.tsx      Camera, part picking, rotation, plane handles, and preview
│   │   ├── scene.ts          Part IDs, memory-bounded history, and plane defaults
│   │   └── useMeshJobs.ts    Worker transactions, cancellation, and errors
│   └── mesh/
│       ├── budget.ts        Retained asset accounting and limits
│       ├── types.ts         Units, bounds, geometry, and worker message contracts
│       ├── mesh.worker.ts   Import → prepare → split → export orchestration
│       ├── stl.ts           Binary STL I/O, exact welding, and size limits
│       ├── kernel.ts        Manifold adapter and split validity checks
│       ├── localCut.ts      Scoped caps and connected-half selection
│       ├── repair.ts        Edge diagnostics and bounded topology repair
│       ├── preview.ts       Exact display geometry and lightweight view buffers
│       ├── sample.ts        Built-in lathed STL fixture
│       └── transform.ts     Shared world rotation and bounds math
└── scripts/
    ├── fixture.mjs           Deterministic small and dense STL fixture generator
    ├── stl-evidence.mjs      Independent checks of exported STL bytes
    ├── geometry.test.mjs    Geometry and invalid-input tests without the UI
    └── browser-smoke.mjs    Production smoke tests and dense Chromium benchmark
~~~

## Where to make changes

| Change | Start here | Verify |
| --- | --- | --- |
| Add ASCII STL or a new format | Add an adapter in `src/mesh/`, then change worker dispatch and the file picker. STL and 3MF have different unit rules. | Round-trip geometry, placement, units, malformed inputs, and file-size limits. |
| Change caps, allowable mesh defects, or cut tolerance | `kernel.ts` for partition validation, `repair.ts` for edge diagnostics and cleanup, and `stl.ts` for exact indexing and binary limits. | Inspect exported topology, winding, bounds, and volume with independent fixtures. |
| Add free-angle or bounded cutters | Extend the cutter contract in `types.ts`, the split in `kernel.ts` or `localCut.ts`, and the handles in `Viewport.tsx`. | Make sure the displayed cutter and worker use the same coordinates and scope. |
| Change preview quality or mesh memory cost | `preview.ts` owns display simplification. `stl.ts` owns parser allocations. The scene owns immutable full-resolution assets. The worker owns temporary kernel allocations. | Record timings, memory, output volume, and viewport responsiveness on both dense fixtures. |
| Add undo, cancellation behavior, or persistent state | `scene.ts` owns history and asset accounting. `useMeshJobs.ts` owns cancellation and worker lifecycle. | Cancel an active job, confirm the last result persists, then run a second cut. |
| Change layout, labels, or downloads | `App.tsx`, `style.css`, and `Viewport.tsx`. | Run the production project-path smoke test and verify filenames and both downloads. |

## Data and ownership

1. **Import.** The UI passes an immutable browser `File` and a conversion factor in millimeters per file unit. The worker validates the limits and decodes float32 XYZ positions, uint32 triangle indices, and bounds. Exact coincident positions share indices.
2. **Inspect.** Manifold checks whether the input is a closed solid that can be cut. The worker calculates edge diagnostics for rejected inputs. The viewport receives exact indexed draw geometry and a compact preview. Their appearance is independent of the worker's full-resolution edit input.
3. **Rotate and cut.** Each part has a stable ID, immutable asset, and Euler rotation in degrees. The viewport and worker use the same bounds-center pivot and XYZ order. Global mode splits intersected parts. Local mode selects complete cap footprints inside a world-space rectangle. Both validate piece status and volumes before committing.
4. **Repair or export.** Repair returns an inspectable proposal and report that the user can apply if it passes validation. Export returns the original millimeter file when there is no transform. Otherwise the worker writes the full posed mesh in millimeters.
5. **Commit and recover.** A worker handles one job and is terminated after completion or cancellation. The scene owns the retained files and buffer references. Undo and redo share unchanged assets and restore complete scene revisions.

The STL encoder accepts interleaved kernel vertex properties using the supplied stride. Source and exact preview positions have a stride of three. Keep future precision conversions explicit at this boundary.

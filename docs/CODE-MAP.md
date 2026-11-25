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
│   │   ├── App.tsx           Import, unit selection, cut controls, and downloads
│   │   ├── Icon.tsx          Shared interface icons
│   │   ├── Viewport.tsx      Camera, orbit, grid, plane, and preview display
│   │   └── useMeshJobs.ts    Worker lifecycle, cancellation, and committed state
│   └── mesh/
│       ├── types.ts         Units, bounds, geometry, and worker message contracts
│       ├── mesh.worker.ts   Import → prepare → split → export orchestration
│       ├── stl.ts           Binary STL I/O, exact welding, and size limits
│       ├── kernel.ts        Manifold adapter and split validity checks
│       ├── preview.ts       Bounded, compact display buffers
│       └── sample.ts        Built-in lathed STL fixture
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
| Change caps, allowable mesh defects, or cut tolerance | `kernel.ts` for solid preparation and plane split. `stl.ts` owns exact coordinate matching and rejects invalid binary records. | Inspect exported topology, winding, bounds, and volume with independent fixtures. |
| Add free-angle or bounded cutters | Extend the plane or cutter contract in `types.ts`, the bounds checks and operation in `kernel.ts`, and the gizmo in `Viewport.tsx`. | Make sure the displayed cutter and worker use the same coordinates and scope. |
| Change preview quality or mesh memory cost | `preview.ts` owns display simplification. `stl.ts` owns parser allocations. The worker owns full-resolution input and outputs. | Record timings, memory, output volume, and viewport responsiveness on both dense fixtures. |
| Add undo, cancellation behavior, or persistent state | `useMeshJobs.ts` owns the committed source, result, and worker lifecycle. `mesh.worker.ts` owns disposable WASM handles. | Cancel an active job, confirm the last result persists, then run a second cut. |
| Change layout, labels, or downloads | `App.tsx`, `style.css`, and `Viewport.tsx`. | Run the production project-path smoke test and verify filenames and both downloads. |

## Data and ownership

1. **Import.** The UI passes an immutable browser `File` and a positive conversion factor in millimeters per file unit. The worker checks the file length and decodes the little-endian triangle table. The parser produces float32 XYZ positions, uint32 triangle indices, millimeter bounds, and a zero-area flag.
2. **Prepare.** The worker uploads the full indexed mesh to Manifold. A closed, consistently wound mesh with positive volume can be cut. An open or zero-area mesh can still return inspection data. Meshoptimizer creates the separate bounded preview. The worker transfers only the preview buffers to the UI.
3. **Split.** X, Y, and Z represent positive model-space normals. The offset is a signed absolute coordinate on the selected axis in millimeters. The renderer subtracts the model center only for display. The kernel takes the positive and negative half-spaces from the full source, checks both volumes, and makes capped halves.
4. **Export.** The worker converts each kernel half to binary STL. Vertex coordinates retain source placement. Facet normals come from triangle winding. The UI receives two immutable blobs and downloads them separately with side names.
5. **Recover.** The UI commits an import or split only after receiving its complete result. Cancellation terminates the worker and releases its WASM state. The original `File`, last preview, and completed downloads remain in the UI. The next cut reloads the original source and uses its committed unit conversion.

The output file encoder reads interleaved kernel vertex properties using the passed stride. Source coordinates and preview buffers use a stride of three. Keep any future precision conversion explicit at this boundary.

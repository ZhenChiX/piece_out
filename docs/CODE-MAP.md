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
│   ├── EDITOR-RELEASE.md    Current workflow, limits, repair and release checks
│   ├── EDITOR-UPDATE.md      Earlier STL editing evidence
│   ├── LOCAL-SETUP.md        Native and Docker setup, checks, and troubleshooting
│   ├── PUBLIC-SITE-CMS.md   Site preview, CMS editing, and publishing
│   ├── NEXT-FEATURES.md      Guided cutting and hybrid-support research and estimates
│   └── M0-PROTOTYPE.md       Spike procedure, evidence, and remaining decisions
├── index.html                Public homepage template
├── app/index.html            Print-prep editor entry at /app/
├── admin/index.html          CMS entry at /admin/
├── content/                  CMS-managed homepage, FAQ, and release JSON
├── public/site-media/        CMS-managed public images
├── package.json              Commands and pinned dependencies
├── package-lock.json         Exact dependency resolution for npm ci
├── tsconfig.json             Strict TypeScript configuration
├── vite.config.js            Static entries, relative assets, and ES module workers
├── src/
│   ├── main.tsx              Mounts the React editor
│   ├── style.css             Workspace layout, colors, and control states
│   ├── site/                 Shared homepage rendering and Sveltia CMS preview
│   ├── ui/
│   │   ├── App.tsx           Editor controls, scene transactions, and downloads
│   │   ├── ConnectorTools.tsx  Auto and manual connector placement, dimensions, and fit
│   │   ├── CutTools.tsx      Cutter modes, contour margin, surface outline, and split review
│   │   ├── cutAids.ts       Footprint, sketch volume, and connector marker drawing
│   │   ├── cutDisplay.ts     Display poses and seam outlines for verified pieces
│   │   ├── useCutPreview.ts  Automatic verification, cancellation, and stale-result guards
│   │   ├── useCutOutline.ts  Coalesced seam traces during cutter moves
│   │   ├── useSurfacePick.ts  Original part indexing session and ray replies
│   │   ├── ExportTools.tsx   Format, assembly grouping, and download controls
│   │   ├── InspectorFields.tsx  Commit numeric XYZ and region edits on Enter or blur
│   │   ├── Icon.tsx          Shared interface icons
│   │   ├── Shortcuts.tsx     Active tool shortcuts and mouse and keyboard glyphs
│   │   ├── SupportTools.tsx  Automatic/manual setup, compact settings, and contact counts
│   │   ├── Viewport.tsx      Rendering, camera, selection shading, and cutter display
│   │   ├── viewportTools.ts  Pointer routing, gizmos, live poses, and captured drags
│   │   ├── placementPreview.ts  Translucent placement overlays and ray picking
│   │   ├── surfaceOverlay.ts  World-space shading for cut sides, scoped bands, and overhangs
│   │   ├── scene.ts          Part IDs, memory-bounded history, and plane defaults
│   │   └── useMeshJobs.ts    Worker transactions, cancellation, and errors
│   └── mesh/
│       ├── budget.ts        Retained asset accounting and limits
│       ├── types.ts         Units, bounds, geometry, and worker message contracts
│       ├── mesh.worker.ts   Import, repair, placement, cut, support, and export jobs
│       ├── modelFiles.ts   Import routing, native STL passthrough, and source provenance
│       ├── meshData.ts     Bounded typed buffers and indexed mesh construction
│       ├── asciiStl.ts     Text STL parser and shared text numeric parsing
│       ├── obj.ts          Standalone OBJ adapter tests for future format work
│       ├── threeMf.ts      3MF ZIP/XML, Production components, placement, and build export
│       ├── placement.ts    Picked-face orientation and exact lowest Z
│       ├── placementPlanes.ts  Bounded envelope, planar patches, and exact support points
│       ├── stl.ts           Binary STL I/O, exact welding, and size limits
│       ├── kernel.ts        Manifold adapter and split validity checks
│       ├── plane.ts         Shared preset basis, rotation, projections, and signed plane offsets
│       ├── localCut.ts      Scoped caps and picked connected-piece selection
│       ├── localConnections.ts  Connected output groups after rejoining unselected seams
│       ├── localRejoin.ts   Match opposed caps and reconnect solid components across the plane
│       ├── planeSurfaceCut.ts  Flat solid cuts with STL validation, volume checks, and bounded retries
│       ├── cutPrecision.ts  Float32 STL validation and bounded plane retries
│       ├── cutGuide.ts      Stroke guidance, tracking picked sections, and nearby seam search
│       ├── cutSections.ts   Material sections, hollow rims, and tracking landmarks
│       ├── contourSelection.ts  Match exact cap sections and report unapproved attachments
│       ├── sectionIndex.ts  Posed triangle index for fast contour previews
│       ├── cutOutline.ts    Ordered seam loops, contour masks, and polygon offset for display
│       ├── contour.worker.ts  Retains one posed mesh and traces moving seams
│       ├── shapeDraft.ts    Shared outline and depth validation
│       ├── surfacePick.worker.ts  Batched full-resolution visible surface hits and occlusion
│       ├── shapeCut.ts      Bounded solid cutter and both partition outputs
│       ├── cutFaces.ts      New cap provenance, rectangle tests, and seam outlines
│       ├── connectors.ts    Seat ranking, fit checks, and joint geometry stitched into tagged cut caps
│       ├── connectorSettings.ts  Connector dimensions and shared validation
│       ├── exportLayout.ts  Shared assembly grouping for the export dock and 3MF writer
│       ├── stlArchive.ts    ZIP packaging for aligned STL downloads
│       ├── openCut.ts       Global and Local surface clipping, seam selection, and cap validation
│       ├── repair.ts        Edge diagnostics, winding, seam stitching and local hole patches
│       ├── overhang.ts      Posed geometric normals and overhang area above the plate
│       ├── supportSettings.ts   Shared defaults, units, and validation
│       ├── supportPlacement.ts  Automatic outside-face ranking and plate placement
│       ├── supportContacts.ts   Contact grid sampling on the exact posed overhang mesh
│       ├── supportCollision.ts  BVH checks for swept limbs, stems, feet, and needles
│       ├── supportGeometry.ts   Horizontal ring profiles and watertight lofts with optional inner shells
│       ├── supportRoutes.ts     Collision-checked, layered detours to the plate
│       ├── supportMerge.ts      Shared trunks that preserve routed upper branches
│       ├── organicSupports.ts   Organic caps, print-layer fork merging, stem routing, and bores
│       ├── supports.ts          Hybrid routing, shared plan ranking, and mesh fusion
│       ├── preview.ts       Exact display geometry and lightweight view buffers
│       ├── sample.ts        Built-in lathed STL and opted-in private test fixture
│       └── transform.ts     Pivot-relative rotation, world translation, and bounds
└── scripts/
    ├── site-content.mjs     Validates CMS content and renders the public HTML
    ├── public-site-workflow.mjs  Browser checks for CMS edits, preview, and editor routing
    ├── fixture.mjs           Deterministic small and dense STL fixture generator
    ├── editor-interactions.mjs  Mouse focus, transformed exports, and desktop viewport checks
    ├── prototype-workflow.mjs  Support, guided Local cutting, and partial cleanup browser checks
    ├── contour-shape-workflow.mjs  Contour approvals, direct connector placement, and shape export
    ├── contour-shape.test.mjs  Picked and attached seams, hollow sections, depth, and mesh closure
    ├── sergeant-workflow.mjs  Opt-in browser regression for the private Sergeant sample
    ├── sergeant-support.mjs   Private Sergeant support planning and grounded STL matrix
    ├── stl-evidence.mjs      Independent checks of exported STL bytes
    ├── geometry.test.mjs    Geometry and invalid-input tests without the UI
    ├── supports.test.mjs    Plate contact, shared routes, gaps, collision, and output topology
    └── browser-smoke.mjs    Production smoke tests and dense Chromium benchmark
~~~

## Where to make changes

| Change | Start here | Verify |
| --- | --- | --- |
| Edit public copy, images, FAQ, or release notes | Use `/admin/` or edit `content/` and `public/site-media/`. The public build and CMS preview share `index.html`, `src/site/public.css`, and `src/site/home.ts`. `src/site/admin.ts` owns the form and `scripts/site-content.mjs` validates publishable files. | Run `npm run build` and `npm run test:site`. Check both CMS preview widths, then open the homepage and editor on the branch preview. |
| Add or change an import or output format | `modelFiles.ts` routes input and retains provenance. Format modules parse or serialize, `mesh.worker.ts` owns export dispatch, and `App.tsx` exposes the choices. | Round-trip named geometry, world placement, units, malformed inputs, and size limits. |
| Change face placement or orientation | `placementPlanes.ts` estimates selectable planes from full-detail asset buffers. `placementPreview.ts` resolves hover and click to one plane. `placement.ts` computes the pose and plate contact in mm. | Check flat and curved placement, exported minimum Z, and undo. |
| Change caps, allowable mesh defects, or cut tolerance | `kernel.ts` validates closed partitions. `openCut.ts` finds connected components on the detach side, scopes their seams, and validates both caps. `repair.ts` handles defect diagnostics and local fixes. | Inspect exported topology, winding, bounds, and volume with independent fixtures. |
| Change plane orientation or footprint | `mesh/plane.ts` defines the frame and placement. `cutGuide.ts` tracks the picked sections and `cutOutline.ts` draws the offset footprint. `contourSelection.ts` checks the cap sections for the solid and open-mesh cutters. | Rotate and translate the prong fixture. Check the preview and exported caps on a two-attachment piece and a hollow section. |
| Change Draw cut, Surface outline, or previews | `viewportTools.ts` samples a gesture in the viewport. `surfacePick.worker.ts` confirms visible model hits and `shapeDraft.ts` projects them into the fixed sketch view. `useCutOutline.ts` queues the latest scoped preview. `useCutPreview.ts` sends the settled draft to the cut worker. `shapeCut.ts` creates the depth-limited cutter. `cutDisplay.ts` places and colors the verified pieces. | Check neighboring seams, a broken seam, a hollow piece, connector fit, background and occluded picks, depth-limited cuts, and preview invalidation after an edit. |
| Change automatic support settings or routing | `supportSettings.ts` owns both styles' presets and limits. `supportPlacement.ts` shortlists poses and `supportContacts.ts` adapts the sample grid. `supports.ts` routes Hybrid branches and needles, ranks plans, and fuses both styles. `organicSupports.ts` fits Organic caps below slopes, tests shared forks at reference layer heights, and sizes inner stem walls. Both styles call `supportRoutes.ts` for detours. `mesh.worker.ts` compares poses, checks spacing, and verifies STL precision. `SupportTools.tsx` renders controls and coverage, and `Viewport.tsx` draws missed contact markers. | Check a zero-support pose, a wide underside, a blocked shelf, solid feet, hollow stem sections, and STL and 3MF exports. |
| Change mouse focus, movement, or resizing | `ui/viewportTools.ts` resolves ownership and returns live poses. `Viewport.tsx` draws the handles. `App.tsx` commits scene edits. | Run the mouse-driven production tests, including Shift selection, Escape during a drag, and group export. |
| Change preview quality or mesh memory cost | `preview.ts` owns display simplification. `stl.ts` owns parser allocations. The scene owns immutable full-resolution assets. The worker owns temporary kernel allocations. | Record timings, memory, output volume, and viewport responsiveness on both dense fixtures. |
| Add undo, cancellation behavior, or persistent state | `scene.ts` owns history and asset accounting. `useMeshJobs.ts` owns cancellation and worker lifecycle. | Cancel an active job, confirm the last result persists, then run a second cut. |
| Change layout, labels, or downloads | `App.tsx`, `style.css`, and `Viewport.tsx`. | Run the production project-path smoke test and verify filenames and both downloads. |

## Data and ownership

1. **Import.** The UI passes an immutable browser `File` and a conversion factor in millimeters per file unit. The worker validates limits and decodes float32 XYZ positions, uint32 triangle indices, and bounds. 3MF instances compose transforms before unit conversion. OBJ uses named face ranges. Exact coincident positions share indices within each part. The worker retains a binary STL source per part and keeps original STL or eligible text input for unit correction.
2. **Inspect.** Manifold checks whether the input is a closed solid that can be cut. The worker calculates edge diagnostics for rejected inputs. The viewport receives exact indexed draw geometry and a compact preview. Their appearance is independent of the worker's full-resolution edit input.
3. **Rotate and cut.** Each part has a stable ID, display name, original filename, immutable asset, XYZ rotation in degrees, and world translation in mm. The viewport and worker rotate about the same bounds-center pivot before translating. **Place face** passes an outward unit normal and a contact point from the full mesh in unposed asset coordinates. The worker measures exact Z contact. Flat cuts clip posed source triangles and validate the welded outputs at STL precision. Solid Boolean operations also cover cuts with added geometry. Open cuts try repair first, then clip and cap the intact seams and report defects that remain. The cutter and cap planes use signed offsets along their normal in mm.
4. **Repair or export.** Repair cleans faces, stitches collinear T-junctions and patches supported boundary loops in source mm. The worker validates the canonical candidate before Apply. Native millimeter STL can reuse original bytes. When a rigid pose or unit conversion is needed, the worker writes full posed coordinates. The 3MF writer streams named parts into one build and groups linked model and support meshes into identity components. STL downloads preserve the same world millimeters.
5. **Prepare supports.** The worker receives target parts, obstacles, and validated settings. Overhang angles are from the plate. Branch and needle angles are from vertical. Contact samples, missed positions, and support geometry use posed world millimeters. The editor previews the resulting mesh, missed contacts, and proposed pose together. The support part stores its target ID for selection export and stale-support cleanup.
6. **Commit and recover.** Each edit job has a worker that terminates after completion or cancellation. The Contour guide keeps one worker and a reusable mesh for the active part and pose. It coalesces repeated moves. The scene owns the retained files and buffer references. Undo and redo share unchanged assets and restore named scene revisions. Undoing a cut also restores its cutter draft.

The STL encoder accepts interleaved kernel vertex properties using the supplied stride. Source and exact preview positions have a stride of three. Keep future precision conversions explicit at this boundary.

Local drafts store one landmark per approved material section in posed world millimeters. `Draw cut` orders visible surface hits along a line through the camera and retains gaps in the samples. The trace returns U/V millimeter loops, grouped by nesting so a hollow rim follows its outer ring. The surface clipper pairs directed rim segments from shared intersection IDs. The Boolean path matches opposed cap sections. Connectivity across unselected seams determines which material moves together. When another attachment prevents separation, the worker returns its landmark and world-space line segments in a `cut-attached` reply. Undo restores the approved landmarks and accepted plane.

`contour.worker.ts` caches the posed input and section index. It sends an 8-bit mask in the traced plane's U/V coordinates along with the seam. The viewport moves that guide with the current plane until the next trace arrives. Display margin changes affect only the footprint. `useCutPreview.ts` schedules full validation automatically after movement stops. `cutPrecision.ts` checks the float32 STL weld and can retriangulate a collapsed facet's neighborhood without moving vertices. `planeSurfaceCut.ts` validates directly clipped closed meshes and checks nearby positions for crossed sections. `mesh.worker.ts` uses the verified facets for the viewport and stored STL. Retries retain the picked seams and use one shared plane in a Global batch.

Surface outline picking checks the ray against the original posed mesh and nearer visible meshes. Undo retains the confirmed anchors in world millimeters. The cutter uses their U/V projections in the fixed sketch frame and near/far millimeters relative to it. The geometry job returns two independently editable assets in world coordinates. Connector centers use U/V millimeters relative to the cap bounds center. The worker reports the fitted dimensions separately from the requested dimensions.

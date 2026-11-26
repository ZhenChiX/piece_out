# Editor update

## Acceptance fixtures

- A native 150,000,084-byte binary STL with 3,000,000 decoded triangles can be opened. An import just over either limit is rejected before geometry allocation. The 100 MB advisory never alters geometry.
- A 40 mm cube can be rotated in the scene and exported in the same pose. A second cut can target a previously cut part. Other scene parts keep their positions and identities.
- A two-pronged solid can be cut through one prong with a bounded plane. The neighboring prong stays attached. When the region crosses only part of a cut seam, reject the cut and keep the scene.
- A small cube with a zero-area or duplicate face or a small, planar triangular hole can be cleaned and checked. A large hole stays flagged. Applying a valid repair or a cut is one undoable operation.
- A main-thread cancellation leaves parts, selection, and undo history usable. Repeating the job starts from the committed scene. A full-detail preview displays the same triangles accepted on import.

## Import and detail

Binary STL uses an 84-byte header and 50 bytes per decoded triangle. The advisory starts at **100 MB** (100,000,000 bytes). The hard ceiling is **3,000,000 decoded triangles**, or **150,000,084 bytes** for a correctly encoded binary STL. An oversized file is rejected up front. The limits use decimal MB. For example, a 105 MB STL is about 2.1 million triangles and remains eligible. A file with 100 million triangles would be about 5 GB.

The worker keeps the original file and sends exact indexed positions and triangle indices to the detailed view. It also builds vertex normals for shading and a separate lightweight view for interaction. **Auto** shows full geometry at rest when the visible parts fit its 3M-triangle draw budget. It gives selected parts priority and temporarily switches to the lightweight view during orbit or zoom on scenes above 1M triangles. **Full** always draws the source detail. **Fast** always draws the lightweight version. Hide **Show plane** to inspect the surface without the cutter covering it.

Preview quality never changes STL coordinates or triangle counts. The worker uses the full input for edits. An untransformed millimeter export returns the original bytes. Unit conversion and rotation rewrite vertex coordinates at STL's float32 precision. Cuts and repairs create new geometry only when applied.

## Scene controls

| Action | How it works |
| --- | --- |
| Add file or sample | **Open binary STL**, drop onto the viewport, or choose **Add sample**. Each action adds a separate part at its source coordinates. |
| Navigate and select | Left drag orbits, right drag pans, and the wheel zooms. Click a part or its row to select it. Shift+click toggles one part in the selection. **F** frames the selection or the scene when nothing is selected. |
| Rotate | Select one part. Press **R** or toggle **Gizmo (R)** and drag a rotation ring. For precise placement, enter XYZ rotation in degrees and press Enter. Rotation is around the part's bounds center and is applied to cuts and exports. |
| Delete and restore | **Delete selected** removes the selected parts and **Reset scene** clears all parts. **Reset transform** restores the selected part's current mesh orientation. Ctrl/Cmd+Z undoes an edit. Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y redoes it. Escape clears the active tool or selection, or cancels an active worker job. |
| Download | Select the parts to export. The STL button for each selected closed part writes millimeter coordinates. |

History lives in the tab and keeps up to 15 committed actions. An estimate of retained file and typed-array bytes caps the live scene at 512 MiB and the scene plus undo/redo assets at 768 MiB. Multiple revisions share the same untouched assets. A completed gizmo drag or batch cut is one action. Evicting older entries shows a notice. These limits cover retained assets and exclude GPU memory and temporary worker allocations. Both still need profiling on the reference PC.

## Global and local cuts

**Global** applies an axis-aligned plane to each selected part it crosses. Other parts stay in place. The output parts can be selected and cut again. A batch is applied as one undoable action after the worker returns every result.

**Local** works on one selected part. Use **Fit region to selection**, drag a blue corner, or set the in-plane center, width, and height in millimeters. The camera zoom has its own controls and leaves the rectangle dimensions alone. Choose which side to detach. The worker considers connected components on that side of a temporary plane split. It detaches components whose complete cap footprints fit inside the rectangle and rejoins the remaining components. A region that crosses only part of a seam is rejected. Move the plane or enlarge the region if the seam is incomplete. Arbitrary box cuts and free-angle planes remain future work.

## Repair workflow

Select an invalid part and choose **Repair mesh**. Compare the preview and counts before choosing **Apply repair** or **Discard repair**. The worker counts zero-area faces, open edges, and edges with excess incidence or inconsistent winding. Repair removes exactly collapsed faces and same-winding duplicate facets. It fills simple planar loops up to 32 edges and 2 mm across, within 0.01 mm of the cap plane. Existing vertices stay in place. Apply is enabled only after the proposed STL passes the closed-solid check. Undo restores the original. Complex holes, crossing surfaces, and other unsupported defects can still require a dedicated mesh editor. Review the affected detail in the viewport and reference slicer before printing.

## Code and validation

File limits and byte calculations live in `src/mesh/stl.ts`. Start with `src/mesh/preview.ts` for detail or shading, `src/mesh/repair.ts` for repair, and `src/mesh/localCut.ts` for bounded plane behavior. `src/ui/scene.ts` and `src/mesh/budget.ts` own the scene timeline and asset estimates. The [code map](CODE-MAP.md) covers the rest.

Run `npm test`, `npm run build`, and `npm run test:browser`. For both dense fixtures and the draw-count check, generate the files using the [M0 commands](M0-PROTOTYPE.md#reproduce-the-checks) and run `npm run test:browser -- --dense --repeats=3`. The runner checks that the GPU receives the full decoded index count before validating both STL downloads. Timings describe worker stages. The **Cut** measurement excludes source reload and excludes preparing the exports.

Cloud validation used headless Chromium 156.0.8078.79 on Linux with SwiftShader. The geometry suite covers an independently checked two-prong local cut, partial-seam rejection, small planar hole repair, full-detail buffers, STL limits, world rotation, and history budgets. The browser suite drives the file picker, numeric rotation and export, pointer selection, local rectangle resizing, repeated cuts, repair application and undo, and the 390 px layout. Dense runs exercise the 1,997,568- and 3,000,000-triangle generated STL fixtures, inspect the downloaded caps and volumes, and verify recovery after cancellation. The 3M fixture reaches the exact input byte ceiling. The pictured miniature and OrcaSlicer were unavailable for this run.

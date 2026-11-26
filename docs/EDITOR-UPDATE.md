# Editor update

This document records an earlier development stage. Use the current controls, format limits, and verification steps in the release guide. [Editor foundation v0.2](EDITOR-RELEASE.md)

## Acceptance fixtures

- A native 150,000,084-byte binary STL with 3,000,000 decoded triangles can be opened. An import just over either limit is rejected before geometry allocation. The 100 MB advisory never alters geometry.
- A 40 mm cube can be rotated in the scene and exported in the same pose. A second cut can target a previously cut part. Other scene parts keep their positions and identities.
- A two-pronged solid can be cut through one prong with a bounded plane. The neighboring prong stays attached. When the region crosses only part of a cut seam, reject the cut and keep the scene.
- A small cube with a zero-area or duplicate face or a small, planar triangular hole can be cleaned and checked. A large hole stays flagged. Applying a valid repair or a cut is one undoable operation.
- A main-thread cancellation leaves parts, selection, and undo history usable. Repeating the job starts from the committed scene. A full-detail preview displays the same triangles accepted on import.

## Import and detail

Binary STL uses an 84-byte header and 50 bytes per decoded triangle. The advisory starts at **100 MB** (100,000,000 bytes). The hard ceiling is **3,000,000 decoded triangles**, or **150,000,084 bytes** for a correctly encoded binary STL. An oversized file is rejected up front. The limits use decimal MB. For example, a 105 MB STL is about 2.1 million triangles and remains eligible. A file with 100 million triangles would be about 5 GB.

The worker keeps the original file and sends exact indexed positions and triangle indices to the detailed view. It also builds vertex normals for shading and a separate lightweight view for interaction. **Auto** shows full geometry at rest when the visible parts fit its 3M-triangle draw budget. It gives selected parts priority and temporarily switches to the lightweight view during orbit or zoom on scenes above 1M triangles. **Full** always draws the source detail. **Fast** always draws the lightweight version. Exit the cutter with **C** or toggle **Show plane** to inspect the surface.

Preview quality never changes STL coordinates or triangle counts. The worker uses the full input for edits. An untransformed millimeter export returns the original bytes. Unit conversion, translation, and rotation rewrite vertex coordinates at STL's float32 precision. Cuts and repairs create new geometry only when applied.

## Scene controls

| Action | How it works |
| --- | --- |
| Add file or sample | **Open binary STL**, drop onto the viewport, or choose **Add sample**. Each action adds a separate part at its source coordinates. |
| Navigate | In **Camera**, left drag orbits. Right drag pans and the wheel zooms. **F** frames the selection, or all parts when the selection is empty. |
| Select and inspect | Click a piece or its row to enter **Model**. Shift+click toggles individual pieces. Selected surfaces are blue with a bright rim, and their rows have a checkmark. Hovering an unselected part turns it amber. **I** toggles Solo to inspect the selection. |
| Move or rotate parts | **G** moves and **R** rotates. Drag on a selected surface for free movement or grab a colored axis or ring for a constrained edit. Multiple selected parts move and rotate as a group. Enter XYZ offsets in mm or angles in degrees for a single part. Group offsets apply to every selected part. |
| Manipulate the plane | **C** toggles **Cutter**. Drag to move, Shift+drag to rotate, or use **G** and **R** with the gizmo. **S** selects a finite Local region on one part. Drag to scale about its center or pull a corner to resize independently in two directions. **Snap** uses 1 mm and 15° increments for mouse edits. Numeric inputs accept finer values. |
| Name and export | Edit **Part name** and press Enter. Each selected closed part has a download button under **Export parts**. The original source filename stays in its inspector. STL coordinates include the committed world pose in mm. |
| Delete and restore | **Delete selected** removes the selection and **Reset scene** clears all parts. **Reset transform** restores the selected assets to their stored file poses. Ctrl/Cmd+Z undoes a named edit. Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y redoes it. Escape cancels a drag or job, exits Cutter, or clears the model selection. |

The desktop canvas and primary action share one window height. Drag the divider or focus it and press the arrow keys to resize the inspector. Scroll inside the dock for additional controls. Narrow screens stack the canvas above the tools.

History lives in the tab and keeps up to 15 committed actions. An estimate of retained file and typed-array bytes caps the live scene at 512 MiB and the scene plus undo/redo assets at 768 MiB. Multiple revisions share the same untouched assets. A completed gizmo drag or batch cut is one action. Evicting older entries shows a notice. These limits cover retained assets and exclude GPU memory and temporary worker allocations. Both still need profiling on the reference PC.

## Global and local cuts

**Global** applies an unlimited plane to each selected part it crosses. Use an X/Y/Z preset or rotate freely about the visible handle. Position is signed distance along the active unit normal in millimeters. Other parts stay in place. The output parts can be selected and cut again. A batch is applied as one undoable action after the worker returns every result.

**Local** works on one selected part. Use **Fit region to selection**, drag a blue corner, or set the in-plane center, width, and height in millimeters. The camera zoom has its own controls and leaves the rectangle dimensions alone. Choose which side to detach. The worker considers connected components on that side of a temporary plane split. It projects each component's cap into U/V and checks its enclosing rectangle. It detaches components whose complete footprints fit and rejoins the remaining components. Several seams on the same connected half share a footprint. A region that crosses only part of a seam is rejected. Move the plane or enlarge the region if the seam is incomplete. After rotation, U and V are the local axes of the cutter. The rectangle rotates with the handle. Selecting **Global** restores unlimited reach.

## Repair workflow

Select an invalid part and choose **Repair mesh**. Compare the preview and counts before choosing **Apply repair** or **Discard repair**. The worker counts zero-area faces, open edges, and edges with excess incidence or inconsistent winding. Repair removes exactly collapsed faces and same-winding duplicate facets. It fills simple planar loops up to 32 edges and 2 mm across, within 0.01 mm of the cap plane. Existing vertices stay in place. Apply is enabled only after the proposed STL passes the closed-solid check. Undo restores the original. Complex holes, crossing surfaces, and other unsupported defects can still require a dedicated mesh editor. Review the affected detail in the viewport and reference slicer before printing.

## Code and validation

File limits and byte calculations live in `src/mesh/stl.ts`. Start with `src/mesh/preview.ts` for detail or shading, `src/mesh/repair.ts` for repair, and `src/mesh/localCut.ts` for bounded plane behavior. `src/ui/scene.ts` and `src/mesh/budget.ts` own the scene timeline and asset estimates. See the module map and the current desktop validation record. [Code map](CODE-MAP.md) · [Desktop editing update](DESKTOP-EDITING.md)

Run `npm test`, `npm run build`, and `npm run test:browser`. For both dense fixtures and the draw-count check, generate the files using the [M0 commands](M0-PROTOTYPE.md#reproduce-the-checks) and run `npm run test:browser -- --dense --repeats=3`. The runner checks that the GPU receives the full decoded index count before validating both STL downloads. Timings describe worker stages. The **Cut** measurement excludes source reload and excludes preparing the exports.

Cloud validation used headless Chromium 156.0.8078.79 on Linux with SwiftShader. The geometry suite covers an independently checked two-prong local cut, partial-seam rejection, small planar hole repair, full-detail buffers, STL limits, world rotation, and history budgets. The browser suite drives the file picker, numeric rotation and export, pointer selection, local rectangle resizing, repeated cuts, repair application and undo, and the 390 px layout. Dense runs exercise the 1,997,568- and 3,000,000-triangle generated STL fixtures, inspect the downloaded caps and volumes, and verify recovery after cancellation. The 3M fixture reaches the exact input byte ceiling. The pictured miniature and OrcaSlicer were unavailable for this run.

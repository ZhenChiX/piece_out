# Desktop editing and free-angle cuts

This document records an earlier development stage. Use the current controls, format limits, and verification steps in the release guide. [Editor foundation v0.2](EDITOR-RELEASE.md)

Load a sample or STL. Select a part, press **C**, and drag to move the plane. **Shift+drag** tilts it about its visible center. Choose **Split model** to cut. To inspect a cap, click one of the resulting parts in the scene list, press **I** to isolate it, and orbit around it.

## Mouse focus

| Focus | Left mouse | Precision controls |
| --- | --- | --- |
| Camera | Drag to orbit. Click a mesh to target it. | Right drag pans, the wheel zooms, and **F** frames the scene. |
| Model | Drag on the selection to move it. Choose **R** and drag to rotate. A drag on empty space orbits. Shift+click changes membership of a selection. | Grab a world axis or rotation ring. Use the inspector for XYZ offsets in mm or XYZ angles in degrees. A group rotates around the center of its combined bounds. |
| Cutter | Drag anywhere in the canvas to move the plane. Shift+drag tilts it. **R** makes rotation the primary drag action. The handles constrain an edit to a single axis or ring. | Axis presets recenter the plane on the targets. The position slider and signed offset follow the current normal. XYZ orientation fields rotate about the handle. **Snap** gives mouse movement 1 mm or 15° increments. |
| Local cutter | Pull any corner while holding its opposite corner fixed. In **Size** mode, a drag scales width and height together about the center. | **S** enters Local scope for one selected part. Set center, width and height in the plane's U/V frame. **Fit region to selection** covers the selected bounds. |

Right drag and wheel navigation remain available across modes. Escape during a captured gesture restores its starting pose. A released model drag is one undo step. Cutter edits remain a draft until **Split model** completes. Undoing the cut restores the inputs and the plane used for it.

The inspector divider supports dragging and the left/right arrow keys. The active tool controls and part list can scroll within the dock. The commit button stays in reach. Import controls fold away when the cutter takes focus. The narrow-screen layout places the inspector below the viewport.

## What reaches the slicer

**Fast**, **Auto**, **Full**, hover, selection, and Solo affect display. A renamed, untransformed millimeter STL exports the same bytes with its new filename. Posed parts export their full mesh in world millimeters. A cut uses the plane and target poses shown at commit time.

A global plane has unlimited reach. Local selects complete seams within a finite rectangle on one part. A partial seam gives an error and leaves the scene intact. Both closed pieces occupy their original positions after a cut, so their caps coincide. Use Solo or move a part to see the exposed face. The detailed renderer gives caps and sharp edges their own shading normals and keeps every triangle. Within the editing session, the worker remembers which cap planes still have facets. A later transform carries those planes with the part, so even a shallow cap stays visually flat after a recut. STL files store the resulting facet geometry, and other viewers apply their own shading.

## Implementation phases and evidence

| Phase | Change | Acceptance evidence |
| --- | --- | --- |
| Geometry | Share a rotated orthonormal frame between the display, worker, offset bounds, and local seam classifier. Apply each part's rigid transform before cutting or exporting. | A translated cube cut twice at different angles yields closed binary STLs with outward winding and conserved volume. A rotated and translated two-prong fixture releases only its targeted prong. |
| Interaction | Resolve each left drag to the camera, selected parts, or cutter. Support axis handles, free drag, optional snap, physically sized corners, and drag cancellation. | The browser drives model and cutter gestures with real pointer events, reads the inspector, and measures the downloaded parts against the plane derived independently from those values. |
| Inspection | Introduce a height-bounded desktop workspace, resizable inspector, selected tint and rim, checked rows, Solo, part naming, and named undo. | Layout checks cover 1280 × 720, 1536 × 864, 1920 × 1080, 2560 × 1440, and 3840 × 2160 CSS pixels. A 1280 × 720 viewport at 1.5 device pixel ratio also keeps the action visible. The 390 px mobile layout retains all tools. |
| Export and recovery | Keep display buffers separate from full files. Give cut surfaces crease-aware display normals. Preserve the committed scene through worker errors and cancellation. | Independent STL checks cover cap plane, edge incidence, winding, positive volume, and placement on small fixtures. Dense fixtures check cap facets, bounds, zero-area faces and volume with bounded memory. |

## Dense fixture run

The Linux cloud run used headless Chromium 156.0.8078.79 with the SwiftShader Vulkan software renderer, Node 24.22.3, an AMD EPYC 9V74 host with a four-core CPU quota and a 32 GiB container limit. The viewport was 1360 × 900 CSS pixels. Each repetition opened a fresh browser context, imported the generated binary STL, and split it at Z = 1.25 mm with Auto detail. The runner also exercised Fast and Full on the first 2M import. Times are seconds in the worker, across three runs for each fixture. The export stage includes preparing both output files and their draw buffers.

| Decoded input triangles | Read | Prepare | Cut | Prepare exports | Triangles in the two STL files |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,997,568 | 0.73–0.83 | 3.26–3.83 | 2.36–2.85 | 0.68–0.81 | 957,438 + 1,052,894 |
| 3,000,000 | 1.35–1.49 | 5.47–6.38 | 3.90–4.30 | 0.94–1.09 | 1,435,798 + 1,579,334 |

All six pairs had positive volume, cap facets on the requested plane, and zero degenerate STL facets. Absolute volume drift was approximately 1.06 × 10⁻⁷ mm³ and 1.98 × 10⁻⁷ mm³ respectively. The first 2M session also canceled a second cut, kept its previous downloads, and cut again.

The owner's detailed miniature, interactive frame rate on the reference PC, peak memory, and an OrcaSlicer inspection remain release checks. The screenshot alone cannot establish the condition of the miniature's exported cap.

For local reproduction, run `npm test`, `npm run build`, and `npm run test:browser`. Generate both dense fixtures before running `npm run test:browser -- --dense --repeats=3`. [Local setup](LOCAL-SETUP.md) · [Fixture generator and procedure](M0-PROTOTYPE.md#reproduce-the-checks) · [File structure and change guide](CODE-MAP.md)

## Format sequence

This update ships binary STL import and export. The next format work starts with ASCII STL import and a named multipart 3MF Core export with explicit units. 3MF import then needs component transforms, instances, and extension handling. Geometry-only OBJ follows. STEP needs a separate CAD tessellation feasibility study and an explicit surface tolerance.

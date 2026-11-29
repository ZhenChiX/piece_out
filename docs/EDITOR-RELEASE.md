# Editor foundation v0.2

PieceOut keeps model files and geometry processing on your device. This release covers import, inspection, bounded repair, manual placement, plane cuts, and geometry export. Use a current desktop Chrome or Edge with WebGL 2. [Local setup](LOCAL-SETUP.md)

## Hybrid support prototype milestone

This milestone brings detail-preserving repair, open-mesh cuts, guided Local cuts, and the hybrid support preview to `main`. On the milestone build, the support workflow prepares a single selected model, previews the plate pose and overhang contacts, and exports the model and generated support as separate meshes in scene coordinates. Support quality remains experimental.

The Rook trial verified a Global cut and a Local cut with closed caps, then tested support routing on three cut pieces at two nozzle-targeted settings. The tilted torso reached 61 of 110 sampled contacts with both settings. The tilted head and ear had substantially lower coverage. Each generated support STL was closed, and a combined 3MF preserved both posed meshes. Physical print strength and reference-printer toolpaths remain unverified. [Eight trial screenshots and settings](samples/MINIATURE-TRIAL.md)

## Support workspace update

This release adds the **Guide**, batch support previews with scene-clearance checks, and separate model and support meshes in aligned 3MF assemblies. It brings the 0.2 mm and 0.4 mm nozzle presets to the same Support workspace as advanced settings and contextual tooltips.

Nozzle, placement, and review actions now sit at the top of the dock. The common Model panels start expanded, shortcuts fit without their own scrollbar, and **Drop to plate (P)** is available on the viewport toolbar. The build, 47 unit tests, and Chromium smoke workflows passed before promotion. [Editor controls](#model-cutter-and-support)

## Import and export

| Format | Open | Save |
| --- | --- | --- |
| STL | Binary or ASCII. Open **Units** to choose millimeters or inches before importing. | Binary STL in millimeters, one file per selected eligible part. |
| 3MF | Uses declared units and supports Core and Production Extension references to models inside the same ZIP package. Each placed mesh becomes an editable part. | One 3MF in millimeters with committed world placement. Models with linked supports are exported as assemblies of separate named mesh parts. |

Choose **Open model** or drop a file on the canvas. The inspector shows the source format, source size, and triangle count. To correct the units of an STL, choose the new units and click **Reopen current file with these units**. **Add sample** loads a separate sample whenever you need it.

3MF import preserves geometry, names and placement. It reports omitted optional properties, materials, thumbnails, and slicer settings. Packages that require an unsupported extension can be exported from the slicer as STL geometry. STEP import depends on a CAD tessellation adapter and has a separate roadmap entry. [3MF Core specification](https://3mf.io/spec/core-v1-3-0/) · [Product roadmap](../PROJECT_SPEC.md#roadmap-and-sign-off)

Select the parts to export. Open the export options with the download icon above the viewport or in the inspector. Binary STL offers a download per part. For 3MF, choose the format and download the selection as one file. A native untransformed millimeter binary STL can reuse its original file bytes. All formats use full geometry for edits and exports. The viewport defaults to Full. Auto can reduce detail during navigation or when many parts are visible. Fast always shows the lightweight preview.

STL and 3MF uploads use a 300 MB file limit, roughly six million triangles for binary STL. 3MF also has a 512 MiB package expansion limit. A combined 3MF export accepts up to five million selected triangles. Select fewer parts or export individual STLs above that count. Retained files and display buffers are limited to 512 MiB per scene and 1 GiB including undo history, which keeps the previous revision for a full-scene edit.

## Model, Cutter, and Support

| Action | Control |
| --- | --- |
| Navigate | In Model and Support, left-drag empty space to orbit. Middle-drag orbits in every mode. Right-drag pans, the wheel zooms, and **Home** frames the selection or scene. |
| Select and inspect | Click a part or its row. Shift+click toggles individual parts. Selected parts have a blue rim and checked rows. **I** toggles Solo to inspect their surfaces. Click the background or use **Clear selection** to return to navigation. |
| Move and rotate | **G** moves and **R** rotates the current target. Drag on a selected part or use its axis handles and rings. The inspector supports numeric offsets and rotations. |
| Place on the build plate | In Model or Support, select one piece and press **F** for **Place face**. Hover to highlight a plane, then click to turn it downward at Z = 0. Use **Drop to plate (P)** beside Move and Rotate to bring the selected part or group to the plate. |
| Cut | **C** opens or closes Cutter. Drag to move the plane or Shift+drag to tilt it. **L** switches Global and Local. **S** resizes the Local footprint and **K** starts a draw gesture on one selected part. Use **Ctrl/Cmd+Enter** to apply a ready cut. |
| Inspect overhangs | **T** opens Support. **O** toggles the overlay and **A** measures one selected part. The default angle is 45° from the plate. |
| Prepare supports | In Support, choose **Auto prepare** or set up **Manual** and choose **Preview supports**. **Ctrl/Cmd+Enter** previews or applies the proposal. **Esc** discards it. |
| Recover | **Esc** cancels a gesture or current job, exits the cutter or face tool, or clears the selection. **Ctrl/Cmd+Z** and **Ctrl/Cmd+Shift+Z** undo and redo named edits. Undoing a cut restores its plane. |

**Place face** groups broad flat surfaces into single targets. For curved, recessed, or sculpted areas, choose a plane on the translucent envelope. The plane can span a gap between high points. The part rotates to the previewed normal, then touches the plate at its lowest full-resolution vertex. The envelope is a viewing aid. Placement changes the pose and can be undone.

In Model, **Scene**, **Part inspector**, **Transform**, and **Export parts** start expanded when available. Click their headings to make room. **Units** opens the import settings beside the file controls. In Support, nozzle, placement, preview, and review are at the top of the dock. The export panel opens when the selection has applied supports. **Advanced settings** keeps tuning controls in a single expandable group.

The scene list grows with its parts. On desktop, the dock scrolls only when the open panels exceed its height. Drag the divider or use its arrow keys to resize it. **Shortcuts** starts open in desktop windows and shows every available shortcut in columns. In narrow or short windows, the tools and the expanded shortcuts flow below the canvas.

## Hybrid support preview

Open **Support**, choose **0.2 mm** or **0.4 mm** for your nozzle, and select the models to prepare. Use Shift+click to add or remove a model. **Auto prepare** shortlists plate poses using outside faces, overhang area, and height above the plate. It routes up to four poses per model. A pose that needs zero contacts wins first. For the rest, it compares sampled coverage and then estimated support volume. It keeps the best tested pose. **Manual** routes at the current pose.

Orange marks downward-facing candidate surfaces, green shows supports, and red dots show unreached sample contacts on the model. Orbit to see the underside. The report lists reached and unreached contacts, coverage percentage, stem count, and fused mesh volume in mm³. Large overhangs use wider contact spacing to fit the preview budget, and the report shows the resulting spacing. **Contacts by model** gives the counts for each model in a batch. **Apply supports** applies the trees and poses as one undo step. For a pose-only result, choose **Apply placement**. For a manual review with zero routes, choose **Close preview**.

Use **Place face**, **Drop to plate**, or **Transform** to adjust a manual pose. **Advanced settings** groups the angle, contact, tree, and needle controls in one grid for either placement mode. Each nozzle remembers its edits until reload. **Reset support settings** restores the selected nozzle's values. Tooltips explain the controls on hover and keyboard focus.

| Preset dimensions in mm | 0.2 mm nozzle | 0.4 mm nozzle |
| --- | ---: | ---: |
| Reference line width / layer height | 0.22 / 0.08 | 0.42 / 0.20 |
| Contact spacing / top Z gap | 2.60 / 0.08 | 3.50 / 0.20 |
| Tree XY clearance | 0.25 | 0.35 |
| Stem / limb diameter | 2.40 / 1.60 | 3.20 / 2.00 |
| Needle base / tip diameter | 0.90 / 0.44 | 1.15 / 0.60 |
| Maximum branch / needle length | 12.00 / 2.00 | 14.00 / 2.60 |

Both presets start at a 45° overhang threshold measured from the plate, with 40° maximum branch lean and 30° maximum needle lean measured from vertical. The 0.2 mm preset uses finer numeric increments. Select the actual line width and layer height in your slicer. The built-in pawn checks validate closed STL exports with both presets. These starting dimensions still need print trials. [Hollow stem and needle design research](HOLLOW-STEM-RESEARCH.md)

The worker checks each selected model against the other posed models and existing trees. It routes sequentially so earlier trees also become obstacles for later models. An overlap or a gap below the configured clearance stops the preview and names the conflicting parts. Move them apart and retry. Applying a new preview replaces the previous generated supports for its selected models. Editing a supported model's shape or pose removes its linked support. Undo restores the earlier model and tree.

### Send model and supports to the slicer

Select each model to include its linked support automatically. In **Export parts**, choose an output format.

- **3MF** writes one package with one assembly per supported model. A model and its tree remain separately selectable printable parts in the assembly. Their shared scene coordinates are already baked in millimeters. OrcaSlicer 2.5.2 read and re-exported three test assemblies with named model and support parts. The package includes optional part labels for OrcaSlicer and carries the same names in the Core meshes. Other 3MF importers may expose components differently. [3MF Core components](https://3mf.io/spec/core-v1-3-0/#chapter-4-object-resources)
- **Binary STL** provides one file per mesh, with both files using the same world origin and millimeter coordinates. Load the model and support files together as parts of one object if your slicer offers that option. Independent import, auto-centering, or separate plate placement can shift the parts. Use 3MF if the STL import cannot retain alignment.

Choose the material and any supported per-part print settings in the slicer. Slicers apply their own layer schedule and differ in which speed, infill, wall, and material settings they expose per part. PieceOut exports the tree as printable geometry and leaves the slicer's native support and process settings for you to configure.

The router looks for attachments along existing limbs and thickens a shared stem where it has room. A layered search can bend the stem around an obstruction, with each band checked against the posed mesh. The sampler routes up to 384 contacts per model. The red dots report what remains at that sampling density and within the route search budget. In your slicer's layer preview, inspect unsupported islands, bridges, tip extrusion, and the actual gaps before printing. [Hybrid routing, slicer references, and calibration](NEXT-FEATURES.md#hybrid-supports)

## Repair and cuts

Select the problem part in Model and choose **Repair mesh** (**H**). The preview reports removed zero-area and duplicate faces, stitched seams, filled holes, and any remaining topology problems. **Apply repair** becomes available for a closed result. **Apply cleanup** is available when at least one defect count improves and the other counts stay the same. The inspector keeps residual defects visible. Both actions are undoable.

Collinear edges can form a T-junction when a long edge meets multiple shorter edges. Repair inserts the ordered intermediate vertices into the adjacent face. If a split edge is already occupied, repair splits through an interior point in that face. The stitch allows up to 0.005 mm of geometric deviation for near-collinear coordinates. **Repair mesh** can cap simple planar loops up to 32 edges and 2 mm across. A triangular sliver can span up to 10 mm when the patch adds at most 1 mm².

Repair can patch simple folded openings with four edges. The standard pass limits folded patches to 2 mm across and less than 1 mm². **Seal openings** (**Shift+H**) extends those limits to 3 mm and less than 4 mm² and handles larger nearly planar loops of up to 128 edges. The patch uses existing boundary vertices. For an opening the editor cannot seal, use **Repair in a slicer or mesh editor** in the part inspector. Run mesh repair there, export the corrected STL or 3MF, and reopen it here.

If closure fails, select one part and choose **Cutter** → **Cut open mesh**. The worker tries conservative repair first. **Global** requires a complete, consistently wound cross-section across the full plane. **Local** requires intact seams on the selected side within the rectangle. A damaged neighboring branch can stay attached with its original facets and openings. If the selected seam crosses the damage, move the plane or choose a different component. Exports mark pieces with remaining defects for slicer inspection. A mixed selection cuts its closed parts and skips invalid targets.

Small surface-cut precision collisions retry at nearby positions within 0.005 mm. The finished cut and Undo use the accepted position, and the editor reports any shift. A broken seam still needs a different cut or repair.

Use **Draw cut** (**K**) to sketch a line on a single selected part. The worker matches the stroke to the nearest cross-section and fits a Local rectangle around it. Review the gold positive side, blue negative side, and pale seam. The Local preview colors the area inside the rectangle. Move or resize it if the detached component has more than one seam. The preview clears when you leave Cutter. The two finished cap faces initially occupy the same plane. Use Solo or move a part to inspect them.

## Verify a release

~~~sh
npm ci
npm test
npm run build
npm run test:browser
npm run fixture -- 2m
npm run fixture -- 3m
npm run test:browser -- --dense --repeats=3
npm run fixture -- 300mb
npm run test:browser -- --300mb
~~~

The browser runner serves the production build at both the root and the repository path. It blocks off-origin requests. Small fixtures independently check cap closure, winding, volume, units, and placement. Browser runs exercise the reported three-edge seam, mixed-selection cutting, repair undo and redo, face placement, format export and reimport, and desktop layouts through 3840 × 2160 with scaled viewport checks.

An OrcaSlicer 2.5.2 project with required Production references imported both of its package-local objects. The regression suite checks internal paths, mixed winding, seam collisions, local sealing, and open-mesh cuts. The Local regression detaches one prong from a model with a nonplanar four-edge opening across the other prong's seam. It checks that the damaged prong's faces remain as authored.

The Cutter and Support prototype checks cover the closest closed section, rejection of a broken neighboring seam, small folded patches, Local and Global precision retries, and both cut outputs. The browser workflow verifies a drawn Local cut, undoable partial cleanup, overhang measurement before and after placement, and clearing the cut overlay outside Cutter. It also generates supports on the built-in sample, exercises both preparation modes and the compact dock, checks undo and invalidation, and inspects the support STL and named 3MF export. A separate browser check guided and exported a Local cut on the 1,997,568-triangle synthetic sphere. The batch regression verifies overlap and clearance rejection, three models with three separate trees, batch Undo and Redo, and a 3MF with six meshes that match the posed STL exports.

The original straight-branch prototype preserved the source and history after canceling an active support job on the 1,997,568-triangle synthetic sphere. With default settings and Fast viewport detail, two runs took 3.99–4.12 s from the Auto prepare click to preview and reached 24 of 96 sampled contacts. The separate support STL had 2,886 triangles and passed closed-edge and volume checks. The runs used Chromium 156.0.8078.79 at 1360 × 900 with SwiftShader on AMD EPYC 9V74, a four-core quota, and a 32 GiB container limit. On the built-in pawn, Auto prepare reached 12 of 12 sampled contacts. OrcaSlicer 2.5.2 reported both meshes in the pawn and support 3MF as manifold. Physical support strength, gaps in sliced layers, and removal remain to be validated.

In the hybrid support milestone build, the flared stems reached all 12 pawn contacts from nine plate roots with the default settings. Chromium 156.0.8078.79 exported 6,264 support triangles with 714.62 mm³ of mesh volume and no zero-area facets. The previous geometry for this fixture occupied 890.13 mm³. OrcaSlicer 2.5.2 read both meshes in the updated 3MF as manifold. The dense sphere cancellation and retry check reached 24 of 96 contacts and verified the exported 5,754-triangle support mesh. These results measure geometry. Print the reference coupon to measure material use and removal.

The organic routing regression uses a wide elevated slab whose requested 1 mm grid exceeds the former contact limit. A barrier blocks part of its underside. Chromium returned a partial preview with red contacts and enabled **Apply supports** for the routes that cleared the barrier. A second fixture blocks every route and opens a report that can be closed without editing the scene. Unit checks verify a bent stem around an intervening shelf, increasing stem size under shared branches, and the zero-support and lower-volume placement preferences. The 3,638-triangle Rook on the 0.4 mm preset reached 53 of 71 contacts in Chromium at 1536 × 920, with 23 stems and 1,149.85 mm³ of fused geometry. [Rook fixture and print trial](samples/MINIATURE-TRIAL.md)

On the same 1,997,568-triangle synthetic sphere, the organic routing build reached 96 of 96 sampled contacts. The browser test canceled an active route search, kept the prior scene and history, and completed the retry in 12.13 s from **Auto prepare** to preview. The support STL had 30,498 triangles, touched Z = 0, and had zero degenerate facets. The run used the 0.4 mm preset, Fast detail, and Chromium 156.0.8078.79 at 1360 × 900 with SwiftShader on AMD EPYC 9V74, a four-core quota, and a 32 GiB container limit.

## 300 MB gate

Five generated STL fixtures range from 298,801,284 to 299,909,484 bytes. They average 5,993,755 triangles. The gate opens each fixture in a fresh Chromium context and checks the actual Full draw count, a Global cut, caps on both STL downloads, output bounds, volume conservation, and Undo and Redo. The standard browser suite rejects a 300,000,001-byte file at the picker.

**Result · 5/5 passed.** The Linux cloud run used Chromium 156.0.8078.79 with SwiftShader at 1360 × 900, Node 24.22.3, a four-core quota on AMD EPYC 9V74, and a 32 GiB container limit. Across the five fixtures, the worker took 3.02–4.18 s to read, 9.91–13.86 s to prepare, 7.16–8.85 s to split, and 1.70–3.47 s to prepare both STL downloads. These are worker stage timings. The desktop reference-PC run measures end-to-end responsiveness separately.

Additional browser checks imported a 299,598,121-byte Core 3MF with 3,383,532 triangles and downloaded two capped pieces. A 1,423,356-triangle open STL with a 610-edge opening outside the selected seam completed a Local cut after cancellation and retry. Both were generated fixtures. The miniature shown in the screenshots needs a separate check with its source file.

## Historical v0.2 measurements

Linux cloud runs used Chromium 156.0.8078.79 with SwiftShader at 1360 × 900, Node 24.22.3, a four-core CPU quota on AMD EPYC 9V74 and a 32 GiB container limit. The original benchmark predates the current upload limit. It used Auto detail and a Z = 1.25 mm global split. Times in the table are worker stages in seconds across three fresh browser contexts per fixture.

| Decoded triangles | Read | Prepare | Cut | Prepare both STLs |
| ---: | ---: | ---: | ---: | ---: |
| 1,997,568 | 0.88–1.02 | 3.18–3.53 | 2.46–2.81 | 0.64–1.12 |
| 3,000,000 | 1.35–1.65 | 5.31–5.53 | 4.00–4.23 | 0.93–1.72 |

All six runs returned two capped pieces and zero degenerate facets. Absolute volume drift was about 1.06 × 10⁻⁷ mm³ for the smaller fixture and 1.98 × 10⁻⁷ mm³ for the larger one. A canceled second cut retained the last scene and succeeded on retry.

The synthetic seam fixture reproduces one zero-area face and three open edges at 1,470,002 triangles. It imported in 4.24 s and produced a closed proposal in 8.25 s before cutting. The 3M 3MF round trip produced a 42.79 MB package. Writing the package through the browser took 11.87 s. Reimporting and drawing all nine million indices took 21.28 s end to end in this run. The 20 s first-view target remains a reference-PC check. Peak memory and interactive frame rate require separate measurement.

For a slicer check, export the same pair of pieces as binary STL and one 3MF build. Use OrcaSlicer **File → Import**, or run its CLI with `--info` and the file path. Confirm the expected dimensions, placement, and part count. [OrcaSlicer](https://github.com/OrcaSlicer/OrcaSlicer)

OrcaSlicer 2.5.2 opened the two generated STL halves, the combined OBJ, and the named 3MF as manifold geometry. The halves measured 15 × 40 × 40 mm and 25 × 40 × 40 mm with a total volume of 64,000 mm³. An independent lib3mf 2.5.0 strict read returned zero warnings and confirmed the two 3MF names, millimeter units, and distinct XY placement at Z = 0. PieceOut also opened the same build repackaged by the lib3mf writer. This checks mesh handoff. Reference PC responsiveness, the original miniature, and physical print behavior require the corresponding hardware and model.

[File structure and change guide](CODE-MAP.md) · [Prototype fixture history](M0-PROTOTYPE.md) · [Guided cutting and support research](NEXT-FEATURES.md)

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

Open **Export parts** with the download icon above the viewport and choose the format. Then select models or individual parts in the scene. The export list includes supports linked to selected models. STL offers individual downloads and an aligned ZIP. 3MF offers one object per model and support pair or one assembly for the entire selection. An untransformed millimeter binary STL can reuse its original file bytes. STL can include imported meshes with defects when you explicitly enable **Include selected meshes with defects**. Repair those meshes before 3MF export. Exports use the full geometry independently of viewport detail.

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

The arrow-shaped **Model**, **Cutter**, and **Support** tabs show their shortcuts **M**, **C**, and **T**. The tab color marks the active workspace, and an underline shows keyboard focus. Hover over the **!** in Support or focus the tab for the prototype note. The same note is available on the icon at the top of the Support panel.

In Model, **Scene**, **Part inspector**, **Transform**, and **Export parts** start expanded when available. Click their headings to make room. **Units** opens the import settings beside the file controls. In Support, nozzle, placement, preview, and review are at the top of the dock. The export panel opens when the selection has applied supports. **Advanced settings** keeps tuning controls in a single expandable group.

The scene list grows with its parts. On desktop, the dock scrolls only when the open panels exceed its height. Drag the divider or use its arrow keys to resize it. **Shortcuts** starts open in desktop windows and shows every available shortcut in columns. In narrow or short windows, the tools and the expanded shortcuts flow below the canvas.

## Hybrid support preview

Open **Support**, choose **Hybrid** or **Tree**, then choose **0.2 mm** or **0.4 mm** for your nozzle. Use Shift+click to add or remove a model. **Auto prepare** shortlists plate poses using outside faces, overhang area, and height above the plate. It routes up to four poses per model. A pose that needs zero contacts wins first. For the rest, it compares sampled coverage and then estimated support volume. It keeps the best tested pose. **Manual** routes at the current pose.

Orange marks downward-facing candidate surfaces, green shows supports, and red dots show unreached sample contacts on the model. Orbit to see the underside. The report lists reached and unreached contacts, coverage percentage, stem count, and fused mesh volume in mm³. Large overhangs use wider contact spacing to fit the preview budget, and the report shows the resulting spacing. **Contacts by model** gives the counts for each model in a batch. **Apply supports** applies the trees and poses as one undo step. For a pose-only result, choose **Apply placement**. For a manual review with zero routes, choose **Close preview**.

Use **Place face**, **Drop to plate**, or **Transform** to adjust a manual pose. **Advanced settings** keeps contact and clearance, trunk and branches, and tapered needle controls visible together. The reference cards show line width and layer height. Readouts express the current top gap in reference layers and Hybrid tip diameter in nominal line widths. **Reset support settings** restores the active preset for the current style, nozzle, and placement mode. Tooltips explain the controls on hover and keyboard focus.

**Miniature** is the same-material PLA starting preset. **Easy release** uses fewer contacts and a two-layer top gap. **Dense** uses closer spacing, thicker trunks, and a one-layer gap for heavier overhangs. Each combination of style, nozzle, and placement mode remembers its own preset and edits until reload. Advanced sliders show suggested ranges. Number fields can go outside those ranges within the geometry limits.

| Miniature starting settings | 0.2 mm nozzle | 0.4 mm nozzle |
| --- | ---: | ---: |
| Reference line width / layer height | 0.22 / 0.08 mm | 0.42 / 0.16 mm |
| Top Z gap, Automatic / Manual | 0.08 / 0.16 mm | 0.16 / 0.32 mm |
| Overhang angle from plate, Automatic / Manual | 42° / 40° | 45° / 42° |
| Maximum branch lean from vertical, Automatic / Manual | 38° / 35° | 40° / 37° |
| Contact spacing / XY clearance | 2.4 / 0.25 mm | 3.2 / 0.35 mm |
| Starting trunk diameter | 2.4 mm | 3.2 mm |
| Tree contact diameter / merge reach | 0.66 / 6 mm | 0.95 / 8 mm |
| Tree minimum hollow wall thickness | 0.44 mm | 0.84 mm |
| Hybrid limb / needle base / needle tip diameter | 1.6 / 0.90 / 0.44 mm | 2 / 1.15 / 0.84 mm |
| Hybrid maximum branch / needle length, needle lean | 12 / 2 mm, 26° | 14 / 2.6 mm, 28° |

The reference widths and heights come from OrcaSlicer's A1 mini detail profiles. The 0.2 mm nozzle also has a 0.06 mm fine profile and a 0.04 mm machine minimum. PieceOut uses 0.08 mm as the starting balance of detail and layer count. The 0.4 mm reference uses the shipped 0.16 mm profile for detail on larger figures. The Hybrid tip diameters span two reference lines. [Pinned nozzle and layer profiles](NEXT-FEATURES.md#nozzle-and-layer-measurements)

Automatic uses the stock one-layer gap as a starting point for underside quality. Manual starts at two layers for release on the chosen pose. A Bambu miniature report used a 0.16 mm gap at 0.08 mm layers. An Orca print report saw a one-layer gap bond at a thick external bridge. Review toolpaths at the actual layer height to confirm tip extrusion and separation. A larger gap can increase sag. [Bambu miniature settings](https://github.com/bambulab/BambuStudio/issues/13494) · [Orca bridge print report](https://github.com/OrcaSlicer/OrcaSlicer/issues/16011)

The Pawnstorm wargaming guide starts with plate-only Tree supports, a 25° threshold, and a pose change for blocked features. PieceOut's default samples a broader range of slopes so more candidate details appear in preview. Its Tree routes prefer up to 25° of lean from vertical and can use up to 40° with the standard Automatic preset to clear obstacles. At their maximum lean, the Automatic fine and standard stems shift about 0.063 and 0.134 mm per reference layer, respectively, before accounting for taper. A Bambu miniature discussion reports using a 40° limit at 0.06 mm layers. [Pawnstorm miniature guide](https://github.com/pawnstorm-runner/fdm-miniatures/blob/ebf9ec00d5da68de14cca6ddd0296a9eb24a67d2/support-settings.md) · [Orca tree angle defaults](https://github.com/OrcaSlicer/OrcaSlicer/blob/6dae9c26cf7fcf42e13280d2b297e98860c5ea04/src/libslic3r/PrintConfig.cpp#L7846-L7868) · [Bambu miniature discussion](https://github.com/bambulab/BambuStudio/issues/9856#issuecomment-3977415136)

The worker checks each selected model against the other posed models and existing trees. It routes sequentially so earlier trees also become obstacles for later models. An overlap or a gap below the configured clearance stops the preview and names the conflicting parts. Move them apart and retry. Applying a new preview replaces the previous generated supports for its selected models. Editing a supported model's shape or pose removes its linked support. Undo restores the earlier model and tree.

### Tree branches

Tree grows curved branches with round, flat ends directly below the model. **Contact diameter** controls the width of those ends. **Trunk diameter** controls the starting stem width. **Max branch angle** limits lean from vertical. **Merge reach** limits how far the router looks for a shared fork or branch. Set it to zero for individual stems.

The router starts at the highest contacts. At candidate print layers, the areas reachable by two branches must overlap for them to share a fork. The new fork can merge again as it descends. The entire route, wider trunk, and flared foot must clear the model. The router tests nearby plate positions and detours. Once stems are in place, it retries blocked tips with a direct connection or a short bend to a nearby branch. Both segments must respect the branch angle, merge distance and model clearance. Remaining blocked tips appear in red. Caps sit below the lowest surface across their footprint to preserve the contact gap. PieceOut's TypeScript implementation is based on routing ideas from Thomas Rahm's Cura-derived Organic trees, OrcaSlicer's influence areas, and PrusaSlicer's collision-aware smoothing. [OrcaSlicer source and attribution](https://github.com/OrcaSlicer/OrcaSlicer/blob/6dae9c26cf7fcf42e13280d2b297e98860c5ea04/src/libslic3r/Support/TreeSupport3D.cpp) · [PrusaSlicer Organic source](https://github.com/prusa3d/PrusaSlicer/blob/f1776c0a6347bb84986d10eac8db1021f5bd8548/src/libslic3r/Support/OrganicSupport.cpp) · [Bambu Studio foot profile](https://github.com/bambulab/BambuStudio/blob/23a33758933e712c6041e1f8f135f7d6b50004aa/src/libslic3r/Support/TreeSupport3D.cpp#L5151-L5167)

In **Advanced settings → Tree branching**, choose **Stem walls**. Easy release and Miniature use two reference line widths. Dense uses three, or 0.66 mm at 0.2 mm and 1.26 mm at 0.4 mm. **Solid** fills the cores. The planner allows extra thickness for leaning or tapering sections. Short or narrow trunks stay solid. A hollow trunk starts above its solid foot and tapers closed below the first junction. A Prusa community print report documented a snapped branch at a one-wall layer near a fork. PieceOut uses solid forks for both nozzles. [Prusa print report](https://github.com/prusa3d/PrusaSlicer/issues/12433)

The preview reports the number of hollow stems and the volume of the fused mesh. The hollow is part of the export geometry. The slicer still chooses extrusion widths, walls, and interface paths for that mesh. Check wall paths and the specified gap in the actual layer schedule. Physical print strength and removal still need repeatable print trials. [Wall geometry and slicer references](HOLLOW-STEM-RESEARCH.md)

When a tree joins a nearby stem, the router preserves the section carrying the original limb junctions. The worker checks positive-volume components in the exact STL before accepting the preview and marks dropped contacts in red. The top Z gap remains visible between reaching tips and the model. The 3,638-triangle Rook at a 30° X tilt reproduced 20 floating support components with the former 0.2 mm preset. The original fix grounded all 124 reached contacts. The final routing pass now reaches 126 contacts with zero floating components in the reimported STL. [Rook fixture](samples/MINIATURE-TRIAL.md)

With the new presets, Chromium verified grounded STL exports at 48 of 65 contacts for the 0.4 mm automatic Rook and 134 of 169 for the 0.2 mm manually tilted Rook. On a separate 307,750-triangle figurine, the 0.2 mm Manual Miniature and 0.4 mm Automatic Dense previews reached 75 of 224 and 77 of 182 contacts, respectively. Both exported supports had zero floating components and zero degenerate facets. Both paired 3MF files reimported into the editor as two meshes in the same coordinates as the STLs.

### Previous Organic comparison

The earlier upright Rook trial reduced the number of stems and fused mesh volume at the same sampled coverage. Both STLs had zero degenerate facets after STL precision cleanup. The 0.4 mm trial at a 30° X tilt reached 80 of 106 sampled contacts. This comparison used the former Balanced settings. [Rook fixture](samples/MINIATURE-TRIAL.md)

| Balanced nozzle | Contacts reached upright | Previous → current stems | Current hollow stems | Previous → current mesh volume |
| --- | ---: | ---: | ---: | ---: |
| 0.2 mm | 36 / 96 | 14 → 10 | 9 | 768.77 → 388.73 mm³ |
| 0.4 mm | 22 / 70 | 10 → 8 | 6 | 969.03 → 638.12 mm³ |

The upright browser runs used Chromium 156.0.8078.79 with SwiftShader and Full detail at 1440 × 960 on an AMD EPYC 9V74 four-core cloud allocation. The earlier routing numbers came from Node 24.22.3 on the same runner and fixture.

OrcaSlicer 2.5.2 sliced the same upright Rook with its native Organic engine, plate-only supports, two support walls, and the matching nozzle, reference layer height, overhang threshold, and Z gap. It reported 1,566.75 mm³ of support extrusion at 0.2 mm and 2,864.34 mm³ at 0.4 mm. Orca also sliced the PieceOut 0.4 mm assembly with automatic supports disabled and warned about floating regions. That assembly used 573.60 mm³ more object extrusion than the model-only control, excluding skirt. The routes cover different contact areas. A print trial is still needed for gap, breakaway, and strength. [Slicer comparison settings](HOLLOW-STEM-RESEARCH.md)

On the 1,997,568-triangle synthetic sphere, Chromium 156.0.8078.79 with SwiftShader and Fast viewport detail canceled Organic Auto prepare, preserved the committed scene, and reached 92 of 96 sampled contacts on retry. The 0.4 mm Balanced preview took 8.81 seconds at 1360 × 900 on an AMD EPYC 9V74 runner with a four-core quota while other browser checks ran. The support STL touched the build plate and contained 33,812 facets with no zero-area facets.

### Send model and supports to the slicer

In **Export parts**, choose an output format. Selecting a model includes its linked support automatically.

- **3MF** keeps each model and tree as a named mesh in shared millimeter coordinates. Choose **One object per model and support pair** to arrange each pair separately. Choose **One assembly for all selected parts** to keep their relative positions when arranging. OrcaSlicer can expose the components as separately selectable parts of the imported assembly. Other slicers may expose components differently. [3MF Core components](https://3mf.io/spec/core-v1-3-0/#chapter-4-object-resources)
- **Binary STL** provides one file per mesh with a shared world origin and millimeter coordinates. Use individual downloads or extract **Download aligned STL ZIP**. Load each matching model and its supports together as parts of one object. Independent import, auto-centering, or separate plate placement can shift the files.

Choose filament and available per-part overrides in the slicer. Layer schedules and printer profiles come from the slicer project. PieceOut's 3MF carries named geometry and placement.

OrcaSlicer 2.5.2 opened a four-mesh fixture as two manifold objects with two parts each in pair mode, and as one manifold object with four parts in assembly mode. The browser regression also compares the imported 3MF components and ZIP entries against their separately downloaded STLs in world millimeters.

The router looks for attachments along existing limbs and thickens a shared stem where it has room. A layered search can bend the stem around an obstruction, with each band checked against the posed mesh. The sampler routes up to 384 contacts per model. The red dots report what remains at that sampling density and within the route search budget. In your slicer's layer preview, inspect unsupported islands, bridges, tip extrusion, and the actual gaps before printing. [Hybrid routing, slicer references, and calibration](NEXT-FEATURES.md#hybrid-supports)

After routing the contacts, the worker tests whether nearby tall stems can share a lower trunk. It keeps the checked routes above the fork and widens the shared foot as it takes on more branches. A consolidation must clear the model, fit the branch limits, and reduce estimated volume. If the shared geometry fails mesh validation, the worker retries the original routes. [Area-based radius reference](https://github.com/GridSpace/grid-apps/blob/d138275bbe9d4e4030d8cb8b2dcf66607da9295a/src/kiri/mode/sla/work/slice.js#L865-L889)

## Repair and cuts

Select the problem part in Model and choose **Repair mesh** (**H**). The preview reports removed zero-area and duplicate faces, stitched seams, filled holes, and any remaining topology problems. **Apply repair** becomes available for a closed result. **Apply cleanup** is available when at least one defect count improves and the other counts stay the same. The inspector keeps residual defects visible. Both actions are undoable.

Collinear edges can form a T-junction when a long edge meets multiple shorter edges. Repair inserts the ordered intermediate vertices into the adjacent face. If a split edge is already occupied, repair splits through an interior point in that face. The stitch allows up to 0.005 mm of geometric deviation for near-collinear coordinates. **Repair mesh** can cap simple planar loops up to 32 edges and 2 mm across. A triangular sliver can span up to 10 mm when the patch adds at most 1 mm².

Repair can patch simple folded openings with four edges. The standard pass limits folded patches to 2 mm across and less than 1 mm². **Seal openings** (**Shift+H**) extends those limits to 3 mm and less than 4 mm² and handles larger nearly planar loops of up to 128 edges. The patch uses existing boundary vertices. For an opening the editor cannot seal, use **Repair in a slicer or mesh editor** in the part inspector. Run mesh repair there, export the corrected STL or 3MF, and reopen it here.

If closure fails, select one part, set its plane in **Cutter**, and choose **Cut open mesh**. The worker tries conservative repair first. **Global** requires a complete, consistently wound cross-section across the full plane. **Local** requires every seam of the selected piece to be intact. A damaged neighboring branch can stay attached with its original facets and openings. If the selected seam crosses the damage, move the plane or choose a different component. Exports mark pieces with remaining defects for slicer inspection. A mixed selection cuts its closed parts and skips invalid targets.

Single-part plane cuts can retry STL precision collisions within 0.005 mm. For a crossed section on a closed mesh, the flat cutter also checks nearby sections up to 0.25 mm away and keeps the picked seam landmarks. The editor reports the shift and previews the accepted cut. A broken seam still needs a different cut or repair.

Cutter opens with a clear viewport. Choose **Plane** or **Surface outline** at the top of the right dock. Under Plane, choose the scope, position the cut, and review the colored pieces. Drag the position slider or type a precise offset beside it. **Plane precision** contains numeric rotation and the Local detach side.

In **Plane**, choose **Global** to cut through the whole selection or **Local** to follow specific contours on one model. Both let you start with **Draw cut** (**K**) or **Place plane**. Move and rotate the plane with **G** and **R**.

In **Local**, draw across one branch to select its cross-section. Draw across two visible branches to select both across the intervening gap. Both detached branches can share a single output with distinct shells. You can also place the plane, choose **Pick seam**, and click the intended branch. A hollow section includes its inner and outer rims and keeps the bore open. Use **S** or **Margin (mm)** to grow the display outline around the selected seams. On a waist cut, arms and ribbons that cross the plane stay with the torso when their seams are unselected.

If another seam still joins the piece, the cutter marks it in coral and keeps **Split model** disabled. Choose **Add suggested seam** to approve that attachment or move the plane to cut through a single connection. Use **Add seam** to pick another attachment directly and **Remove last seam** to undo an added pick. OrcaSlicer's selective-cut interaction informed this workflow. [OrcaSlicer cut gizmo](https://github.com/OrcaSlicer/OrcaSlicer/blob/80ddae6d3b3801a05adf1df4faa102d8bdbfd45a/src/slic3r/GUI/Gizmos/GLGizmoCut.cpp#L2299-L2364)

If the picked seam ends, opens, or slides away from its landmark, try **Find nearby seam** or **Replace seam**. **Automatic** chooses the smaller eligible closed side by volume, or by bounds for an open surface. Override this with **Detach side** in the precision controls.

While you move a Global plane, the gold-and-blue guide follows the plane directly on the model. Local follows the picked sections and fills their padded outlines after movement. Surface outline shows the near and far bounds of the cut.

The full mesh checks start automatically after the cutter settles, including on dense models. Solid gold and blue show the verified pieces that **Split model** will apply. The cutter first tries to fix collapsed STL facets at the requested position. If it needs a small precision adjustment, the verified preview shows the accepted position along with the adjustment in millimeters. **Separate preview pieces** offsets the display for inspection. The finished split keeps the pieces at their mating coordinates. Cancel or leave Cutter to keep the current scene.

### Add a connector in Cutter

With one closed model selected and the plane placed, enable **Add connector**. Flat faces are the default. Choose **Round peg**, **Square key**, or **Tapered peg**, then set the protruding side, width, and insertion depth. The opposite side receives the matching socket. A clearance of 0.2 mm adds 0.4 mm across the socket and 0.2 mm to its depth.

**Auto** checks up to five spaced seats on the face. It tries the requested dimensions across those seats first, then favors a shorter peg over a narrower one. Check the fitted depth before splitting, especially on thin parts. **Manual** lets you choose **Position on cut face** and click or drag the marker. U/V fields give exact offsets from the center of the cap bounds. The fit summary reports the resolved width and depth and the face width limit at that point. The 3D checks confirm socket depth and material behind the joint. The nozzle reference uses a tip width of at least three nozzle diameters, a 1 mm minimum peg width, and a wall allowance of 0.6 mm for a 0.2 mm nozzle or 0.8 mm for a 0.4 mm nozzle.

If the fit fails, adjust the settings or clear **Add connector** to use the flat cut. Use **Split model** to commit the connector and cut together. One Undo brings back the source and the cutter settings. Calibrate the socket clearance with your slicer and printer. [PrusaSlicer Cut tool](https://help.prusa3d.com/article/cut-tool_1779) · [PrusaSlicer cut gizmo source](https://github.com/prusa3d/PrusaSlicer/blob/f1776c0a6347bb84986d10eac8db1021f5bd8548/src/slic3r/GUI/Gizmos/GLGizmoCut.cpp)

### Cut a surface outline with depth

With one closed model selected, choose **Surface outline** (**Q**). Click 3 to 24 points directly on the model. The first point sets the sketch view. A confirmed click adds a visible point and increases the count in the dock. Background clicks and clicks blocked by another visible part leave the count unchanged. Orbit the model or use **Solo selection** to expose the intended surface.

Click the first point, press **Enter**, or choose **Close outline** to preview. Drag a point onto a new spot on the selected surface. Use the blue **Near** and amber **Far** handles or type the depth limits in millimeters. A negative near depth extends toward the first drawing view. The default depth expands to cover confirmed points until you adjust it. Orbit with a middle drag to inspect how the pins sit on the model and how far the cutter extends. Bring the preview pieces together to edit the points.

The projection of the surface points defines a closed volume along the first drawing direction. A crossed outline or a depth range that leaves one output empty gives an error and preserves the model. Inspect both colored outputs and use **Split model** to commit them. Use the method buttons or **Q** to return to the plane tools.

The progress bar advances as the worker moves through cut and support stages. **Cancel job** keeps your last applied scene.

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

### Run the temporary Sergeant sample

Set `PIECEOUT_SERGEANT_STL` to your copy of `Scoundrel_sergeant_body.stl`. The local development server then shows **Add Sergeant sample** alongside the built-in pawn. The public repository and production builds contain no copy of the supplied STL.

~~~sh
PIECEOUT_SERGEANT_STL=/path/to/Scoundrel_sergeant_body.stl npm run dev
PIECEOUT_SERGEANT_STL=/path/to/Scoundrel_sergeant_body.stl npm run test:browser -- --sergeant
PIECEOUT_SERGEANT_STL=/path/to/Scoundrel_sergeant_body.stl node scripts/sergeant-support.mjs
~~~

The private browser test uses the 307,750-triangle file and verifies a Global plane at Z = 14.92021 mm, Local strokes across one and two legs, and an automatic connector at Y = −6.323 mm. It checks watertight exports against the rendered preview and counts the detached shells. Set `PIECEOUT_CUT_SCREENSHOTS` to an existing folder to save the four verified previews locally.

On the Sergeant, converting the whole connector result back from the geometry kernel produced coincident edges away from the seam. The plane cutter now tags the caps and stitches just the new joint geometry into the two verified surfaces. Both outputs must still pass edge, winding and volume checks. At Y = −6.323 mm, the 0.4 mm nozzle preset kept the 3 mm width and shortened the peg from 3 to 1.65 mm. At Z = 14.92021 mm the flat split works but the face has too little room for that connector.

Chromium 156.0.8078.79 with SwiftShader at 1420 × 955 and Full detail on the runner below took 2.44 s for Global, 3.98 s for one leg, 3.99 s for two legs and 4.53 s for the connector in an isolated run. The first three cases previously took 2.68, 4.43 and 4.70 s in a single baseline run. With the browser suite sharing the runner, the two-leg preview took 5.88 s and the connector took 7.94 s. Verification time varies with load and seam retries. All eight downloaded STLs matched the triangles drawn for their verified previews.

The support matrix poses the full mesh at 65° X for Miniature, 40° X and 20° Y for Dense, and 90° X for Easy release. Each pose runs Manual Tree and Hybrid for 0.2 and 0.4 mm nozzles. The test exports the full planned forest, reloads the binary STL and checks that every positive-volume component reaches the plate. All 12 combinations passed. With the 0.2 mm Easy release preset, Tree reached 76 of 247 sampled contacts, up from 75 with the same 35 stems. The other 11 contact counts held steady. This measures geometric reach. A physical print trial is still needed to evaluate strength and removal.

The support checks ran in Node 24.22.3 on an AMD EPYC 9V74 runner with a four-core quota and a 32 GiB memory limit. The collision index rejects boxes outside a branch's clipping planes and reuses polygon buffers for triangle tests. In one run across the 12 cases, planning took 0.71–2.09 s per case, compared with 1.81–9.32 s before the review. These timings exclude solid construction and STL verification. Other tests shared the runner during the second run.

An OrcaSlicer 2.5.2 project with required Production references imported both of its package-local objects. The regression suite checks internal paths, mixed winding, seam collisions, local sealing, and open-mesh cuts. The Local regression detaches one prong from a model with a nonplanar four-edge opening across the other prong's seam. It checks that the damaged prong's faces remain as authored.

The Cutter review regression covers a rectangle that encloses one prong and clips a neighbor, a coplanar face on an untouched shell, an enclosed cavity, and a failed connector that keeps Split disabled. A Rook ear cut previewed the complete body and tip, then exported two closed meshes with 46 cap facets per piece. A 299,909,484-byte synthetic rounded STL with 5,998,188 triangles completed an Automatic Local cut at X = 1.125 mm. Chromium 156 with Fast detail and SwiftShader produced the preview in 43.76 seconds on an AMD EPYC 9V74 cloud runner while the browser suite also ran. Both STL caps were present with zero degenerate facets and 2.82 × 10⁻⁸ mm³ of volume drift.

The contour regression moves the plane along a picked prong, expands the footprint across its neighbor, and checks both STL outputs. A waist cut at Z = 8 mm keeps both hanging arms on the upper piece, down to Z = 3 mm. A three-crossing fixture separates at its middle seam while both pieces continue across the plane. The solid and open cutters share these scoped checks. A bridged pair requires both attachments and Undo restores both picks. The tilted precision fixture rejects a collapsed facet and a welded four-use edge, then exports two closed pieces at the accepted nearby plane. The browser suite also exercises manual connector placement, visible surface picks and depth, STL and 3MF export, desktop layouts, and the Support prototype tooltip.

The live Cutter guide was measured on a 40 mm rounded STL with 1,997,568 triangles at three Z offsets per mode. With Full detail selected, Chromium 156.0.8078.79 with SwiftShader at 1360 × 900 on an AMD EPYC 9V74 runner with a four-core quota showed Global guides in 0.11–0.19 s, Local guides in 0.10–0.21 s, and warm Contour guides in 0.20–0.28 s. The timing included two animation frames after the guide update. The exact preview and STL checks completed in roughly 11–14 s. Preparing a Contour index is a separate one-time cost for the active mesh and pose.

The explicit seam approval build repeated the warm Contour check in Vite with the same fixture, hardware, browser, viewport, and Full detail. Across Z offsets 2.375, −1.625, and 1.125 mm, the guide took 0.193–0.198 s including two animation frames. The verified preview enabled Split in 11.15–12.14 s.

The scoped live-guide build used the same 1,997,568-triangle fixture, browser, hardware, viewport, and Full setting. Five warm slider movements drew the color band in 83–132 ms through the next animation frame. The moving view drew 22,980 triangles and started zero full-cut jobs. An explicit review at Z = 1.125 mm took 11.27 s. Both STL exports included 3,174 cap facets and zero degenerate facets. Their combined volume differed from the source by 1.05 × 10⁻⁷ mm³. The browser also canceled a review, restored the draft with Undo, and verified a direct split.

With automatic live pieces enabled, two runs on the same fixture in Vite showed both colors 3.61–3.82 s after the seam pick. Five warm Contour slider moves per run drew both connected pieces in 171–257 ms, measured through two animation frames. The drag started zero full-cut jobs. The full-resolution preview verified automatically in 8.31–8.49 s from the final edit at Z = 1.125 mm. Both downloads had 3,174 cap facets and zero degenerate facets, with the same volume drift as the earlier run.

The exact-preview regression compares the rendered full-resolution facets and downloaded STL bytes in Global, Local, Contour, and Surface outline workflows. It includes a tilted seam that formerly collapsed at STL precision and verifies the result at the requested offset. Geometry tests also cover two enclosed tips on opposite sides of a Local plane, an untouched nearby seam, and a rotated and translated 12,288-triangle model. In a separate open-mesh run, Global, Local, and Contour cut a 406,271-triangle synthetic model while preserving its three original open edges. Both exports had zero collapsed facets and zero non-manifold edges.

Separate fixture checks reopened both STL outputs for all four methods on a 406,272-triangle curved solid. In a built-worker Global batch, a 0.00022 mm precision adjustment produced four closed outputs on one shared plane. The part outside the cut stayed in the scene.

The 299,909,484-byte rounded fixture also completed a picked-contour Local cut at X = 1.125 mm. On the AMD EPYC 9V74 cloud runner, Chromium 156.0.8078.79 with SwiftShader, Fast detail, and a 1920 × 1080 viewport took 3.47 seconds from the pick to the snapped contour controls and 50.54 seconds to the full preview. Each STL had 2,848 cap facets and zero degenerate facets. The total output volume drift was 2.82 × 10⁻⁸ mm³.

Surface outline picking was also checked on the same 5,998,188-triangle rounded fixture on the AMD EPYC 9V74 runner in Chromium 156.0.8078.79 with SwiftShader, Fast detail, and a 1920 × 1080 viewport. The development build reported the surface ready after 6.02 seconds. Three valid clicks increased the point count in 49–249 ms, including Playwright's wait for the displayed count. A background click left the count unchanged. This check stopped before splitting the dense mesh.

The Cutter and Support prototype checks cover the closest closed section, rejection of a broken neighboring seam, small folded patches, Local and Global precision retries, and both cut outputs. The browser workflow verifies a drawn Local cut, undoable partial cleanup, overhang measurement before and after placement, and clearing the cut overlay outside Cutter. It also generates supports on the built-in sample, exercises both preparation modes and the compact dock, checks undo and invalidation, and inspects the support STL and named 3MF export. A separate browser check guided and exported a Local cut on the 1,997,568-triangle synthetic sphere. The batch regression verifies overlap and clearance rejection, three models with three separate trees, batch Undo and Redo, and a 3MF with six meshes that match the posed STL exports.

The original straight-branch prototype preserved the source and history after canceling an active support job on the 1,997,568-triangle synthetic sphere. With default settings and Fast viewport detail, two runs took 3.99–4.12 s from the Auto prepare click to preview and reached 24 of 96 sampled contacts. The separate support STL had 2,886 triangles and passed closed-edge and volume checks. The runs used Chromium 156.0.8078.79 at 1360 × 900 with SwiftShader on AMD EPYC 9V74, a four-core quota, and a 32 GiB container limit. On the built-in pawn, Auto prepare reached 12 of 12 sampled contacts. OrcaSlicer 2.5.2 reported both meshes in the pawn and support 3MF as manifold. Physical support strength, gaps in sliced layers, and removal remain to be validated.

In the hybrid support milestone build, the flared stems reached all 12 pawn contacts from nine plate roots with the default settings. Chromium 156.0.8078.79 exported 6,264 support triangles with 714.62 mm³ of mesh volume and no zero-area facets. The previous geometry for this fixture occupied 890.13 mm³. OrcaSlicer 2.5.2 read both meshes in the updated 3MF as manifold. The dense sphere cancellation and retry check reached 24 of 96 contacts and verified the exported 5,754-triangle support mesh. These results measure geometry. Print the reference coupon to measure material use and removal.

The organic routing regression uses a wide elevated slab whose requested 1 mm grid exceeds the former contact limit. A barrier blocks part of its underside. Chromium returned a partial preview with red contacts and enabled **Apply supports** for the routes that cleared the barrier. A second fixture blocks every route and opens a report that can be closed without editing the scene. Unit checks verify a bent stem around an intervening shelf, increasing stem size under shared branches, and the zero-support and lower-volume placement preferences. The 3,638-triangle Rook on the 0.4 mm preset reached 53 of 71 contacts in Chromium at 1536 × 920, with 23 stems and 1,149.85 mm³ of fused geometry. [Rook fixture and print trial](samples/MINIATURE-TRIAL.md)

The shared-trunk check keeps four contacts on two 2 × 2 mm overhangs 42 mm above the plate and 13 mm apart. With the 0.4 mm preset, the new route uses one stem instead of two and reduces fused support volume from 496.58 to 408.65 mm³. A block between the two feet keeps the original separate stems. A separate Node 24.22.3 and Manifold WASM comparison against `3ec83f5` used the unchanged automatic placement shortlist on Rook at twice its original size. The 0.2 mm preset kept the same 180 of 201 contacts, used 50 stems instead of 105, and reduced fused support volume from 7,197.57 to 6,560.41 mm³. The fused meshes passed the binary STL round trip. [Rook fixture](samples/MINIATURE-TRIAL.md)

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

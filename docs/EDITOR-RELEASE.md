# Editor foundation v0.2

PieceOut keeps model files and geometry processing on your device. This release covers import, inspection, bounded repair, manual placement, plane cuts, and geometry export. Use a current desktop Chrome or Edge with WebGL 2. [Local setup](LOCAL-SETUP.md)

## Import and export

| Format | Open | Save |
| --- | --- | --- |
| STL | Binary or ASCII. Set **Import units** to millimeters or inches before opening. | Binary STL in millimeters, one file per selected closed part. |
| 3MF Core | Uses declared units. Each placed mesh becomes an editable part. Components within the start model can reuse mesh resources and carry transforms. | One 3MF with separate named mesh objects, explicit millimeter units, and committed world placement. |
| OBJ | Geometry-only positions and polygon faces. Named objects become separate parts. Set **Import units** before opening. Planar n-gons, including concave faces, are triangulated. | One OBJ with named objects and millimeter coordinates. Set millimeters in software that prompts for an OBJ scale. |

Choose **Open model** or drop a file on the canvas. The inspector shows the source format, source size, and triangle count. To correct the units of one STL or a single-object OBJ, choose the new units and click **Reopen current file with these units**. For a multipart OBJ, undo the import and reopen at the intended scale. **Add sample** loads a separate sample whenever you need it.

3MF import preserves geometry, names and placement. It reports omitted optional properties, materials, thumbnails, and slicer settings. Packages that require extensions or reference a separate model part need an export from the source app as 3MF Core geometry or STL. OBJ uses geometry and object names, with groups, materials, textures, and normal data omitted. STEP import depends on a CAD tessellation adapter and has a separate roadmap entry. [3MF Core specification](https://3mf.io/spec/core-v1-3-0/) · [Product roadmap](../PROJECT_SPEC.md#roadmap-and-sign-off)

Select the parts to export. Open the export options with the download icon above the viewport or in the inspector. Binary STL offers a download per part. For 3MF or OBJ, choose the format and download the selection as one file. A native untransformed millimeter binary STL can reuse its original file bytes. All formats use full geometry for edits and exports. Auto, Full, and Fast change the viewport only.

A single import can contain up to 3,000,000 decoded triangles, including the repeated instances in 3MF. Binary STL reaches that limit at 150,000,084 bytes. Text formats and 3MF use a 256 MB file limit. 3MF also has a 512 MiB declared expansion limit and a 4,096-entry package limit. A multipart import can contain up to 512 parts. The scene retains up to 512 MiB of model files and display buffers. It keeps up to 15 committed actions within a combined scene and history budget of 768 MiB. Generated outputs can exceed the import ceiling up to five million triangles per STL or per grouped export. Export subsets when you need to reopen a larger build.

## Model and Cutter

| Action | Control |
| --- | --- |
| Navigate | In Model, left-drag empty space to orbit. Middle-drag orbits in either tab. Right-drag pans, the wheel zooms, and **F** frames the selection or scene. |
| Select and inspect | Click a part or its row. Shift+click toggles individual parts. Selected parts have a blue rim and checked rows. **I** toggles Solo to inspect their surfaces. Click the background or use **Clear selection** to return to navigation. |
| Move and rotate | **G** moves and **R** rotates the current target. Drag on a selected part or use its axis handles and rings. The inspector supports numeric offsets and rotations. |
| Place on the build plate | Select one closed piece, choose **Place face**, and click an outside face. Its outward normal is aligned downward and the full mesh is checked against Z = 0. **Drop to plate** moves the selected part or group vertically while keeping its orientation. |
| Cut | **C** opens or closes Cutter. Drag to move the plane or Shift+drag to tilt it. Choose **Global** to cut across the eligible selection. Press **S** or choose **Local** to resize a bounded footprint on one closed target. Use a corner to resize one or both directions, or use numeric fields for exact values. |
| Recover | **Esc** cancels a gesture or current job, exits the cutter or face tool, or clears the selection. **Ctrl/Cmd+Z** and **Ctrl/Cmd+Shift+Z** undo and redo named edits. Undoing a cut restores its plane. |

Place face requires an outside face that can touch the plate without putting the rest of the model beneath it. For a recessed face or a curved surface, use a different face or rotate manually and choose **Drop to plate**. Both operations are reversible. The build plate is Z = 0 in world millimeters.

The desktop canvas and main action fit one window height. Drag the inspector divider or focus it and use the arrow keys to resize the dock. On smaller desktop layouts, scroll inside the inspector. Narrow windows stack the tools below the viewport.

## Repair and local cuts

Select the problem part in Model and choose **Repair mesh**. The preview reports removed zero-area and duplicate faces, stitched seams, filled holes, and any remaining topology problems. **Apply repair** becomes available when the proposal passes the closed-solid check. Undo keeps the original available.

A collinear three-edge opening is a T-junction. The repair inserts the middle vertex into the existing long edge by splitting its adjacent face. This keeps vertex positions and avoids creating another zero-area cap. The stitch allows up to 0.005 mm of geometric deviation for near-collinear stored coordinates. Simple planar loops up to 32 edges and 2 mm across can be capped. A triangular sliver can span up to 10 mm when the cap adds at most 1 mm². Remaining complex openings or inconsistent topology need a dedicated mesh editor. A mixed selection can still cut or export its closed parts.

Local cuts require the entire projected seam of the detached component inside the rectangle. Expand the region or switch sides if it only clips part of the seam. After cutting, use Solo or move a part to reveal its cap. The two cap faces initially occupy the same plane. The detailed view gives caps their own shading normals.

## Verify a release

~~~sh
npm ci
npm test
npm run build
npm run test:browser
npm run fixture -- 2m
npm run fixture -- 3m
npm run test:browser -- --dense --repeats=3
~~~

The browser runner serves the production build at both the root and the repository path. It blocks off-origin requests. Small fixtures independently check cap closure, winding, volume, units, and placement. Browser runs exercise the reported three-edge seam, mixed-selection cutting, repair undo and redo, face placement, format export and reimport, and desktop layouts through 3840 × 2160 with scaled viewport checks.

## Measured release checks

Linux cloud runs used Chromium 156.0.8078.79 with SwiftShader at 1360 × 900, Node 24.22.3, a four-core CPU quota on AMD EPYC 9V74 and a 32 GiB container limit. The binary STL cut benchmark used Auto detail and a Z = 1.25 mm global split. Times in the table are worker stages in seconds across three fresh browser contexts per fixture.

| Decoded triangles | Read | Prepare | Cut | Prepare both STLs |
| ---: | ---: | ---: | ---: | ---: |
| 1,997,568 | 0.88–1.02 | 3.18–3.53 | 2.46–2.81 | 0.64–1.12 |
| 3,000,000 | 1.35–1.65 | 5.31–5.53 | 4.00–4.23 | 0.93–1.72 |

All six runs returned two capped pieces and zero degenerate facets. Absolute volume drift was about 1.06 × 10⁻⁷ mm³ for the smaller fixture and 1.98 × 10⁻⁷ mm³ for the larger one. A canceled second cut retained the last scene and succeeded on retry.

The synthetic seam fixture reproduces one zero-area face and three open edges at 1,470,002 triangles. It imported in 4.24 s and produced a closed proposal in 8.25 s before cutting. The 3M 3MF round trip produced a 42.79 MB package. Writing the package through the browser took 11.87 s. Reimporting and drawing all nine million indices took 21.28 s end to end in this run. The 20 s first-view target remains a reference-PC check. Peak memory and interactive frame rate require separate measurement.

For a slicer check, export the same pair of pieces as binary STL and one 3MF build. Use OrcaSlicer **File → Import**, or run its CLI with `--info` and the file path. Confirm the expected dimensions, placement, and part count. [OrcaSlicer](https://github.com/OrcaSlicer/OrcaSlicer)

OrcaSlicer 2.5.2 opened the two generated STL halves, the combined OBJ, and the named 3MF as manifold geometry. The halves measured 15 × 40 × 40 mm and 25 × 40 × 40 mm with a total volume of 64,000 mm³. An independent lib3mf 2.5.0 strict read returned zero warnings and confirmed the two 3MF names, millimeter units, and distinct XY placement at Z = 0. PieceOut also opened the same build repackaged by the lib3mf writer. This checks mesh handoff. Reference PC responsiveness, the original miniature, and physical print behavior require the corresponding hardware and model.

[File structure and change guide](CODE-MAP.md) · [Prototype fixture history](M0-PROTOTYPE.md)

# Guided cutting and hybrid supports

The estimates are for one developer working on PieceOut's current worker and viewport. They include geometry and browser tests. Printer time depends on access to the reference printer and the number of calibration repeats.

## Guided and curved cuts

| Tool | How it would work | Estimate |
| --- | --- | --- |
| Draw to place a Local cut | The prototype uses the stroke and viewing direction to place a plane. Nearby full-mesh cross-sections determine the Local footprint. The rectangle, tilt, and detach side stay editable until the cut is applied. | Available on `stress_test_branch`. More tests with real miniatures will help tune the fit on thin or occluded surfaces. |
| Bounded spline cut | Draw an editable curve in a fixed working view and set near and far depth. Project the curve to form a finite cutting surface. Show both its cross-section and which side will detach. For closed targets, a closed cutter volume allows the geometry kernel to compute a partition. Verify the fit of the two caps and check for accidental cuts through adjacent features. | 2–3 weeks for a tested closed-mesh first version. A partially closed source needs separate contour and cap validation. |
| Surface-following seam | Fit a path directly on the model and choose how to continue it through occluded surfaces and the interior. The cutter must produce matching, triangulated boundaries without self-crossings or unintentional side cuts. | 4–8 weeks or more. Hidden topology, ambiguity around thin parts, and validation dominate the estimate. |

PrusaSlicer pairs a drawn cut line with a movable plane, part selection, and optional connectors. Picking individual section contours is a practical next improvement for dense, crowded shapes. Highlight each eligible loop, let the user choose the one to cut, and reuse the Local connectivity check to keep attached geometry together. Keeping only a chosen side is a smaller follow-up. Add connectors after seam selection and cap validation are reliable. Bounded spline cuts need a separate depth preview and can reuse Manifold's Boolean operations for closed partitions. [PrusaSlicer cut controls](https://github.com/prusa3d/PrusaSlicer/blob/version_2.9.3/src/slic3r/GUI/Gizmos/GLGizmoCut.cpp#L2655) · [Manifold library design](https://github.com/elalish/manifold/wiki/Manifold-Library)

## Support tab

1. **Show overhangs.** The Support prototype highlights slopes below the selected threshold, starting at 45°. For downward-facing surface normals the slope from the plate is `acos(-normalZ)`. A horizontal underside is 0° and a vertical wall is 90°. The worker measures the posed full mesh above the plate. Refine the overlay using layer-to-layer overlap, bridge spans, and minimum patch size before auto-placing tips. [OrcaSlicer threshold angle and overlap](https://github.com/OrcaSlicer/OrcaSlicer/wiki/support_settings_support#threshold-angle) · [PrusaSlicer angle definition](https://github.com/prusa3d/PrusaSlicer/blob/version_2.9.3/src/libslic3r/PrintConfig.cpp#L3483)
2. **Place contact tips and generate a preview.** Start with editable contact points and protected regions the user can paint. Generate short tapered tips at those points, then merge their paths into thicker shared branches and plate trunks. A branch route must descend at a printable angle, clear the model by its radius plus the XY gap, and stay wide enough where it carries several tips. Show contacts the generator could not reach. Export named model and support meshes together with their placement. [OrcaSlicer tree settings](https://github.com/OrcaSlicer/OrcaSlicer/wiki/support_settings_tree) · [PrusaSlicer SLA pinhead and pillar settings](https://github.com/prusa3d/PrusaSlicer/blob/version_2.9.3/src/libslic3r/PrintConfig.cpp#L4069)
3. **Suggest contacts after the pilot.** Cluster overhang patches by area, clearance, and support direction. Give small isolated features at least one reachable tip. Use contact spacing or coverage targets on larger patches. Route and merge candidates in a worker, with cancellation. Let the user edit tips and rerun routing. Invalidate affected contacts if the part rotates, moves, or is cut.

### Settings to measure

| Setting | What it controls |
| --- | --- |
| Overhang threshold, bridge span, minimum patch area | What the overlay marks and which regions can receive contacts. Compare the overlay against the sliced layer preview. |
| Contact spacing, tip diameter, taper length, minimum tip cross-section | Coverage, breakaway force, and whether the slicer prints each tip all the way to the top. Keep tips short and calibrate against extrusion width and layer height. |
| Top Z gap and XY clearance | Vertical separation at the contact and clearance alongside the model. An SLA pinhead can penetrate the model. The first same-material FDM profile uses a deliberate gap and verifies it in the layer preview. |
| Preferred and maximum branch tilt from vertical, branch diameter, widening, and plate footprint | Whether paths can reach a contact, stay printable at each layer, carry merged tips, and resist tipping. |

For a first PLA profile with a 0.4 mm nozzle and 0.16 mm layer height, compare nominal tip diameters around 0.45–0.8 mm and top gaps of one and two layers. These are test values. Check the actual extruded tip and gap in OrcaSlicer before printing. The same 3MF build should preserve the model and support placement and let the slicer process the support as separate printable geometry. [OrcaSlicer Z gap, XY clearance, and interface settings](https://github.com/OrcaSlicer/OrcaSlicer/wiki/support_settings_advanced#z-distance)

**Estimate.** Allow 2–3 weeks for the manual-tip pilot with branch preview and export, and 3–6 additional weeks for automatic coverage and collision-aware routing. Use the pilot to compare the same faces, fingers, and cloth details with tuned Orca Organic support. Record print completion, collapsed or missing tips, cleanup time, scars, and support material. Verify the actual toolpaths and removal on physical prints before setting a default. [Product acceptance criteria](../PROJECT_SPEC.md#hybrid-supports-for-fdm-miniatures)

For automatic placement, start with the same flat faces and envelope planes offered by **Place face**. Rank candidates by estimated overhang area, plate contact, and stability around the center of mass. Weight protected detail and unreachable contacts once the support pilot can measure them. Let the user compare orientations and verify the best candidates on the full mesh before confirming a pose.

# Guided cutting and hybrid supports

The estimates are for one developer working on PieceOut's current worker and viewport. They include geometry and browser tests. Printer time depends on access to the reference printer and the number of calibration repeats.

## Guided and curved cuts

| Tool | How it would work | Estimate |
| --- | --- | --- |
| Draw to place a Local cut | The prototype uses the stroke and viewing direction to place a plane. Nearby full-mesh cross-sections determine the Local footprint. The rectangle, tilt, and detach side stay editable until the cut is applied. | Available on `stress_test_branch`. More tests with real miniatures will help tune the fit on thin or occluded surfaces. |
| Bounded spline cut | Draw an editable curve in a fixed working view and set near and far depth. Project the curve to form a finite cutting surface. Show both its cross-section and which side will detach. For closed targets, a closed cutter volume allows the geometry kernel to compute a partition. Verify the fit of the two caps and check for accidental cuts through adjacent features. | 2–3 weeks for a tested closed-mesh first version. A partially closed source needs separate contour and cap validation. |
| Surface-following seam | Fit a path directly on the model and choose how to continue it through occluded surfaces and the interior. The cutter must produce matching, triangulated boundaries without self-crossings or unintentional side cuts. | 4–8 weeks or more. Hidden topology, ambiguity around thin parts, and validation dominate the estimate. |

PrusaSlicer pairs a drawn cut line with a movable plane, part selection, and optional connectors. Picking individual section contours is a practical next improvement for dense, crowded shapes. Highlight each eligible loop, let the user choose the one to cut, and reuse the Local connectivity check to keep attached geometry together. Keeping only a chosen side is a smaller follow-up. Add connectors after seam selection and cap validation are reliable. Bounded spline cuts need a separate depth preview and can reuse Manifold's Boolean operations for closed partitions. [PrusaSlicer cut controls](https://github.com/prusa3d/PrusaSlicer/blob/version_2.9.3/src/slic3r/GUI/Gizmos/GLGizmoCut.cpp#L2655) · [Manifold library design](https://github.com/elalish/manifold/wiki/Manifold-Library)

## Hybrid supports

OrcaSlicer Tree supports expose diameter, spacing, and branch lean so shared trunks can reach different overhangs. PrusaSlicer SLA separates the tip and pillar dimensions and exposes head penetration. PieceOut combines shared FDM-style branches with tapered ends whose base, tip, and length can be tuned independently. It uses a positive vertical gap for breakaway FDM contacts. [OrcaSlicer Tree settings](https://github.com/OrcaSlicer/OrcaSlicer/wiki/support_settings_tree) · [PrusaSlicer SLA support settings](https://github.com/prusa3d/PrusaSlicer/blob/version_2.9.3/src/libslic3r/PrintConfig.cpp#L4069) · [OrcaSlicer separation and interface settings](https://github.com/OrcaSlicer/OrcaSlicer/wiki/support_settings_advanced#z-distance)

1. **Choose a pose.** Automatic mode ranks a bounded set of flat and outer envelope planes with sampled overhang area, height, and plate contact. It finds the lowest point of the placed full mesh and keeps the XY offset. Manual mode uses the current pose from **Place face**, **Drop to plate**, or **Transform**.
2. **Find contacts.** On the posed full mesh, a downward-facing normal gives a slope of `acos(-normalZ)` from the plate. A horizontal underside is 0° and a vertical wall is 90°. The overlay and generator use the same cutoff. Contacts above the top gap are sampled on an XY grid and grouped by height. A centroid can represent a narrow feature between grid points. [OrcaSlicer threshold angle and overlap](https://github.com/OrcaSlicer/OrcaSlicer/wiki/support_settings_support#threshold-angle) · [PrusaSlicer angle definition](https://github.com/prusa3d/PrusaSlicer/blob/version_2.9.3/src/libslic3r/PrintConfig.cpp#L3483)
3. **Route, preview, and export.** The worker tries nearby shared roots first, then additional plate positions. Swept tapered volumes are checked against the full posed scene. Each route is constrained by the tree and needle angle and length limits. The geometry kernel joins overlapping supports into a closed mesh. Review unreachable contacts before applying. Export preserves the model and support as separate named 3MF objects or binary STLs.

| Manual setting | Default | What it changes |
| --- | --- | --- |
| Overhang angle | 45° from the plate | Which downward-facing slopes are eligible. |
| Contact spacing and top Z gap | 3.5 mm and 0.20 mm | How densely the algorithm samples contacts and the gap at each needle tip center. |
| Tree XY clearance | 0.35 mm | Space around trunks, branches, and their plate feet. |
| Trunk and branch diameter | 3.2 mm and 2 mm | Cross-section at the trunk and branch bases. |
| Maximum branch angle and length | 40° from vertical and 14 mm | The reach and lean allowed for the tapered spans between trunk and needle. |
| Needle base and tip diameter | 1.15 mm and 0.60 mm | The taper from the branch joint to the contact. |
| Maximum needle angle and length | 30° from vertical and 2.6 mm | How far the narrow tip can extend from the branch. |

The default gap and tip width are starting values for PLA with a 0.4 mm nozzle and 0.20 mm layers. In slicer preview, check whether the tip is extruded, the final gap survives layer rounding, and the supports keep their original alignment with the part. Compare one- and two-layer gaps and different tip widths on the same features and material.

Next, add layer overlap, bridge spans, and isolated-layer detection, then let users place, move, and block individual contacts. Route suggestions can improve by comparing several pose candidates using estimated stability, clearance, contact reach, and protected details. The print trial should compare stock and tuned organic supports with the hybrid result on the same faces, fingers, and cloth folds. Record print completion, tip failures, cleanup time, and scars. [Product acceptance criteria](../PROJECT_SPEC.md#hybrid-supports-for-fdm-miniatures)

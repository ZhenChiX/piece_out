# Rook miniature trial

[Rook](rook-orc.stl) is an original orc bust made for this trial and released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). The watertight binary STL has 3,638 triangles and measures 39.7 × 24 × 38.4 mm. The eight trials ran in Chromium 156 on Debian against the build at `b1ebd3d`. The cut pieces were moved apart for their screenshots. The unshifted STL exports were used in the support trials.

## Cutting

| Trial | Operation | Result |
| --- | --- | --- |
| [01 Global](trial/01-global.png) | Z = 20 mm | Head and torso capped with 34 facets per side |
| [02 Local](trial/02-local.png) | Z = 32 mm, 10 × 10 mm region centered at X = 16 mm and Y = 1 mm on the head | One ear tip detached, with 46 cap facets per side. The other ear and torso stayed in place. |

All four cut exports had consistent winding, two faces per edge, and zero degenerate triangles. Both splits preserved volume within 0.000001 mm³.

## Hybrid support

Reopen each cut piece, enter its XYZ rotation under **Transform**, and choose **Drop to plate**. In **Support → Manual**, keep the 45° overhang angle, set contact spacing to 2.6 mm, and keep the default 0.35 mm XY clearance, 40° and 14 mm branch limits, and 30° and 2.6 mm needle limits.

| Settings in mm | 0.2 mm nozzle trial | 0.4 mm nozzle trial |
| --- | ---: | ---: |
| Trunk diameter | 2.4 | 3.2 |
| Branch diameter | 1.6 | 2.0 |
| Needle base / tip diameter | 0.90 / 0.44 | 1.15 / 0.84 |
| Top Z gap | 0.08 | 0.16 |

Press **Preview supports** for the contact and root counts. Apply the preview to export the model and support as separate STLs. The nozzle sizes label manually entered settings.

| Trial | XYZ rotation | Nozzle | Reached / candidates | Plate roots | Plate footprint (mm²) | Support volume (mm³) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [03 Torso](trial/03-torso-02.png) | 25°, 22°, 5° | 0.2 | 61 / 110 | 46 | 364.14 | 1,123.07 |
| [04 Torso](trial/04-torso-04.png) | 25°, 22°, 5° | 0.4 | 61 / 110 | 46 | 464.13 | 1,691.73 |
| [05 Head](trial/05-head-02.png) | 5°, −30°, 12° | 0.2 | 10 / 65 | 10 | 84.44 | 140.41 |
| [06 Head](trial/06-head-04.png) | 5°, −30°, 12° | 0.4 | 10 / 65 | 9 | 119.88 | 193.33 |
| [07 Ear](trial/07-ear-02.png) | 30°, 60°, 0° | 0.2 | 0 / 4 | 0 | — | — |
| [08 Ear](trial/08-ear-04.png) | 30°, 60°, 0° | 0.4 | 1 / 4 | 1 | 7.97 | 0.24 |

The five exported support meshes were closed, touched Z = 0, and had zero measured intersection volume with their paired model STL. Trial 04 also exported one 3MF with two named parts. Each matched its separate STL in world coordinates. The trial checked the exported mesh geometry. Layer paths, print strength, and material consumption remain untested.

The torso used shared roots with both sets of settings, averaging 1.33 needle contacts per root. The 0.4 mm settings increased torso plate footprint by 27% and support mesh volume by 51% while reaching the same 61 contacts. The tilted head missed 55 of 65 contacts under both settings. The ear routed zero or one of four, so its result has little value for comparing trunk widths. The trunk, branch, tip, and gap changed together in this trial. A controlled comparison of trunk width would hold the other dimensions fixed and test the tallest loaded stems on a printer.

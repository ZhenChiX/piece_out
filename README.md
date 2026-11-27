# PieceOut · FDM miniature print prep

PieceOut opens detailed print meshes in your browser and turns them into independently editable parts. Inspect and repair a mesh, place a face on the build plate, cut it, then export the pieces to your slicer. Files and geometry jobs stay on your device.

**Editor foundation v0.2** includes free-angle global cuts, bounded local cuts, topology repair previews, face placement, and round trips through binary STL and 3MF, including slicer projects that use the Production Extension. Import also accepts ASCII STL.

## Run locally

Use Node 24.22.3 from the repository's version file. Use **main** for the milestone and **test_branch** for upcoming development.

~~~sh
npm ci
npm run dev
~~~

Open the address Vite prints. Choose **Load sample**, press **C** to open Cutter, and drag the plane into place. Shift+drag rotates it. Choose **Split model**, then use **Export parts** to save the pieces. [Windows 11, macOS, Linux, and Docker setup](docs/LOCAL-SETUP.md)

## Prepare a model

1. Open an STL or 3MF file. **Import units** applies to STL. 3MF reads its own units.
2. In **Model**, select a part and choose **Place face**. Hover a translucent flat face or envelope plane, then click to place it on the Z = 0 build plate. **Drop to plate** moves the selection vertically.
3. If a part reports defects, preview **Repair mesh** or use **Seal openings** for larger, nearly planar gaps. Both patch the existing surface. Review the proposed changes and apply a closed result.
4. In **Cutter**, move or tilt the plane. Use **Local** to enclose a complete seam on one closed part. Use **Global** for a full-plane cut. If one part still has defects, **Cut open mesh** tries cleanup and caps a complete seam through the intact area.
5. Export individual binary STLs or a named 3MF build. Check any flagged pieces in your slicer before printing.

**Full** is the default viewport detail. Choose **Auto** or **Fast** for smoother navigation on large meshes. Edits and exports always use full geometry. The **Shortcuts** panel opens with the controls for the active tool. Click its label to collapse it.

Uploads use a 150 MB file limit, roughly three million triangles for binary STL. Compressed 3MF packages also have an expansion safeguard. Formats, repair limits, controls, and benchmark results are in the release guide. [Editor release guide](docs/EDITOR-RELEASE.md)

## Development and roadmap

The static app uses React, TypeScript, Vite, and Three.js. Workers run Manifold WASM for solid geometry and meshoptimizer for viewport previews. fflate and saxes handle 3MF ZIP and XML locally. Tests use Node's test runner and Playwright with Chromium.

Run the checks from the repository root. Generate the dense fixtures before requesting the optional dense benchmark.

~~~sh
npm test
npm run build
npm run test:browser
~~~

The next milestone is a manual hybrid-support pilot with editable contacts and slicer and print verification. Automatic orientation, support suggestions, and advanced mesh operations follow measured results. [Roadmap and acceptance criteria](PROJECT_SPEC.md#roadmap-and-sign-off)

[Code map](docs/CODE-MAP.md) · [Repository workflow](AGENTS.md) · [Task playbook](CODEX_PLAYBOOK.md) · [Prototype benchmark history](docs/M0-PROTOTYPE.md)

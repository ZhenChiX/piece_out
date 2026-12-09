# PieceOut · FDM miniature print prep

PieceOut opens detailed print meshes in your browser and turns them into independently editable parts. Inspect and repair a mesh, place a face on the build plate, cut it, then export the pieces to your slicer. Files and geometry jobs stay on your device.

**Editor foundation v0.2** includes free-angle global cuts, selective local cuts, topology repair previews, face placement, and round trips through binary STL and 3MF, including slicer projects that use the Production Extension. Import also accepts ASCII STL.

## Run locally

Use Node 24.22.3 from the repository's version file. Use **main** for the milestone and **test_branch** for upcoming development.

~~~sh
npm ci
npm run dev
~~~

Open the address Vite prints and choose **Open editor**. Choose **Load sample**, press **C** to open Cutter, then choose **Place plane** and drag it into position. Shift+drag rotates it. Choose **Split model**, then use **Export parts** to save the pieces. [Windows 11, macOS, Linux, and Docker setup](docs/LOCAL-SETUP.md)

## Prepare a model

1. Open an STL or 3MF file. **Units** sets the scale for STL files. 3MF reads its own units.
2. In **Model**, select a part and choose **Place face**. Hover a translucent flat face or envelope plane, then click to place it on the Z = 0 build plate. **Drop to plate (P)** is beside the viewport tools and moves the selection vertically.
3. If a part reports defects, preview **Repair mesh** or **Seal openings**. Review the new topology counts and apply a closed repair or a cleanup that reduces the reported defects.
4. In **Cutter**, choose **Plane** for **Global** or **Local**, or pick points in **Surface outline** for a depth-limited cut. Press **K** and draw through the whole model in Global or across the branches you want in Local. The colored guide follows the cutter. The editor checks the full mesh automatically, then shows the exact pieces that **Split model** will apply. For one closed model, **Add connector** lets you preview a joint before splitting.
5. In **Support**, choose **Hybrid** for needle tips or **Organic** for branches that end directly beneath the model. Select a nozzle and a **Light**, **Balanced**, or **Strong** preset. Use Shift+click to select multiple models. **Auto prepare** compares plate poses and support routes. **Manual** keeps the current poses. Tune the selected style in **Advanced settings**, review the red contact markers, and apply the preview. Export aligned 3MF assemblies or individual binary STLs. [Support controls and print checks](docs/EDITOR-RELEASE.md#hybrid-support-preview)

**Guide** in the header shows the workflow and the slicer handoff. **Full** is the default viewport detail. Choose **Auto** or **Fast** for smoother navigation on large meshes. Edits and exports always use full geometry. **Home** frames the selection and **I** toggles Solo. The **Shortcuts** panel displays the full list for the active tool and starts open in desktop windows.

Uploads use a 300 MB file limit, roughly six million triangles for binary STL. 3MF packages also have an expansion limit. Formats, repair limits, controls, and benchmark results are in the release guide. [Editor release guide](docs/EDITOR-RELEASE.md)

## Development and roadmap

The static app uses React, TypeScript, Vite, and Three.js. Workers run Manifold WASM for solid geometry and meshoptimizer for viewport previews. fflate and saxes handle 3MF ZIP and XML locally. Tests use Node's test runner and Playwright with Chromium.

Run the checks from the repository root. Generate the dense fixtures before requesting the optional dense benchmark.

~~~sh
npm test
npm run build
npm run test:browser
~~~

The Support prototype ships with the current editor milestone. Layer-aware analysis, editable contacts, and physical print validation are the next Support milestones. [Roadmap and acceptance criteria](PROJECT_SPEC.md#roadmap-and-sign-off)

## Public site and content editing

The homepage is at `/`, print prep is at `/app/`, and the Git-backed content editor is at `/admin/`. Use the content editor for homepage copy, images, FAQ, and release notes. Run `npm run test:site` after building to check the public routes and the local content workflow. [CMS setup, preview, and publishing](docs/PUBLIC-SITE-CMS.md)

[Code map](docs/CODE-MAP.md) · [Repository workflow](AGENTS.md) · [Task playbook](CODEX_PLAYBOOK.md) · [Prototype benchmark history](docs/M0-PROTOTYPE.md)

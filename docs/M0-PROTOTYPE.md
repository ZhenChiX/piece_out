# M0 prototype

This document records an earlier development stage. Use the current controls, format limits, and verification steps in the release guide. [Editor foundation v0.2](EDITOR-RELEASE.md)

This page records the original feasibility spike. See the [editor update](EDITOR-UPDATE.md) for current behavior and file limits.

## Scope and acceptance

The first spike opens a closed binary STL, displays an orbitable preview, performs an axis-aligned global plane split on the full model, and exports two capped binary STLs in millimeters. Manifold WASM is the first kernel candidate. ASCII STL, 3MF, density editing, advanced cutters and supports belong to later work.

| Fixture | Expected result |
| --- | --- |
| Closed 40 mm cube | An X = 5 mm cut returns closed positive-wound parts of 24,000 and 40,000 mm³. Both meet at X = 5 mm and preserve the original outer bounds. |
| Same cube in inches | A 25.4 conversion factor gives the same millimeter bounds and piece volumes within float32 precision. |
| Open or truncated cube | An open mesh can be inspected but cannot be cut. A truncated file is rejected without replacing the committed model. |
| Cube-sphere at 1,997,568 and 3,000,000 decoded triangles | Z = 1.25 mm yields two nonempty capped parts, with original coordinates and approximately conserved volume. Report timing per stage and output counts. |
| Cancel during a job | Controls return and the last imported model and completed downloads remain available. A subsequent cut reloads the source into a fresh worker when necessary. |

For this spike, accept volume drift up to the larger of 0.01% of input volume or 0.000001% of the input bounding-box volume. Topology checks and this numerical tolerance are prototype criteria. Record reference results before choosing a production tolerance or memory budget.

## Work phases

| Phase | Work and evidence |
| --- | --- |
| Define the spike | Use a small analytical cube, unit conversion and malformed input checks, plus generated 40 mm cube-spheres. The [project spec](../PROJECT_SPEC.md#large-mesh-release-gate) defines the separate release thresholds. |
| Build local file I/O | Parse only the binary STL triangle table and convert the chosen input units to millimeters. Use exact float32 position matching to index the triangle soup. Show the model bounds and decoded triangle count. |
| Validate and cut | Ask Manifold to accept the full source. Show a cutting plane normal to X, Y, or Z in the viewport. Split the full model and check both pieces and the volume total. |
| Export and recover | Generate binary STL with recomputed facet normals for each capped piece. Keep the last completed work available across failed jobs and cancellation. Exercise the worker through the browser on the built artifact. |
| Evaluate and decide | Compare cloud results to the prototype criteria. Complete the reference-PC benchmark and kernel comparison before treating M0 as signed off. |

## Limits and interface choices

- Binary STL only. The input must contain exactly its declared records, with finite coordinates within ±1,000,000 mm after conversion. The read cap is 3,200,000 triangles or 160,000,084 bytes. The encoder caps each piece at 5,000,000 triangles. These are format guardrails. Establish a separate working-memory budget on the reference PC.
- Source files may use millimeters or inches. Exports use millimeter coordinates, as STL carries no unit metadata. Inspect or correct the assumed units before splitting.
- The importer welds identical float32 positions and preserves winding. It does not move near-coincident positions or repair defects. Kernel acceptance does not certify every possible self-intersection or make a mesh printable.
- Preview geometry targets at most 24,000 triangles per displayed mesh. If simplification exceeds the budget, the viewport shows a bounded point sample. Cut and export always use the full source solid accepted by the kernel.
- Progress is reported by stage. Cancellation replaces the worker because a synchronous WASM call cannot read a cancel message while it is running. Recovery rereads the source on the next cut. The previously committed downloads retain their original plane.

## Reproduce the checks

From the repository root with the pinned Node version and Chromium available:

~~~sh
npm ci
npm test
npm run build
npm run test:browser
npm run fixture -- 2m
npm run fixture -- 3m
npm run test:browser -- --dense --repeats=3
~~~

Fixtures are generated into the ignored `fixtures/` directory. The browser runner serves the built files at loopback and blocks requests outside that origin. It runs the small workflow at the root and project path, exercises malformed and open input, then performs each requested dense repetition in a fresh browser context. The first 2M run also cancels a second split and verifies recovery. The dense set needs approximately 250 MB for fixtures plus temporary browser downloads.

The stage labels report elapsed worker time. **Read** includes file read, decoding, and welding. **Prepare** includes WASM initialization on the first import, solid conversion, topology acceptance, and source preview construction. **Cut** includes plane split and evaluation of both halves. **Export** includes materializing both output meshes, STL encoding, and result previews. The timing excludes browser download transfer. The independent test reads the actual downloaded bytes and verifies winding by signed volume, bounds, cap facets, and drift. It also checks exact edge incidence and opposite directed winding on small fixtures.

## Cloud results

Verified on Debian Linux with Node 24.22.3 and Chromium 156.0.8078.79 headless at 1360 × 900. The cloud instance exposed five vCPUs on an AMD EPYC 9V74 and a 32 GiB memory limit. Chromium used ANGLE with SwiftShader software rendering. The input was a generated sphere of nominal diameter 40 mm, cut at Z = 1.25 mm. Each repetition used a fresh browser context.

| Decoded triangles | Run | Read | Prepare | Cut | Export |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,997,568 | 1 | 1.13 s | 4.19 s | 2.43 s | 0.41 s |
| 1,997,568 | 2 | 0.76 s | 3.77 s | 2.93 s | 0.84 s |
| 1,997,568 | 3 | 0.83 s | 3.45 s | 2.83 s | 0.66 s |
| 3,000,000 | 1 | 1.35 s | 5.43 s | 3.69 s | 0.58 s |
| 3,000,000 | 2 | 1.43 s | 5.61 s | 3.62 s | 0.57 s |
| 3,000,000 | 3 | 1.38 s | 5.32 s | 4.25 s | 0.91 s |

Both STL downloads passed the dense byte checks in all six runs. The 2M case produced 957,438 and 1,052,894 triangles with approximately 1.06 × 10⁻⁷ mm³ absolute volume drift. The 3M case produced 1,435,798 and 1,579,334 triangles with approximately 1.98 × 10⁻⁷ mm³ drift. Cancellation preserved the completed 2M downloads and a subsequent cut at Z = 2.5 mm succeeded in a new worker.

| Fixture | SHA-256 |
| --- | --- |
| `2m.stl` | `5de4848e13b9841295ed4b2d1177f609f2d68602bdf69a7b014937b0d619f5cf` |
| `3m.stl` | `79b11d64d7846213d4e0c807a4f7bc6f7d5b3a38a73cd81f22427f5b9f179889` |

A clean lockfile install, six geometry tests, strict type checking, production build, and both production smoke paths passed. A forced clean Vite dev start also loaded and cut the sample at a 390 px viewport. The production build warns about the Manifold package's Node compatibility branch and the main JavaScript chunk size. The browser smoke exercised the locally served WASM path successfully.

The kernel under evaluation is Manifold 3.5.5 (Apache-2.0). Meshoptimizer 1.3.0 (MIT) handles the display preview. The cloud runs establish the synthetic STL path. Reference-PC timing, frame rate, peak memory, representative 3MF files, and OrcaSlicer import remain pending.

## Remaining M0 evidence

| Fixture or check | Evidence still needed |
| --- | --- |
| Licensed dense miniature | Record the file's license, SHA-256, bounds, units, and triangle count. Test a cut through a realistic region with thin detail. Inspect caps and unaffected geometry in OrcaSlicer. |
| Realistic defective miniature | Reproduce a known defect, such as a small hole or near-coincident seam. Document actual inspect/cut behavior and decide the supported-input policy. The generated open cube covers a single missing facet. |
| Multi-object or instanced 3MF | Select a licensed or generated package with known build transforms, non-mm units, and effective triangle counts around the target sizes. Implement the required adapter before benchmarking. Assert transformed bounds, object placement, and supported round-trip fidelity. |
| Windows reference PC | Record CPU, RAM, GPU, browser/version, renderer, viewport size, and fixture hashes. Run three clean-context repetitions. Record end-to-end time to first usable view, median frame rate during a fixed 10-second orbit, peak and post-cancel memory, separate export times, and three successive import → cut → export cycles in one tab. Compare to the spec's budgets. |
| Kernel comparison | Compare Manifold with an axis-plane triangle clipper plus a robust planar contour triangulator. Use the same source vertex coordinates, plane, and output validator. Measure conversion, cut, peak memory, directed edge incidence, cap closure, and failure modes on the valid and defective cases before selecting a long-term implementation. |
| Release decisions | Select a memory budget and supported browser versions from measurements. Agree on production geometry tolerances and defer printer profile and physical support tests to the support milestone. |

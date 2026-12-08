import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

/** Observe the production worker and the exact index buffers drawn by the viewport. */
export async function observeCutPreviews(page) {
  await page.evaluate(() => {
    const evidence = window.cutEvidence = { submitted: 0, review: null, drawn: new Set() };
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      postMessage(request, ...options) {
        if (request.kind === 'cut') {
          const revision = ++evidence.submitted;
          this.addEventListener('message', ({ data }) => {
            if (data.kind !== 'cut' || revision !== evidence.submitted) return;
            const pieces = data.results.flatMap(({ pieces }) => pieces);
            evidence.review = { revision, pieces, plane: data.plane, requestedPlane: request.plane };
            evidence.drawn.clear();
          });
        }
        return super.postMessage(request, ...options);
      }
    };
    const buffers = new WeakMap();
    const gl = WebGL2RenderingContext.prototype;
    const bufferData = gl.bufferData;
    gl.bufferData = function (target, source, ...options) {
      if (target === this.ELEMENT_ARRAY_BUFFER && source instanceof Uint32Array) {
        const bound = this.getParameter(this.ELEMENT_ARRAY_BUFFER_BINDING);
        if (bound) buffers.set(bound, source);
      }
      return bufferData.call(this, target, source, ...options);
    };
    const drawElements = gl.drawElements;
    gl.drawElements = function (mode, count, type, offset) {
      const review = evidence.review;
      if (mode === this.TRIANGLES && review && document.querySelector('[data-cut-preview="verified"]')) {
        const drawn = buffers.get(this.getParameter(this.ELEMENT_ARRAY_BUFFER_BINDING));
        if (review.pieces.some(({ inspection }) => inspection.detail.indices === drawn && drawn.length === count)) {
          evidence.drawn.add(drawn);
        }
      }
      return drawElements.call(this, mode, count, type, offset);
    };
  });

  return async (split) => {
    const quality = page.getByLabel('Viewport detail', { exact: true });
    if (await quality.inputValue() !== 'Full') await quality.selectOption('Full');
    await page.waitForFunction(() => {
      const { review, drawn, submitted } = window.cutEvidence;
      return review?.revision === submitted && review.pieces.length === 2 && drawn.size === 2 &&
        document.querySelector('[data-cut-preview="verified"]');
    });
    const snapshot = await page.evaluate(async () => {
      const { revision, pieces, plane, requestedPlane } = window.cutEvidence.review;
      const draws = await Promise.all(pieces.map(async ({ source, inspection }) => {
        const bytes = await source.file.arrayBuffer();
        const stl = new DataView(bytes);
        const { positions, indices } = inspection.detail;
        const facets = stl.getUint32(80, true);
        let exact = facets * 3 === indices.length && bytes.byteLength === 84 + facets * 50;
        for (let facet = 0; exact && facet < facets; facet++) {
          for (let corner = 0; corner < 3; corner++) {
            const vertex = indices[facet * 3 + corner] * 3;
            for (let axis = 0; axis < 3; axis++) {
              const coordinate = stl.getFloat32(96 + facet * 50 + corner * 12 + axis * 4, true);
              exact &&= positions[vertex + axis] === coordinate;
            }
          }
        }
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        return { digest: Array.from(new Uint8Array(digest)), exact };
      }));
      return { revision, draws, plane, requestedPlane };
    });
    assert.ok(snapshot.draws.every(({ exact }) => exact), 'both displayed meshes contain the exact exported STL facets');
    await split.click();
    assert.equal(await page.evaluate(() => window.cutEvidence.submitted), snapshot.revision, 'Split commits the reviewed worker result');

    return {
      plane: snapshot.plane,
      requestedPlane: snapshot.requestedPlane,
      check(side, downloaded) {
        const draw = snapshot.draws[side === 'positive' ? 0 : 1];
        assert.deepEqual(createHash('sha256').update(downloaded).digest(), Buffer.from(draw.digest), `${side} download matches the verified preview`);
      },
    };
  };
}

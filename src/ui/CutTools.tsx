import { outlineMargin } from '../mesh/cutOutline.ts';
import { MAX_SHAPE_POINTS, outlineProblem, removeShapePoint, shapeProblem } from '../mesh/shapeDraft.ts';
import type { CutRegion, CutResult, CutSide, ShapeCut } from '../mesh/types.ts';
import { hint } from './ControlTooltip.tsx';
import { Icon } from './Icon.tsx';
import { NumberField } from './InspectorFields.tsx';
import { previewColors } from './surfaceOverlay.ts';

export type CutMethod = 'plane' | 'contour' | 'outline';
const methods = [
  { id: 'plane', label: 'Plane', icon: 'cut', help: 'Use a rectangular plane for a Global or Local cut.' },
  { id: 'contour', label: 'Contour', icon: 'contour', help: 'Follow the selected cross-section with an adjustable margin.' },
  { id: 'outline', label: 'Surface outline', icon: 'outline', help: 'Place points on the model and trim within a depth range.' },
] as const;

export function CutMethods({ method, canContour, canOutline, disabled, onMethod }: {
  method: CutMethod; canContour: boolean; canOutline: boolean; disabled: boolean; onMethod: (method: CutMethod) => void;
}) {
  return <div className="cut-methods" role="group" aria-label="Cut method">
    {methods.map(({ id, label, icon, help }) => <button key={id} type="button" aria-pressed={id === method}
      disabled={disabled || id === 'contour' && !canContour || id === 'outline' && !canOutline}
      {...hint(id === 'outline' && !canOutline ? 'Select one closed model to draw a surface outline.'
        : id === 'contour' && !canContour ? 'Select one model to pick a contour.' : help)}
      onClick={() => onMethod(id)}><Icon name={icon} size={15} />{label}</button>)}
  </div>;
}

export function CutReview({ result, separate, onSeparate }: {
  result: CutResult; separate: boolean; onSeparate: (value: boolean) => void;
}) {
  const detached = result.results[0]?.detached;
  const label = (side: CutSide) => detached ? detached === side ? 'Detached' : 'Remainder' : side === 'positive' ? 'Positive' : 'Negative';
  return <div className="panel-review cut-review" aria-label="Cut preview">
    <div className="review-title">
      <strong>Cut preview</strong>
      <p className="overlay-key" aria-label="Cut preview colors">
        <span><i style={{ background: previewColors.positive }} /> {label('positive')}</span>
        <span><i style={{ background: previewColors.negative }} /> {label('negative')}</span>
        {result.results.some(({ seam }) => seam?.length) && <span><i style={{ background: previewColors.seam }} /> Seam</span>}
      </p>
    </div>
    {result.results.some(({ partial }) => partial) && <p className="tool-note">Partially enclosed neighbors stay attached.</p>}
    {result.results.some(({ pieces }) => pieces.some(({ source }) => source.openCut)) &&
      <p className="tool-note geometry-warning">Some output meshes retain existing defects.</p>}
    <label className="plane-visibility"><input type="checkbox" checked={separate} onChange={(event) => onSeparate(event.target.checked)}
      {...hint('Move the pieces apart for inspection. The split keeps their mating coordinates.')} /> Separate preview pieces</label>
  </div>;
}

export function ContourTools({ region, picking, margin, disabled, onPick, onMargin, onSide }: {
  region: CutRegion; picking: boolean; margin: number; disabled: boolean;
  onPick: () => void; onMargin: (value: number) => void; onSide: (value: CutRegion['side']) => void;
}) {
  return <div className="contour-tools">
    <button type="button" className="button secondary" aria-pressed={picking} disabled={disabled} onClick={onPick}
      {...hint('Click the desired branch near the current plane to select its contour.')}><Icon name="frame" size={15} />
      {region.snap ? 'Pick another seam' : 'Pick seam'}</button>
    {region.snap && <>
      <div className="panel-range">
        <span className="field-label" aria-hidden="true">Margin (mm)</span>
        <input className="range" type="range" aria-label="Contour margin" {...outlineMargin} value={margin}
          onChange={(event) => onMargin(event.target.valueAsNumber)} disabled={disabled}
          {...hint('Adjust the footprint margin without changing the selected seam.')} />
        <div className="range-value">
          <NumberField label="Margin (mm)" hideLabel help="Grow the outline around the seam. Shortcut S lets you drag to resize."
            value={margin} disabled={disabled} onChange={onMargin} {...outlineMargin} />
        </div>
      </div>
      <label className="field panel-choice">Detach side
        <select value={region.side} onChange={(event) => onSide(event.target.value as CutRegion['side'])} disabled={disabled}
          {...hint('Automatic chooses the smaller eligible piece. Pick a side to override it.')}>
          <option value="auto">Automatic</option><option value="positive">Positive</option><option value="negative">Negative</option>
        </select>
      </label>
    </>}
  </div>;
}

export function ShapeTools({ shape, separated, disabled, surfaceStatus, onChange, onClose }: {
  shape: ShapeCut | null; separated: boolean; disabled: boolean;
  surfaceStatus: 'idle' | 'preparing' | 'ready' | 'error';
  onChange: (shape: ShapeCut | null) => void; onClose: () => void;
}) {
  const count = shape?.points.length ?? 0;
  const issue = shape?.closed ? shapeProblem(shape) : count >= 3 ? outlineProblem(shape!.points) : undefined;
  const instruction = surfaceStatus === 'preparing' ? 'Preparing the model surface…'
    : surfaceStatus === 'error' ? 'Surface picking could not start. Reopen Surface outline to retry.'
      : separated ? 'Bring the preview pieces together to edit surface points.'
        : shape?.closed ? 'Drag a point to another spot on the model, or adjust the cut depth.'
          : count === MAX_SHAPE_POINTS ? 'Point limit reached. Drag a point or press Enter to close.'
            : count ? 'Add points on the model. Click the first point or press Enter to close.'
              : 'Click the selected model to place the first point and set the drawing view.';
  return <section className="surface-tools" aria-label="Outline controls">
    <div className="surface-progress">
      <p className="tool-note" aria-live="polite">{instruction}</p>
      <small aria-label="Surface point count">{count} / {MAX_SHAPE_POINTS}</small>
    </div>
    {shape && <>
      <div className="cut-control-row">
        <button type="button" className="button secondary" disabled={disabled || !shape.closed && (count < 3 || Boolean(issue))}
          onClick={shape.closed ? () => onChange({ ...shape, closed: false }) : onClose}>
          {shape.closed ? 'Reopen outline' : 'Close outline'}</button>
        <button type="button" className="text-button" disabled={disabled} onClick={() => onChange(removeShapePoint(shape))}>Undo point</button>
        <button type="button" className="text-button" disabled={disabled} onClick={() => onChange(null)}>Clear outline</button>
      </div>
      {issue && <p className="tool-note geometry-warning" role="status">{issue}</p>}
      {count >= 3 && <fieldset className="numeric-group shape-depth"><legend>Cut depth <small>mm</small></legend>
        <div className="grid-fields two">
          <NumberField label="Near depth (mm)" compactLabel="Near" value={shape.near} step={0.1} disabled={disabled}
            help="Start of the cutter relative to the drawing plane. Negative values extend toward the original view."
            onChange={(near) => onChange({ ...shape, near, fitDepth: false })} />
          <NumberField label="Far depth (mm)" compactLabel="Far" value={shape.far} step={0.1} disabled={disabled}
            help="End of the cutter along the original drawing direction. Use the far handle or type a value."
            onChange={(far) => onChange({ ...shape, far, fitDepth: false })} />
        </div>
        <p className="tool-note"><i className="depth-key near" /> Near handle <i className="depth-key far" /> Far handle</p>
      </fieldset>}
    </>}
  </section>;
}

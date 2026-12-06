import { outlineMargin } from '../mesh/cutOutline.ts';
import { MAX_SHAPE_POINTS, outlineProblem, shapeProblem } from '../mesh/shapeDraft.ts';
import type { CutRegion, CutResult, CutSide, ShapeCut } from '../mesh/types.ts';
import { hint } from './ControlTooltip.tsx';
import { Icon } from './Icon.tsx';
import { NumberField } from './InspectorFields.tsx';
import { previewColors } from './surfaceOverlay.ts';

export function CutReview({ result, separate, onSeparate }: {
  result: CutResult; separate: boolean; onSeparate: (value: boolean) => void;
}) {
  const detached = result.results[0]?.detached;
  const label = (side: CutSide) => detached ? detached === side ? 'Detached' : 'Remainder' : side === 'positive' ? 'Positive' : 'Negative';
  return <div className="cut-review" aria-label="Cut preview">
    <p className="overlay-key" aria-label="Cut preview colors">
      <span><i style={{ background: previewColors.positive }} /> {label('positive')}</span>
      <span><i style={{ background: previewColors.negative }} /> {label('negative')}</span>
      {result.results.some(({ seam }) => seam?.length) && <span><i style={{ background: previewColors.seam }} /> Seam</span>}
    </p>
    {result.results.some(({ partial }) => partial) && <p className="tool-note">Partially enclosed neighbors stay attached.</p>}
    {result.results.some(({ pieces }) => pieces.some(({ source }) => source.openCut)) &&
      <p className="tool-note geometry-warning">Some output meshes retain existing defects.</p>}
    <label className="plane-visibility"><input type="checkbox" checked={separate} onChange={(event) => onSeparate(event.target.checked)}
      {...hint('Move the pieces apart for inspection. The split keeps their mating coordinates.')} /> Separate preview pieces</label>
  </div>;
}

export function ContourTools({ region, picking, margin, disabled, onPick, onRectangle, onMargin, onSide }: {
  region: CutRegion; picking: boolean; margin: number; disabled: boolean;
  onPick: () => void; onRectangle: () => void; onMargin: (value: number) => void; onSide: (value: CutRegion['side']) => void;
}) {
  return <div className="contour-tools">
    <div className="cut-control-row">
      <button type="button" className="button secondary" aria-pressed={picking} disabled={disabled} onClick={onPick}
        {...hint('Click the desired branch near the current plane to select its contour.')}><Icon name="frame" size={15} />
        {region.snap ? 'Pick another seam' : 'Pick seam'}</button>
      {region.snap && <button type="button" className="text-button" disabled={disabled} onClick={onRectangle}
        {...hint('Select complete seams with an editable rectangle.')}>Use rectangle</button>}
    </div>
    {region.snap && <>
      <div className="grid-fields two">
        <NumberField label="Margin (mm)" help="Grow the outline around the seam. Shortcut S lets you drag to resize."
          value={margin} disabled={disabled} onChange={onMargin} {...outlineMargin} />
        <label className="field">Detach side
          <select value={region.side} onChange={(event) => onSide(event.target.value as CutRegion['side'])} disabled={disabled}>
            <option value="auto">Automatic</option><option value="positive">Positive</option><option value="negative">Negative</option>
          </select>
        </label>
      </div>
      <input className="range" type="range" aria-label="Contour margin" {...outlineMargin} value={margin}
        onChange={(event) => onMargin(event.target.valueAsNumber)} disabled={disabled}
        {...hint('Adjust the footprint margin without changing the selected seam.')} />
    </>}
  </div>;
}

export function ShapeTools({ shape, result, separate, disabled, onSeparate, onChange, onClose, onReset }: {
  shape: ShapeCut | null; result?: CutResult; separate: boolean; disabled: boolean;
  onSeparate: (value: boolean) => void; onChange: (shape: ShapeCut) => void; onClose: () => void; onReset: () => void;
}) {
  const count = shape?.points.length ?? 0;
  const issue = shape?.closed ? shapeProblem(shape) : count >= 3 ? outlineProblem(shape!.points) : undefined;
  return <details className="tool-panel collapsible-panel cutter-panel" open>
    <summary className="panel-title"><Icon name="draw" /> Shape cut <small>{count} / {MAX_SHAPE_POINTS} points</small></summary>
    <p className="tool-note scope-note">{shape?.closed ? 'Drag a point to refine the outline. Set the depth to clear nearby geometry.'
      : count === MAX_SHAPE_POINTS ? 'Point limit reached. Drag a point or press Enter to close.'
        : count ? 'Click to add points. Click the first point or press Enter to close.' : 'Click around the piece you want to remove. The first point sets the drawing view.'}</p>
    {shape && <>
      <div className="cut-control-row">
        <button type="button" className="button secondary" disabled={disabled || !shape.closed && (count < 3 || Boolean(issue))}
          onClick={shape.closed ? () => onChange({ ...shape, closed: false }) : onClose}>
          {shape.closed ? 'Reopen outline' : 'Close outline'}</button>
        <button type="button" className="text-button" disabled={disabled} onClick={() => count <= 1 ? onReset()
          : onChange({ ...shape, points: shape.points.slice(0, -1), closed: shape.closed && count > 3 })}>Undo point</button>
        <button type="button" className="text-button" disabled={disabled} onClick={onReset}>Clear outline</button>
      </div>
      {issue && <p className="tool-note geometry-warning" role="status">{issue}</p>}
      {count >= 3 && <fieldset className="numeric-group shape-depth"><legend>Cut depth <small>mm</small></legend>
        <div className="grid-fields two">
          <NumberField label="Near depth (mm)" compactLabel="Near" value={shape.near} step={0.1} disabled={disabled}
            help="Start of the cutter relative to the drawing plane. Negative values extend toward the original view."
            onChange={(near) => onChange({ ...shape, near })} />
          <NumberField label="Far depth (mm)" compactLabel="Far" value={shape.far} step={0.1} disabled={disabled}
            help="End of the cutter along the original drawing direction. Use the far handle or type a value."
            onChange={(far) => onChange({ ...shape, far })} />
        </div>
        <p className="tool-note"><i className="depth-key near" /> Near handle <i className="depth-key far" /> Far handle</p>
      </fieldset>}
    </>}
    {result && <CutReview result={result} separate={separate} onSeparate={onSeparate} />}
  </details>;
}

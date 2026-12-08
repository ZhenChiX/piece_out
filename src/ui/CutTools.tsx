import { outlineMargin } from '../mesh/cutOutline.ts';
import { MAX_SHAPE_POINTS, outlineProblem, removeShapePoint, shapeProblem } from '../mesh/shapeDraft.ts';
import type { CutRegion, CutResult, CutSide, ShapeCut, SuggestedSeam } from '../mesh/types.ts';
import { hint } from './ControlTooltip.tsx';
import { Icon } from './Icon.tsx';
import { NumberField } from './InspectorFields.tsx';
import { previewColors } from './surfaceOverlay.ts';

export type CutMethod = 'plane' | 'contour' | 'outline';
const methods = [
  { id: 'plane', label: 'Plane', icon: 'plane', help: 'Cut through the whole selection or enclose seams in a Local rectangle.' },
  { id: 'contour', label: 'Contour', icon: 'contour', help: 'Cut through the seams you pick on the selected part.' },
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

export function CutReview({ result, adjustment, separate, onSeparate }: {
  result: CutResult; adjustment: number; separate: boolean; onSeparate: (value: boolean) => void;
}) {
  const detached = result.results[0]?.detached;
  const label = (side: CutSide) => detached ? detached === side ? 'Detached' : 'Remainder' : side === 'positive' ? 'Positive' : 'Negative';
  return <div className="panel-review cut-review" aria-label="Cut preview">
    <div className="review-title">
      <strong><Icon name="check" size={15} /> Cut preview</strong>
      <p className="overlay-key" aria-label="Cut preview colors">
        <span><i style={{ background: previewColors.positive }} /> {label('positive')}</span>
        <span><i style={{ background: previewColors.negative }} /> {label('negative')}</span>
        {result.results.some(({ seam }) => seam?.length) && <span><i style={{ background: previewColors.seam }} /> Seam</span>}
      </p>
    </div>
    {adjustment > 0 && <p className="tool-note">Cut adjusted by {Number(adjustment.toPrecision(2))} mm for clean STL edges.</p>}
    {result.results.some(({ partial }) => partial) && <p className="tool-note">Partially enclosed neighbors stay attached.</p>}
    {result.results.some(({ pieces }) => pieces.some(({ source }) => source.openCut)) &&
      <p className="tool-note geometry-warning">Some output meshes retain existing defects.</p>}
    <label className="plane-visibility"><input type="checkbox" checked={separate} onChange={(event) => onSeparate(event.target.checked)}
      {...hint('Move the pieces apart for inspection. The split keeps their mating coordinates.')} /> Separate preview pieces</label>
  </div>;
}

export function ContourTools({ region, picking, margin, disabled, suggestions, onPick, onRemove, onApprove, onMargin }: {
  region: CutRegion; picking: 'seam' | 'add-seam' | null; margin: number; disabled: boolean; suggestions?: SuggestedSeam[];
  onPick: (action: 'seam' | 'add-seam') => void; onRemove: () => void; onApprove: () => void; onMargin: (value: number) => void;
}) {
  const additional = region.snap?.additional?.length ?? 0;
  const picked = region.snap ? additional + 1 : 0;
  const remaining = suggestions?.length ?? 0;
  return <section className="cut-stage contour-tools" aria-labelledby="seam-controls">
    <h3 id="seam-controls" className="cut-stage-title"><Icon name="contour" size={15} /> Pick seams
      {picked > 0 && <small aria-label="Picked seams">{picked} picked</small>}
    </h3>
    <div className="seam-actions">
      <button type="button" className="button secondary" aria-pressed={picking === 'seam'} disabled={disabled}
        aria-label={picked ? 'Pick another seam' : undefined} onClick={() => onPick('seam')}
        {...hint(picked ? 'Replace the current seam selection with a new pick.' : 'Click the desired branch near the current plane.')}>
        <Icon name="frame" size={15} /> {picked ? 'Replace seam' : 'Pick seam'}</button>
      {picked > 0 && <button type="button" className="button secondary" aria-pressed={picking === 'add-seam'} disabled={disabled}
        {...hint('Click another branch near the plane to add its seam to the cut.')} onClick={() => onPick('add-seam')}>
        <Icon name="plus" size={15} /> Add seam</button>}
    </div>
    {picking && <p className="tool-note">Click {picking === 'seam' ? 'a branch' : 'another branch'} near the plane.</p>}
    {additional > 0 && <button type="button" className="text-button remove-seam" disabled={disabled} onClick={onRemove}
      {...hint('Remove the most recently added seam and check the cut again.')}><Icon name="undo" size={14} /> Remove last seam</button>}
    {remaining > 0 && <div className="panel-review seam-review" aria-label="Attached piece">
      <strong role="status"><Icon name="alert" size={15} /> This piece is still attached.</strong>
      <p className="tool-note">{remaining === 1 ? 'The coral outline marks the other attachment.'
        : 'The coral outlines mark the remaining attachments.'}</p>
      <button type="button" className="button secondary" disabled={disabled} onClick={onApprove}>
        <Icon name="plus" size={15} /> Add suggested {remaining === 1 ? 'seam' : 'seams'}</button>
    </div>}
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
    </>}
  </section>;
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
          <Icon name={shape.closed ? 'draw' : 'check'} size={15} /> {shape.closed ? 'Reopen outline' : 'Close outline'}</button>
        <button type="button" className="text-button" disabled={disabled} onClick={() => onChange(removeShapePoint(shape))}><Icon name="undo" size={14} /> Undo point</button>
        <button type="button" className="text-button" disabled={disabled} onClick={() => onChange(null)}><Icon name="close" size={14} /> Clear outline</button>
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

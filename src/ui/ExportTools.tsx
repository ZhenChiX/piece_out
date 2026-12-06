import { useLayoutEffect } from 'react';
import type { RefObject } from 'react';
import { exportAssemblies } from '../mesh/exportLayout.ts';
import { MAX_OUTPUT_TRIANGLES } from '../mesh/stl.ts';
import type { ExportFormat, ScenePart, ThreeMfLayout } from '../mesh/types.ts';
import { hint } from './ControlTooltip.tsx';
import { Icon } from './Icon.tsx';

type Props = {
  panel: RefObject<HTMLDetailsElement | null>;
  formatField: RefObject<HTMLSelectElement | null>;
  open: boolean;
  format: ExportFormat;
  layout: ThreeMfLayout;
  parts: ScenePart[];
  selected: ScenePart[];
  sceneParts: ScenePart[];
  includeDefects: boolean;
  timing: string | null;
  disabled: boolean;
  tooLarge: boolean;
  onFormat: (format: ExportFormat) => void;
  onLayout: (layout: ThreeMfLayout) => void;
  onIncludeDefects: (include: boolean) => void;
  onPart: (part: ScenePart) => void;
  onDownload: () => void;
};

const count = new Intl.NumberFormat('en-US');
const volume = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });

export function ExportTools({ panel, formatField, open, format, layout, parts, selected, sceneParts, includeDefects, timing,
  disabled, tooLarge, onFormat, onLayout, onIncludeDefects, onPart, onDownload }: Props) {
  // Reveal options added by a format change while the format control still has focus.
  useLayoutEffect(() => {
    if (panel.current?.open && formatField.current === document.activeElement) {
      panel.current.scrollIntoView({ block: 'nearest' });
    }
  }, [format, formatField, panel]);

  const bundled = format === '3mf';
  const exported = new Set(parts.map(({ id }) => id));
  const skipped = selected.filter(({ id }) => !exported.has(id));
  const defects = selected.some(({ asset }) => asset.inspection.volume === null && !asset.source.openCut);
  const groups = bundled ? exportAssemblies(parts, layout) : [];
  return <details className="tool-panel collapsible-panel export-panel" ref={panel} open={open}>
    <summary className="panel-title"><Icon name="download" /> Export parts <small>{format.toUpperCase()}</small></summary>
    <div className="field panel-choice export-format">
      <label htmlFor="export-format">Export format</label>
      <select id="export-format" ref={formatField} value={format} disabled={disabled}
        {...hint('Use 3MF for named parts in one file or STL for separate mesh files.')}
        onChange={(event) => onFormat(event.target.value as ExportFormat)}>
        <option value="stl">STL · separate files</option>
        <option value="3mf">3MF · one file</option>
      </select>
    </div>
    {bundled ? <div className="field panel-choice export-format">
      <label htmlFor="export-layout">3MF grouping</label>
      <select id="export-layout" value={layout} disabled={disabled}
        {...hint(layout === 'pairs' ? 'Group each model with its linked supports.' : 'Keep the entire selection together as one assembly.')}
        onChange={(event) => onLayout(event.target.value as ThreeMfLayout)}>
        <option value="pairs">Model + support pairs</option>
        <option value="assembly">Single assembly</option>
      </select>
    </div> : (defects || includeDefects) && <label className="plane-visibility">
      <input type="checkbox" checked={includeDefects} disabled={disabled} onChange={(event) => onIncludeDefects(event.target.checked)} />
      Include selected meshes with defects
    </label>}
    {selected.length === 0 && <p className="tool-note">Select parts in Scene or the viewport. Selecting a model includes its linked support.</p>}
    {skipped.length > 0 && <p className="tool-note geometry-warning" role="status">
      Skipped {skipped.map(({ name }) => name).join(', ')}. {bundled ? 'Repair the mesh for 3MF or select STL to include it as-is.'
        : 'Repair the mesh or enable the option above to export it as-is.'}
    </p>}
    {parts.some(({ asset }) => asset.inspection.volume === null) &&
      <p className="tool-note geometry-warning">Check pieces with mesh defects in your slicer before printing.</p>}
    {(bundled || parts.length > 1) && <button type="button" className="button secondary" disabled={disabled || parts.length === 0 || tooLarge}
      onClick={onDownload}><Icon name="download" /> {bundled ? 'Download 3MF' : 'Download aligned STL ZIP'}</button>}
    {timing && <p className="tool-note" data-testid="cut-timing">{timing}</p>}
    {groups.length > 0 && <ul className="export-contents" aria-label="3MF build objects">
      {groups.map((group) => <li key={group.id}>
        <strong>{group.name.replace(/\.stl$/i, '')}</strong>
        {group.assembly && <ul>{group.parts.map((part) => <li key={part.id}>{part.name.replace(/\.stl$/i, '')}</li>)}</ul>}
      </li>)}
    </ul>}
    {!bundled && parts.map((part) => <button type="button" key={part.id} className={'piece-button' + (part.supportFor ? ' paired-support' : '')}
      disabled={disabled} onClick={() => onPart(part)} data-testid={part.supportFor ? 'download-support' : part.side ? `download-${part.side}` : 'download-source'}>
      <span className={`swatch ${part.supportFor ? 'support-swatch' : part.side ?? ''}`} />
      <span><strong title={part.name}>{part.name}</strong>
        {part.supportFor && <small>Support for {sceneParts.find(({ id }) => id === part.supportFor)?.name}</small>}
        <small>{count.format(part.asset.inspection.triangles)} triangles · {part.asset.inspection.volume === null
        ? 'Mesh defects remain' : volume.format(part.asset.inspection.volume) + ' mm³'}</small></span><Icon name="download" size={17} />
    </button>)}
    {tooLarge && <p className="tool-note">A 3MF export is limited to {count.format(MAX_OUTPUT_TRIANGLES)} triangles. Select fewer parts or export separate STLs.</p>}
    {parts.length > 1 && <p className="tool-note">{bundled
      ? 'Meshes keep shared millimeter coordinates. Assign available part settings in your slicer.'
      : 'Extract the ZIP and import each matching model and support together as parts of one object. The STLs share the same world origin.'}</p>}
  </details>;
}

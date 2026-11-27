import { useState } from 'react';
import type { ReactNode } from 'react';

/** Draw the part of the mouse used for each gesture, with a readable name for assistive tech. */
function Mouse({ button }: { button: 'left' | 'middle' | 'right' | 'wheel' }) {
  const middle = button === 'middle' || button === 'wheel';
  return <span className="shortcut-mouse">
    <svg width="14" height="18" viewBox="0 0 16 20" fill="none" aria-hidden="true">
      <path d="M2 8a6 6 0 0 1 12 0v4a6 6 0 1 1-12 0Z" stroke="currentColor" />
      {button === 'left' && <path d="M2.5 8a5.5 5.5 0 0 1 5-5.5V8Z" fill="currentColor" />}
      {button === 'right' && <path d="M13.5 8a5.5 5.5 0 0 0-5-5.5V8Z" fill="currentColor" />}
      <path d="M2 8.5h12" stroke="currentColor" />
      <path d="M8 4.5v3" stroke="currentColor" strokeLinecap="round" strokeWidth={middle ? 2 : 1} />
      {button === 'wheel' && <path d="m6 11 2-2 2 2m-4 2 2 2 2-2" stroke="currentColor" />}
    </svg>
    <span className="sr-only">{button === 'wheel' ? 'Scroll wheel' : button + ' mouse button'}</span>
  </span>;
}

function Shortcut({ action, children }: { action: string; children: ReactNode }) {
  return <div><dt>{action}</dt><dd>{children}</dd></div>;
}

/** Keep navigation and history visible while switching the shortcuts for the active tool. */
export function Shortcuts({ cutter, pickingFace, localAvailable }: {
  cutter: boolean; pickingFace: boolean; localAvailable: boolean;
}) {
  const [open, setOpen] = useState(true);
  const command = /Mac|iPad|iPhone/.test(navigator.userAgent) ? <kbd aria-label="Command">⌘</kbd> : <kbd>Ctrl</kbd>;
  const shift = <kbd><span aria-hidden="true">⇧ </span>Shift</kbd>;
  return <details className="shortcut-menu" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Shortcuts</summary>
    <div className="shortcut-panel">
      <section>
        <h3>View</h3>
        <dl>
          <Shortcut action="Orbit">
            {!cutter && <><Mouse button="left" /> Background drag <span>/</span></>}
            <Mouse button="middle" /> Drag
          </Shortcut>
          <Shortcut action="Pan"><Mouse button="right" /> Drag</Shortcut>
          <Shortcut action="Zoom"><Mouse button="wheel" /> Scroll</Shortcut>
          <Shortcut action="Frame / Solo"><kbd>F</kbd> <span>/</span> <kbd>I</kbd></Shortcut>
        </dl>
      </section>
      <section>
        <h3>{pickingFace ? 'Place face' : cutter ? 'Cutter' : 'Model'}</h3>
        <dl>
          {pickingFace ? <Shortcut action="Place highlighted plane"><Mouse button="left" /> Click</Shortcut> : <>
            <Shortcut action={cutter ? 'Move / Rotate plane' : 'Move / Rotate parts'}><kbd>G</kbd> <span>/</span> <kbd>R</kbd></Shortcut>
            {cutter ? <>
              <Shortcut action="Free rotate plane">{shift} <span>+</span> <Mouse button="left" /> Drag</Shortcut>
              {localAvailable && <Shortcut action="Size local region"><kbd>S</kbd></Shortcut>}
            </> : <>
              <Shortcut action="Toggle part selection">{shift} <span>+</span> <Mouse button="left" /> Click</Shortcut>
              <Shortcut action="Delete selected"><kbd>Delete</kbd> <span>/</span> <kbd>Backspace</kbd></Shortcut>
            </>}
            <Shortcut action={cutter ? 'Return to Model' : 'Open Cutter'}><kbd>C</kbd></Shortcut>
          </>}
        </dl>
      </section>
      <section>
        <h3>Editor</h3>
        <dl>
          <Shortcut action="Undo / Redo">{command} <span>+</span> <kbd>Z</kbd> <span>/</span> {command} <span>+</span> {shift} <span>+</span> <kbd>Z</kbd></Shortcut>
          <Shortcut action="Exit tool / Cancel job"><kbd>Esc</kbd></Shortcut>
        </dl>
      </section>
    </div>
  </details>;
}

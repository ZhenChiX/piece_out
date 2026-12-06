import { hint } from './ControlTooltip.tsx';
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
export function Shortcuts({ mode, pickingFace, localAvailable, shape }: {
  mode: 'model' | 'cutter' | 'support'; pickingFace: boolean; localAvailable: boolean; shape: boolean;
}) {
  const [open, setOpen] = useState(() => window.matchMedia('(min-width: 761px) and (min-height: 481px)').matches);
  const cutter = mode === 'cutter';
  const support = mode === 'support';
  const command = /Mac|iPad|iPhone/.test(navigator.userAgent) ? <kbd aria-label="Command">⌘</kbd> : <kbd>Ctrl</kbd>;
  const shift = <kbd><span aria-hidden="true">⇧ </span>Shift</kbd>;
  return <details className="shortcut-menu" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary {...hint('Show mouse and keyboard controls for the current tool.')}>Shortcuts</summary>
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
          <Shortcut action="Frame / Solo"><kbd>Home</kbd> <span>/</span> <kbd>I</kbd></Shortcut>
        </dl>
      </section>
      <section>
        <h3>{pickingFace ? 'Place face' : cutter ? 'Cutter' : support ? 'Support' : 'Model'}</h3>
        <dl>
          {pickingFace ? <Shortcut action="Place highlighted plane"><Mouse button="left" /> Click</Shortcut> : cutter && shape ? <>
            <Shortcut action="Place / Move point"><Mouse button="left" /> Click or drag</Shortcut>
            <Shortcut action="Close outline"><kbd>Enter</kbd></Shortcut>
            <Shortcut action="Remove last point"><kbd>Backspace</kbd></Shortcut>
            <Shortcut action="Apply cut">{command} <span>+</span> <kbd>Enter</kbd></Shortcut>
            <Shortcut action="Return to plane cut"><kbd>Q</kbd></Shortcut>
          </> : <>
            <Shortcut action={cutter ? 'Move / Rotate plane' : 'Move / Rotate parts'}><kbd>G</kbd> <span>/</span> <kbd>R</kbd></Shortcut>
            {cutter ? <>
              <Shortcut action="Free rotate plane">{shift} <span>+</span> <Mouse button="left" /> Drag</Shortcut>
              {localAvailable && <Shortcut action="Global or Local / Size region"><kbd>L</kbd> <span>/</span> <kbd>S</kbd></Shortcut>}
              <Shortcut action="Draw cut / Surface outline"><kbd>K</kbd> <span>/</span> <kbd>Q</kbd></Shortcut>
              <Shortcut action="Apply cut">{command} <span>+</span> <kbd>Enter</kbd></Shortcut>
            </> : <>
              <Shortcut action="Toggle part selection">{shift} <span>+</span> <Mouse button="left" /> Click</Shortcut>
              <Shortcut action="Place face / Drop to plate"><kbd>F</kbd> <span>/</span> <kbd>P</kbd></Shortcut>
              {support ? <>
                <Shortcut action="Highlight / Measure overhangs"><kbd>O</kbd> <span>/</span> <kbd>A</kbd></Shortcut>
                <Shortcut action="Preview / Apply supports">{command} <span>+</span> <kbd>Enter</kbd></Shortcut>
              </>
                : <Shortcut action="Repair / Seal"><kbd>H</kbd> <span>/</span> {shift} <span>+</span> <kbd>H</kbd></Shortcut>}
            </>}
          </>}
        </dl>
      </section>
      <section>
        <h3>Editor</h3>
        <dl>
          <Shortcut action="Model / Cutter / Support"><kbd>M</kbd> <span>/</span> <kbd>C</kbd> <span>/</span> <kbd>T</kbd></Shortcut>
          <Shortcut action="Open / Export options">{command} <kbd>O</kbd> <span>/</span> {command} <kbd>E</kbd></Shortcut>
          <Shortcut action="Undo">{command} <kbd>Z</kbd></Shortcut>
          <Shortcut action="Redo">{command} {shift} <kbd>Z</kbd></Shortcut>
          {!cutter && <Shortcut action="Delete selected"><kbd>Delete</kbd> <span>/</span> <kbd>Backspace</kbd></Shortcut>}
          <Shortcut action="Exit tool / Cancel job"><kbd>Esc</kbd></Shortcut>
        </dl>
      </section>
    </div>
  </details>;
}

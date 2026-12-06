import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** Keep the description available to assistive technology before the visual hint appears. */
export function hint(description?: string) {
  return description ? { 'aria-description': description, 'data-tooltip': description } : undefined;
}

const tooltipId = 'control-tooltip';

function controlAt(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest<HTMLElement>('[data-tooltip]') : null;
}

function insideTooltip(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('#' + tooltipId));
}

/** Show one hint for the current mouse or keyboard target. The portal keeps
 * hints clear of scroll containers and the fixed action area in the dock. */
export function ControlTooltip() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const bubble = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const events = new AbortController();
    const { signal } = events;
    let current: HTMLElement | null = null;
    let open = false;
    let timer = 0;
    let keyboardFocus = true;

    function dismiss() {
      window.clearTimeout(timer);
      current = null;
      open = false;
      setAnchor(null);
    }

    function request(target: HTMLElement, delay: number) {
      if (current === target && open) {
        window.clearTimeout(timer);
        return;
      }
      dismiss();
      current = target;
      timer = window.setTimeout(() => {
        if (!target.isConnected) return;
        open = true;
        setAnchor(target);
      }, delay);
    }

    document.addEventListener('pointerover', (event) => {
      if (event.pointerType === 'touch') return;
      if (insideTooltip(event.target)) {
        window.clearTimeout(timer);
        return;
      }
      const target = controlAt(event.target);
      if (target && target !== controlAt(event.relatedTarget)) request(target, 420);
    }, { signal });
    document.addEventListener('pointerout', (event) => {
      if (!current || (controlAt(event.target) !== current && !insideTooltip(event.target))) return;
      if (controlAt(event.relatedTarget) === current || insideTooltip(event.relatedTarget)) return;
      if (document.activeElement === current && current.matches(':focus-visible')) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(dismiss, open ? 150 : 0);
    }, { signal });
    document.addEventListener('focusin', (event) => {
      const target = controlAt(event.target);
      if (keyboardFocus && target?.matches(':focus-visible')) request(target, 0);
    }, { signal });
    document.addEventListener('focusout', (event) => {
      if (controlAt(event.target) === current) dismiss();
    }, { signal });
    document.addEventListener('keydown', (event) => {
      keyboardFocus = true;
      if (event.key !== 'Escape' || !current) return;
      // Dismissing a focused hint should not also trigger an editor shortcut.
      if (open && document.activeElement === current && current.matches(':focus-visible') &&
          !current.matches('input, select, textarea')) event.stopPropagation();
      dismiss();
    }, { capture: true, signal });
    document.addEventListener('pointerdown', () => {
      keyboardFocus = false;
      dismiss();
    }, { signal });
    document.addEventListener('scroll', () => {
      // Scrolling can dispatch after pointerover when bringing a control into view.
      // Preserve its pending hint if that control is now under the pointer.
      if (open || !current?.matches(':hover')) dismiss();
    }, { capture: true, signal });
    window.addEventListener('resize', dismiss, { signal });
    return () => {
      events.abort();
      window.clearTimeout(timer);
    };
  }, []);

  useLayoutEffect(() => {
    if (!anchor || !bubble.current) return;
    const { left, bottom, top, width, height } = anchor.getBoundingClientRect();
    const { offsetWidth, offsetHeight } = bubble.current;
    const margin = 8;
    const dock = anchor.closest('.sidebar, .dock-grip');
    const beside = (dock?.getBoundingClientRect().left ?? left) - offsetWidth - 7;
    const useSide = dock && beside >= margin;
    const x = useSide ? beside :
      Math.max(margin, Math.min(left + (width - offsetWidth) / 2, window.innerWidth - offsetWidth - margin));
    const below = bottom + 6;
    const y = useSide
      ? Math.max(margin, Math.min(top + (height - offsetHeight) / 2, window.innerHeight - offsetHeight - margin))
      : below + offsetHeight <= window.innerHeight - margin ? below : Math.max(margin, top - offsetHeight - 6);
    bubble.current.style.left = x + 'px';
    bubble.current.style.top = y + 'px';
  }, [anchor]);

  const description = anchor?.dataset.tooltip;
  return description ? createPortal(<div ref={bubble} id={tooltipId} className="control-tooltip"
    role="tooltip">{description}</div>, document.body) : null;
}

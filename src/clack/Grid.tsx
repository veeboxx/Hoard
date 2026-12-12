// A tile grid you arrange by hand: drag a tile by its title bar, pull its corner to resize.
// Twelve columns; tiles snap to the grid and the others slide out of the way with a spring.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { COLS, settle, type TileSpec } from '../core/live';
import type { TilePlace } from '../core/types';

export const GAP = 16;
export const ROW = 44;

export type TileSize = 's' | 'm' | 'l';
export const sizeOf = (t: { w: number; h: number }): TileSize => (t.h <= 2 || t.w * t.h <= 4 ? 's' : t.w >= 5 && t.h >= 5 ? 'l' : 'm');

export interface TileView { title: ReactNode; body: ReactNode; tone?: string; menu?: ReactNode; font?: string; scale?: number }

interface Drag { i: string; mode: 'move' | 'resize'; px: number; py: number; dx: number; dy: number; orig: TilePlace; preview: TilePlace[] }

export function Grid({ layout, specs, arranging, onCommit, render }: {
  layout: TilePlace[];
  specs: TileSpec[];
  arranging: boolean;
  onCommit: (l: TilePlace[]) => void;
  render: (id: string, size: TileSize, place: TilePlace) => TileView | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [landed, setLanded] = useState<string | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { if (!landed) return; const t = setTimeout(() => setLanded(null), 600); return () => clearTimeout(t); }, [landed]);

  const colW = (width - GAP * (COLS - 1)) / COLS;
  const px = (t: TilePlace) => ({ left: t.x * (colW + GAP), top: t.y * (ROW + GAP), width: t.w * colW + (t.w - 1) * GAP, height: t.h * ROW + (t.h - 1) * GAP });
  const shown = drag?.preview ?? layout;
  const rows = Math.max(0, ...shown.map((t) => t.y + t.h));

  const start = (e: React.PointerEvent, i: string, mode: Drag['mode']) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, input, select, a, textarea')) return;
    e.preventDefault();
    const orig = layout.find((t) => t.i === i);
    if (!orig) return;
    const spec = specs.find((s) => s.i === i);
    let cur: Drag = { i, mode, px: e.clientX, py: e.clientY, dx: 0, dy: 0, orig, preview: layout };
    setDrag(cur);
    document.body.classList.add(mode === 'move' ? 'grabbing' : 'resizing');
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - cur.px;
      const dy = ev.clientY - cur.py;
      const cx = Math.round(dx / (colW + GAP));
      const cy = Math.round(dy / (ROW + GAP));
      let next: TilePlace;
      if (mode === 'move') next = { ...orig, x: Math.max(0, Math.min(COLS - orig.w, orig.x + cx)), y: Math.max(0, orig.y + cy) };
      else next = { ...orig, w: Math.max(spec?.minW ?? 2, Math.min(COLS - orig.x, orig.w + cx)), h: Math.max(spec?.minH ?? 2, orig.h + cy) };
      const moved = next.x !== orig.x || next.y !== orig.y || next.w !== orig.w || next.h !== orig.h;
      cur = { ...cur, dx, dy, preview: moved ? settle(layout.map((t) => (t.i === i ? next : t)), i) : layout };
      setDrag(cur);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('grabbing', 'resizing');
      if (cur.preview !== layout) onCommit(cur.preview);
      setLanded(i);
      setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div ref={box} className={`grid ${arranging ? 'arranging' : ''} ${drag ? 'dragging' : ''}`} style={{ height: rows * (ROW + GAP) - GAP }}>
      {drag && (() => { const t = drag.preview.find((x) => x.i === drag.i)!; const p = px(t); return <div className="tile-ghost" style={{ transform: `translate(${p.left}px, ${p.top}px)`, width: p.width, height: p.height }} />; })()}
      {shown.map((t, n) => {
        const held = drag?.i === t.i;
        const view = render(t.i, sizeOf(t), t);
        if (!view) return null;
        let p = px(t);
        if (held && drag) {
          const o = px(drag.orig);
          const spec = specs.find((s) => s.i === t.i);
          p = drag.mode === 'move'
            ? { ...o, left: o.left + drag.dx, top: o.top + drag.dy }
            : { ...o, width: Math.max((spec?.minW ?? 2) * colW, o.width + drag.dx), height: Math.max((spec?.minH ?? 2) * ROW, o.height + drag.dy) };
        }
        return (
          <section key={t.i} data-size={sizeOf(t)} data-w={t.w} data-h={t.h} data-font={view.font ?? 'clean'}
            className={`tile ${view.tone ?? ''} ${held ? `held ${drag?.mode}` : ''} ${landed === t.i ? 'landed' : ''}`}
            style={{ transform: `translate(${p.left}px, ${p.top}px)`, width: p.width, height: p.height, ['--n' as string]: n, ['--scale' as string]: view.scale ?? 1 }}>
            <header className="tile-head" onPointerDown={(e) => start(e, t.i, 'move')} title="Drag to move">
              <span className="tile-title">{view.title}</span>
              {view.menu}
              <svg className="grip" viewBox="0 0 12 12" aria-hidden><g fill="currentColor"><circle cx="3" cy="3" r="1.1" /><circle cx="9" cy="3" r="1.1" /><circle cx="3" cy="9" r="1.1" /><circle cx="9" cy="9" r="1.1" /><circle cx="6" cy="6" r="1.1" /></g></svg>
            </header>
            <div className="tile-body">{view.body}</div>
            <div className="tile-corner" onPointerDown={(e) => start(e, t.i, 'resize')} title="Drag to resize" aria-hidden />
          </section>
        );
      })}
    </div>
  );
}

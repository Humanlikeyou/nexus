import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { cx } from "./shared";
import "./Field.css";

/** Where a floating layer mounts: inside an open modal <dialog> (the top layer) when the anchor is in one, else <body>. */
export function layerHost(anchor: HTMLElement | null): HTMLElement {
  const dialog = anchor?.closest("dialog");
  return dialog instanceof HTMLElement ? dialog : document.body;
}

/**
 * Positions a fixed layer under (or, near the bottom of the window, over) an anchor, and keeps it there on
 * scroll and resize. Fixed positioning works in WebKit 16 without the Popover API. The position is written
 * straight to the layer's style (no re-render per scroll).
 */
export function useAnchoredLayer(anchor: RefObject<HTMLElement | null>, open: boolean, { matchWidth = true, gap = 5 } = {}) {
  const layer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const a = anchor.current; const el = layer.current; if (!a || !el) return;
      const r = a.getBoundingClientRect();
      const h = el.offsetHeight; const w = Math.max(el.offsetWidth, r.width);
      const below = r.bottom + gap + h <= window.innerHeight - 8 || r.top - gap - h < 8;
      el.style.top = `${below ? r.bottom + gap : r.top - gap - h}px`;
      el.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
      if (matchWidth) el.style.minWidth = `${r.width}px`;
      el.style.visibility = "visible";
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, anchor, gap, matchWidth]);
  return { layer, style: HIDDEN };
}
const HIDDEN: CSSProperties = { visibility: "hidden", top: 0, left: 0 };

/** Closes a layer on a press outside both the anchor and the layer. */
export function useOutsidePress(open: boolean, refs: Array<RefObject<HTMLElement | null>>, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && refs.some((r) => r.current?.contains(t))) return;
      onClose();
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [open, refs, onClose]);
}

export type PopoverProps = {
  /** The button that opens it; gets aria-expanded and aria-controls. */
  trigger: (props: { ref: RefObject<HTMLButtonElement | null>; "aria-expanded": boolean; "aria-controls": string; "aria-haspopup": "dialog"; onClick: () => void }) => ReactNode;
  /** Accessible name of the popover panel. */
  label: string;
  children: ReactNode;
  className?: string;
};

/** A small vibrancy panel anchored to a button (a macOS popover). Esc or a press outside closes it. */
export function Popover({ trigger, label, children, className }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement | null>(null);
  const id = useId();
  const { layer, style } = useAnchoredLayer(btn, open, { matchWidth: false });
  const [host, setHost] = useState<HTMLElement | null>(null);
  useOutsidePress(open, [btn, layer], () => setOpen(false));
  return (
    <>
      {trigger({ ref: btn, "aria-expanded": open, "aria-controls": id, "aria-haspopup": "dialog", onClick: () => { setHost(layerHost(btn.current)); setOpen((o) => !o); } })}
      {open && host && createPortal(
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Esc closes the popover, as on macOS
        <div ref={layer} id={id} role="dialog" aria-label={label} className={cx("ui-popover", className)} style={style}
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); setOpen(false); btn.current?.focus(); } }}>
          {children}
        </div>, host)}
    </>
  );
}

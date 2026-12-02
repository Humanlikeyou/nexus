import type { ReactNode } from "react";
import { Dialog } from "./Dialog";
import { cx } from "./shared";
import "./Dialog.css";

/** A form sheet (macOS): a content-only Dialog, wider, with the form's own Save and Cancel. Esc closes it. */
export function Sheet({ open, title, onClose, children, className }: { open: boolean; title: string; onClose: () => void; children: ReactNode; className?: string }) {
  return <Dialog open={open} title={title} onCancel={onClose} className={cx("ui-sheet", className)}>{open ? children : null}</Dialog>;
}

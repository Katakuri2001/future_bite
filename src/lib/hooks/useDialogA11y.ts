"use client";

import { useEffect, useRef } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

type Options = {
  open: boolean;
  onClose: () => void;
  /** Ref to the dialog container element. */
  containerRef: React.RefObject<HTMLElement | null>;
  /** When true, focus first focusable on open. Defaults to true. */
  initialFocus?: boolean;
};

/**
 * Minimal dialog a11y: Escape to close, focus trap, and focus restore on close.
 * Works both for dialogs that stay mounted (toggle `open`) and ones that
 * unmount when closed (conditionally rendered).
 */
export function useDialogA11y({ open, onClose, containerRef, initialFocus = true }: Options) {
  const previousFocus = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    wasOpen.current = true;
    if (!previousFocus.current) {
      previousFocus.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }

    const container = containerRef.current;
    let raf = 0;
    if (initialFocus && container) {
      raf = window.requestAnimationFrame(() => {
        const first = container.querySelector<HTMLElement>(FOCUSABLE);
        (first ?? container).focus();
      });
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const el = containerRef.current;
      if (!el) return;
      const focusables = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (n) => !n.hasAttribute("disabled") && n.tabIndex !== -1 && !n.getAttribute("aria-hidden")
      );
      if (focusables.length === 0) {
        e.preventDefault();
        el.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (active === first || !el.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener("keydown", handleKeyDown);
      // Restore focus when the dialog closes (open -> false) or unmounts.
      const prev = previousFocus.current;
      previousFocus.current = null;
      wasOpen.current = false;
      if (prev && document.contains(prev)) {
        // Defer so the closing render settles (esp. when unmounting).
        window.requestAnimationFrame(() => {
          if (document.contains(prev)) prev.focus();
        });
      }
    };
  }, [open, containerRef, initialFocus]);
}

import { useEffect, useRef } from 'react';

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea, [tabindex="0"]';

const openDialogs: { close: { current: () => void }; address: string }[] = [];

/** For the Back button. Returns the address at which the dialog was opened, or null when none is open. */
export function closeTopDialog(): string | null {
  const top = openDialogs.at(-1);
  top?.close.current();
  return top?.address ?? null;
}

/** Closes on Escape, keeps the keyboard inside the dialog, and gives focus back when it closes. */
export function useDialog(open: boolean, onClose: () => void) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
      if (e.key !== 'Tab' || !panel.current) return;
      const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
      const first = items[0];
      const last = items.at(-1);
      const at = document.activeElement;
      if (e.shiftKey ? at === first || at === panel.current : at === last) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    const entry = { close, address: window.location.href };
    openDialogs.push(entry);
    return () => {
      openDialogs.splice(openDialogs.indexOf(entry), 1);
      document.removeEventListener('keydown', onKey);
      before?.focus();
    };
  }, [open]);

  return panel;
}

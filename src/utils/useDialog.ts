import { useEffect, useRef } from 'react';

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea, [tabindex="0"]';

const openDialogs: { current: () => void }[] = [];

/** For the Back button. False when no dialog is open. */
export function closeTopDialog(): boolean {
  const top = openDialogs.at(-1);
  top?.current();
  return top !== undefined;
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
    openDialogs.push(close);
    return () => {
      openDialogs.splice(openDialogs.indexOf(close), 1);
      document.removeEventListener('keydown', onKey);
      before?.focus();
    };
  }, [open]);

  return panel;
}

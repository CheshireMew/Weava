import { useLayoutEffect, useRef, type ReactNode, type ClipboardEventHandler, type DragEventHandler } from 'react';

export function Dialog({ children, label, className = 'modal', onClose, dismissible = true, onPaste, onDragOver, onDrop }: {
  children: ReactNode;
  label: string;
  className?: string;
  onClose: () => void;
  dismissible?: boolean;
  onPaste?: ClipboardEventHandler<HTMLDialogElement>;
  onDragOver?: DragEventHandler<HTMLDialogElement>;
  onDrop?: DragEventHandler<HTMLDialogElement>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      dialog.close();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={ref} className={className} aria-label={label} onPaste={onPaste} onDragOver={onDragOver} onDrop={onDrop} onCancel={(event) => {
    event.preventDefault();
    event.stopPropagation();
    if (dismissible) onClose();
  }}>{children}</dialog>;
}

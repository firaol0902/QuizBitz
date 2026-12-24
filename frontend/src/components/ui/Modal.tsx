import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/** Mount to open. The native dialog provides focus trapping, Escape and focus restoration. */
export function Modal({ title, onClose, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  // Layout effect: its cleanup runs while the dialog is still in the document, which the browser
  // needs in order to give focus back to the element that opened it.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="m-auto w-[min(28rem,calc(100%-2rem))] animate-pop rounded-3xl border border-line
        bg-surface p-6 text-white backdrop:bg-black/70"
    >
      <h2 id={titleId} className="mb-3 text-2xl font-black">
        {title}
      </h2>
      {children}
    </dialog>
  );
}

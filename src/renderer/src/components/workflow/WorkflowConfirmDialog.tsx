import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { TriangleAlert } from 'lucide-react';
import { useT } from '../../store/useParliamentStore';

export interface ConfirmDialogState {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
}

export function WorkflowConfirmDialog({ dialog, onCancel }: { dialog: ConfirmDialogState; onCancel: () => void }) {
  const t = useT();
  const titleId = useId();
  const descriptionId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement;
    cancel.current?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      } else if (event.key === 'Tab') {
        const next = document.activeElement === cancel.current ? confirm.current : cancel.current;
        event.preventDefault();
        next?.focus();
      }
    };
    document.addEventListener('keydown', handleKey, true);
    return () => {
      document.removeEventListener('keydown', handleKey, true);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [onCancel]);

  return createPortal(
    <div className="anim-fade-in fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/30 p-4 backdrop-blur-[2px]"
      onClick={event => { if (event.target === event.currentTarget) onCancel(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId}
        className="anim-pop-in surface-float w-full max-w-sm rounded-2xl p-5">
        <div className="flex items-start gap-3">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${dialog.destructive ? 'bg-rose-50 border-rose-200/75 text-rose-600' : 'bg-amber-50 border-amber-200/80 text-amber-600'}`}>
            <TriangleAlert size={16} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 id={titleId} className="text-[14.5px] font-semibold tracking-[-0.015em] text-zinc-950">{dialog.title}</h2>
            <div id={descriptionId} className="mt-1 break-words text-[12.5px] leading-relaxed text-zinc-500">{dialog.description}</div>
          </div>
        </div>
        <div className="mt-5 flex items-center justify-end gap-2">
          <button ref={cancel} type="button" onClick={onCancel}
            className="btn-secondary cursor-pointer rounded-xl px-3.5 py-2 text-[12px] font-medium">
            {dialog.cancelLabel ?? t('common.cancel')}
          </button>
          <button ref={confirm} type="button" onClick={dialog.onConfirm}
            className={`cursor-pointer rounded-xl px-3.5 py-2 text-[12px] font-medium text-white transition-all ${dialog.destructive ? 'bg-rose-600 hover:bg-rose-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.15),0_1px_2px_rgba(225,29,72,0.28)]' : 'btn-primary'}`}>
            {dialog.confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

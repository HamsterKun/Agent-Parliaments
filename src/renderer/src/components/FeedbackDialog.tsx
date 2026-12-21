import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { CheckCircle2, ImagePlus, LoaderCircle, X } from 'lucide-react';
import { create } from 'zustand';
import type { FeedbackImage } from '@shared/types';
import { useT } from '../store/useParliamentStore';
import { AppLogo } from './AppLogo';

const MAX_IMAGES = 4;
const MAX_TEXT = 5000;
/** Screenshots above this size, or wider than MAX_EDGE, are re-encoded as JPEG before upload */
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_EDGE = 2560;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

export const useFeedbackStore = create<{ open: boolean; show: () => void; hide: () => void }>(set => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}));

interface Shot extends FeedbackImage { id: string; url: string }

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** A pasted screenshot, made small enough to upload: large ones are scaled down and saved as JPEG */
async function prepareImage(file: Blob): Promise<Shot> {
  let blob = file;
  const bitmap = await createImageBitmap(file).catch(() => undefined);
  if (bitmap && (file.size > MAX_IMAGE_BYTES || Math.max(bitmap.width, bitmap.height) > MAX_EDGE)) {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(result => result ? resolve(result) : reject(new Error('encode')), 'image/jpeg', 0.86));
  }
  bitmap?.close();
  const url = await readAsDataUrl(blob);
  return { id: crypto.randomUUID(), url, type: blob.type, data: url.slice(url.indexOf(',') + 1) };
}

export function FeedbackDialog() {
  const t = useT();
  const open = useFeedbackStore(state => state.open);
  const hide = useFeedbackStore(state => state.hide);
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [shots, setShots] = useState<Shot[]>([]);
  const [includeLog, setIncludeLog] = useState(true);
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState('');
  const [available, setAvailable] = useState(true);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!open) return;
    void window.parliaments.feedbackAvailable().then(setAvailable, () => setAvailable(false));
    if (!dialog.current?.open) dialog.current?.showModal();
    // showModal focuses the first button (close); start in the text instead
    field.current?.focus();
  }, [open]);

  useEffect(() => {
    if (state !== 'sent') return;
    const timer = setTimeout(() => dialog.current?.close(), 1600);
    return () => clearTimeout(timer);
  }, [state]);

  const addFiles = async (files: Blob[]) => {
    const images = files.filter(file => IMAGE_TYPES.includes(file.type));
    if (!images.length) return;
    setError('');
    const room = MAX_IMAGES - shots.length;
    if (images.length > room) setError(t('feedback.error.tooManyImages', { max: MAX_IMAGES }));
    const prepared = await Promise.all(images.slice(0, Math.max(0, room)).map(file => prepareImage(file).catch(() => undefined)));
    setShots(current => [...current, ...prepared.filter((shot): shot is Shot => Boolean(shot))].slice(0, MAX_IMAGES));
  };

  const handlePaste = (event: ClipboardEvent) => {
    const files = [...event.clipboardData.items].filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(Boolean) as File[];
    if (!files.some(file => IMAGE_TYPES.includes(file.type))) return;
    event.preventDefault();
    void addFiles(files);
  };

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void addFiles([...event.dataTransfer.files]);
  };

  const reset = () => {
    setText('');
    setShots([]);
    setIncludeLog(true);
    setState('idle');
    setError('');
  };

  const submit = async () => {
    if (state !== 'idle') return;
    if (!text.trim() && !shots.length) {
      setError(t('feedback.error.empty'));
      return;
    }
    setState('sending');
    setError('');
    try {
      await window.parliaments.submitFeedback({ text, includeLog, images: shots.map(({ type, data }) => ({ type, data })) });
      setState('sent');
    } catch (failure) {
      setState('idle');
      setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(failure));
    }
  };

  // Stays mounted while closed, so a draft survives closing the dialog
  return (
    <dialog ref={dialog} aria-labelledby="feedback-title"
      onClose={() => { hide(); if (state === 'sent') reset(); }}
      onCancel={event => { if (state === 'sending') event.preventDefault(); }}
      className="app-no-drag surface-float anim-pop-in m-auto w-[520px] max-w-[92vw] rounded-2xl text-zinc-900 backdrop:bg-zinc-950/15 backdrop:backdrop-blur-[3px]">
      {/* Same header as the release notes dialog: the app's mark, its wordmark, then the title */}
      <header className="flex items-center gap-3 px-5 pt-5 pb-4">
        <AppLogo className="size-10 shrink-0" />
        <div className="min-w-0 flex-1">
          <span className="brand-wordmark text-zinc-500">Agent Parliaments</span>
          <h2 id="feedback-title" className="text-base font-semibold leading-snug tracking-[-0.01em]">{t('feedback.title')}</h2>
        </div>
        <button type="button" aria-label={t('common.close')} disabled={state === 'sending'} onClick={() => dialog.current?.close()}
          className="cursor-pointer self-start rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 disabled:cursor-default disabled:opacity-40">
          <X size={15} />
        </button>
      </header>

      {state === 'sent' ? (
        <div className="flex flex-col items-center gap-2 px-5 pt-6 pb-10 text-center">
          <CheckCircle2 size={30} className="text-emerald-500" />
          <p className="text-sm font-medium text-zinc-800">{t('feedback.thanks')}</p>
        </div>
      ) : (
        <>
          <div className="px-5">
            <div onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={handleDrop}
              className={`rounded-xl border bg-white transition-colors focus-within:border-zinc-300 focus-within:ring-2 focus-within:ring-zinc-900/5 ${
                dragging ? 'border-sky-300 bg-sky-50/40' : 'border-zinc-200'
              }`}>
              <textarea ref={field} value={text} maxLength={MAX_TEXT} rows={7} disabled={state === 'sending'}
                onChange={event => setText(event.target.value)} onPaste={handlePaste}
                onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void submit(); }}
                placeholder={t('feedback.placeholder')}
                className="block w-full resize-none rounded-t-xl bg-transparent px-3.5 pt-3 pb-2 text-[13px] leading-relaxed text-zinc-900 placeholder:text-zinc-400 focus:outline-none" />
              {shots.length > 0 && (
                <div className="flex flex-wrap gap-2 px-3.5 pb-2">
                  {shots.map(shot => (
                    <div key={shot.id} className="group/shot relative size-16 overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50">
                      <img src={shot.url} alt="" className="size-full object-cover" />
                      <button type="button" aria-label={t('feedback.removeImage')} title={t('feedback.removeImage')} disabled={state === 'sending'}
                        onClick={() => setShots(current => current.filter(item => item.id !== shot.id))}
                        className="absolute top-0.5 right-0.5 grid size-5 cursor-pointer place-items-center rounded-full bg-zinc-900/70 text-white opacity-0 transition-opacity group-hover/shot:opacity-100 focus:opacity-100">
                        <X size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex items-center justify-between gap-2 border-t border-zinc-100 px-2.5 py-1.5">
                <button type="button" disabled={state === 'sending' || shots.length >= MAX_IMAGES} onClick={() => picker.current?.click()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 disabled:cursor-default disabled:opacity-40">
                  <ImagePlus size={14} />{t('feedback.addImage')}
                </button>
                <span className="truncate text-[11px] text-zinc-400">{t('feedback.imageHint', { max: MAX_IMAGES })}</span>
                <span className="kbd-meta shrink-0 text-[11px] text-zinc-400">{t('feedback.count', { count: text.length, max: MAX_TEXT })}</span>
              </div>
              <input ref={picker} type="file" accept={IMAGE_TYPES.join(',')} multiple hidden
                onChange={event => { void addFiles([...(event.target.files ?? [])]); event.target.value = ''; }} />
            </div>

            <label className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-xl px-1 py-1">
              <input type="checkbox" checked={includeLog} disabled={state === 'sending'} onChange={event => setIncludeLog(event.target.checked)}
                className="mt-0.5 size-3.5 shrink-0 cursor-pointer accent-zinc-900" />
              <span className="min-w-0">
                <span className="block text-[12.5px] font-medium text-zinc-800">{t('feedback.includeLog')}</span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-zinc-500">{t('feedback.logHint')}</span>
              </span>
            </label>
            {(error || !available) && (
              <p role="alert" className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error || t('feedback.unavailable')}</p>
            )}
          </div>
          <footer className="flex items-center justify-between gap-3 p-5 pt-4">
            <p className="min-w-0 text-[11.5px] text-zinc-500">{t('feedback.subtitle')}</p>
            <button type="button" onClick={() => void submit()} disabled={state === 'sending' || !available}
              className="btn-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-60">
              {state === 'sending' && <LoaderCircle size={13} className="animate-spin" />}
              {state === 'sending' ? t('feedback.sending') : t('feedback.submit')}
            </button>
          </footer>
        </>
      )}
    </dialog>
  );
}

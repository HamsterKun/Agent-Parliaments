import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { ImagePlus, LoaderCircle, Pencil, X } from 'lucide-react';
import { BUILTIN_AVATARS, validAvatar } from '@shared/avatars';
import type { MemberConfig } from '@shared/types';
import { useParliamentStore, useT } from '../store/useParliamentStore';
import { useAvatarStore, type UploadedPicture } from '../store/useAvatarStore';
import { MemberAvatar } from './MemberAvatar';
import { WorkflowConfirmDialog } from './workflow/WorkflowConfirmDialog';

const GAP = 6;
const MARGIN = 8;
/** Twice the largest size a member is shown at */
const PICTURE_SIZE = 192;

/** The middle square of a picture, small enough to live in the session file */
async function squarePicture(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    // An SVG may state no size of its own
    const width = image.naturalWidth || PICTURE_SIZE;
    const height = image.naturalHeight || PICTURE_SIZE;
    const side = Math.min(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = PICTURE_SIZE;
    const context = canvas.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, PICTURE_SIZE, PICTURE_SIZE);
    return canvas.toDataURL('image/webp', 0.9);
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface AvatarPickerProps {
  member: MemberConfig;
  onChange: (avatar: string | null) => void;
}

/** A member's picture, which opens the choice of another: the engine's logo, one that comes with the app, or the user's own */
export function AvatarPicker({ member, onChange }: AvatarPickerProps) {
  const t = useT();
  const setError = useParliamentStore(state => state.setError);
  const [open, setOpen] = useState(false);
  const [reading, setReading] = useState(false);
  const { pictures, add, remove } = useAvatarStore();
  // The menu waits out of sight while the user confirms
  const [deleting, setDeleting] = useState<UploadedPicture | null>(null);
  const cancelDeleting = useCallback(() => setDeleting(null), []);
  const [position, setPosition] = useState<CSSProperties>();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const avatar = validAvatar(member.avatar);

  const close = (refocus = true) => {
    setOpen(false);
    setPosition(undefined);
    if (refocus) trigger.current?.focus();
  };
  const choose = (next: string | null) => {
    close();
    if (next !== (avatar ?? null)) onChange(next);
  };
  const upload = async (picked: File | undefined) => {
    if (!picked) return;
    setReading(true);
    try {
      const data = await squarePicture(picked);
      add({ name: picked.name.replace(/\.[^.]+$/, ''), data });
      choose(data);
    } catch {
      close();
      setError(t('avatar.unreadable', { name: picked.name }));
    } finally {
      setReading(false);
    }
  };

  // In a portal, so the panel that scrolls cannot cut it off; upward when there is no room below
  useLayoutEffect(() => {
    if (!open || !trigger.current || !menu.current) return;
    const rect = trigger.current.getBoundingClientRect();
    const { offsetHeight: height, offsetWidth: width } = menu.current;
    const upward = rect.bottom + GAP + height + MARGIN > window.innerHeight && rect.top > height + GAP + MARGIN;
    setPosition({
      left: Math.max(MARGIN, Math.min(rect.left, window.innerWidth - width - MARGIN)),
      top: upward ? rect.top - GAP - height : rect.bottom + GAP,
    });
  }, [open, pictures.length]);

  useEffect(() => {
    if (!open || !position) return;
    menu.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, [open, position]);

  useEffect(() => {
    if (!open || deleting) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !trigger.current?.contains(target)) close(false);
    };
    const resize = () => close(false);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('scroll', outside, true);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('scroll', outside, true);
      window.removeEventListener('resize', resize);
    };
  }, [open, deleting]);

  const options: { value: string | null; name: string; picture?: UploadedPicture }[] = [
    { value: null, name: t('avatar.engine') },
    ...BUILTIN_AVATARS.map(id => ({ value: `builtin:${id}`, name: t(`avatar.builtin.${id}`) })),
    ...pictures.map(picture => ({ value: picture.data, name: picture.name, picture })),
  ];

  return (
    <>
      <button ref={trigger} type="button" onClick={() => (open ? close() : setOpen(true))} aria-haspopup="menu" aria-expanded={open}
        title={t('avatar.change')} aria-label={`${t('avatar.change')} · ${member.displayName}`}
        className="group/avatar relative mt-0.5 flex shrink-0 cursor-pointer rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-zinc-400">
        <MemberAvatar avatar={avatar} harnessId={member.harnessId} size="md" />
        <span className={`absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-600 shadow-sm transition-opacity ${
          open ? 'opacity-100' : 'opacity-0 group-hover/avatar:opacity-100 group-focus-visible/avatar:opacity-100'}`}>
          <Pencil className="h-2 w-2" />
        </span>
      </button>
      {open && createPortal(
        <div ref={menu} role="menu" aria-label={t('avatar.change')}
          onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } }}
          style={{ position: 'fixed', visibility: position && !deleting ? 'visible' : 'hidden', left: 0, top: 0, ...position }}
          className="anim-pop-in surface-float z-[90] w-[216px] rounded-2xl p-2.5">
          <div className="-m-1 grid max-h-[272px] grid-cols-3 gap-1 overflow-y-auto p-1">
            {options.map(({ value, name, picture }) => {
              const selected = value === (avatar ?? null);
              return (
                <div key={value ?? 'engine'} className="group/option relative min-w-0">
                  <button type="button" role="menuitemradio" aria-checked={selected} title={picture && name} onClick={() => choose(value)}
                    className={`flex w-full min-w-0 cursor-pointer flex-col items-center gap-1.5 rounded-xl px-1 pb-1.5 pt-2 transition-colors ${
                      selected ? 'bg-zinc-100/90' : 'hover:bg-zinc-50'}`}>
                    <MemberAvatar avatar={value ?? undefined} harnessId={member.harnessId} size="lg"
                      className={selected ? 'ring-2 ring-zinc-900 ring-offset-1 ring-offset-white' : ''} />
                    <span className={`w-full truncate text-center text-[10.5px] ${selected ? 'font-medium text-zinc-950' : 'text-zinc-600'}`}>{name}</span>
                  </button>
                  {picture && (
                    <button type="button" role="menuitem" title={t('avatar.delete')} aria-label={`${t('avatar.delete')} · ${name}`} onClick={() => setDeleting(picture)}
                      className="absolute right-1 top-0.5 flex h-[18px] w-[18px] cursor-pointer items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-500 opacity-0 shadow-sm transition-all hover:border-rose-200 hover:text-rose-600 focus-visible:opacity-100 group-hover/option:opacity-100">
                      <X className="h-2.5 w-2.5" strokeWidth={2.5} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <button type="button" role="menuitem" disabled={reading} onClick={() => file.current?.click()}
            className="btn-secondary mt-2 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium">
            {reading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}
            {t('avatar.upload')}
          </button>
          <p className="mt-2 px-1 text-center text-[10.5px] leading-relaxed text-zinc-500">{t('avatar.scope')}</p>
          <input ref={file} type="file" accept="image/*" className="hidden"
            onChange={event => { void upload(event.target.files?.[0]); event.target.value = ''; }} />
        </div>,
        document.body,
      )}
      {deleting && (
        <WorkflowConfirmDialog
          dialog={{
            title: t('avatar.delete.title', { name: deleting.name }),
            description: t('avatar.delete.body'),
            confirmLabel: t('common.delete'),
            destructive: true,
            onConfirm: () => {
              remove(deleting.data);
              setDeleting(null);
            },
          }}
          onCancel={cancelDeleting}
        />
      )}
    </>
  );
}

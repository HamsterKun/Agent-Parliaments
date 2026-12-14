import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Quote, X } from 'lucide-react';
import type { ParliamentSession, TextReference } from '@shared/types';
import { useT } from '../store/useParliamentStore';

interface Jump {
  ref: TextReference;
}

interface References {
  hovered?: TextReference;
  setHovered: (ref?: TextReference) => void;
  jump?: Jump;
  locate: (ref: TextReference) => void;
  finishJump: () => void;
  draft: TextReference[];
  saved: TextReference[];
  setDraft: React.Dispatch<React.SetStateAction<TextReference[]>>;
}

const Context = createContext<References | null>(null);
export const useReferences = () => useContext(Context)!;

export function ReferenceProvider({ session, children, openPanel }: {
  session: ParliamentSession;
  children: ReactNode;
  openPanel: () => void;
}) {
  const [hovered, setHovered] = useState<TextReference>();
  const [jump, setJump] = useState<Jump>();
  const finishJump = useCallback(() => setJump(undefined), []);
  function locate(ref: TextReference) {
    openPanel();
    setJump({ ref });
  }
  const [draft, setDraft] = useState<TextReference[]>([]);
  const saved = useMemo(() => session.messages.flatMap(m => m.references ?? []), [session.messages]);
  return (
    <Context.Provider value={{ draft, saved, setDraft, hovered, setHovered, jump, locate, finishJump }}>
      {children}
    </Context.Provider>
  );
}

export function ReferenceTags({ items, remove }: { items: TextReference[]; remove?: (index: number) => void }) {
  const t = useT();
  const { locate, setHovered } = useReferences();
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((ref, index) => (
        <span key={index} onMouseEnter={() => setHovered(ref)} onMouseLeave={() => setHovered()}
          className="inline-flex items-center rounded-lg bg-amber-100/80 text-xs font-medium text-amber-900 ring-1 ring-inset ring-amber-300/45 hover:bg-amber-100">
          <button type="button" className="cursor-pointer rounded-lg px-2 py-1" onClick={() => locate(ref)}>
            {t('quote.label', { number: index + 1 })}
          </button>
          {remove && <button type="button" className="mr-1 cursor-pointer rounded p-0.5 hover:bg-amber-200"
            aria-label={t('quote.remove', { number: index + 1 })} onClick={() => { setHovered(); remove(index); }}><X size={12} /></button>}
        </span>
      ))}
    </div>
  );
}

// Range.toString counts DOM characters, whereas Selection.toString includes rendered line breaks.
function restore(root: HTMLElement, ref: TextReference): Range | undefined {
  // Diff rows are separate elements. A refresh can insert lines above the selected block.
  let start = ref.start;
  if (ref.source.startsWith('Diff: ')) {
    const text = root.textContent ?? '';
    const selected = ref.text.replace(/[\r\n]/g, '');
    if (text.slice(start, start + ref.length) !== selected) {
      start = text.indexOf(selected);
      if (start < 0 || start !== text.lastIndexOf(selected)) return;
    }
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const end = start + ref.length;
  let offset = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const next = offset + (node.textContent?.length ?? 0);
    if (offset <= start && start < next) range.setStart(node, start - offset);
    if (next >= end) {
      range.setEnd(node, end - offset);
      // A refreshed patch may have moved or replaced the lines under these offsets.
      if (range.toString().replace(/\s/g, '') === ref.text.replace(/\s/g, '')) return range;
      return;
    }
    offset = next;
  }
}

// Center the first line, including both scroll containers of an expanded file diff.
function reveal(range: Range) {
  for (let el = range.startContainer.parentElement; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    const line = range.getClientRects()[0];
    if (!line) return;
    const box = el.getBoundingClientRect();
    if (style.overflowY === 'auto' && el.scrollHeight > el.clientHeight) {
      el.scrollTop += line.top - box.top + (line.height - el.clientHeight) / 2;
    }
    if (style.overflowX === 'auto' && (line.left < box.left || line.left >= box.right)) {
      el.scrollLeft += line.left - box.left - 24;
    }
  }
}

interface Pick {
  x: number;
  y: number;
  reference: TextReference;
}

export function Quotable({ source, content, children }: { source: string; content: string; children: ReactNode }) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState<Pick>();
  const { draft, saved, setDraft, hovered, jump, finishJump } = useReferences();

  useLayoutEffect(() => {
    if (hovered?.source !== source) return;
    const range = restore(root.current!, hovered);
    if (!range) return;
    CSS.highlights.set('quote-hover', new Highlight(range));
    return () => { CSS.highlights.delete('quote-hover'); };
  }, [hovered, source, content]);

  useLayoutEffect(() => {
    if (jump?.ref.source !== source) return;
    const range = restore(root.current!, jump.ref);
    if (range) reveal(range);
    else root.current?.scrollIntoView({ block: 'center' });
    finishJump();
  }, [jump, source, content, finishJump]);

  useLayoutEffect(() => {
    const marks = CSS.highlights.get('quoted') ?? new Highlight();
    const ranges: Range[] = [];
    for (const ref of [...saved, ...draft]) {
      if (ref.source !== source) continue;
      const range = restore(root.current!, ref);
      if (range) {
        marks.add(range);
        ranges.push(range);
      }
    }
    CSS.highlights.set('quoted', marks);
    return () => { for (const range of ranges) marks.delete(range); };
  }, [source, content, saved, draft]);

  useEffect(() => {
    setPick(undefined);
  }, [source, content]);

  useEffect(() => {
    if (!pick) return;
    const close = () => setPick(undefined);
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    document.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', escape);
      document.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [pick]);

  function select(event: React.MouseEvent<HTMLDivElement>) {
    const selection = window.getSelection();
    if (event.button !== 0 || !selection?.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    if (!event.currentTarget.contains(range.commonAncestorContainer)) return;
    const text = selection.toString();
    if (!text.trim()) return;
    const prefix = document.createRange();
    prefix.selectNodeContents(event.currentTarget);
    prefix.setEnd(range.startContainer, range.startOffset);
    setPick({
      x: Math.min(innerWidth - 100, Math.max(100, event.clientX)),
      y: event.clientY < 90 ? event.clientY + 22 : event.clientY - 54,
      reference: { source, text, start: prefix.toString().length, length: range.toString().length },
    });
  }

  function add() {
    if (!pick) return;
    const ref = pick.reference;
    setDraft(list => list.some(item => item.source === source && item.start === ref.start && item.text === ref.text)
      ? [...list] : [...list, ref]);
    window.getSelection()?.removeAllRanges();
    setPick(undefined);
  }

  return (
    <>
      <div ref={root} onMouseUp={select} className="min-w-0 select-text">{children}</div>
      {pick && createPortal(
        <button type="button" onPointerDown={event => { event.preventDefault(); event.stopPropagation(); }} onClick={add}
          style={{ left: pick.x, top: pick.y }}
          className="fixed z-[200] flex -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-xl bg-zinc-900 px-3 py-2 text-xs font-medium text-white shadow-lg hover:bg-zinc-700">
          <Quote size={13} />{t('quote.ask')}
        </button>, document.body)}
    </>
  );
}

import { create } from 'zustand';
import { isUploadedAvatar } from '@shared/avatars';

/** A picture the user uploaded, offered to every member in every chat until they delete it */
export interface UploadedPicture {
  name: string;
  /** A small data URL. A member who is given it keeps a copy of their own. */
  data: string;
}

const PICTURES_KEY = 'ap.avatars.uploaded';

function stored(): UploadedPicture[] {
  try {
    const saved: unknown = JSON.parse(globalThis.localStorage?.getItem(PICTURES_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter(item => typeof item?.name === 'string' && isUploadedAvatar(item.data)) : [];
  } catch {
    return [];
  }
}

interface AvatarState {
  pictures: UploadedPicture[];
  add: (picture: UploadedPicture) => void;
  remove: (data: string) => void;
}

export const useAvatarStore = create<AvatarState>((set, get) => {
  const save = (pictures: UploadedPicture[]) => {
    set({ pictures });
    // Without room to store them they still last until the app closes
    try { localStorage.setItem(PICTURES_KEY, JSON.stringify(pictures)); } catch { /* See above */ }
  };
  return {
    pictures: stored(),
    add: picture => { if (!get().pictures.some(({ data }) => data === picture.data)) save([...get().pictures, picture]); },
    remove: data => save(get().pictures.filter(picture => picture.data !== data)),
  };
});

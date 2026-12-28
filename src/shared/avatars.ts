/** Pictures that come with the app, stored on a member as "builtin:<id>" */
export const BUILTIN_AVATARS = ['young-lady', 'big-fish', 'very-cat', 'dragon-maid'] as const;
export type BuiltinAvatar = (typeof BUILTIN_AVATARS)[number];

/** Uploads are cropped to a small square before they get here, and are kept in the session itself */
const MAX_UPLOAD_LENGTH = 300_000;

export function builtinAvatar(avatar: string | undefined): BuiltinAvatar | undefined {
  return BUILTIN_AVATARS.find(id => avatar === `builtin:${id}`);
}

export const isUploadedAvatar = (avatar: string | undefined): avatar is string =>
  Boolean(avatar && avatar.length <= MAX_UPLOAD_LENGTH && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(avatar));

/** A picture the app can show for a member, or undefined for the engine's own logo */
export function validAvatar(avatar: string | null | undefined): string | undefined {
  return avatar && (builtinAvatar(avatar) || isUploadedAvatar(avatar)) ? avatar : undefined;
}

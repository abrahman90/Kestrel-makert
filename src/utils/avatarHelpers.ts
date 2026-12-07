export const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_AVATAR_DIMENSION = 4000;
export const AVATAR_EXPORT_SIZE = 512; // Server re-encodes center crop to 256x256 PNG

export type SupportedAvatarMime = 'image/png' | 'image/jpeg' | 'image/webp';

/**
 * Detects PNG, JPEG, or WebP strictly from magic bytes (never trusts filename or MIME header).
 */
export function detectImageFormatFromBytes(bytes: Uint8Array): SupportedAvatarMime | null {
  if (bytes.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

export async function validateAvatarFile(
  file: File
): Promise<{ ok: true; mime: SupportedAvatarMime } | { ok: false; error: string }> {
  if (!file || file.size === 0) {
    return { ok: false, error: 'Selected file is empty. Please choose a PNG, JPEG, or WebP image.' };
  }
  if (file.size > MAX_AVATAR_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(2);
    return {
      ok: false,
      error: `Image is too large (${mb} MB). Maximum allowed size is 2 MB.`,
    };
  }

  try {
    const slice = file.slice(0, 16);
    const buffer = await slice.arrayBuffer();
    const header = new Uint8Array(buffer);
    const mime = detectImageFormatFromBytes(header);
    if (!mime) {
      return {
        ok: false,
        error:
          'Unsupported or invalid image file. Only genuine PNG, JPEG, or WebP images are accepted (SVG and renamed files are rejected).',
      };
    }
    return { ok: true, mime };
  } catch {
    return { ok: false, error: 'Could not read the selected file. Please try another image.' };
  }
}

export function getUserInitials(fullName?: string | null, email?: string | null): string {
  const name = (fullName || '').trim();
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return parts[0].slice(0, 2).toUpperCase();
  }
  const mail = (email || '').trim();
  if (mail) {
    return mail.slice(0, 2).toUpperCase();
  }
  return 'KU';
}

const AVATAR_TONES = [
  'bg-[#2962FF]/20 text-[#60A5FA] border-[#2962FF]/35',
  'bg-[#089981]/20 text-[#34D399] border-[#089981]/35',
  'bg-[#AB47BC]/20 text-[#D8B4FE] border-[#AB47BC]/35',
  'bg-[#F0B90B]/20 text-[#FCD34D] border-[#F0B90B]/35',
  'bg-[#06B6D4]/20 text-[#67E8F9] border-[#06B6D4]/35',
  'bg-[#F97316]/20 text-[#FDBA74] border-[#F97316]/35',
];

export function getAvatarToneClass(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

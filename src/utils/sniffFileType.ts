export type SniffedMime =
  | 'image/jpeg'
  | 'image/png'
  | 'image/gif'
  | 'image/webp'
  | 'image/heic'
  | 'image/heif'
  | 'application/pdf';

export interface SniffedType {
  mime: SniffedMime;
}

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs']);
const HEIF_BRANDS = new Set(['mif1', 'msf1']);

/**
 * Detect a file type from its leading bytes. The client-supplied MIME type
 * and filename are never consulted. Returns null for anything unrecognised.
 */
export function sniffFileType(buf: Buffer): SniffedType | null {
  if (buf.length < 4) return null;

  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg' };

  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { mime: 'image/png' };
  }

  const head6 = buf.subarray(0, 6).toString('latin1');
  if (head6 === 'GIF87a' || head6 === 'GIF89a') return { mime: 'image/gif' };

  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf' };

  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') {
    return { mime: 'image/webp' };
  }

  if (buf.length >= 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp') {
    const major = buf.subarray(8, 12).toString('latin1');
    if (HEIC_BRANDS.has(major)) return { mime: 'image/heic' };
    if (HEIF_BRANDS.has(major)) return { mime: 'image/heif' };
  }

  return null;
}

/** True when the buffer looks like UTF-8 text: no NUL bytes and valid UTF-8. */
export function looksLikeText(buf: Buffer): boolean {
  if (buf.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return true;
  } catch {
    return false;
  }
}

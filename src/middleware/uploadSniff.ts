import { Request, Response, NextFunction, RequestHandler } from 'express';
import multer, { MulterError } from 'multer';
import { sniffFileType, looksLikeText, SniffedMime } from '../utils/sniffFileType';

export interface SniffedRequest extends Request {
  sniffedMime?: SniffedMime;
}

export const MB = 1024 * 1024;
/** Anthropic rejects images over 5 MB, so never forward larger ones. */
export const MAX_IMAGE_BYTES = 5 * MB;

interface Options {
  field: string;
  /** Hard limit enforced by multer while streaming. */
  maxBytes: number;
  /** Allowed sniffed types. */
  allowed: SniffedMime[];
  /** Per-type limit, overriding maxBytes (smaller only). */
  perTypeMaxBytes?: Partial<Record<SniffedMime, number>>;
  /** Human-readable list for the 415 message. */
  label: string;
}

function mb(bytes: number): string {
  return `${Math.round(bytes / MB)}MB`;
}

/**
 * Multer upload + magic-byte validation. The client MIME type and filename are
 * ignored; the detected type is exposed as req.sniffedMime.
 */
export function uploadSniffed(opts: Options): RequestHandler[] {
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: opts.maxBytes, files: 1 } });

  const receive: RequestHandler = (req, res, next) => {
    upload.single(opts.field)(req, res, (err: unknown) => {
      if (err instanceof MulterError) {
        res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `File too large. Maximum size is ${mb(opts.maxBytes)}.` : 'Invalid upload' });
        return;
      }
      if (err) {
        res.status(400).json({ error: 'Invalid upload' });
        return;
      }
      next();
    });
  };

  const verify = (req: Request, res: Response, next: NextFunction): void => {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded' });
      return;
    }
    const sniffed = sniffFileType(req.file.buffer);
    if (sniffed && (sniffed.mime === 'image/heic' || sniffed.mime === 'image/heif') && !opts.allowed.includes(sniffed.mime)) {
      res.status(415).json({ error: 'HEIC/HEIF images are not supported. Please export the photo as JPEG or PNG and try again.' });
      return;
    }
    if (!sniffed || !opts.allowed.includes(sniffed.mime)) {
      res.status(415).json({ error: `Unsupported file type. Only ${opts.label} are accepted.` });
      return;
    }
    const limit = opts.perTypeMaxBytes?.[sniffed.mime] ?? opts.maxBytes;
    if (req.file.size > limit) {
      res.status(413).json({ error: `File too large. Maximum size for this type is ${mb(limit)}.` });
      return;
    }
    (req as SniffedRequest).sniffedMime = sniffed.mime;
    next();
  };

  return [receive, verify];
}

/** CSV has no magic bytes: require UTF-8 text that is not a recognised binary format. */
export function uploadCsv(field: string, maxBytes: number): RequestHandler[] {
  const [receive] = uploadSniffed({ field, maxBytes, allowed: [], label: 'CSV files' });
  const verify = (req: Request, res: Response, next: NextFunction): void => {
    if (!req.file) {
      res.status(400).json({ message: 'No file uploaded', error: 'No file uploaded' });
      return;
    }
    if (sniffFileType(req.file.buffer) || !looksLikeText(req.file.buffer)) {
      res.status(415).json({ message: 'Only CSV text files are accepted', error: 'Only CSV text files are accepted' });
      return;
    }
    next();
  };
  return [receive, verify];
}

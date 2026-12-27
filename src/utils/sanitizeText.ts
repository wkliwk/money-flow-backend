// C0/C1 controls, DEL, and bidi override/isolate characters
const CONTROLS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F‪-‮⁦-⁩]/g;
const CONTROLS_WITH_NEWLINE_KEPT = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F‪-‮⁦-⁩]/g;

export const MAX_DESCRIPTION_LENGTH = 200;
export const MAX_CATEGORY_LENGTH = 50;
export const MAX_NOTES_LENGTH = 1000;

/** Strip control characters (tabs and newlines too unless multiline) and trim. */
export function sanitizeText(value: string, multiline = false): string {
  if (multiline) return value.replace(/\r\n?/g, '\n').replace(CONTROLS_WITH_NEWLINE_KEPT, '').trim();
  return value.replace(CONTROLS, '').replace(/[\n\t]/g, ' ').trim();
}

/** Categories additionally lose angle brackets and quotes (they end up in HTML reports). */
export function sanitizeCategory(value: string): string {
  return sanitizeText(value).replace(/[<>"`]/g, '').trim();
}

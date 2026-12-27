const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

/**
 * Neutralise spreadsheet formula injection: a cell that starts with = + - @
 * tab or CR is prefixed with a single quote so Excel/Sheets treat it as text.
 * Plain numbers (including negatives) cannot be formulas and are left alone.
 */
export function csvSafe(value: string): string {
  if (FORMULA_START.test(value) && !PLAIN_NUMBER.test(value)) return `'${value}`;
  return value;
}

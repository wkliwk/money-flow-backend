/** Categories accepted on CSV import without having been used before. */
export const DEFAULT_CATEGORIES = [
  'Food', 'Transport', 'Shopping', 'Entertainment', 'Health',
  'Utilities', 'Groceries', 'Travel', 'Education', 'Dining',
  'Subscriptions', 'Housing', 'Insurance', 'Personal Care', 'Other',
  'Salary', 'Income', 'Gift', 'Investment',
];

/**
 * Map a raw category to a canonical one: case-insensitive match against the
 * defaults and the user's existing categories; anything else becomes 'Other'.
 */
export function resolveCategory(raw: string, userCategories: string[]): string {
  if (!raw) return 'Other';
  const lower = raw.toLowerCase();
  for (const c of [...DEFAULT_CATEGORIES, ...userCategories]) {
    if (c.toLowerCase() === lower) return c;
  }
  return 'Other';
}

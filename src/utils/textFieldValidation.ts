import { body, ValidationChain } from 'express-validator';
import {
  sanitizeText, sanitizeCategory,
  MAX_DESCRIPTION_LENGTH, MAX_CATEGORY_LENGTH, MAX_NOTES_LENGTH,
} from './sanitizeText';

function textField(
  name: string,
  max: number,
  clean: (v: string) => string
): ValidationChain {
  return body(name)
    .optional({ nullable: true })
    .isString().withMessage(`${name} must be a string`)
    .bail()
    .customSanitizer((v: string) => clean(v))
    .isLength({ max }).withMessage(`${name} must be at most ${max} characters`);
}

/** Type, control-character and length checks for free-text expense fields. */
export const textFieldValidation: ValidationChain[] = [
  textField('description', MAX_DESCRIPTION_LENGTH, (v) => sanitizeText(v)),
  textField('item', MAX_DESCRIPTION_LENGTH, (v) => sanitizeText(v)),
  textField('category', MAX_CATEGORY_LENGTH, sanitizeCategory),
  textField('notes', MAX_NOTES_LENGTH, (v) => sanitizeText(v, true)),
];

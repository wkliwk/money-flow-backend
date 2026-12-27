import { body, ValidationChain } from 'express-validator';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_BYTES = 72; // bcrypt ignores input beyond 72 bytes

export const passwordPolicyError = `Password must be at least ${PASSWORD_MIN_LENGTH} characters and at most ${PASSWORD_MAX_BYTES} bytes`;

export const isValidPassword = (value: unknown): boolean =>
  typeof value === 'string' &&
  value.length >= PASSWORD_MIN_LENGTH &&
  Buffer.byteLength(value, 'utf8') <= PASSWORD_MAX_BYTES;

export const passwordRule = (field: string): ValidationChain =>
  body(field).custom(isValidPassword).withMessage(passwordPolicyError);

/** Upper bound only, for login/confirm fields: avoids hashing huge inputs. */
export const passwordMaxRule = (field: string): ValidationChain =>
  body(field)
    .custom((v: unknown) => typeof v === 'string' && v.length > 0 && Buffer.byteLength(v, 'utf8') <= PASSWORD_MAX_BYTES)
    .withMessage('Invalid password');

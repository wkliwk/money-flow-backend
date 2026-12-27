import jwt from 'jsonwebtoken';

export const JWT_ALGORITHM = 'HS256' as const;
export const JWT_EXPIRES_IN = '7d';
export const MIN_JWT_SECRET_LENGTH = 32;

const KNOWN_DEFAULT_SECRETS = [
  'change-this-to-a-long-random-string',
  'local-dev-secret-change-me',
  'test-secret',
  'secret',
  'changeme',
];

export interface AuthTokenPayload {
  userId: string;
  tv?: number;
}

export const assertJwtSecret = (env: NodeJS.ProcessEnv = process.env): void => {
  if (env.NODE_ENV !== 'production') return;
  const secret = env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is required in production');
  }
  if (secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(`JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters in production`);
  }
  const lower = secret.toLowerCase();
  if (KNOWN_DEFAULT_SECRETS.some((d) => lower.includes(d))) {
    throw new Error('JWT_SECRET is a known default value; set a random secret');
  }
};

export const signAuthToken = (userId: string, tokenVersion = 0): string =>
  jwt.sign({ userId, tv: tokenVersion }, process.env.JWT_SECRET as string, {
    algorithm: JWT_ALGORITHM,
    expiresIn: JWT_EXPIRES_IN,
  });

export const verifyAuthToken = (token: string): AuthTokenPayload =>
  jwt.verify(token, process.env.JWT_SECRET as string, {
    algorithms: [JWT_ALGORITHM],
  }) as AuthTokenPayload;

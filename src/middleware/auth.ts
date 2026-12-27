import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { userExists } from '../utils/userExists';

export interface AuthRequest extends Request {
  userId?: string;
  /** JWT `iat` (seconds since epoch) of the token that authenticated this request. */
  tokenIssuedAt?: number;
}

export const protect = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  const token = authHeader.split(' ')[1];

  let decoded: { userId: string; iat?: number };
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET as string) as { userId: string; iat?: number };
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
    return;
  }

  try {
    if (!(await userExists(decoded.userId))) {
      res.status(401).json({ error: 'Invalid or expired token' });
      return;
    }
  } catch (err) {
    console.error('auth middleware user lookup failed:', err);
    res.status(500).json({ error: 'Internal server error' });
    return;
  }

  req.userId = decoded.userId;
  req.tokenIssuedAt = decoded.iat;
  next();
};

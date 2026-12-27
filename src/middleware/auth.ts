import { Request, Response, NextFunction } from 'express';
import { verifyAuthToken } from '../config/jwtConfig';
import { isTokenVersionCurrent } from '../utils/tokenVersion';

export interface AuthRequest extends Request {
  userId?: string;
}

export const protect = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  const token = authHeader.split(' ')[1];

  let decoded: { userId: string; tv?: number };
  try {
    decoded = verifyAuthToken(token);
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
    return;
  }

  try {
    if (!(await isTokenVersionCurrent(decoded.userId, decoded.tv))) {
      res.status(401).json({ error: 'Invalid or expired token' });
      return;
    }
  } catch (err) {
    console.error('auth middleware token version check failed:', err);
    res.status(503).json({ error: 'Service temporarily unavailable' });
    return;
  }

  req.userId = decoded.userId;
  next();
};

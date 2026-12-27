import { Router, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { body, validationResult } from 'express-validator';
import rateLimit from 'express-rate-limit';
import { OAuth2Client } from 'google-auth-library';
import appleSignin from 'apple-signin-auth';
import UserModel from '../models/User';
import { protect, AuthRequest } from '../middleware/auth';
import { deleteAccountAndData } from '../utils/accountDeletion';

const router = Router();

const rateLimitMessage = { error: 'Too many requests, please try again later' };

const isTestWithoutRateLimit = (): boolean =>
  process.env.NODE_ENV === 'test' && process.env.ENABLE_RATE_LIMIT !== 'true';

export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: rateLimitMessage,
  skip: isTestWithoutRateLimit,
});

export const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: rateLimitMessage,
  skip: isTestWithoutRateLimit,
});

export const socialAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: rateLimitMessage,
  skip: isTestWithoutRateLimit,
});

const signToken = (userId: string): string =>
  jwt.sign({ userId }, process.env.JWT_SECRET as string, { expiresIn: '7d' });

// POST /auth/register
router.post(
  '/register',
  registerLimiter,
  [
    body('email').isEmail().normalizeEmail(),
    body('password').isLength({ min: 6 }),
  ],
  async (req: Request, res: Response) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: errors.array()[0].msg });
      return;
    }

    try {
      const { email, password } = req.body as { email: string; password: string };
      const existing = await UserModel.findOne({ email });
      if (existing) {
        res.status(409).json({ error: 'Email already registered' });
        return;
      }
      const user = await UserModel.create({ email, password });
      const token = signToken(user.id as string);
      res.status(201).json({ token });
    } catch (err) {
      console.error('auth.ts:1 failed:', err);
      res.status(500).json({ error: 'Registration failed' });
    }
  }
);

// POST /auth/login
router.post(
  '/login',
  loginLimiter,
  [
    body('email').isEmail().normalizeEmail(),
    body('password').notEmpty(),
  ],
  async (req: Request, res: Response) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: errors.array()[0].msg });
      return;
    }

    try {
      const { email, password } = req.body as { email: string; password: string };
      const user = await UserModel.findOne({ email });
      if (!user || !(await user.comparePassword(password))) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }
      const token = signToken(user.id as string);
      res.json({ token });
    } catch (err) {
      console.error('auth.ts:2 failed:', err);
      res.status(500).json({ error: 'Login failed' });
    }
  }
);

// POST /auth/google
router.post(
  '/google',
  socialAuthLimiter,
  [body('idToken').notEmpty()],
  async (req: Request, res: Response) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'idToken is required' });
      return;
    }

    try {
      const { idToken } = req.body as { idToken: string };
      const clientId = process.env.GOOGLE_CLIENT_ID;
      if (!clientId) {
        res.status(500).json({ error: 'Google OAuth not configured' });
        return;
      }

      const client = new OAuth2Client(clientId);
      const ticket = await client.verifyIdToken({
        idToken,
        audience: clientId,
      });
      const payload = ticket.getPayload();
      if (!payload || !payload.email) {
        res.status(401).json({ error: 'Invalid Google token' });
        return;
      }

      const { email, sub: googleId } = payload;

      // Check if user exists by googleId or email
      let user = await UserModel.findOne({
        $or: [{ googleId }, { email: email.toLowerCase() }],
      });

      if (user) {
        // Link Google account if not already linked
        if (!user.googleId) {
          user.googleId = googleId;
          await user.save();
        }
      } else {
        // Create new OAuth-only user
        user = await UserModel.create({
          email: email.toLowerCase(),
          googleId,
        });
      }

      const token = signToken(user.id as string);
      res.json({ token });
    } catch (err) {
      console.error('auth.ts:3 failed:', err);
      res.status(401).json({ error: 'Google authentication failed' });
    }
  }
);

// POST /auth/apple
router.post(
  '/apple',
  socialAuthLimiter,
  [body('idToken').notEmpty()],
  async (req: Request, res: Response) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'idToken is required' });
      return;
    }

    try {
      const { idToken } = req.body as { idToken: string };
      const clientId = process.env.APPLE_CLIENT_ID;
      if (!clientId) {
        res.status(500).json({ error: 'Apple Sign-In not configured' });
        return;
      }

      const payload = await appleSignin.verifyIdToken(idToken, {
        audience: clientId,
      });

      const { email, sub: appleId } = payload;
      if (!email) {
        res.status(401).json({ error: 'Invalid Apple token' });
        return;
      }

      let user = await UserModel.findOne({
        $or: [{ appleId }, { email: email.toLowerCase() }],
      });

      if (user) {
        if (!user.appleId) {
          user.appleId = appleId;
          await user.save();
        }
      } else {
        user = await UserModel.create({
          email: email.toLowerCase(),
          appleId,
        });
      }

      const token = signToken(user.id as string);
      res.json({ token });
    } catch (err) {
      console.error('auth.ts:4 failed:', err);
      res.status(401).json({ error: 'Apple authentication failed' });
    }
  }
);

export const deleteAccountLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: rateLimitMessage,
  skip: isTestWithoutRateLimit,
});

const RECENT_LOGIN_SECONDS = 10 * 60;

// DELETE /auth/account
router.delete(
  '/account',
  deleteAccountLimiter,
  protect,
  [body('password').optional().isString()],
  async (req: AuthRequest, res: Response) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ error: 'Invalid password' });
      return;
    }

    try {
      const userId = req.userId as string;
      const { password } = req.body as { password?: string };

      const user = await UserModel.findById(userId);
      if (!user) {
        res.status(401).json({ error: 'User not found' });
        return;
      }

      if (user.password) {
        if (!password) {
          res.status(400).json({ error: 'Password is required' });
          return;
        }
        const isMatch = await user.comparePassword(password);
        if (!isMatch) {
          res.status(401).json({ error: 'Incorrect password' });
          return;
        }
      } else {
        // OAuth-only account: no password to confirm, so require a token from a recent sign-in.
        const issuedAt = req.tokenIssuedAt;
        const ageSeconds = issuedAt === undefined ? Infinity : Date.now() / 1000 - issuedAt;
        if (ageSeconds > RECENT_LOGIN_SECONDS) {
          res.status(401).json({ error: 'recent login required' });
          return;
        }
      }

      await deleteAccountAndData(userId);

      res.json({ message: 'Account and all data deleted' });
    } catch (err) {
      console.error('auth.ts:5 failed:', err);
      res.status(500).json({ error: 'Account deletion failed' });
    }
  }
);

export default router;

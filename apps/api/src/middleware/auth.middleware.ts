// ============================================================================
// Express & Socket.io JWT Authentication & Role-Based Access Control Middleware
// ============================================================================

import type { NextFunction, Request, Response } from 'express';
import type { Socket } from 'socket.io';
import {
  AuthenticationError,
  AuthService,
  type AuthTokenClaims,
  type JwtRole,
} from '../services/auth.service';

export interface AuthenticatedRequest extends Request {
  auth?: AuthTokenClaims;
}

export function createRequireAuth(authService: AuthService) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Bearer authentication token.' });
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    try {
      req.auth = authService.verifyToken(token);
      next();
    } catch (err) {
      const msg =
        err instanceof AuthenticationError ? err.message : 'Unauthorized.';
      res.status(401).json({ error: msg });
    }
  };
}

export function requireRoles(...allowed: JwtRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowed.includes(req.auth.role)) {
      res.status(403).json({
        error: `Forbidden: role ${req.auth.role} lacks access to this endpoint.`,
      });
      return;
    }
    next();
  };
}

export function createSocketAuthMiddleware(authService: AuthService) {
  return (socket: Socket, next: (err?: Error) => void): void => {
    const rawAuthToken =
      (socket.handshake.auth?.token as string | undefined) ||
      (socket.handshake.headers.authorization?.startsWith('Bearer ')
        ? socket.handshake.headers.authorization.slice('Bearer '.length).trim()
        : undefined);

    if (!rawAuthToken) {
      next(new Error('Unauthorized: Socket authentication token required.'));
      return;
    }

    try {
      const claims = authService.verifyToken(rawAuthToken);
      socket.data = {
        userId: claims.sub,
        role: claims.role,
        driverId: claims.driverId,
        hotelId: claims.hotelId,
        currency: claims.currency,
      };
      next();
    } catch {
      next(new Error('Unauthorized: Invalid or expired socket token.'));
    }
  };
}

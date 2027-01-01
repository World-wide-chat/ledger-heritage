import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { NextFunction, Request, Response } from 'express';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };

export interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token.length > 20 ? token : null;
}

export async function verifyFirebaseUser(req: Request): Promise<VerifiedUser | null> {
  const token = extractBearerToken(req);
  if (!token) return null;
  const projectId = firebaseConfig.projectId;
  if (!projectId) return null;
  try {
    const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
    });
    const uid = typeof payload.sub === 'string' ? payload.sub : '';
    const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
    const emailVerified = payload.email_verified === true;
    if (!uid) return null;
    return { uid, email, emailVerified };
  } catch {
    return null;
  }
}

export interface ApiLatencyTracker {
  middleware: (req: Request, res: Response, next: NextFunction) => void;
  getStats: () => {
    sampleCount: number;
    errorCount: number;
    errorRatePct: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    uptimeSeconds: number;
  };
}

export function createApiLatencyTracker(): ApiLatencyTracker {
  const samples: number[] = [];
  let errorCount = 0;
  let totalRequests = 0;
  const startedAt = Date.now();

  return {
    middleware: (req: Request, res: Response, next: NextFunction) => {
      if (!req.path.startsWith('/api/')) {
        next();
        return;
      }
      const t0 = Date.now();
      res.on('finish', () => {
        const dt = Math.max(0, Date.now() - t0);
        totalRequests += 1;
        if (res.statusCode >= 500) errorCount += 1;
        samples.push(dt);
        if (samples.length > 250) samples.shift();
      });
      next();
    },
    getStats: () => {
      const sorted = [...samples].sort((a, b) => a - b);
      const sum = samples.reduce((acc, v) => acc + v, 0);
      const avg = samples.length > 0 ? Math.round(sum / samples.length) : 0;
      const p95 =
        sorted.length > 0 ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
      const errPct = totalRequests > 0 ? Number(((errorCount / totalRequests) * 100).toFixed(2)) : 0;
      return {
        sampleCount: samples.length,
        errorCount,
        errorRatePct: errPct,
        avgLatencyMs: avg,
        p95LatencyMs: p95,
        uptimeSeconds: Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
      };
    },
  };
}

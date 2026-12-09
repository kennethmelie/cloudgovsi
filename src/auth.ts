import { createRemoteJWKSet, jwtVerify } from 'jose';
import { Env, HttpError } from './types';

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

export interface Caller { userId: string; email: string; token: string }

/**
 * Verifies a Supabase access token against the project's published signing keys.
 * Asymmetric keys only (RS256 or ES256, whichever the project uses); shared-secret HS256 tokens are refused.
 */
export async function requireUser(req: Request, env: Env): Promise<Caller> {
  const h = req.headers.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) throw new HttpError(401, 'Sign in first.');
  jwks ??= createRemoteJWKSet(new URL(env.SUPABASE_URL + '/auth/v1/.well-known/jwks.json'));
  try {
    const { payload } = await jwtVerify(token, jwks, {
      algorithms: ['RS256', 'ES256'],
      issuer: env.SUPABASE_URL + '/auth/v1',
      audience: 'authenticated',
    });
    return { userId: String(payload.sub), email: String(payload.email || ''), token };
  } catch {
    throw new HttpError(401, 'Your session is not valid. Sign in again.');
  }
}

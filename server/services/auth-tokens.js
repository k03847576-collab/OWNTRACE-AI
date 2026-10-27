import jwt from 'jsonwebtoken';

export function signUserToken(user, secret, expiresIn = '7d') {
  return jwt.sign({ id: user.id, tokenVersion: Number(user.tokenVersion || 0) }, secret, { expiresIn });
}

export function findUserFromToken(token, users, secret) {
  try {
    const payload = jwt.verify(token, secret);
    const user = users.find((candidate) => candidate.id === payload.id);
    return user && Number(payload.tokenVersion || 0) === Number(user.tokenVersion || 0) ? user : null;
  } catch {
    return null;
  }
}

/**
 * Resolves a token through the active persistence adapter.  PostgreSQL cannot
 * safely trust a stale JWT role or token version, so the repository performs
 * the authoritative user lookup before request context is established.
 */
export async function findVerifiedUserFromToken(token, repository, secret) {
  try {
    const payload = jwt.verify(token, secret);
    return await repository.getSessionUser(payload.id, payload.tokenVersion);
  } catch {
    return null;
  }
}

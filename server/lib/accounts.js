import { HttpError, unauthorized, forbidden, serializeCookie } from './http.js';
import { randomToken, sha256 } from './security.js';

export const SESSION_COOKIE = 'de_sid';

export const DEFAULT_SETTINGS = {
  landingEnabled: true,
  registrationEnabled: true,
  require2fa: false,
  newUserTrialDays: 0,
  tunnelNetwork: 'tunnel_net',
  localEnvName: 'Local',
  google: { clientId: '', clientSecretEnc: '' },
};

export function getSettings(store) {
  const s = store.data.settings || {};
  return { ...DEFAULT_SETTINGS, ...s, google: { ...DEFAULT_SETTINGS.google, ...(s.google || {}) } };
}

export function isExpired(user, now = Date.now()) {
  return user.role !== 'admin' && !!user.expiresAt && Date.parse(user.expiresAt) <= now;
}

/** pending | expired | totp_required | active */
export function accountState(user, settings) {
  if (user.role !== 'admin' && !user.approved) return 'pending';
  if (isExpired(user)) return 'expired';
  if (settings.require2fa && !(user.totp && user.totp.enabled)) return 'totp_required';
  return 'active';
}

export function publicUser(user, settings) {
  return {
    id: user.id,
    username: user.username,
    email: user.email || '',
    role: user.role,
    approved: user.role === 'admin' ? true : !!user.approved,
    expiresAt: user.role === 'admin' ? null : user.expiresAt || null,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt || null,
    totpEnabled: !!(user.totp && user.totp.enabled),
    tourDone: !!user.tourDone,
    hasPassword: !!user.passwordHash,
    googleLinked: !!user.googleSub,
    avatarUrl: user.avatarUrl || '',
    state: settings ? accountState(user, settings) : undefined,
  };
}

export const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;

export function findUserByLogin(store, login) {
  const l = String(login || '').trim().toLowerCase();
  if (!l) return null;
  return store.data.users.find((u) => u.username.toLowerCase() === l || (u.email && u.email.toLowerCase() === l)) || null;
}

export function usernameTaken(store, username, exceptId) {
  const l = username.toLowerCase();
  return store.data.users.some((u) => u.id !== exceptId && u.username.toLowerCase() === l);
}

// ---------- sessions ----------
export function createSession(ctx, user) {
  const { store, cfg } = ctx.svc;
  const token = randomToken(32);
  const now = Date.now();
  for (const [k, s] of Object.entries(store.data.sessions)) if (s.expiresAt < now) delete store.data.sessions[k];
  store.data.sessions[sha256(token)] = {
    userId: user.id,
    createdAt: now,
    expiresAt: now + cfg.sessionTtlMs,
    ip: ctx.ip,
    ua: String(ctx.req.headers['user-agent'] || '').slice(0, 200),
  };
  user.lastLoginAt = new Date().toISOString();
  store.save();
  ctx.setCookie(serializeCookie(SESSION_COOKIE, token, { maxAge: cfg.sessionTtlMs / 1000, secure: ctx.secure }));
}

export function destroySession(ctx) {
  const token = ctx.cookies[SESSION_COOKIE];
  if (token) {
    delete ctx.svc.store.data.sessions[sha256(token)];
    ctx.svc.store.save();
  }
  ctx.setCookie(serializeCookie(SESSION_COOKIE, '', { maxAge: 0, secure: ctx.secure }));
}

export function destroyUserSessions(store, userId, exceptHash) {
  for (const [k, s] of Object.entries(store.data.sessions)) if (s.userId === userId && k !== exceptHash) delete store.data.sessions[k];
  store.save();
}

export function sessionUser(ctx) {
  const token = ctx.cookies[SESSION_COOKIE];
  if (!token) return null;
  const hash = sha256(token);
  const s = ctx.svc.store.data.sessions[hash];
  if (!s || s.expiresAt < Date.now()) return null;
  ctx.sessionHash = hash;
  return ctx.svc.store.data.users.find((u) => u.id === s.userId) || null;
}

// ---------- guards (used as route handlers) ----------
export function auth(ctx) {
  const user = sessionUser(ctx);
  if (!user) throw unauthorized();
  ctx.user = user;
}

const STATE_MESSAGES = {
  pending: 'Your account is waiting for administrator approval.',
  expired: 'Your account has expired. Enter a license key or ask an administrator to renew it.',
  totp_required: 'Two-factor authentication must be enabled before you can continue.',
};

export function active(ctx) {
  auth(ctx);
  const state = accountState(ctx.user, getSettings(ctx.svc.store));
  if (state !== 'active') throw new HttpError(403, STATE_MESSAGES[state], { code: `ACCOUNT_${state.toUpperCase()}` });
}

export function admin(ctx) {
  auth(ctx);
  if (ctx.user.role !== 'admin') throw forbidden('Administrator access required.');
}

import { HttpError, badRequest, unauthorized, serializeCookie } from '../lib/http.js';
import {
  hashPassword, verifyPassword, validatePassword, randomToken, sha256, safeEqual,
  generateTotpSecret, verifyTotp, otpauthUri, RateLimiter, newId,
} from '../lib/security.js';
import {
  getSettings, publicUser, findUserByLogin, usernameTaken, USERNAME_RE, createSession, destroySession,
  destroyUserSessions, auth, sessionUser, isExpired,
} from '../lib/accounts.js';

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const DUMMY_HASH = hashPassword('dummy-password-for-timing');

export function newUser(store, { username, password, email = '', role, approved, expiresAt = null, provider = 'local' }) {
  return {
    id: newId(),
    username,
    email,
    passwordHash: password ? hashPassword(password) : null,
    role,
    approved,
    expiresAt,
    provider,
    createdAt: new Date().toISOString(),
    tourDone: false,
    totp: null,
  };
}

function trialExpiry(settings) {
  const days = Number(settings.newUserTrialDays) || 0;
  return days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : null;
}

export function registerAuthRoutes(router, svc) {
  const { store, cfg } = svc;
  const loginLimiter = new RateLimiter({ limit: 10, windowMs: 5 * 60 * 1000 });
  const registerLimiter = new RateLimiter({ limit: 20, windowMs: 60 * 60 * 1000 });
  const licenseLimiter = new RateLimiter({ limit: 10, windowMs: 15 * 60 * 1000 });
  const tickets = new Map(); // 2FA login tickets
  const googleStates = new Map();
  svc.loginLimiter = loginLimiter;

  function issueTicket(user) {
    const t = randomToken(24);
    tickets.set(t, { userId: user.id, exp: Date.now() + 5 * 60 * 1000, attempts: 0 });
    for (const [k, v] of tickets) if (v.exp < Date.now()) tickets.delete(k);
    return t;
  }

  function completeLogin(ctx, user) {
    if (user.totp && user.totp.enabled) return { totpRequired: true, ticket: issueTicket(user) };
    createSession(ctx, user);
    store.audit(user.username, 'auth.login', ctx.ip);
    return { user: publicUser(user, getSettings(store)) };
  }

  router.get('/api/version', () => ({ version: cfg.build.version || cfg.version, buildId: cfg.build.buildId, buildTime: cfg.build.buildTime }));

  router.get('/api/auth/state', () => {
    const s = getSettings(store);
    return {
      hasUsers: store.data.users.length > 0,
      registrationEnabled: s.registrationEnabled || store.data.users.length === 0,
      googleEnabled: !!(s.google.clientId && s.google.clientSecretEnc),
      landingEnabled: s.landingEnabled,
      version: cfg.build.version || cfg.version,
      buildId: cfg.build.buildId,
      buildTime: cfg.build.buildTime,
      mockMode: cfg.mockMode,
      tunnelNetwork: s.tunnelNetwork,
      require2fa: s.require2fa,
    };
  });

  router.post('/api/auth/register', (ctx) => {
    if (registerLimiter.hit(ctx.ip)) throw new HttpError(429, 'Too many registrations from this address. Try again later.');
    const { username, password, email } = ctx.body || {};
    const settings = getSettings(store);
    const first = store.data.users.length === 0;
    if (!first && !settings.registrationEnabled) throw new HttpError(403, 'Registration is disabled. Ask an administrator for an account.');
    if (!USERNAME_RE.test(username || '')) throw badRequest('Username must be 3-32 characters: letters, numbers, dot, dash or underscore.');
    const pwErr = validatePassword(password);
    if (pwErr) throw badRequest(pwErr);
    if (email && !EMAIL_RE.test(email)) throw badRequest('Invalid email address.');
    if (usernameTaken(store, username)) throw new HttpError(409, 'That username is already taken.');
    // Re-check after the (synchronous) hash so the very first account is the only automatic admin.
    const user = newUser(store, { username, password, email: email || '', role: 'user', approved: false, expiresAt: trialExpiry(settings) });
    if (store.data.users.length === 0) {
      user.role = 'admin';
      user.approved = true;
      user.expiresAt = null;
    }
    store.data.users.push(user);
    store.audit(username, user.role === 'admin' ? 'auth.register_admin' : 'auth.register', ctx.ip);
    createSession(ctx, user);
    return { user: publicUser(user, settings) };
  });

  router.post('/api/auth/login', (ctx) => {
    const { username, password } = ctx.body || {};
    const key = `${ctx.ip}|${String(username || '').toLowerCase()}`;
    if (loginLimiter.hit(key)) throw new HttpError(429, 'Too many login attempts. Wait a few minutes and try again.');
    const user = findUserByLogin(store, username);
    const ok = verifyPassword(String(password || ''), user && user.passwordHash ? user.passwordHash : DUMMY_HASH) && !!(user && user.passwordHash);
    if (!ok) {
      store.audit(String(username || '').slice(0, 40), 'auth.login_failed', ctx.ip);
      throw unauthorized('Invalid username or password.');
    }
    loginLimiter.reset(key);
    return completeLogin(ctx, user);
  });

  router.post('/api/auth/login/totp', (ctx) => {
    const { ticket, code } = ctx.body || {};
    const t = tickets.get(String(ticket || ''));
    if (!t || t.exp < Date.now()) throw unauthorized('Your sign-in session expired. Please sign in again.');
    if (++t.attempts > 5) {
      tickets.delete(ticket);
      throw new HttpError(429, 'Too many invalid codes. Please sign in again.');
    }
    const user = store.data.users.find((u) => u.id === t.userId);
    if (!user || !user.totp || !user.totp.enabled) throw unauthorized();
    const clean = String(code || '').trim();
    let ok = false;
    const counter = verifyTotp(svc.unseal(user.totp.secretEnc), clean, user.totp.lastCounter ?? -1);
    if (counter >= 0) {
      user.totp.lastCounter = counter;
      ok = true;
    } else {
      const h = sha256(clean.toLowerCase());
      const idx = (user.totp.recovery || []).findIndex((r) => safeEqual(r, h));
      if (idx >= 0) {
        user.totp.recovery.splice(idx, 1);
        ok = true;
        store.audit(user.username, 'auth.recovery_code_used', ctx.ip);
      }
    }
    if (!ok) throw unauthorized('Invalid authentication code.');
    tickets.delete(ticket);
    createSession(ctx, user);
    store.audit(user.username, 'auth.login', `${ctx.ip} (2FA)`);
    return { user: publicUser(user, getSettings(store)) };
  });

  router.post('/api/auth/logout', (ctx) => {
    destroySession(ctx);
    return { ok: true };
  });

  router.get('/api/auth/me', auth, (ctx) => ({ user: publicUser(ctx.user, getSettings(store)) }));

  // ---------- Google SSO ----------
  function redirectUri(ctx) {
    return `${ctx.origin}/api/auth/google/callback`;
  }

  router.get('/api/auth/google/start', (ctx) => {
    const s = getSettings(store);
    if (!s.google.clientId || !s.google.clientSecretEnc) return ctx.redirect('/login?error=google_not_configured');
    const state = randomToken(24);
    const linkUser = ctx.query.link === '1' ? sessionUser(ctx) : null;
    googleStates.set(state, { exp: Date.now() + 10 * 60 * 1000, linkUserId: linkUser ? linkUser.id : null });
    for (const [k, v] of googleStates) if (v.exp < Date.now()) googleStates.delete(k);
    ctx.setCookie(serializeCookie('de_gstate', state, { maxAge: 600, secure: ctx.secure }));
    const params = new URLSearchParams({
      client_id: s.google.clientId,
      redirect_uri: redirectUri(ctx),
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    });
    return ctx.redirect(`${cfg.googleAuthUrl}?${params}`);
  });

  router.get('/api/auth/google/callback', async (ctx) => {
    const fail = (code) => ctx.redirect(`/login?error=${code}`);
    const { code, state } = ctx.query;
    const saved = googleStates.get(String(state || ''));
    ctx.setCookie(serializeCookie('de_gstate', '', { maxAge: 0, secure: ctx.secure }));
    if (!code || !state || !saved || saved.exp < Date.now() || !safeEqual(ctx.cookies.de_gstate || '', state)) return fail('google_state');
    googleStates.delete(state);
    const s = getSettings(store);
    let profile;
    try {
      const tokenRes = await fetch(cfg.googleTokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: String(code),
          client_id: s.google.clientId,
          client_secret: svc.unseal(s.google.clientSecretEnc),
          redirect_uri: redirectUri(ctx),
          grant_type: 'authorization_code',
        }),
        signal: AbortSignal.timeout(15000),
      });
      const tok = await tokenRes.json();
      if (!tokenRes.ok || !tok.access_token) return fail('google_token');
      const infoRes = await fetch(cfg.googleUserinfoUrl, { headers: { Authorization: `Bearer ${tok.access_token}` }, signal: AbortSignal.timeout(15000) });
      profile = await infoRes.json();
      if (!infoRes.ok || !profile.sub) return fail('google_profile');
    } catch {
      return fail('google_unreachable');
    }
    if (profile.email && profile.email_verified === false) return fail('google_unverified');

    if (saved.linkUserId) {
      const me = store.data.users.find((u) => u.id === saved.linkUserId);
      if (!me) return fail('google_link');
      if (store.data.users.some((u) => u.googleSub === profile.sub && u.id !== me.id)) return ctx.redirect('/app/account?error=google_in_use');
      me.googleSub = profile.sub;
      if (!me.email && profile.email) me.email = profile.email;
      if (profile.picture) me.avatarUrl = profile.picture;
      store.audit(me.username, 'auth.google_linked', profile.email || '');
      return ctx.redirect('/app/account?linked=google');
    }

    let user = store.data.users.find((u) => u.googleSub === profile.sub);
    if (!user) {
      const first = store.data.users.length === 0;
      if (!first && !s.registrationEnabled) return fail('registration_closed');
      let base = String(profile.email || profile.name || 'user').split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 24) || 'user';
      if (base.length < 3) base = `${base}user`;
      let username = base;
      for (let i = 2; usernameTaken(store, username); i++) username = `${base}${i}`;
      user = newUser(store, { username, email: profile.email || '', role: first ? 'admin' : 'user', approved: first, expiresAt: first ? null : trialExpiry(s), provider: 'google' });
      user.googleSub = profile.sub;
      user.avatarUrl = profile.picture || '';
      store.data.users.push(user);
      store.audit(username, first ? 'auth.register_admin' : 'auth.register', 'google');
    }
    if (user.totp && user.totp.enabled) return ctx.redirect(`/login?totp=${encodeURIComponent(issueTicket(user))}`);
    createSession(ctx, user);
    store.audit(user.username, 'auth.login', `${ctx.ip} (google)`);
    return ctx.redirect('/app');
  });

  // ---------- self-service account ----------
  router.put('/api/account/profile', auth, (ctx) => {
    const { email } = ctx.body || {};
    if (email && !EMAIL_RE.test(email)) throw badRequest('Invalid email address.');
    ctx.user.email = email || '';
    store.save();
    return { user: publicUser(ctx.user, getSettings(store)) };
  });

  router.post('/api/account/password', auth, (ctx) => {
    const { current, next } = ctx.body || {};
    if (ctx.user.passwordHash && !verifyPassword(String(current || ''), ctx.user.passwordHash)) throw badRequest('Current password is incorrect.');
    const err = validatePassword(next);
    if (err) throw badRequest(err);
    ctx.user.passwordHash = hashPassword(next);
    destroyUserSessions(store, ctx.user.id, ctx.sessionHash);
    store.audit(ctx.user.username, 'account.password_changed');
    return { ok: true };
  });

  router.post('/api/account/totp/setup', auth, (ctx) => {
    if (ctx.user.totp && ctx.user.totp.enabled) throw badRequest('Two-factor authentication is already enabled.');
    const secret = generateTotpSecret();
    ctx.user.totpPendingEnc = svc.seal(secret);
    store.save();
    return { secret, uri: otpauthUri({ secret, account: ctx.user.username, issuer: 'DockElement' }) };
  });

  router.post('/api/account/totp/enable', auth, (ctx) => {
    if (!ctx.user.totpPendingEnc) throw badRequest('Start the setup first.');
    const secret = svc.unseal(ctx.user.totpPendingEnc);
    const counter = verifyTotp(secret, (ctx.body || {}).code);
    if (counter < 0) throw badRequest('That code is not valid. Check the time on your device and try again.');
    const recovery = Array.from({ length: 8 }, () => {
      const r = randomToken(6).toLowerCase().replace(/[^a-z0-9]/g, 'x');
      return `${r.slice(0, 4)}-${r.slice(4, 8)}`;
    });
    ctx.user.totp = { enabled: true, secretEnc: svc.seal(secret), lastCounter: counter, recovery: recovery.map((r) => sha256(r)), enabledAt: new Date().toISOString() };
    delete ctx.user.totpPendingEnc;
    store.audit(ctx.user.username, 'account.2fa_enabled');
    return { ok: true, recoveryCodes: recovery };
  });

  router.post('/api/account/totp/disable', auth, (ctx) => {
    const t = ctx.user.totp;
    if (!t || !t.enabled) throw badRequest('Two-factor authentication is not enabled.');
    if (getSettings(store).require2fa) throw badRequest('Two-factor authentication is required by the administrator.');
    if (verifyTotp(svc.unseal(t.secretEnc), (ctx.body || {}).code, t.lastCounter ?? -1) < 0) throw badRequest('Invalid authentication code.');
    ctx.user.totp = null;
    store.audit(ctx.user.username, 'account.2fa_disabled');
    return { ok: true };
  });

  router.post('/api/account/tour', auth, (ctx) => {
    ctx.user.tourDone = (ctx.body || {}).done !== false;
    store.save();
    return { ok: true };
  });

  router.post('/api/account/google/unlink', auth, (ctx) => {
    if (!ctx.user.passwordHash) throw badRequest('Set a password before unlinking Google, otherwise you cannot sign in.');
    delete ctx.user.googleSub;
    store.audit(ctx.user.username, 'auth.google_unlinked');
    return { user: publicUser(ctx.user, getSettings(store)) };
  });

  router.post('/api/account/license', auth, (ctx) => {
    if (licenseLimiter.hit(ctx.ip)) throw new HttpError(429, 'Too many attempts. Try again later.');
    const key = String((ctx.body || {}).key || '').trim().toUpperCase();
    const lic = store.data.licenses.find((l) => safeEqual(l.keyHash, sha256(key)));
    if (!lic || lic.revoked) throw badRequest('This license key is not valid.');
    if (lic.redeemedBy) throw badRequest('This license key has already been used.');
    const user = ctx.user;
    if (lic.lifetime) user.expiresAt = null;
    else {
      const base = user.expiresAt && !isExpired(user) ? Date.parse(user.expiresAt) : Date.now();
      user.expiresAt = new Date(base + lic.days * 86400000).toISOString();
    }
    lic.redeemedBy = user.id;
    lic.redeemedByName = user.username;
    lic.redeemedAt = new Date().toISOString();
    store.audit(user.username, 'license.redeemed', `${lic.keyHint} (${lic.lifetime ? 'lifetime' : `${lic.days} days`})`);
    return { user: publicUser(user, getSettings(store)) };
  });
}

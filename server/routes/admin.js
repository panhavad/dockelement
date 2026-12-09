import { HttpError, badRequest, notFound } from '../lib/http.js';
import { hashPassword, validatePassword, generateLicenseKey, sha256, newId } from '../lib/security.js';
import { admin, getSettings, publicUser, usernameTaken, USERNAME_RE, destroyUserSessions, DEFAULT_SETTINGS } from '../lib/accounts.js';
import { newUser } from './auth.js';

function parseDate(v) {
  if (v === null || v === '' || v === undefined) return null;
  const t = Date.parse(v);
  if (Number.isNaN(t)) throw badRequest('Invalid date.');
  return new Date(t).toISOString();
}

export function registerAdminRoutes(router, svc) {
  const { store } = svc;
  const findUser = (id) => {
    const u = store.data.users.find((x) => x.id === id);
    if (!u) throw notFound('User not found.');
    return u;
  };
  const adminCount = () => store.data.users.filter((u) => u.role === 'admin').length;
  const view = (u) => {
    const p = publicUser(u, getSettings(store));
    p.provider = u.provider || 'local';
    p.sessions = Object.values(store.data.sessions).filter((s) => s.userId === u.id && s.expiresAt > Date.now()).length;
    return p;
  };

  router.get('/api/admin/users', admin, () => ({ users: store.data.users.map(view) }));

  router.post('/api/admin/users', admin, (ctx) => {
    const { username, password, email, role = 'user', expiresAt } = ctx.body || {};
    if (!USERNAME_RE.test(username || '')) throw badRequest('Username must be 3-32 characters: letters, numbers, dot, dash or underscore.');
    const err = validatePassword(password);
    if (err) throw badRequest(err);
    if (!['admin', 'user'].includes(role)) throw badRequest('Invalid role.');
    if (usernameTaken(store, username)) throw new HttpError(409, 'That username is already taken.');
    const user = newUser(store, { username, password, email: email || '', role, approved: true, expiresAt: role === 'admin' ? null : parseDate(expiresAt) });
    store.data.users.push(user);
    store.audit(ctx.user.username, 'user.created', username);
    return { user: view(user) };
  });

  router.patch('/api/admin/users/:id', admin, (ctx) => {
    const user = findUser(ctx.params.id);
    const b = ctx.body || {};
    if (b.role !== undefined) {
      if (!['admin', 'user'].includes(b.role)) throw badRequest('Invalid role.');
      if (user.role === 'admin' && b.role !== 'admin' && adminCount() <= 1) throw badRequest('At least one administrator is required.');
      user.role = b.role;
      if (b.role === 'admin') user.approved = true;
    }
    if (b.approved !== undefined) {
      if (user.id === ctx.user.id && !b.approved) throw badRequest('You cannot revoke your own approval.');
      user.approved = !!b.approved;
    }
    if (b.expiresAt !== undefined) {
      if (user.id === ctx.user.id) throw badRequest('You cannot set an expiration date on your own account.');
      user.expiresAt = parseDate(b.expiresAt);
    }
    if (b.email !== undefined) user.email = String(b.email || '').slice(0, 254);
    store.audit(ctx.user.username, 'user.updated', `${user.username} ${JSON.stringify(b).slice(0, 200)}`);
    return { user: view(user) };
  });

  router.delete('/api/admin/users/:id', admin, (ctx) => {
    const user = findUser(ctx.params.id);
    if (user.id === ctx.user.id) throw badRequest('You cannot remove your own account.');
    if (user.role === 'admin' && adminCount() <= 1) throw badRequest('At least one administrator is required.');
    store.data.users.splice(store.data.users.indexOf(user), 1);
    destroyUserSessions(store, user.id);
    store.audit(ctx.user.username, 'user.removed', user.username);
    return { ok: true };
  });

  router.post('/api/admin/users/:id/password', admin, (ctx) => {
    const user = findUser(ctx.params.id);
    const { password } = ctx.body || {};
    const err = validatePassword(password);
    if (err) throw badRequest(err);
    user.passwordHash = hashPassword(password);
    destroyUserSessions(store, user.id, user.id === ctx.user.id ? ctx.sessionHash : undefined);
    store.audit(ctx.user.username, 'user.password_reset', user.username);
    return { ok: true };
  });

  router.post('/api/admin/users/:id/reset-2fa', admin, (ctx) => {
    const user = findUser(ctx.params.id);
    user.totp = null;
    delete user.totpPendingEnc;
    store.audit(ctx.user.username, 'user.2fa_reset', user.username);
    return { user: view(user) };
  });

  router.post('/api/admin/users/:id/renew', admin, (ctx) => {
    const user = findUser(ctx.params.id);
    const { days, expiresAt, lifetime } = ctx.body || {};
    if (lifetime) user.expiresAt = null;
    else if (expiresAt) user.expiresAt = parseDate(expiresAt);
    else {
      const d = Number(days);
      if (!Number.isFinite(d) || d <= 0 || d > 36500) throw badRequest('Days must be between 1 and 36500.');
      const base = user.expiresAt && Date.parse(user.expiresAt) > Date.now() ? Date.parse(user.expiresAt) : Date.now();
      user.expiresAt = new Date(base + d * 86400000).toISOString();
    }
    store.audit(ctx.user.username, 'user.renewed', `${user.username} -> ${user.expiresAt || 'no expiry'}`);
    return { user: view(user) };
  });

  // ---------- licenses ----------
  const licenseView = (l) => ({
    id: l.id,
    key: l.redeemedBy || l.revoked ? null : svc.unseal(l.keyEnc),
    keyHint: l.keyHint,
    days: l.days,
    lifetime: !!l.lifetime,
    note: l.note || '',
    createdAt: l.createdAt,
    createdBy: l.createdBy,
    redeemedAt: l.redeemedAt || null,
    redeemedByName: l.redeemedByName || null,
    revoked: !!l.revoked,
  });

  router.get('/api/admin/licenses', admin, () => ({ licenses: store.data.licenses.map(licenseView) }));

  router.post('/api/admin/licenses', admin, (ctx) => {
    const { days, count = 1, note = '', lifetime = false } = ctx.body || {};
    const d = Number(days);
    if (!lifetime && (!Number.isFinite(d) || d <= 0 || d > 36500)) throw badRequest('Duration must be between 1 and 36500 days.');
    const n = Number(count);
    if (!Number.isInteger(n) || n < 1 || n > 100) throw badRequest('You can generate between 1 and 100 keys at a time.');
    const created = [];
    for (let i = 0; i < n; i++) {
      const key = generateLicenseKey();
      const lic = {
        id: newId(),
        keyHash: sha256(key),
        keyEnc: svc.seal(key),
        keyHint: key.slice(-5),
        days: lifetime ? 0 : Math.floor(d),
        lifetime: !!lifetime,
        note: String(note).slice(0, 120),
        createdAt: new Date().toISOString(),
        createdBy: ctx.user.username,
      };
      store.data.licenses.unshift(lic);
      created.push(licenseView(lic));
    }
    store.audit(ctx.user.username, 'license.generated', `${n} x ${lifetime ? 'lifetime' : `${d} days`}`);
    return { licenses: created };
  });

  router.delete('/api/admin/licenses/:id', admin, (ctx) => {
    const lic = store.data.licenses.find((l) => l.id === ctx.params.id);
    if (!lic) throw notFound('License not found.');
    lic.revoked = true;
    store.audit(ctx.user.username, 'license.revoked', lic.keyHint);
    return { license: licenseView(lic) };
  });

  // ---------- settings ----------
  const settingsView = () => {
    const s = getSettings(store);
    return {
      landingEnabled: s.landingEnabled,
      registrationEnabled: s.registrationEnabled,
      require2fa: s.require2fa,
      newUserTrialDays: s.newUserTrialDays,
      tunnelNetwork: s.tunnelNetwork,
      localEnvName: s.localEnvName,
      google: { clientId: s.google.clientId, clientSecretSet: !!s.google.clientSecretEnc },
    };
  };

  router.get('/api/admin/settings', admin, (ctx) => ({ settings: settingsView(), googleRedirectUri: `${ctx.origin}/api/auth/google/callback` }));

  router.put('/api/admin/settings', admin, (ctx) => {
    const b = ctx.body || {};
    const s = { ...DEFAULT_SETTINGS, ...store.data.settings };
    for (const k of ['landingEnabled', 'registrationEnabled', 'require2fa']) if (b[k] !== undefined) s[k] = !!b[k];
    if (b.newUserTrialDays !== undefined) {
      const d = Number(b.newUserTrialDays);
      if (!Number.isInteger(d) || d < 0 || d > 3650) throw badRequest('Trial days must be between 0 and 3650.');
      s.newUserTrialDays = d;
    }
    if (b.tunnelNetwork !== undefined) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(b.tunnelNetwork)) throw badRequest('Invalid network name.');
      s.tunnelNetwork = b.tunnelNetwork;
    }
    if (b.localEnvName !== undefined) {
      const n = String(b.localEnvName).trim();
      if (!/^[\w .()-]{1,60}$/.test(n)) throw badRequest('Invalid environment name.');
      s.localEnvName = n;
    }
    if (b.google) {
      const g = { ...DEFAULT_SETTINGS.google, ...(s.google || {}) };
      if (b.google.clientId !== undefined) g.clientId = String(b.google.clientId).trim().slice(0, 300);
      if (b.google.clientSecret) g.clientSecretEnc = svc.seal(String(b.google.clientSecret).trim());
      if (b.google.clear) {
        g.clientId = '';
        g.clientSecretEnc = '';
      }
      s.google = g;
    }
    store.data.settings = s;
    store.audit(ctx.user.username, 'settings.updated', Object.keys(b).join(','));
    return { settings: settingsView() };
  });

  router.get('/api/admin/audit', admin, () => ({ entries: store.data.audit.slice(0, 300) }));
}

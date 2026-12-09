import { useEffect, useState } from 'preact/hooks';
import QRCode from 'qrcode';
import { UserCog, User, Mail, Save, Lock, ShieldCheck, ShieldOff, KeyRound, Ticket, Compass, Sun, Moon, Copy, Link2, Unlink, Palette, CalendarClock, BadgeCheck } from 'lucide-preact';
import { api } from '../api.js';
import { appStore, useApp, setTheme, toast } from '../state.js';
import { query } from '../router.jsx';
import { Card, Badge, Button, Field, Input, PasswordInput, Alert, Segmented, GoogleIcon } from '../components/ui.jsx';
import { PageHead } from '../components/Page.jsx';
import { formatDate, licenseText, copyText, timeAgo } from '../util.js';

function TwoFactor({ user }) {
  const { authState } = useApp();
  const [setup, setSetup] = useState(null);
  const [qr, setQr] = useState('');
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState(null);
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try {
      const s = await api.post('/api/account/totp/setup');
      setSetup(s);
      setQr(await QRCode.toDataURL(s.uri, { margin: 1, width: 360 }));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  const enable = async () => {
    setBusy(true);
    try {
      const r = await api.post('/api/account/totp/enable', { code });
      setCodes(r.recoveryCodes);
      setSetup(null);
      setCode('');
      appStore.set({ user: { ...user, totpEnabled: true, state: user.state === 'totp_required' ? 'active' : user.state } });
      api.get('/api/auth/me').then((m) => appStore.set({ user: m.user }));
      toast.success('Two-factor authentication enabled');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  const disable = async () => {
    setBusy(true);
    try {
      await api.post('/api/account/totp/disable', { code });
      setCode('');
      appStore.set({ user: { ...user, totpEnabled: false } });
      toast.success('Two-factor authentication disabled');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="stack-v">
      <div class="row" style={{ justifyContent: 'space-between' }}>
        <span class="section-title" style={{ margin: 0 }}>
          <ShieldCheck size={16} /> Two-factor authentication
        </span>
        {user.totpEnabled ? <Badge color="green">Enabled</Badge> : <Badge color="amber">Not enabled</Badge>}
      </div>
      {codes && (
        <Alert type="success">
          <b>Save these recovery codes.</b> Each can be used once if you lose your device. They will not be shown again.
          <div class="codes" style={{ margin: '8px 0' }}>
            {codes.map((c) => <span key={c}>{c}</span>)}
          </div>
          <Button size="sm" icon={Copy} onClick={() => copyText(codes.join('\n')).then(() => toast.success('Recovery codes copied'))}>
            Copy codes
          </Button>
        </Alert>
      )}
      {user.totpEnabled ? (
        <div class="row-end">
          <Field label="Current code to disable" style={{ width: 240 }}>
            <Input icon={KeyRound} value={code} onInput={setCode} placeholder="123456" inputMode="numeric" />
          </Field>
          <Button variant="danger" icon={ShieldOff} loading={busy} disabled={code.length < 6 || (authState && authState.require2fa)} onClick={disable}>
            Disable 2FA
          </Button>
        </div>
      ) : setup ? (
        <div class="row" style={{ alignItems: 'flex-start', gap: 18 }}>
          {qr && <img class="qr" src={qr} alt="QR code for your authenticator app" />}
          <div class="stack-v" style={{ flex: 1, minWidth: 260 }}>
            <div class="text-2 small">Scan the QR code with Google Authenticator, Microsoft Authenticator, 1Password or any TOTP app. Or enter this key manually:</div>
            <Input icon={KeyRound} value={setup.secret} readOnly end={<Button size="sm" icon={Copy} onClick={() => copyText(setup.secret).then(() => toast.success('Key copied'))}>Copy</Button>} />
            <div class="row-end">
              <Field label="6-digit code from the app" style={{ width: 240 }}>
                <Input icon={ShieldCheck} value={code} onInput={setCode} placeholder="123456" inputMode="numeric" autoFocus onKeyDown={(e) => e.key === 'Enter' && code.length >= 6 && enable()} />
              </Field>
              <Button variant="primary" icon={BadgeCheck} loading={busy} disabled={code.length < 6} onClick={enable}>
                Verify and enable
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <span class="text-2 small">Protect your account with a code from an authenticator app on every sign-in.</span>
          <Button variant="soft" icon={ShieldCheck} loading={busy} onClick={start}>
            Set up authenticator app
          </Button>
        </div>
      )}
    </div>
  );
}

export function Account() {
  const { user, theme, authState } = useApp();
  const [email, setEmail] = useState(user.email);
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [license, setLicense] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    const q = query();
    if (q.linked === 'google') toast.success('Google account linked');
    if (q.error === 'google_in_use') toast.error('That Google account is already linked to another user.');
    if (location.hash === '#security') setTimeout(() => document.getElementById('security')?.scrollIntoView({ behavior: 'smooth' }), 100);
  }, []);

  const doing = async (key, fn, msg) => {
    setBusy(key);
    try {
      await fn();
      if (msg) toast.success(msg);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy('');
    }
  };

  const expiresIn = user.expiresAt ? timeAgo(user.expiresAt) : null;

  return (
    <div class="page">
      <PageHead icon={UserCog} title="Account" />
      <div class="grid grid-2" style={{ alignItems: 'start' }}>
        <Card title="Profile" icon={User}>
          <div class="stack-v">
            <Field label="Username">
              <Input icon={User} value={user.username} disabled />
            </Field>
            <Field label="Email">
              <Input icon={Mail} type="email" value={email} onInput={setEmail} placeholder="you@example.com" />
            </Field>
            <div class="row" style={{ justifyContent: 'space-between' }}>
              <span class="small muted">
                {user.role === 'admin' ? 'Administrator' : 'User'} · member since {formatDate(user.createdAt, false)}
              </span>
              <Button variant="success" icon={Save} loading={busy === 'profile'} onClick={() => doing('profile', async () => {
                const r = await api.put('/api/account/profile', { email });
                appStore.set({ user: r.user });
              }, 'Profile saved')}>
                Save
              </Button>
            </div>
          </div>
        </Card>
        <Card title="License" icon={Ticket}>
          <div class="stack-v">
            <dl class="kv">
              <dt>Status</dt>
              <dd>
                <Badge color={user.state === 'expired' ? 'red' : user.state === 'pending' ? 'amber' : 'green'}>
                  {user.state === 'pending' ? 'Awaiting approval' : user.state === 'expired' ? 'Expired' : 'Active'}
                </Badge>
              </dd>
              <dt>
                <span class="row" style={{ gap: 6 }}>
                  <CalendarClock size={14} /> Valid until
                </span>
              </dt>
              <dd>
                {licenseText(user)}
                {user.expiresAt && user.role !== 'admin' && <span class="muted small"> ({expiresIn})</span>}
              </dd>
            </dl>
            {user.role !== 'admin' && (
              <div class="row-end">
                <Field label="License key" help="Extends your account by the key's duration." style={{ flex: 1 }}>
                  <Input icon={Ticket} value={license} onInput={(v) => setLicense(v.toUpperCase())} placeholder="DE-XXXXX-XXXXX-XXXXX-XXXXX" />
                </Field>
                <Button variant="primary" icon={BadgeCheck} loading={busy === 'license'} disabled={license.length < 10} onClick={() => doing('license', async () => {
                  const r = await api.post('/api/account/license', { key: license });
                  appStore.set({ user: r.user });
                  setLicense('');
                }, 'License key applied')}>
                  Apply
                </Button>
              </div>
            )}
          </div>
        </Card>
      </div>

      <Card title="Security" icon={Lock} id="security">
        <div class="grid grid-2" style={{ gap: 28 }}>
          <div class="stack-v">
            <span class="section-title" style={{ margin: 0 }}>
              <KeyRound size={16} /> {user.hasPassword ? 'Change password' : 'Set a password'}
            </span>
            {user.hasPassword && (
              <Field label="Current password">
                <PasswordInput icon={Lock} value={pw.current} onInput={(v) => setPw({ ...pw, current: v })} autoComplete="current-password" />
              </Field>
            )}
            <div class="grid grid-2">
              <Field label="New password">
                <PasswordInput icon={Lock} value={pw.next} onInput={(v) => setPw({ ...pw, next: v })} placeholder="At least 8 characters" autoComplete="new-password" />
              </Field>
              <Field label="Confirm new password" error={pw.confirm && pw.confirm !== pw.next ? 'Passwords do not match' : ''}>
                <PasswordInput icon={Lock} value={pw.confirm} onInput={(v) => setPw({ ...pw, confirm: v })} autoComplete="new-password" />
              </Field>
            </div>
            <div class="row" style={{ justifyContent: 'flex-end' }}>
              <Button variant="primary" icon={Save} loading={busy === 'pw'} disabled={pw.next.length < 8 || pw.next !== pw.confirm} onClick={() => doing('pw', async () => {
                await api.post('/api/account/password', pw);
                setPw({ current: '', next: '', confirm: '' });
                appStore.set({ user: { ...user, hasPassword: true } });
              }, 'Password updated. Other sessions were signed out.')}>
                Update password
              </Button>
            </div>
          </div>
          <TwoFactor user={user} />
        </div>
        {authState && authState.googleEnabled && (
          <>
            <div class="divider" />
            <div class="row" style={{ justifyContent: 'space-between' }}>
              <span class="section-title" style={{ margin: 0 }}>
                <GoogleIcon size={16} /> Google sign-in
                {user.googleLinked ? <Badge color="green">Linked</Badge> : <Badge>Not linked</Badge>}
              </span>
              {user.googleLinked ? (
                <Button variant="danger" icon={Unlink} loading={busy === 'unlink'} onClick={() => doing('unlink', async () => {
                  const r = await api.post('/api/account/google/unlink');
                  appStore.set({ user: r.user });
                }, 'Google unlinked')}>
                  Unlink Google
                </Button>
              ) : (
                <a class="btn btn-outline" href="/api/auth/google/start?link=1" style={{ textDecoration: 'none' }}>
                  <Link2 size={15} /> Link Google account
                </a>
              )}
            </div>
          </>
        )}
      </Card>

      <Card title="Preferences" icon={Palette}>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <div class="row">
            <span class="field-label">Theme</span>
            <Segmented value={theme} onChange={setTheme} options={[{ value: 'light', label: 'Light', icon: Sun }, { value: 'dark', label: 'Dark', icon: Moon }]} />
          </div>
          <Button variant="soft" icon={Compass} onClick={() => appStore.set({ tourOpen: true })}>
            Replay onboarding tour
          </Button>
        </div>
      </Card>
    </div>
  );
}

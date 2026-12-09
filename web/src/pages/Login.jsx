import { useEffect, useState } from 'preact/hooks';
import { User, Lock, LogIn, UserPlus, ShieldCheck, Mail, KeyRound, ArrowLeft, Moon, Sun, Info } from 'lucide-preact';
import { api } from '../api.js';
import { appStore, useApp, setTheme } from '../state.js';
import { navigate, query, Link } from '../router.jsx';
import { Button, Field, Input, PasswordInput, Alert, Logo, GoogleIcon, IconButton } from '../components/ui.jsx';
import { formatDate } from '../util.js';

const ERRORS = {
  google_not_configured: 'Google sign-in has not been configured by the administrator.',
  google_state: 'Google sign-in expired. Please try again.',
  google_token: 'Google rejected the sign-in. Check the client ID and secret.',
  google_profile: 'Could not read your Google profile.',
  google_unreachable: 'Google could not be reached. Try again later.',
  google_unverified: 'Your Google email address is not verified.',
  registration_closed: 'Registration is closed. Ask an administrator to create your account.',
};

export function Login() {
  const { authState, theme } = useApp();
  const q = query();
  const firstRun = authState && !authState.hasUsers;
  const [mode, setMode] = useState(q.totp ? 'totp' : firstRun ? 'register' : 'login');
  const [ticket, setTicket] = useState(q.totp || '');
  const [form, setForm] = useState({ username: '', password: '', confirm: '', email: '', code: '' });
  const [error, setError] = useState(q.error ? ERRORS[q.error] || 'Sign-in failed.' : '');
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    if (firstRun) setMode('register');
  }, [firstRun]);

  const done = (user) => {
    appStore.set({ user });
    api.get('/api/auth/state').then((s) => appStore.set({ authState: s })).catch(() => {});
    navigate(q.next && q.next.startsWith('/app') ? q.next : '/app', { replace: true });
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (mode === 'login') {
        const r = await api.post('/api/auth/login', { username: form.username, password: form.password });
        if (r.totpRequired) {
          setTicket(r.ticket);
          setMode('totp');
        } else done(r.user);
      } else if (mode === 'register') {
        if (form.password !== form.confirm) throw new Error('Passwords do not match.');
        const r = await api.post('/api/auth/register', { username: form.username, password: form.password, email: form.email || undefined });
        done(r.user);
      } else {
        const r = await api.post('/api/auth/login/totp', { ticket, code: form.code });
        done(r.user);
      }
    } catch (err) {
      setError(err.message);
      if (mode === 'totp' && /expired|sign in again/i.test(err.message)) setMode('login');
    } finally {
      setBusy(false);
    }
  };

  const title = mode === 'totp' ? 'Two-factor authentication' : firstRun ? 'Create the administrator account' : mode === 'register' ? 'Create your account' : 'Sign in to DockElement';
  const sub = mode === 'totp' ? 'Enter the 6-digit code from your authenticator app, or a recovery code.' : firstRun ? 'The first account becomes the administrator of this installation.' : mode === 'register' ? 'New accounts need administrator approval before they can be used.' : 'Manage your Docker stacks, sources and tunnels.';

  return (
    <div class="auth-page">
      <div style={{ position: 'fixed', top: 12, right: 12 }}>
        <IconButton icon={theme === 'dark' ? Sun : Moon} title="Toggle theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} />
      </div>
      <div class="card auth-card">
        <div class="auth-logo">
          <Logo size={34} />
          DockElement
        </div>
        <div class="auth-sub">
          <b style={{ color: 'var(--text)', display: 'block', fontSize: 15, marginBottom: 2 }}>{title}</b>
          {sub}
        </div>
        <form onSubmit={submit} class="stack-v">
          {error && <Alert type="danger">{error}</Alert>}
          {mode === 'totp' ? (
            <Field label="Authentication code">
              <Input icon={KeyRound} value={form.code} onInput={set('code')} placeholder="123 456" autoComplete="one-time-code" inputMode="text" autoFocus />
            </Field>
          ) : (
            <>
              <Field label={mode === 'login' ? 'Username or email' : 'Username'}>
                <Input icon={User} value={form.username} onInput={set('username')} placeholder={mode === 'login' ? 'Your username' : '3-32 characters'} autoComplete="username" autoFocus />
              </Field>
              {mode === 'register' && (
                <Field label="Email (optional)">
                  <Input icon={Mail} type="email" value={form.email} onInput={set('email')} placeholder="you@example.com" autoComplete="email" />
                </Field>
              )}
              <Field label="Password">
                <PasswordInput icon={Lock} value={form.password} onInput={set('password')} placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} />
              </Field>
              {mode === 'register' && (
                <Field label="Confirm password">
                  <PasswordInput icon={Lock} value={form.confirm} onInput={set('confirm')} placeholder="Repeat the password" autoComplete="new-password" />
                </Field>
              )}
            </>
          )}
          <Button type="submit" variant="primary" class="btn-block" loading={busy} icon={mode === 'totp' ? ShieldCheck : mode === 'register' ? UserPlus : LogIn}>
            {mode === 'totp' ? 'Verify' : mode === 'register' ? (firstRun ? 'Create administrator' : 'Create account') : 'Sign in'}
          </Button>
        </form>
        {mode !== 'totp' && authState && authState.googleEnabled && (
          <>
            <div class="or">or</div>
            <a class="btn btn-google" href="/api/auth/google/start" style={{ textDecoration: 'none' }}>
              <GoogleIcon size={17} />
              Continue with Google
            </a>
          </>
        )}
        <div class="row" style={{ justifyContent: 'center', marginTop: 14, fontSize: 13 }}>
          {mode === 'totp' ? (
            <a href="#" onClick={(e) => { e.preventDefault(); setMode('login'); setError(''); }} class="row" style={{ gap: 4 }}>
              <ArrowLeft size={14} /> Back to sign in
            </a>
          ) : firstRun ? null : mode === 'login' ? (
            authState && authState.registrationEnabled ? (
              <span class="text-2">
                No account?{' '}
                <a href="#" onClick={(e) => { e.preventDefault(); setMode('register'); setError(''); }}>
                  Register
                </a>
              </span>
            ) : (
              <span class="text-2 row" style={{ gap: 4 }}>
                <Info size={13} /> Ask your administrator for an account.
              </span>
            )
          ) : (
            <span class="text-2">
              Already registered?{' '}
              <a href="#" onClick={(e) => { e.preventDefault(); setMode('login'); setError(''); }}>
                Sign in
              </a>
            </span>
          )}
        </div>
      </div>
      <div class="auth-foot">
        DockElement v{(authState && authState.version) || __APP_VERSION__}
        <br />
        Built {formatDate((authState && authState.buildTime) || __BUILD_TIME__)}
        {authState && authState.landingEnabled && (
          <>
            {' · '}
            <Link href="/">Home</Link>
          </>
        )}
      </div>
    </div>
  );
}

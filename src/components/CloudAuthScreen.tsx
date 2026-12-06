import React from 'react';
import { Cloud, Database, Lock, LogIn, ShieldCheck, UserPlus } from 'lucide-react';
import { signInSupabase, signUpSupabase } from '../lib/db';

interface CloudAuthScreenProps {
  shopName: string;
  onAuthenticated: () => Promise<void>;
  onSwitchToLocal: () => Promise<void>;
}

export const CloudAuthScreen: React.FC<CloudAuthScreenProps> = ({
  shopName,
  onAuthenticated,
  onSwitchToLocal,
}) => {
  const [mode, setMode] = React.useState<'SIGNIN' | 'SIGNUP'>('SIGNIN');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [info, setInfo] = React.useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!email.trim() || password.length < 6) {
      setError('Enter your email and a password of at least 6 characters.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'SIGNIN') {
        await signInSupabase(email.trim(), password);
        await onAuthenticated();
      } else {
        const res = await signUpSupabase(email.trim(), password);
        if (res.hasSession) {
          await onAuthenticated();
        } else {
          setInfo(
            'Account created! Check your email to confirm (or disable email confirmation / confirm user in Supabase Authentication → Users), then Sign In.'
          );
          setMode('SIGNIN');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#141c2f] flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-5 shadow-2xl">
        <div className="text-center space-y-1.5">
          <div className="w-11 h-11 rounded-full bg-sky-50 text-sky-700 border border-sky-200 flex items-center justify-center mx-auto">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <h1 className="text-base font-bold text-slate-900">{shopName} — Cloud Sign In</h1>
          <p className="text-xs text-slate-500">
            Authenticated access protects your Supabase PostgreSQL shop bills, party khata, and stock.
          </p>
        </div>

        <div className="grid grid-cols-2 rounded-lg bg-slate-100 p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => {
              setMode('SIGNIN');
              setError(null);
            }}
            className={`py-1.5 rounded-md cursor-pointer transition ${
              mode === 'SIGNIN' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('SIGNUP');
              setError(null);
            }}
            className={`py-1.5 rounded-md cursor-pointer transition ${
              mode === 'SIGNUP' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
            }`}
          >
            Create Owner Account
          </button>
        </div>

        {error && (
          <div className="p-2.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
            {error}
          </div>
        )}
        {info && (
          <div className="p-2.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium">
            {info}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div>
            <label htmlFor="cloud-email" className="block font-semibold text-slate-700 mb-1">
              Owner Email
            </label>
            <input
              id="cloud-email"
              type="email"
              required
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="shop@example.com"
              className="w-full min-h-[42px] px-3 py-2 rounded-md border border-slate-300 text-sm focus:outline-none focus:border-sky-600"
            />
          </div>

          <div>
            <label htmlFor="cloud-password" className="block font-semibold text-slate-700 mb-1">
              Password
            </label>
            <input
              id="cloud-password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 6 characters"
              className="w-full min-h-[42px] px-3 py-2 rounded-md border border-slate-300 text-sm focus:outline-none focus:border-sky-600"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[44px] rounded-md bg-[#141c2f] hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {mode === 'SIGNIN' ? (
              <>
                <LogIn className="w-4 h-4" />
                {busy ? 'Signing in...' : 'Sign In to Cloud Sync'}
              </>
            ) : (
              <>
                <UserPlus className="w-4 h-4" />
                {busy ? 'Creating Account...' : 'Create Owner Account'}
              </>
            )}
          </button>
        </form>

        <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2 text-[11px] text-slate-500">
          <span className="flex items-center gap-1">
            <Lock className="w-3 h-3" /> Secured via Supabase Auth + RLS
          </span>
          <button
            type="button"
            onClick={() => void onSwitchToLocal()}
            className="text-slate-600 hover:text-slate-900 font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Database className="w-3 h-3" /> Use Local Mode
          </button>
        </div>

        <div className="text-[11px] text-slate-400 flex items-center justify-center gap-1">
          <Cloud className="w-3 h-3" /> Sign in once on PC &amp; once on Mobile; session stays saved.
        </div>
      </div>
    </div>
  );
};

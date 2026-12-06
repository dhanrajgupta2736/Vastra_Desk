import React from 'react';
import { Delete, Lock, ShieldCheck } from 'lucide-react';
import { normalizePinInput, verifyShopPin } from '../lib/cloudSync';

interface ShopPinLockModalProps {
  shopName: string;
  expectedPinHash: string;
  onUnlocked: () => void;
}

export const ShopPinLockModal: React.FC<ShopPinLockModalProps> = ({
  shopName,
  expectedPinHash,
  onUnlocked,
}) => {
  const [pin, setPin] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [checking, setChecking] = React.useState(false);

  async function submitPin(candidate: string) {
    const clean = normalizePinInput(candidate);
    if (clean.length < 4) {
      setError('Enter your 4–6 digit Shop PIN');
      return;
    }
    setChecking(true);
    setError(null);
    const ok = await verifyShopPin(clean, expectedPinHash);
    setChecking(false);
    if (ok) {
      onUnlocked();
    } else {
      setError('Incorrect Shop PIN. Try again.');
      setPin('');
    }
  }

  function handleDigit(d: string) {
    setError(null);
    setPin((prev) => (prev.length < 6 ? prev + d : prev));
  }

  return (
    <div className="min-h-screen bg-[#141c2f] flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 max-w-xs w-full p-6 space-y-5 shadow-2xl">
        <div className="text-center space-y-1.5">
          <div className="w-11 h-11 rounded-full bg-slate-100 text-[#141c2f] flex items-center justify-center mx-auto">
            <Lock className="w-5 h-5" />
          </div>
          <h1 className="text-base font-bold text-slate-900">{shopName}</h1>
          <p className="text-xs text-slate-500">Enter Shop PIN to unlock 24/7 Cloud Sync</p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitPin(pin);
          }}
          className="space-y-4"
        >
          <div>
            <label htmlFor="shop-pin-unlock-input" className="sr-only">
              Shop PIN
            </label>
            <input
              id="shop-pin-unlock-input"
              type="password"
              inputMode="numeric"
              autoFocus
              value={pin}
              onChange={(e) => {
                setError(null);
                setPin(normalizePinInput(e.target.value));
              }}
              placeholder="••••"
              maxLength={6}
              className="w-full text-center tracking-[0.5em] text-xl font-bold py-2.5 rounded-lg border border-slate-300 focus:outline-none focus:border-sky-600 tabular-nums"
            />
            {error && (
              <div className="text-xs text-rose-600 font-medium text-center mt-2">{error}</div>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => handleDigit(digit)}
                className="min-h-[48px] rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 active:bg-slate-200 text-base font-bold text-slate-800 cursor-pointer tabular-nums"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setError(null);
                setPin('');
              }}
              className="min-h-[48px] rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-600 cursor-pointer"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => handleDigit('0')}
              className="min-h-[48px] rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 active:bg-slate-200 text-base font-bold text-slate-800 cursor-pointer tabular-nums"
            >
              0
            </button>
            <button
              type="button"
              onClick={() => setPin((p) => p.slice(0, -1))}
              aria-label="Backspace digit"
              className="min-h-[48px] rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
            >
              <Delete className="w-4 h-4" />
            </button>
          </div>

          <button
            type="submit"
            disabled={checking || pin.length < 4}
            className="w-full min-h-[46px] rounded-lg bg-[#141c2f] hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <ShieldCheck className="w-4 h-4" />
            {checking ? 'Verifying...' : 'Unlock VastraDesk POS'}
          </button>
        </form>
      </div>
    </div>
  );
};

import React from 'react';
import { Download, RefreshCw, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'card';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'header' }) => {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [showGuide, setShowGuide] = React.useState(false);

  if (isInstalled) {
    if (variant === 'card') {
      return (
        <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2">
          <Smartphone className="w-4 h-4 shrink-0" />
          Installed as Standalone App on this device
        </div>
      );
    }
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={
          variant === 'card'
            ? 'w-full min-h-[44px] px-4 py-2.5 rounded-md bg-[#141c2f] hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition'
            : 'px-3 py-1.5 rounded-md bg-[#141c2f] hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0'
        }
      >
        <Download className="w-3.5 h-3.5" />
        Install Mobile App
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className={
            variant === 'card'
              ? 'w-full min-h-[44px] px-4 py-2.5 rounded-md bg-[#141c2f] hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition'
              : 'px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0'
          }
        >
          <Share className="w-3.5 h-3.5" />
          Install on iPhone
        </button>

        {showGuide && (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
            <div className="bg-white rounded-xl border border-[#dde3ec] max-w-sm w-full p-5 space-y-3 shadow-xl">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">Install VastraDesk POS on iPhone / iPad</h3>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  aria-label="Close iOS install instructions"
                  className="p-1.5 rounded hover:bg-slate-100 text-slate-500 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="text-xs text-slate-600 space-y-2 list-decimal pl-4 leading-relaxed">
                <li>
                  Open this VastraDesk POS link in <strong>Safari</strong>.
                </li>
                <li>
                  Tap the <strong>Share</strong> icon in the bottom Safari bar.
                </li>
                <li>
                  Scroll down and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-full min-h-[44px] rounded-md bg-slate-900 text-white text-xs font-bold cursor-pointer"
              >
                Got It
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  if (variant === 'card') {
    return (
      <div className="text-xs text-slate-600 bg-slate-50 border border-[#dde3ec] rounded-md p-3 space-y-1.5 leading-relaxed">
        <div className="font-semibold text-slate-800 flex items-center gap-1.5">
          <Smartphone className="w-3.5 h-3.5 text-slate-600" />
          {isAndroid ? 'Install on Android Chrome' : 'Install on Mobile Phone'}
        </div>
        <p>
          Open your Mobile Pairing URL in <strong>Chrome (Android)</strong> or <strong>Safari (iPhone)</strong>,
          then tap <strong>Install App</strong> / <strong>Add to Home Screen</strong> for a full-screen mobile app icon.
        </p>
      </div>
    );
  }

  return null;
};

interface OfflineIndicatorProps {
  pendingQueueCount: number;
  isSyncing: boolean;
  onSyncNow: () => void;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({
  pendingQueueCount,
  isSyncing,
  onSyncNow,
}) => {
  const isOnline = useOnlineStatus();

  if (isOnline && pendingQueueCount === 0) return null;

  return (
    <div
      role="status"
      className={`fixed bottom-18 md:bottom-4 left-3 right-3 md:left-auto md:right-4 z-40 flex items-center justify-between gap-3 rounded-lg px-3.5 py-2.5 text-xs font-semibold shadow-lg border ${
        !isOnline
          ? 'bg-amber-950 text-amber-50 border-amber-800'
          : 'bg-[#141c2f] text-white border-slate-700'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <WifiOff className="w-4 h-4 shrink-0 text-amber-300" />
        <span className="truncate">
          {!isOnline
            ? pendingQueueCount > 0
              ? `Offline · ${pendingQueueCount} change${pendingQueueCount === 1 ? '' : 's'} queued for auto-sync`
              : 'Offline Mode · Working from cached shop data'
            : `${pendingQueueCount} offline change${pendingQueueCount === 1 ? '' : 's'} ready to sync`}
        </span>
      </div>
      {isOnline && pendingQueueCount > 0 && (
        <button
          type="button"
          onClick={onSyncNow}
          disabled={isSyncing}
          className="px-2.5 py-1 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
          Sync Now
        </button>
      )}
    </div>
  );
};

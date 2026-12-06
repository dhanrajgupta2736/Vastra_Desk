import React from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cloud,
  CloudOff,
  Copy,
  Database,
  Download,
  Eye,
  EyeOff,
  Laptop,
  Link2,
  Lock,
  LogOut,
  QrCode,
  RefreshCw,
  Shield,
  Smartphone,
  Tablet,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import type { AppDataSnapshot, CloudSyncState, OfflineMutationEntry } from '../types';
import {
  buildMobilePairingUrl,
  clearOfflineQueue,
  formatRelativeSyncTime,
  getDefaultMobileAppUrl,
  getOrCreateLocalDeviceIdentity,
  getSavedShopPinHash,
  hashShopPin,
  isDeviceRecentlyActive,
  MIGRATION_002_REALTIME_SQL,
  MIGRATION_003_AUTH_RLS_SQL,
  normalizePinInput,
  parseMobilePairingHash,
  readOfflineQueue,
  saveShopPinHash,
  setMobileAppUrlPreference,
  updateLocalDeviceName,
  validateSupabaseCredentials,
} from '../lib/cloudSync';
import {
  getSavedSupabaseConfig,
  pushLocalDataToSupabase,
  saveSupabaseConfig,
  signOutSupabase,
} from '../lib/db';
import {
  removeSyncDevice,
  sendDeviceHeartbeat,
  testSupabaseSyncHealth,
  type SupabaseHealthResult,
} from '../lib/supabaseRealtime';
import { PWAInstallButton } from './PWAInstallButton';

interface MobileSyncPageProps {
  data: AppDataSnapshot;
  syncState: CloudSyncState;
  onSyncNow: () => Promise<void>;
  onCloudConfigChanged: () => Promise<void>;
  onLockNow: () => void;
}

export const MobileSyncPage: React.FC<MobileSyncPageProps> = ({
  data,
  syncState,
  onSyncNow,
  onCloudConfigChanged,
  onLockNow,
}) => {
  const savedCfg = getSavedSupabaseConfig();
  const [sbUrl, setSbUrl] = React.useState(savedCfg?.url ?? '');
  const [sbKey, setSbKey] = React.useState(savedCfg?.anonKey ?? '');
  const [showKey, setShowKey] = React.useState(false);
  const [connecting, setConnecting] = React.useState(false);
  const [health, setHealth] = React.useState<SupabaseHealthResult | null>(null);

  const [mobileAppUrl, setMobileAppUrl] = React.useState(() => getDefaultMobileAppUrl());
  const [qrDataUrl, setQrDataUrl] = React.useState<string | null>(null);
  const [pairingLink, setPairingLink] = React.useState<string>('');
  const [pastePairText, setPastePairText] = React.useState('');

  const [deviceIdentity, setDeviceIdentity] = React.useState(() =>
    getOrCreateLocalDeviceIdentity()
  );
  const [deviceNameInput, setDeviceNameInput] = React.useState(deviceIdentity.deviceName);

  const [pinHash, setPinHash] = React.useState<string | null>(() => getSavedShopPinHash());
  const [newPin, setNewPin] = React.useState('');
  const [confirmPin, setConfirmPin] = React.useState('');

  const [migrating, setMigrating] = React.useState(false);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<{
    tone: 'ok' | 'err' | 'info';
    text: string;
  } | null>(null);
  const [showSqlBox, setShowSqlBox] = React.useState(false);
  const [offlineQueue, setOfflineQueue] = React.useState<OfflineMutationEntry[]>(() =>
    readOfflineQueue()
  );

  React.useEffect(() => {
    setOfflineQueue(readOfflineQueue());
  }, [syncState.pendingQueueCount, syncState.lastSyncedAt]);

  function notify(text: string, tone: 'ok' | 'err' | 'info' = 'ok') {
    setFeedback({ text, tone });
    setTimeout(() => {
      setFeedback((curr) => (curr?.text === text ? null : curr));
    }, 5500);
  }

  async function copyText(id: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 2200);
    } catch {
      notify('Could not copy automatically — select and copy the text manually.', 'err');
    }
  }

  // Build QR code whenever connected Supabase config, hosted URL, or PIN changes
  React.useEffect(() => {
    const activeCfg = getSavedSupabaseConfig();
    if (!activeCfg) {
      setPairingLink('');
      setQrDataUrl(null);
      return;
    }

    const baseTarget =
      mobileAppUrl.trim() ||
      (typeof window !== 'undefined' && window.location.origin.startsWith('http')
        ? window.location.origin
        : 'https://vastradesk-pos.app');

    try {
      const link = buildMobilePairingUrl(baseTarget, {
        url: activeCfg.url,
        anonKey: activeCfg.anonKey,
        shopName: data.settings.shopName,
        pinHash: pinHash ?? undefined,
      });
      setPairingLink(link);
      void QRCode.toDataURL(link, {
        width: 240,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#0f172a', light: '#ffffff' },
      })
        .then(setQrDataUrl)
        .catch(() => setQrDataUrl(null));
    } catch {
      setPairingLink('');
      setQrDataUrl(null);
    }
  }, [syncState.mode, mobileAppUrl, data.settings.shopName, pinHash, sbUrl, sbKey]);

  async function handleConnectSupabase(e: React.FormEvent) {
    e.preventDefault();
    const check = validateSupabaseCredentials(sbUrl, sbKey);
    if (!check.valid) {
      notify(check.error || 'Enter a valid Supabase Project URL and Anon Key.', 'err');
      return;
    }

    setConnecting(true);
    setHealth(null);
    try {
      const res = await testSupabaseSyncHealth({
        url: check.normalizedUrl,
        anonKey: check.normalizedKey,
      });
      setHealth(res);
      if (!res.ok) {
        notify(res.error || 'Could not verify Supabase tables.', 'err');
        return;
      }

      saveSupabaseConfig({ url: check.normalizedUrl, anonKey: check.normalizedKey });
      setSbUrl(check.normalizedUrl);
      setSbKey(check.normalizedKey);
      await onCloudConfigChanged();
      notify(
        res.requiresAuth
          ? 'Supabase connected (RLS active) — Sign in with your Owner Email & Password to unlock sync.'
          : res.migration002Ready
            ? `Connected 24/7 Cloud Sync to ${res.shopName} (Realtime + Device Registry active)`
            : `Connected to ${res.shopName}. Run Migration 002 below to enable instant <1s live push.`,
        'ok'
      );
    } finally {
      setConnecting(false);
    }
  }

  async function handleDisconnectSupabase() {
    saveSupabaseConfig(null);
    setHealth(null);
    await onCloudConfigChanged();
    notify('Switched this device back to Local-Only Mode.', 'info');
  }

  async function handlePushLocalToCloud() {
    setMigrating(true);
    try {
      const res = await pushLocalDataToSupabase();
      await onSyncNow();
      notify(
        `Uploaded PC data to Supabase Cloud: ${res.items} items, ${res.parties} parties, ${res.sales} sales, ${res.purchases} purchases.`,
        'ok'
      );
    } catch (err) {
      notify(
        `Upload failed: ${err instanceof Error ? err.message : 'Check Supabase connection'}`,
        'err'
      );
    } finally {
      setMigrating(false);
    }
  }

  async function handleApplyPastedPairingLink(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseMobilePairingHash(pastePairText.trim());
    if (!parsed) {
      notify('Invalid pairing link. Copy the full link starting with https://.../#kst-pair=...', 'err');
      return;
    }

    setConnecting(true);
    try {
      const res = await testSupabaseSyncHealth({ url: parsed.url, anonKey: parsed.anonKey });
      setHealth(res);
      if (!res.ok) {
        notify(`Pairing link parsed, but Supabase check failed: ${res.error}`, 'err');
        return;
      }
      saveSupabaseConfig({ url: parsed.url, anonKey: parsed.anonKey });
      if (parsed.pinHash) {
        saveShopPinHash(parsed.pinHash);
        setPinHash(parsed.pinHash);
      }
      setSbUrl(parsed.url);
      setSbKey(parsed.anonKey);
      setPastePairText('');
      await onCloudConfigChanged();
      notify(`Linked to ${parsed.shopName} 24/7 Cloud Sync!`, 'ok');
    } finally {
      setConnecting(false);
    }
  }

  async function handleSaveDeviceName(e: React.FormEvent) {
    e.preventDefault();
    const updated = updateLocalDeviceName(deviceNameInput);
    setDeviceIdentity(updated);
    setDeviceNameInput(updated.deviceName);
    if (syncState.mode === 'SUPABASE') {
      await sendDeviceHeartbeat();
      await onSyncNow();
    }
    notify(`Device name updated to "${updated.deviceName}"`, 'ok');
  }

  async function handleSavePin(e: React.FormEvent) {
    e.preventDefault();
    const clean = normalizePinInput(newPin);
    if (clean.length < 4) {
      notify('Shop PIN must be 4 to 6 digits.', 'err');
      return;
    }
    if (clean !== normalizePinInput(confirmPin)) {
      notify('PIN and Confirm PIN do not match.', 'err');
      return;
    }
    const hashed = await hashShopPin(clean);
    saveShopPinHash(hashed);
    setPinHash(hashed);
    setNewPin('');
    setConfirmPin('');
    notify('Shop PIN Lock enabled. Included automatically in new Mobile QR Pairing links.', 'ok');
  }

  function handleDisablePin() {
    saveShopPinHash(null);
    setPinHash(null);
    notify('Shop PIN Lock disabled on this device.', 'info');
  }

  function handleDownloadQr() {
    if (!qrDataUrl) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `KST_Bills_Mobile_Link_QR.png`;
    a.click();
  }

  const isCloud = syncState.mode === 'SUPABASE';
  const channelLabel =
    !isCloud
      ? 'Local PC Only'
      : !syncState.isOnline
        ? 'Offline (Cached)'
        : syncState.channelStatus === 'LIVE'
          ? 'Live Realtime (<1s)'
          : syncState.channelStatus === 'CONNECTING'
            ? 'Connecting...'
            : 'Auto-Sync Active';

  const isLocalhostHost =
    typeof window !== 'undefined' &&
    /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname);

  return (
    <div className="space-y-4 max-w-6xl">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            Desktop ↔ Mobile 24/7 Cloud Sync
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Supabase PostgreSQL runs 24/7 in the cloud — your mobile app stays live over 4G/5G even when the shop PC is shut down.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isCloud && (
            <button
              type="button"
              onClick={() => void signOutSupabase().then(onCloudConfigChanged)}
              className="min-h-[40px] px-3 py-1.5 rounded-md border border-[#dde3ec] bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          )}
          {pinHash && (
            <button
              type="button"
              onClick={onLockNow}
              className="min-h-[40px] px-3 py-1.5 rounded-md border border-[#dde3ec] bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5" /> Lock Screen
            </button>
          )}
          <button
            type="button"
            onClick={() => void onSyncNow()}
            disabled={syncState.isSyncing}
            className="min-h-[40px] px-3.5 py-1.5 rounded-md bg-[#141c2f] hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncState.isSyncing ? 'animate-spin' : ''}`} />
            {syncState.isSyncing ? 'Syncing...' : 'Sync Now'}
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`px-4 py-2.5 rounded-lg text-xs font-semibold flex items-center gap-2 border ${
            feedback.tone === 'err'
              ? 'bg-rose-50 text-rose-800 border-rose-200'
              : feedback.tone === 'info'
                ? 'bg-slate-900 text-white border-slate-800'
                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
          }`}
        >
          {feedback.tone === 'err' ? (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* 4-Column Sync Status Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-lg border border-[#dde3ec] p-3.5">
          <div className="text-xs text-slate-500 font-medium">Cloud Engine</div>
          <div className="mt-1 flex items-center gap-1.5 text-sm font-bold text-slate-900">
            {isCloud ? (
              <Cloud className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <Database className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <span className="truncate">{isCloud ? 'Supabase 24/7' : 'Local Storage'}</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">{channelLabel}</div>
        </div>

        <div className="bg-white rounded-lg border border-[#dde3ec] p-3.5">
          <div className="text-xs text-slate-500 font-medium">Last Cloud Sync</div>
          <div className="mt-1 text-sm font-bold text-slate-900 tabular-nums">
            {isCloud ? formatRelativeSyncTime(syncState.lastSyncedAt) : 'Not Linked'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {syncState.isOnline ? 'Internet Connected' : 'Offline — Cached Data'}
          </div>
        </div>

        <div className="bg-white rounded-lg border border-[#dde3ec] p-3.5">
          <div className="text-xs text-slate-500 font-medium">Offline Queue</div>
          <div className="mt-1 text-sm font-bold text-slate-900 tabular-nums">
            {syncState.pendingQueueCount} pending
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {syncState.pendingQueueCount > 0 ? 'Auto-syncs on reconnect' : 'All changes up to date'}
          </div>
        </div>

        <div className="bg-white rounded-lg border border-[#dde3ec] p-3.5">
          <div className="text-xs text-slate-500 font-medium">Linked Devices</div>
          <div className="mt-1 text-sm font-bold text-slate-900 tabular-nums">
            {syncState.devices.length} {syncState.devices.length === 1 ? 'device' : 'devices'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            PC off? Mobile still stays live
          </div>
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT: Supabase Connection + SQL Realtime + Local -> Cloud Push */}
        <div className="lg:col-span-7 space-y-4">
          {/* 1. Supabase Cloud Connection Form */}
          <form
            onSubmit={handleConnectSupabase}
            className="bg-white rounded-lg border border-[#dde3ec] p-4 sm:p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  1. Connect Supabase Cloud Database
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Paste your free Supabase project credentials once on your PC.
                </p>
              </div>
              <span className="text-xs font-semibold text-slate-600">
                {isCloud ? 'Status: Connected' : 'Status: Local Only'}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 text-xs">
              <div>
                <label htmlFor="sync-sb-url" className="block font-semibold text-slate-700 mb-1">
                  Supabase Project URL
                </label>
                <input
                  id="sync-sb-url"
                  type="url"
                  value={sbUrl}
                  onChange={(e) => setSbUrl(e.target.value)}
                  placeholder="https://your-project-id.supabase.co"
                  className="w-full min-h-[42px] px-3 py-2 rounded-md border border-slate-300 font-mono text-xs focus:outline-none focus:border-sky-600"
                />
              </div>

              <div>
                <label htmlFor="sync-sb-key" className="block font-semibold text-slate-700 mb-1">
                  Supabase Anon Public Key
                </label>
                <div className="relative">
                  <input
                    id="sync-sb-key"
                    type={showKey ? 'text' : 'password'}
                    value={sbKey}
                    onChange={(e) => setSbKey(e.target.value)}
                    placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
                    className="w-full min-h-[42px] pl-3 pr-10 py-2 rounded-md border border-slate-300 font-mono text-xs focus:outline-none focus:border-sky-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    aria-label={showKey ? 'Hide Supabase key' : 'Show Supabase key'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-2 text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>

            {health && health.ok && (
              <div className="text-xs bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2.5 text-emerald-900 space-y-1">
                <div className="font-bold">
                  Verified Cloud Shop: {health.shopName}
                </div>
                <div className="text-emerald-800 tabular-nums">
                  {health.itemsCount ?? 0} items · {health.partiesCount ?? 0} parties ·{' '}
                  {health.salesCount ?? 0} bills ·{' '}
                  {health.migration002Ready
                    ? 'Realtime 002 Active'
                    : 'Run Migration 002 for <1s Live Push'}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {isCloud ? (
                <button
                  type="button"
                  onClick={() => void handleDisconnectSupabase()}
                  className="min-h-[40px] px-3 py-1.5 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <CloudOff className="w-3.5 h-3.5" /> Disconnect Cloud
                </button>
              ) : (
                <span className="text-[11px] text-slate-500">
                  Supabase Dashboard → Project Settings → API
                </span>
              )}

              <button
                type="submit"
                disabled={connecting}
                className="min-h-[42px] px-4 py-2 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {connecting ? 'Testing Connection...' : isCloud ? 'Update & Verify Cloud' : 'Test & Connect 24/7 Cloud'}
              </button>
            </div>
          </form>

          {/* 2. One-Time SQL Setup & Realtime Migration 002 */}
          <div className="bg-white rounded-lg border border-[#dde3ec] p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  2. Enable 24/7 Live Realtime &amp; Security in Supabase SQL Editor
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Run <code className="bg-slate-100 px-1 py-0.5 rounded">001_init.sql</code>,{' '}
                  <code className="bg-slate-100 px-1 py-0.5 rounded">002_realtime_mobile_sync.sql</code>, and{' '}
                  <code className="bg-slate-100 px-1 py-0.5 rounded">003_auth_rls_security.sql</code> in Supabase SQL Editor for live PC ↔ Mobile sync + authenticated Row Level Security.
                </p>
              </div>
              {isCloud && (
                <span
                  className={`text-xs font-bold ${
                    syncState.migration002Ready ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {syncState.migration002Ready ? 'Migration 002 Ready' : 'Migration 002 Needed'}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void copyText('sql-002', MIGRATION_002_REALTIME_SQL)}
                className="min-h-[40px] px-3.5 py-2 rounded-md bg-[#141c2f] hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                {copiedId === 'sql-002' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" /> Copied Migration 002 SQL
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" /> Copy Realtime SQL (002)
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void copyText('sql-003', MIGRATION_003_AUTH_RLS_SQL)}
                className="min-h-[40px] px-3.5 py-2 rounded-md border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                {copiedId === 'sql-003' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" /> Copied Auth &amp; RLS SQL (003)
                  </>
                ) : (
                  <>
                    <Shield className="w-3.5 h-3.5" /> Copy Auth &amp; RLS SQL (003)
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowSqlBox((s) => !s)}
                className="min-h-[40px] px-3 py-2 rounded-md border border-[#dde3ec] bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                {showSqlBox ? 'Hide SQL Script' : 'Preview SQL Scripts'}
              </button>
            </div>

            {showSqlBox && (
              <pre className="text-[11px] font-mono bg-slate-950 text-slate-100 rounded-md p-3 overflow-x-auto max-h-56 leading-relaxed">
                {`${MIGRATION_002_REALTIME_SQL}\n\n${MIGRATION_003_AUTH_RLS_SQL}`}
              </pre>
            )}
          </div>

          {/* 3. One-Click Upload Existing PC Data -> Cloud */}
          <div className="bg-white rounded-lg border border-[#dde3ec] p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  3. Upload Existing PC Data to Cloud
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Already added items, parties, or bills locally on this PC? Push everything safely into Supabase so it appears on your phone immediately.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-xs text-slate-600 tabular-nums">
                Current Snapshot: <strong>{data.items.length}</strong> items ·{' '}
                <strong>{data.parties.length}</strong> parties ·{' '}
                <strong>{data.sales.length}</strong> bills ·{' '}
                <strong>{data.purchases.length}</strong> purchases
              </div>

              <button
                type="button"
                onClick={() => void handlePushLocalToCloud()}
                disabled={!isCloud || migrating}
                className="min-h-[42px] px-4 py-2 rounded-md border border-sky-600 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <UploadCloud className="w-4 h-4" />
                {migrating ? 'Uploading to Cloud...' : 'Push Local PC Data → Cloud'}
              </button>
            </div>
          </div>
        </div>

        {/* RIGHT: QR Desktop-to-Mobile Pairing + PWA Install + Shop PIN */}
        <div className="lg:col-span-5 space-y-4">
          {/* Desktop-to-Mobile QR Pairing Card */}
          <div className="bg-white rounded-lg border border-[#dde3ec] p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <QrCode className="w-4 h-4 text-sky-600" />
                <h2 className="text-sm font-bold text-slate-900">
                  Link Mobile App via QR Code
                </h2>
              </div>
              <span className="text-[11px] font-medium text-slate-500">Zero Typing on Phone</span>
            </div>

            <div className="space-y-2 text-xs">
              <label htmlFor="mobile-app-url" className="block font-semibold text-slate-700">
                Hosted Mobile App URL (HTTPS)
              </label>
              <input
                id="mobile-app-url"
                type="url"
                value={mobileAppUrl}
                onChange={(e) => {
                  setMobileAppUrl(e.target.value);
                  setMobileAppUrlPreference(e.target.value);
                }}
                placeholder="https://your-app.pages.dev or https://your-app.vercel.app"
                className="w-full min-h-[42px] px-3 py-2 rounded-md border border-slate-300 font-mono text-xs focus:outline-none focus:border-sky-600"
              />
              {isLocalhostHost && !mobileAppUrl.trim() && (
                <p className="text-[11px] text-amber-700 leading-relaxed">
                  You are running on localhost. Enter your deployed HTTPS URL (Cloudflare Pages, Vercel, or AI Studio Shared URL) so your phone can open VastraDesk POS from anywhere over 4G/5G.
                </p>
              )}
            </div>

            {isCloud && qrDataUrl ? (
              <div className="space-y-3">
                <div className="flex flex-col items-center justify-center bg-slate-50 border border-[#dde3ec] rounded-lg p-4">
                  <img
                    src={qrDataUrl}
                    alt="Scan to link VastraDesk POS Mobile App"
                    className="w-48 h-48 rounded bg-white p-2 border border-slate-200"
                  />
                  <p className="text-[11px] text-slate-600 text-center mt-2.5 leading-relaxed">
                    Point your phone camera at this QR code to open <strong>{data.settings.shopName}</strong> and connect automatically.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void copyText('pair-link', pairingLink)}
                    className="min-h-[42px] px-3 py-2 rounded-md bg-[#141c2f] hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {copiedId === 'pair-link' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" /> Copied Link
                      </>
                    ) : (
                      <>
                        <Link2 className="w-3.5 h-3.5" /> Copy Link
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadQr}
                    className="min-h-[42px] px-3 py-2 rounded-md border border-[#dde3ec] bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Save QR PNG
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Credentials travel inside the browser <code className="bg-slate-100 px-1 rounded">#kst-pair=</code> fragment only — never sent to web hosting logs.
                </p>
              </div>
            ) : (
              <div className="bg-slate-50 border border-dashed border-slate-300 rounded-lg p-5 text-center space-y-2">
                <QrCode className="w-9 h-9 text-slate-400 mx-auto" />
                <div className="text-xs font-semibold text-slate-700">
                  Connect Supabase Cloud on the left to generate your Mobile QR Code
                </div>
                <p className="text-[11px] text-slate-500">
                  Once connected, scanning this QR on your phone links it to your shop in 2 seconds.
                </p>
              </div>
            )}

            {/* Manual Pairing Link Input (Handy when opening on Mobile via WhatsApp) */}
            <form
              onSubmit={handleApplyPastedPairingLink}
              className="pt-3 border-t border-slate-100 space-y-2"
            >
              <label htmlFor="paste-pair-link" className="block text-xs font-semibold text-slate-700">
                Have a Pairing Link from your PC? Paste it here
              </label>
              <div className="flex gap-2">
                <input
                  id="paste-pair-link"
                  type="text"
                  value={pastePairText}
                  onChange={(e) => setPastePairText(e.target.value)}
                  placeholder="https://.../#kst-pair=..."
                  className="flex-1 min-w-0 min-h-[40px] px-3 py-1.5 rounded-md border border-slate-300 font-mono text-xs focus:outline-none focus:border-sky-600"
                />
                <button
                  type="submit"
                  disabled={!pastePairText.trim() || connecting}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  Link Device
                </button>
              </div>
            </form>
          </div>

          {/* Install Mobile App (PWA) Card */}
          <div className="bg-white rounded-lg border border-[#dde3ec] p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-slate-700" />
              <h2 className="text-sm font-bold text-slate-900">Install as Mobile App (PWA)</h2>
            </div>
            <PWAInstallButton variant="card" />
          </div>

          {/* Optional Shop PIN Lock Card */}
          <form
            onSubmit={handleSavePin}
            className="bg-white rounded-lg border border-[#dde3ec] p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-slate-700" />
                <h2 className="text-sm font-bold text-slate-900">Shop Mobile PIN Lock</h2>
              </div>
              <span className={`text-xs font-bold ${pinHash ? 'text-emerald-700' : 'text-slate-400'}`}>
                {pinHash ? 'PIN Active' : 'Off'}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Protect your hosted mobile URL with a 4–6 digit PIN so only you and authorized staff can open shop accounts.
            </p>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label htmlFor="new-shop-pin" className="block font-semibold text-slate-600 mb-1">
                  {pinHash ? 'New PIN' : 'Set 4–6 Digit PIN'}
                </label>
                <input
                  id="new-shop-pin"
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={newPin}
                  onChange={(e) => setNewPin(normalizePinInput(e.target.value))}
                  placeholder="••••"
                  className="w-full min-h-[40px] px-3 py-1.5 rounded-md border border-slate-300 font-mono tracking-widest text-center"
                />
              </div>
              <div>
                <label htmlFor="confirm-shop-pin" className="block font-semibold text-slate-600 mb-1">
                  Confirm PIN
                </label>
                <input
                  id="confirm-shop-pin"
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(normalizePinInput(e.target.value))}
                  placeholder="••••"
                  className="w-full min-h-[40px] px-3 py-1.5 rounded-md border border-slate-300 font-mono tracking-widest text-center"
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              {pinHash ? (
                <button
                  type="button"
                  onClick={handleDisablePin}
                  className="min-h-[38px] px-3 py-1.5 rounded-md border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold cursor-pointer"
                >
                  Disable PIN
                </button>
              ) : (
                <span className="text-[11px] text-slate-400">Stored as SHA-256 hash</span>
              )}
              <button
                type="submit"
                disabled={newPin.length < 4}
                className="min-h-[38px] px-3.5 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {pinHash ? 'Update PIN' : 'Enable PIN'}
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Bottom Connected Devices Registry & Offline Queue */}
      <div className="bg-white rounded-lg border border-[#dde3ec] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#dde3ec] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Connected PC &amp; Mobile Devices</h2>
            <p className="text-xs text-slate-500">
              All devices sync through Supabase Cloud independently — turning off your counter PC never interrupts mobile access.
            </p>
          </div>

          <form onSubmit={handleSaveDeviceName} className="flex items-center gap-2">
            <label htmlFor="this-device-name" className="sr-only">
              Name this device
            </label>
            <input
              id="this-device-name"
              type="text"
              value={deviceNameInput}
              onChange={(e) => setDeviceNameInput(e.target.value)}
              placeholder="Device name (e.g. Shop Counter PC)"
              className="w-48 sm:w-56 min-h-[38px] px-2.5 py-1 rounded-md border border-slate-300 text-xs font-medium"
            />
            <button
              type="submit"
              className="min-h-[38px] px-3 py-1 rounded-md border border-[#dde3ec] bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 cursor-pointer whitespace-nowrap"
            >
              Rename
            </button>
          </form>
        </div>

        <div className="divide-y divide-slate-100">
          {syncState.devices.map((dev) => {
            const active = isDeviceRecentlyActive(dev.lastSeenAt);
            const Icon =
              dev.platform === 'MOBILE'
                ? Smartphone
                : dev.platform === 'TABLET'
                  ? Tablet
                  : Laptop;
            return (
              <div
                key={dev.deviceId}
                className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">
                      {dev.deviceName}
                      {dev.isCurrentDevice && (
                        <span className="ml-2 text-[11px] font-semibold text-sky-700">
                          (This Device)
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {dev.platform} · {dev.appMode === 'ELECTRON' ? 'Windows Desktop' : dev.appMode === 'PWA' ? 'Installed Mobile App' : 'Web Browser'} · Last seen{' '}
                      <span className="tabular-nums">{formatRelativeSyncTime(dev.lastSeenAt)}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span
                    className={`text-xs font-semibold ${
                      active ? 'text-emerald-700' : 'text-slate-500'
                    }`}
                  >
                    {active ? 'Active' : 'Standby'}
                  </span>
                  {!dev.isCurrentDevice && isCloud && (
                    <button
                      type="button"
                      onClick={async () => {
                        await removeSyncDevice(dev.deviceId);
                        await onSyncNow();
                        notify(`Removed ${dev.deviceName} from device list`, 'info');
                      }}
                      aria-label={`Remove ${dev.deviceName}`}
                      className="p-2 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Offline Queue Inspector (Only shown when queued items exist) */}
      {offlineQueue.length > 0 && (
        <div className="bg-white rounded-lg border border-amber-300 overflow-hidden">
          <div className="px-4 py-3 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-amber-950">
                Pending Offline Changes ({offlineQueue.length})
              </h2>
              <p className="text-xs text-amber-800">
                These actions were saved locally while offline and will upload automatically when internet is reachable.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                clearOfflineQueue();
                setOfflineQueue([]);
                void onSyncNow();
              }}
              className="px-3 py-1.5 rounded-md border border-amber-300 bg-white text-xs font-semibold text-amber-900 cursor-pointer"
            >
              Clear Queue
            </button>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {offlineQueue.map((item) => (
              <div key={item.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-800">{item.label}</div>
                  <div className="text-[11px] text-slate-500">
                    {item.type} · Queued {formatRelativeSyncTime(item.createdAt)}
                    {item.lastError ? ` · Error: ${item.lastError}` : ''}
                  </div>
                </div>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  Retries: {item.attempts}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

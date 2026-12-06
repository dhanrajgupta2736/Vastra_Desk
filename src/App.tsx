import React from 'react';
import { Layout, type NavSection } from './components/Layout';
import { Dashboard } from './components/Dashboard';
import { PosScreen } from './components/PosScreen';
import { ItemsPage } from './components/ItemsPage';
import { TagStudioPage } from './components/TagStudioPage';
import { SalesPage } from './components/SalesPage';
import { PurchasesPage } from './components/PurchasesPage';
import { PartiesPage } from './components/PartiesPage';
import { CashAndReportsPage } from './components/CashAndReportsPage';
import { SettingsPage } from './components/SettingsPage';
import { VyaparImportPage } from './components/VyaparImportPage';
import { MobileSyncPage } from './components/MobileSyncPage';
import { WhatsAppConnectModal } from './components/WhatsAppConnectModal';
import { OfflineIndicator } from './components/PWAInstallButton';
import { ShopPinLockModal } from './components/ShopPinLockModal';
import { CloudAuthScreen } from './components/CloudAuthScreen';
import type {
  AppDataSnapshot,
  CloudSyncState,
  Item,
  Party,
  PaymentRecord,
  Purchase,
  Sale,
  ShopSettings,
} from './types';
import {
  bulkImportItems,
  clearCompletedTagQueue,
  createPurchase,
  createSale,
  deleteItem,
  deleteSale,
  flushOfflineQueue,
  getStorageMode,
  getSupabaseAuthSession,
  importVyaparBundle,
  isCloudBulkOperationActive,
  loadSnapshot,
  markTagsPrinted,
  onSupabaseAuthChange,
  queueTags,
  recordPayment,
  removeTagQueueEntry,
  saveSettings,
  saveSupabaseConfig,
  signOutSupabase,
  updateSale,
  updateTagQueueQty,
  upsertItem,
  upsertParty,
} from './lib/db';
import {
  formatErrorMessage,
  getLastSyncedAt,
  getOrCreateLocalDeviceIdentity,
  getSavedShopPinHash,
  isShopPinUnlockedForSession,
  lockShopPinSession,
  markShopPinUnlockedForSession,
  parseMobilePairingHash,
  readOfflineQueue,
  saveShopPinHash,
  writeCloudCacheSnapshot,
} from './lib/cloudSync';
import {
  withCreatedPurchase,
  withCreatedSale,
  withDeletedItem,
  withDeletedSale,
  withQueuedTags,
  withRecordedPayment,
  withUpdatedSale,
  withUpsertedItem,
  withUpsertedParty,
} from './lib/saleLedger';
import {
  fetchSyncDevices,
  sendDeviceHeartbeat,
  subscribeToCloudRealtime,
} from './lib/supabaseRealtime';
import type { ParsedVyaparBundle, VyaparMigrationOptions } from './lib/vyaparImport';
import { getWhatsAppStatus, type WhatsAppState } from './lib/whatsappClient';
import { useOnlineStatus } from './hooks/usePWAInstall';

export function App() {
  const [activeTab, setActiveTab] = React.useState<NavSection>('dashboard');
  const [data, setData] = React.useState<AppDataSnapshot | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [globalSearch, setGlobalSearch] = React.useState('');
  const [editingSale, setEditingSale] = React.useState<Sale | null>(null);
  const [waModalOpen, setWaModalOpen] = React.useState(false);
  const [pairingNotice, setPairingNotice] = React.useState<string | null>(null);
  const [cloudConfigEpoch, setCloudConfigEpoch] = React.useState(0);
  const [cloudAuthChecked, setCloudAuthChecked] = React.useState<boolean>(
    () => getStorageMode() !== 'SUPABASE'
  );
  const [cloudAuthenticated, setCloudAuthenticated] = React.useState<boolean>(
    () => getStorageMode() !== 'SUPABASE'
  );
  const [pinLocked, setPinLocked] = React.useState<boolean>(() => !isShopPinUnlockedForSession());
  const isOnline = useOnlineStatus();

  const [waStatus, setWaStatus] = React.useState<WhatsAppState>({
    status: 'DISCONNECTED',
    qrDataUrl: null,
    phoneNumber: null,
    name: null,
    lastError: null,
  });

  const [syncState, setSyncState] = React.useState<CloudSyncState>(() => {
    const dev = getOrCreateLocalDeviceIdentity();
    const now = new Date().toISOString();
    return {
      mode: getStorageMode(),
      channelStatus: getStorageMode() === 'SUPABASE' ? 'CONNECTING' : 'LOCAL',
      isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
      lastSyncedAt: getLastSyncedAt(),
      pendingQueueCount: readOfflineQueue().length,
      isSyncing: false,
      lastError: null,
      migration002Ready: false,
      devices: [
        {
          deviceId: dev.deviceId,
          deviceName: dev.deviceName,
          platform: dev.platform,
          appMode: dev.appMode,
          lastSeenAt: now,
          lastSyncAt: now,
          isCurrentDevice: true,
        },
      ],
    };
  });

  // Check URL hash on boot for Desktop-to-Mobile QR Pairing payload (#kst-pair=...)
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const paired = parseMobilePairingHash(window.location.hash);
    if (!paired) return;

    saveSupabaseConfig({ url: paired.url, anonKey: paired.anonKey });
    if (paired.pinHash) {
      saveShopPinHash(paired.pinHash);
      // Require PIN entry on newly paired mobile device
      lockShopPinSession();
      setPinLocked(true);
    }
    try {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch {
      // ignore history errors in sandboxed iframes
    }
    setPairingNotice(`Linked to ${paired.shopName} 24/7 Cloud Sync!`);
    setCloudConfigEpoch((e) => e + 1);
  }, []);

  const refreshInFlightRef = React.useRef(false);
  const refreshQueuedRef = React.useRef(false);
  const lastRefreshDoneAtRef = React.useRef(0);
  const lastLocalMutationAtRef = React.useRef(0);
  const cacheWriteTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestDataRef = React.useRef<AppDataSnapshot | null>(null);
  const channelStatusRef = React.useRef(syncState.channelStatus);

  React.useEffect(() => {
    latestDataRef.current = data;
  }, [data]);

  React.useEffect(() => {
    return () => {
      if (cacheWriteTimerRef.current) clearTimeout(cacheWriteTimerRef.current);
    };
  }, []);

  const applyLocalSnapshotMutation = React.useCallback(
    (updater: (prev: AppDataSnapshot) => AppDataSnapshot) => {
      lastLocalMutationAtRef.current = Date.now();
      setData((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        latestDataRef.current = next;
        return next;
      });
      if (getStorageMode() === 'SUPABASE') {
        const nowIso = new Date().toISOString();
        setSyncState((prev) => ({
          ...prev,
          lastSyncedAt: nowIso,
          pendingQueueCount: readOfflineQueue().length,
        }));
        if (cacheWriteTimerRef.current) clearTimeout(cacheWriteTimerRef.current);
        cacheWriteTimerRef.current = setTimeout(() => {
          if (latestDataRef.current) {
            writeCloudCacheSnapshot(latestDataRef.current);
          }
        }, 200);
      }
    },
    []
  );

  const refresh = React.useCallback(async () => {
    if (refreshInFlightRef.current) {
      refreshQueuedRef.current = true;
      return;
    }
    refreshInFlightRef.current = true;
    const mode = getStorageMode();
    setSyncState((prev) => ({
      ...prev,
      mode,
      isSyncing: true,
      pendingQueueCount: readOfflineQueue().length,
    }));

    try {
      setLoadError(null);
      if (mode === 'SUPABASE' && (typeof navigator === 'undefined' || navigator.onLine)) {
        await flushOfflineQueue();
      }
      const snap = await loadSnapshot();
      setData(snap);

      const devRes = await fetchSyncDevices();
      setSyncState((prev) => ({
        ...prev,
        mode,
        isSyncing: false,
        lastSyncedAt: mode === 'SUPABASE' ? getLastSyncedAt() ?? new Date().toISOString() : prev.lastSyncedAt,
        pendingQueueCount: readOfflineQueue().length,
        lastError: null,
        migration002Ready: devRes.migration002Ready,
        devices: devRes.devices,
      }));
    } catch (err) {
      const msg = formatErrorMessage(err, 'Failed to load data');
      setLoadError(msg);
      setSyncState((prev) => ({
        ...prev,
        mode,
        isSyncing: false,
        pendingQueueCount: readOfflineQueue().length,
        lastError: msg,
      }));
    } finally {
      refreshInFlightRef.current = false;
      lastRefreshDoneAtRef.current = Date.now();
      setLoading(false);
      if (refreshQueuedRef.current) {
        refreshQueuedRef.current = false;
        void refresh();
      }
    }
  }, []);

  React.useEffect(() => {
    const mode = getStorageMode();
    if (mode !== 'SUPABASE') {
      setCloudAuthChecked(true);
      setCloudAuthenticated(true);
      return;
    }

    let cancelled = false;
    setCloudAuthChecked(false);
    void getSupabaseAuthSession().then((session) => {
      if (cancelled) return;
      setCloudAuthenticated(Boolean(session));
      setCloudAuthChecked(true);
    });

    const unsub = onSupabaseAuthChange((session) => {
      setCloudAuthenticated(Boolean(session));
      setCloudAuthChecked(true);
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [cloudConfigEpoch]);

  React.useEffect(() => {
    const mode = getStorageMode();
    if (mode === 'SUPABASE' && (!cloudAuthChecked || !cloudAuthenticated)) {
      return;
    }
    void refresh();
    void getWhatsAppStatus().then(setWaStatus);
  }, [refresh, cloudConfigEpoch, cloudAuthChecked, cloudAuthenticated]);

  // Keep online status reflected in syncState and auto-flush queue on reconnect
  React.useEffect(() => {
    setSyncState((prev) => ({
      ...prev,
      isOnline,
      channelStatus:
        prev.mode !== 'SUPABASE'
          ? 'LOCAL'
          : !isOnline
            ? 'OFFLINE'
            : prev.channelStatus === 'OFFLINE'
              ? 'CONNECTING'
              : prev.channelStatus,
    }));

    if (isOnline && getStorageMode() === 'SUPABASE' && lastRefreshDoneAtRef.current > 0) {
      void refresh();
    }
  }, [isOnline, refresh]);

  // 24/7 Live Supabase Realtime Subscription + Heartbeat + Mobile Focus Refresh
  React.useEffect(() => {
    const mode = getStorageMode();
    if (mode !== 'SUPABASE' || !cloudAuthChecked || !cloudAuthenticated) {
      setSyncState((prev) => ({
        ...prev,
        mode: mode === 'SUPABASE' ? 'SUPABASE' : 'LOCAL',
        channelStatus: mode === 'SUPABASE' ? 'CONNECTING' : 'LOCAL',
      }));
      return;
    }

    const refreshDevicesOnly = async () => {
      const devRes = await fetchSyncDevices();
      setSyncState((prev) => ({
        ...prev,
        migration002Ready: prev.migration002Ready || devRes.migration002Ready,
        devices: devRes.devices,
      }));
    };

    const unsubscribe = subscribeToCloudRealtime(
      () => {
        if (isCloudBulkOperationActive()) return;
        // Skip full cloud reload for Realtime echoes caused by this device's own edits
        if (Date.now() - lastLocalMutationAtRef.current < 3500) return;
        void refresh();
      },
      (status) => {
        channelStatusRef.current = status;
        setSyncState((prev) => ({ ...prev, channelStatus: status }));
      },
      () => {
        void refreshDevicesOnly();
      }
    );

    const pushHeartbeat = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const hb = await sendDeviceHeartbeat();
      const devRes = await fetchSyncDevices();
      setSyncState((prev) => ({
        ...prev,
        migration002Ready: hb.migration002Ready || devRes.migration002Ready,
        devices: devRes.devices,
      }));
    };

    void pushHeartbeat();
    const hbInterval = setInterval(() => {
      void pushHeartbeat();
    }, 60_000);

    // Only poll when Realtime WebSocket isn't LIVE, or as a gentle 5-minute safety refresh
    const pollInterval = setInterval(() => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      if (isCloudBulkOperationActive()) return;
      const elapsed = Date.now() - lastRefreshDoneAtRef.current;
      if (channelStatusRef.current !== 'LIVE' || elapsed > 5 * 60_000) {
        void refresh();
      }
    }, 60_000);

    const onVisibility = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      if (isCloudBulkOperationActive()) return;
      if (Date.now() - lastRefreshDoneAtRef.current > 60_000) {
        void refresh();
        void pushHeartbeat();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      unsubscribe();
      clearInterval(hbInterval);
      clearInterval(pollInterval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [cloudConfigEpoch, refresh, cloudAuthChecked, cloudAuthenticated]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        setActiveTab((curr) => (curr === 'pos' ? 'dashboard' : 'pos'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (getStorageMode() === 'SUPABASE') {
    if (!cloudAuthChecked) {
      return (
        <div className="h-screen flex items-center justify-center bg-[#f3f5f8] p-4">
          <div className="bg-white rounded-lg border border-[#dde3ec] p-6 max-w-sm w-full text-center text-sm font-bold text-slate-900">
            Checking Cloud Session...
          </div>
        </div>
      );
    }
    if (!cloudAuthenticated) {
      return (
        <CloudAuthScreen
          shopName={data?.settings.shopName || 'VastraDesk Apparel'}
          onAuthenticated={async () => {
            setCloudAuthenticated(true);
            setCloudAuthChecked(true);
            await refresh();
          }}
          onSwitchToLocal={async () => {
            saveSupabaseConfig(null);
            setCloudConfigEpoch((e) => e + 1);
            await refresh();
          }}
        />
      );
    }
  }

  const savedPinHash = getSavedShopPinHash();
  if (pinLocked && savedPinHash) {
    return (
      <ShopPinLockModal
        shopName={data?.settings.shopName || 'VastraDesk Apparel'}
        expectedPinHash={savedPinHash}
        onUnlocked={() => {
          markShopPinUnlockedForSession(savedPinHash);
          setPinLocked(false);
        }}
      />
    );
  }

  if (loading || !data) {
    const inCloud = getStorageMode() === 'SUPABASE';
    const hasEnvConfig = Boolean(
      import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY
    );
    return (
      <div className="h-screen flex items-center justify-center bg-[#f3f5f8] p-4">
        <div className="bg-white rounded-lg border border-[#dde3ec] p-6 max-w-md w-full text-center space-y-3 shadow-sm">
          <div className="text-sm font-bold text-slate-900">
            {loadError ? 'Could not load VastraDesk POS Cloud Data' : 'Loading VastraDesk POS...'}
          </div>
          {loadError && (
            <>
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-md p-3 font-medium break-words text-left">
                {loadError}
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setLoading(true);
                    void refresh();
                  }}
                  className="px-3.5 py-2 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold cursor-pointer"
                >
                  Retry Load
                </button>
                {inCloud && (
                  <button
                    type="button"
                    onClick={() => {
                      void signOutSupabase().then(() => {
                        setCloudAuthenticated(false);
                        setLoadError(null);
                      });
                    }}
                    className="px-3.5 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Sign Out
                  </button>
                )}
                {inCloud && !hasEnvConfig && (
                  <button
                    type="button"
                    onClick={() => {
                      saveSupabaseConfig(null);
                      setLoadError(null);
                      setCloudConfigEpoch((e) => e + 1);
                      void refresh();
                    }}
                    className="px-3.5 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Switch to Local Mode
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  const storageMode = getStorageMode();
  const pendingTagCount = data.tagQueue
    .filter((t) => t.status === 'PENDING')
    .reduce((sum, t) => sum + t.qtyToPrint, 0);

  async function handleCloudConfigChanged() {
    setCloudConfigEpoch((e) => e + 1);
    await refresh();
  }

  async function handleSaveSale(saleInput: Omit<Sale, 'id' | 'invoiceNo'>) {
    const saved = await createSale(saleInput);
    applyLocalSnapshotMutation((prev) => withCreatedSale(prev, saved, true));
    return saved;
  }

  async function handleUpdateSale(
    saleId: string,
    saleInput: Omit<Sale, 'id' | 'invoiceNo'> & { invoiceNo?: string }
  ) {
    const updated = await updateSale(saleId, saleInput);
    applyLocalSnapshotMutation((prev) => withUpdatedSale(prev, saleId, updated));
    return updated;
  }

  async function handleDeleteSale(saleId: string) {
    await deleteSale(saleId);
    applyLocalSnapshotMutation((prev) => withDeletedSale(prev, saleId));
  }

  function handleStartEditSale(sale: Sale) {
    setEditingSale(sale);
    setActiveTab('pos');
  }

  async function handleQuickCreateParty(input: {
    name: string;
    mobile: string;
    partyType: 'RETAIL' | 'WHOLESALE';
  }): Promise<Party> {
    const saved = await upsertParty({
      name: input.name,
      mobile: input.mobile,
      partyType: input.partyType,
      address: '',
      openingBalance: 0,
      gstin: '',
      loyaltyPoints: 0,
      notes: 'Created from POS',
    });
    applyLocalSnapshotMutation((prev) => withUpsertedParty(prev, saved));
    return saved;
  }

  async function handleSaveItem(
    item: Omit<Item, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ) {
    const saved = await upsertItem(item);
    applyLocalSnapshotMutation((prev) => withUpsertedItem(prev, saved));
    return saved;
  }

  async function handleDeleteItem(id: string) {
    await deleteItem(id);
    applyLocalSnapshotMutation((prev) => withDeletedItem(prev, id));
  }

  async function handleBulkImport(rows: Array<Omit<Item, 'id' | 'createdAt' | 'updatedAt'>>) {
    const res = await bulkImportItems(rows);
    await refresh();
    return res;
  }

  async function handleQueueTags(item: Item, qty: number, source: 'ITEM' | 'MANUAL' = 'ITEM') {
    const queued = await queueTags([
      {
        itemId: item.id,
        barcode: item.barcode,
        itemName: item.name,
        sizeRange: item.sizeRange,
        retailPrice: item.retailPrice,
        mrp: item.mrp,
        qtyToPrint: qty,
        source,
      },
    ]);
    applyLocalSnapshotMutation((prev) => withQueuedTags(prev, queued));
  }

  async function handleSavePurchase(
    purchaseInput: Omit<Purchase, 'id' | 'purchaseNo'>,
    queueTagsAfterSave: boolean
  ) {
    const saved = await createPurchase(purchaseInput);
    let queuedTags: Awaited<ReturnType<typeof queueTags>> = [];
    if (queueTagsAfterSave) {
      const entries = saved.items
        .filter((l) => l.qty > 0)
        .map((l) => {
          const item = data?.items.find((i) => i.id === l.itemId);
          return {
            itemId: l.itemId,
            barcode: l.barcode,
            itemName: l.itemName,
            sizeRange: l.sizeRange,
            retailPrice: l.retailPriceSnapshot || item?.retailPrice || 0,
            mrp: item?.mrp || l.retailPriceSnapshot || 0,
            qtyToPrint: Math.max(1, Math.round(l.qty)),
            source: 'PURCHASE' as const,
          };
        });
      queuedTags = await queueTags(entries);
    }
    applyLocalSnapshotMutation((prev) => {
      const next = withCreatedPurchase(prev, saved, true);
      return queuedTags.length > 0 ? withQueuedTags(next, queuedTags) : next;
    });
    return saved;
  }

  async function handleQueuePurchaseTags(purchase: Purchase) {
    const entries = purchase.items.map((l) => {
      const item = data?.items.find((i) => i.id === l.itemId);
      return {
        itemId: l.itemId,
        barcode: l.barcode,
        itemName: l.itemName,
        sizeRange: l.sizeRange,
        retailPrice: l.retailPriceSnapshot || item?.retailPrice || 0,
        mrp: item?.mrp || l.retailPriceSnapshot || 0,
        qtyToPrint: Math.max(1, Math.round(l.qty)),
        source: 'PURCHASE' as const,
      };
    });
    const queued = await queueTags(entries);
    applyLocalSnapshotMutation((prev) => withQueuedTags(prev, queued));
  }

  async function handleSaveParty(
    party: Omit<Party, 'id' | 'createdAt' | 'currentBalance'> & { id?: string }
  ) {
    const saved = await upsertParty(party);
    applyLocalSnapshotMutation((prev) => withUpsertedParty(prev, saved));
    return saved;
  }

  async function handleRecordPayment(payment: Omit<PaymentRecord, 'id'>) {
    const saved = await recordPayment(payment);
    applyLocalSnapshotMutation((prev) => withRecordedPayment(prev, saved));
  }

  async function handleSaveSettings(settings: ShopSettings) {
    await saveSettings(settings);
    applyLocalSnapshotMutation((prev) => ({ ...prev, settings }));
  }

  async function handleVyaparMigration(
    bundle: ParsedVyaparBundle,
    options: VyaparMigrationOptions,
    onProgress?: (label: string) => void
  ) {
    const res = await importVyaparBundle(bundle, options, onProgress);
    await refresh();
    return res;
  }

  function handleGlobalSearch(q: string) {
    setGlobalSearch(q);
    if (!q.trim() || activeTab !== 'dashboard') return;
    const ql = q.toLowerCase();
    if (
      data?.items.some(
        (i) => i.barcode.toLowerCase().includes(ql) || i.name.toLowerCase().includes(ql)
      )
    ) {
      setActiveTab('items');
    } else if (
      data?.parties.some((p) => p.name.toLowerCase().includes(ql) || p.mobile.includes(ql))
    ) {
      setActiveTab('parties');
    }
  }

  return (
    <>
      <Layout
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        shopName={data.settings.shopName}
        storageMode={storageMode}
        syncState={syncState}
        onSyncNow={() => void refresh()}
        pendingTagCount={pendingTagCount}
        waStatus={waStatus}
        onOpenWhatsAppModal={() => setWaModalOpen(true)}
        onQuickAddPurchase={() => setActiveTab('purchases')}
        globalSearch={globalSearch}
        onGlobalSearchChange={handleGlobalSearch}
      >
        {pairingNotice && (
          <div className="mb-3 px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex items-center justify-between gap-2">
            <span>{pairingNotice}</span>
            <button
              type="button"
              onClick={() => setPairingNotice(null)}
              className="text-emerald-700 hover:underline font-bold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'dashboard' && (
          <Dashboard
            data={data}
            waStatus={waStatus}
            syncState={syncState}
            onOpenWhatsAppModal={() => setWaModalOpen(true)}
            onNavigate={setActiveTab}
            onEditSale={handleStartEditSale}
          />
        )}
        {activeTab === 'pos' && (
          <PosScreen
            data={data}
            editingSale={editingSale}
            onClearEditingSale={() => setEditingSale(null)}
            onSaveSale={handleSaveSale}
            onUpdateSale={handleUpdateSale}
            onQuickCreateParty={handleQuickCreateParty}
          />
        )}
        {activeTab === 'items' && (
          <ItemsPage
            data={data}
            onSaveItem={handleSaveItem}
            onDeleteItem={handleDeleteItem}
            onBulkImport={handleBulkImport}
            onQueueTags={(item, qty) => handleQueueTags(item, qty, 'ITEM')}
          />
        )}
        {activeTab === 'tags' && (
          <TagStudioPage
            data={data}
            onQueueManualTag={(item, qty) => handleQueueTags(item, qty, 'MANUAL')}
            onUpdateQty={async (id, qty) => {
              await updateTagQueueQty(id, qty);
              const safeQty = Math.max(1, Math.round(qty));
              applyLocalSnapshotMutation((prev) => ({
                ...prev,
                tagQueue: prev.tagQueue.map((t) =>
                  t.id === id ? { ...t, qtyToPrint: safeQty } : t
                ),
              }));
            }}
            onRemoveQueueEntry={async (id) => {
              await removeTagQueueEntry(id);
              applyLocalSnapshotMutation((prev) => ({
                ...prev,
                tagQueue: prev.tagQueue.filter((t) => t.id !== id),
              }));
            }}
            onMarkPrinted={async (ids) => {
              await markTagsPrinted(ids);
              const idSet = new Set(ids);
              applyLocalSnapshotMutation((prev) => ({
                ...prev,
                tagQueue: prev.tagQueue.map((t) =>
                  idSet.has(t.id) ? { ...t, status: 'PRINTED' } : t
                ),
              }));
            }}
            onClearPrinted={async () => {
              await clearCompletedTagQueue();
              applyLocalSnapshotMutation((prev) => ({
                ...prev,
                tagQueue: prev.tagQueue.filter((t) => t.status === 'PENDING'),
              }));
            }}
            onSaveSettings={handleSaveSettings}
          />
        )}
        {activeTab === 'sales' && (
          <SalesPage
            data={data}
            onCollectPayment={handleRecordPayment}
            onSaveSale={handleSaveSale}
            onEditSale={handleStartEditSale}
            onDeleteSale={handleDeleteSale}
            onOpenVyaparImport={() => setActiveTab('vyapar-import')}
          />
        )}
        {activeTab === 'purchases' && (
          <PurchasesPage
            data={data}
            onSavePurchase={handleSavePurchase}
            onQueuePurchaseTags={handleQueuePurchaseTags}
          />
        )}
        {activeTab === 'parties' && (
          <PartiesPage
            data={data}
            onSaveParty={handleSaveParty}
            onRecordPayment={handleRecordPayment}
            onOpenVyaparImport={() => setActiveTab('vyapar-import')}
          />
        )}
        {activeTab === 'reports' && (
          <CashAndReportsPage data={data} onTransfer={handleRecordPayment} />
        )}
        {activeTab === 'vyapar-import' && (
          <VyaparImportPage
            data={data}
            storageMode={storageMode}
            onCommitMigration={handleVyaparMigration}
            onNavigate={setActiveTab}
          />
        )}
        {activeTab === 'mobile-sync' && (
          <MobileSyncPage
            data={data}
            syncState={syncState}
            onSyncNow={refresh}
            onCloudConfigChanged={handleCloudConfigChanged}
            onLockNow={() => {
              lockShopPinSession();
              setPinLocked(true);
            }}
          />
        )}
        {activeTab === 'settings' && (
          <SettingsPage
            data={data}
            storageMode={storageMode}
            onSaveSettings={handleSaveSettings}
            onReloadAll={handleCloudConfigChanged}
            onOpenMobileSync={() => setActiveTab('mobile-sync')}
          />
        )}
      </Layout>

      <OfflineIndicator
        pendingQueueCount={syncState.pendingQueueCount}
        isSyncing={syncState.isSyncing}
        onSyncNow={() => void refresh()}
      />

      <WhatsAppConnectModal
        open={waModalOpen}
        onClose={() => setWaModalOpen(false)}
        settings={data.settings}
        onSaveSettings={handleSaveSettings}
        onStatusChange={setWaStatus}
      />
    </>
  );
}

export default App;

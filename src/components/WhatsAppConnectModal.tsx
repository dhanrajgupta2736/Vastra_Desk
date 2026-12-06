import React from 'react';
import {
  CheckCircle2,
  Loader2,
  LogOut,
  MessageCircle,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import type { ShopSettings, WhatsAppProvider } from '../types';
import {
  disconnectWhatsApp,
  getWhatsAppStatus,
  sendWhatsAppSmart,
  startWhatsAppConnect,
  type WhatsAppState,
} from '../lib/whatsappClient';

interface WhatsAppConnectModalProps {
  open: boolean;
  onClose: () => void;
  settings: ShopSettings;
  onSaveSettings: (next: ShopSettings) => Promise<void>;
  onStatusChange?: (state: WhatsAppState) => void;
}

export const WhatsAppConnectModal: React.FC<WhatsAppConnectModalProps> = ({
  open,
  onClose,
  settings,
  onSaveSettings,
  onStatusChange,
}) => {
  const [waState, setWaState] = React.useState<WhatsAppState>({
    status: 'DISCONNECTED',
    qrDataUrl: null,
    phoneNumber: null,
    name: null,
    lastError: null,
  });
  const [tab, setTab] = React.useState<WhatsAppProvider>(settings.waProvider || 'QR_PACED');
  const [phoneId, setPhoneId] = React.useState(settings.waCloudPhoneNumberId || '');
  const [accessToken, setAccessToken] = React.useState(settings.waCloudAccessToken || '');
  const [templateName, setTemplateName] = React.useState(
    settings.waCloudTemplateName || 'vastradesk_bill_receipt'
  );
  const [testMobile, setTestMobile] = React.useState('');
  const [testResult, setTestResult] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    setTab(settings.waProvider || 'QR_PACED');
    setPhoneId(settings.waCloudPhoneNumberId || '');
    setAccessToken(settings.waCloudAccessToken || '');
    setTemplateName(settings.waCloudTemplateName || 'vastradesk_bill_receipt');
  }, [settings]);

  const pollStatus = React.useCallback(async () => {
    const s = await getWhatsAppStatus();
    setWaState(s);
    onStatusChange?.(s);
  }, [onStatusChange]);

  React.useEffect(() => {
    if (!open) return;
    void pollStatus();
    const timer = setInterval(() => {
      void pollStatus();
    }, 2200);
    return () => clearInterval(timer);
  }, [open, pollStatus]);

  if (!open) return null;

  async function handleSelectMode(nextMode: WhatsAppProvider) {
    setTab(nextMode);
    await onSaveSettings({ ...settings, waProvider: nextMode });
  }

  async function handleSaveCloudConfig(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    await onSaveSettings({
      ...settings,
      waProvider: 'CLOUD_API',
      waCloudPhoneNumberId: phoneId.trim(),
      waCloudAccessToken: accessToken.trim(),
      waCloudTemplateName: templateName.trim() || 'vastradesk_bill_receipt',
    });
    setBusy(false);
    setTestResult('Saved Official Meta Cloud API configuration.');
  }

  async function handleStartLink() {
    setBusy(true);
    setTestResult(null);
    const s = await startWhatsAppConnect();
    setWaState(s);
    onStatusChange?.(s);
    setBusy(false);
  }

  async function handleDisconnect() {
    setBusy(true);
    const s = await disconnectWhatsApp();
    setWaState(s);
    onStatusChange?.(s);
    setBusy(false);
  }

  async function handleSendTest(e: React.FormEvent) {
    e.preventDefault();
    if (!testMobile.trim()) return;
    setBusy(true);
    const res = await sendWhatsAppSmart(
      testMobile.trim(),
      `Namaste! Test bill alert from *${settings.shopName}* (VastraDesk POS).`,
      {
        ...settings,
        waProvider: tab,
        waCloudPhoneNumberId: phoneId.trim(),
        waCloudAccessToken: accessToken.trim(),
        waCloudTemplateName: templateName.trim() || 'vastradesk_bill_receipt',
      }
    );
    setBusy(false);
    setTestResult(
      res.ok
        ? res.method === 'CLOUD_API'
          ? 'Sent via Official Meta Cloud API!'
          : res.method === 'DIRECT'
            ? 'Sent via Paced QR Bridge!'
            : 'Opened WhatsApp Web link fallback.'
        : res.error || 'Failed to send test message'
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2">
            <MessageCircle className="w-4 h-4 text-emerald-600" />
            <h2 className="text-sm font-bold text-slate-900">WhatsApp Auto-Bill Setup</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher Tabs */}
        <div className="grid grid-cols-2 border-b border-slate-200 text-xs font-semibold bg-slate-50/50">
          <button
            type="button"
            onClick={() => void handleSelectMode('CLOUD_API')}
            className={`py-2.5 px-3 border-b-2 cursor-pointer transition ${
              tab === 'CLOUD_API'
                ? 'border-emerald-600 text-emerald-800 bg-white'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Official Cloud API (0% Ban Risk)
          </button>
          <button
            type="button"
            onClick={() => void handleSelectMode('QR_PACED')}
            className={`py-2.5 px-3 border-b-2 cursor-pointer transition ${
              tab === 'QR_PACED'
                ? 'border-sky-600 text-sky-900 bg-white'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Phone QR Link (Free · Paced)
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[78vh] overflow-y-auto">
          {tab === 'CLOUD_API' ? (
            <form onSubmit={handleSaveCloudConfig} className="space-y-3">
              <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  100% Flag-Free Official Meta Cloud API
                </div>
                <p className="text-[11px] text-emerald-800 leading-relaxed">
                  Bills send directly via Meta&apos;s official Utility template (~₹0.12/bill in India) — never flagged as unofficial automation, and works from both your Shop PC and Mobile.
                </p>
              </div>

              <div className="text-xs space-y-2.5">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">
                    Meta Phone Number ID
                  </label>
                  <input
                    type="text"
                    value={phoneId}
                    onChange={(e) => setPhoneId(e.target.value)}
                    placeholder="e.g. 521948102938471"
                    className="w-full px-3 py-2 rounded border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">
                    Permanent System Access Token
                  </label>
                  <input
                    type="password"
                    value={accessToken}
                    onChange={(e) => setAccessToken(e.target.value)}
                    placeholder="EAAG..."
                    className="w-full px-3 py-2 rounded border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">
                    Approved Utility Template Name (4 variables: Party, Bill#, Total, Shop)
                  </label>
                  <input
                    type="text"
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                    placeholder="vastradesk_bill_receipt"
                    className="w-full px-3 py-2 rounded border border-slate-300 font-mono"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
              >
                Save Cloud API Credentials
              </button>
            </form>
          ) : (
            <div className="space-y-3">
              <div className="p-3 rounded-md bg-sky-50 border border-sky-200 text-[11px] text-sky-900 space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-sky-600" />
                  Built-In Anti-Flagging Safeguards Active
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-sky-800">
                  <li>Checks if customer number exists on WhatsApp before sending</li>
                  <li>Queues messages sequentially with 3.5–6.5s natural typing delay</li>
                  <li>Blocks duplicate sends within 5 mins & caps at 150 bills/day</li>
                </ul>
              </div>

              {waState.status === 'BRIDGE_OFFLINE' && (
                <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <WifiOff className="w-4 h-4 text-amber-700" /> Local Bridge Offline
                  </div>
                  <p className="text-[11px]">
                    Start <b>launch-vastradesk-pos.bat</b> on your shop PC to scan QR and send automatically.
                  </p>
                </div>
              )}

              {waState.status === 'DISCONNECTED' && (
                <div className="text-center space-y-3 py-2">
                  <div className="w-11 h-11 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center mx-auto">
                    <Smartphone className="w-5 h-5 text-slate-700" />
                  </div>
                  {waState.lastError && (
                    <div className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded p-2">
                      {waState.lastError}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleStartLink()}
                    className="w-full py-2.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                  >
                    {busy ? 'Generating QR Code...' : 'Generate Link QR Code'}
                  </button>
                </div>
              )}

              {waState.status === 'CONNECTING' && (
                <div className="py-6 text-center space-y-2">
                  <Loader2 className="w-6 h-6 animate-spin text-sky-600 mx-auto" />
                  <div className="text-xs font-semibold text-slate-700">
                    Starting WhatsApp session...
                  </div>
                </div>
              )}

              {waState.status === 'QR_READY' && (
                <div className="text-center space-y-2.5">
                  <div className="text-xs font-semibold text-slate-700">
                    Open WhatsApp → <b>Linked Devices</b> → <b>Link a Device</b>
                  </div>
                  {waState.qrDataUrl && (
                    <div className="inline-block p-2.5 bg-white border border-slate-300 rounded">
                      <img src={waState.qrDataUrl} alt="WhatsApp QR Code" className="w-48 h-48" />
                    </div>
                  )}
                  <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
                    <RefreshCw className="w-3 h-3 animate-spin" /> Waiting for scan...
                  </div>
                </div>
              )}

              {waState.status === 'CONNECTED' && (
                <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    <div>
                      <div className="text-xs font-bold text-emerald-950">
                        Connected (+{waState.phoneNumber})
                      </div>
                      <div className="text-[11px] text-emerald-700 tabular-nums">
                        Safety usage today: {waState.sentToday ?? 0} / {waState.dailyLimit ?? 150} msgs
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDisconnect()}
                    className="px-2.5 py-1 rounded border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <LogOut className="w-3 h-3" /> Logout
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Shared Auto-Send Toggle & Test Message */}
          <label className="flex items-center justify-between p-3 rounded-md border border-slate-200 bg-slate-50 cursor-pointer">
            <div>
              <div className="text-xs font-bold text-slate-800">Auto-Send Bill on POS Save</div>
              <div className="text-[11px] text-slate-500">
                Automatically sends receipt when customer mobile is entered
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.whatsappAutoSend}
              onChange={(e) =>
                void onSaveSettings({ ...settings, whatsappAutoSend: e.target.checked })
              }
              className="w-4 h-4 accent-emerald-600"
            />
          </label>

          <form onSubmit={handleSendTest} className="space-y-2 pt-2 border-t border-slate-200">
            <label className="block text-[11px] font-semibold text-slate-600">
              Send Test Message
            </label>
            <div className="flex gap-2">
              <input
                type="tel"
                value={testMobile}
                onChange={(e) => setTestMobile(e.target.value)}
                placeholder="10-digit mobile number"
                className="flex-1 px-3 py-1.5 rounded border border-slate-300 text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-1.5 rounded bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Send className="w-3 h-3" /> Test
              </button>
            </div>
            {testResult && <div className="text-[11px] font-medium text-slate-700">{testResult}</div>}
          </form>
        </div>
      </div>
    </div>
  );
};

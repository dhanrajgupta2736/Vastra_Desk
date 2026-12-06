import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import {
  autoRestoreWhatsApp,
  connectWhatsApp,
  disconnectWhatsApp,
  getWhatsAppStatus,
  sendWhatsAppMessage,
} from './whatsappService.mjs';

const PORT = 17440;
const HOST = '127.0.0.1';

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res, status, data) {
  setCorsHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 5_000_000) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function listWindowsPrinters() {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-Command', 'Get-Printer | Select-Object Name,DriverName,PortName | ConvertTo-Json'],
      (err, stdout) => {
        if (err || !stdout.trim()) {
          resolve([]);
          return;
        }
        try {
          const parsed = JSON.parse(stdout);
          const arr = Array.isArray(parsed) ? parsed : [parsed];
          resolve(
            arr.map((p) => ({
              name: p.Name,
              displayName: p.Name,
              isDefault: false,
            }))
          );
        } catch {
          resolve([]);
        }
      }
    );
  });
}

function sendRawToWindowsPrinter(printerName, tspl) {
  const tmpDataFile = path.join(os.tmpdir(), `kst-tspl-${Date.now()}.prn`);
  const tmpScriptFile = path.join(os.tmpdir(), `kst-raw-print-${Date.now()}.ps1`);
  fs.writeFileSync(tmpDataFile, tspl, 'ascii');

  const psScript = `
param([string]$PrinterName, [string]$DataFile)
Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Runtime.InteropServices;

public class RawPrinterHelper {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
  public class DOCINFOA {
    [MarshalAs(UnmanagedType.LPStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPStr)] public string pDataType;
  }
  [DllImport("winspool.Drv", EntryPoint="OpenPrinterA", SetLastError=true, CharSet=CharSet.Ansi)]
  public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.Drv", EntryPoint="ClosePrinter", SetLastError=true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="StartDocPrinterA", SetLastError=true, CharSet=CharSet.Ansi)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOA di);
  [DllImport("winspool.Drv", EntryPoint="EndDocPrinter", SetLastError=true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="StartPagePrinter", SetLastError=true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="EndPagePrinter", SetLastError=true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="WritePrinter", SetLastError=true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

  public static bool SendFile(string printer, string path) {
    byte[] bytes = File.ReadAllBytes(path);
    IntPtr hPrinter;
    if (!OpenPrinter(printer, out hPrinter, IntPtr.Zero)) return false;
    var di = new DOCINFOA { pDocName = "VastraDesk POS TSPL", pDataType = "RAW" };
    bool ok = false;
    if (StartDocPrinter(hPrinter, 1, di)) {
      if (StartPagePrinter(hPrinter)) {
        IntPtr pUnmanagedBytes = Marshal.AllocCoTaskMem(bytes.Length);
        Marshal.Copy(bytes, 0, pUnmanagedBytes, bytes.Length);
        int written = 0;
        ok = WritePrinter(hPrinter, pUnmanagedBytes, bytes.Length, out written);
        Marshal.FreeCoTaskMem(pUnmanagedBytes);
        EndPagePrinter(hPrinter);
      }
      EndDocPrinter(hPrinter);
    }
    ClosePrinter(hPrinter);
    return ok;
  }
}
"@
$ok = [RawPrinterHelper]::SendFile($PrinterName, $DataFile)
if (-not $ok) { exit 1 }
`;
  fs.writeFileSync(tmpScriptFile, psScript, 'utf8');

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        tmpScriptFile,
        '-PrinterName',
        printerName,
        '-DataFile',
        tmpDataFile,
      ],
      (err, _stdout, stderr) => {
        try { fs.unlinkSync(tmpDataFile); } catch {}
        try { fs.unlinkSync(tmpScriptFile); } catch {}
        if (err) {
          resolve({ success: false, failureReason: stderr || err.message });
        } else {
          resolve({ success: true });
        }
      }
    );
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.url === '/health' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, service: 'kst-print-bridge', whatsapp: getWhatsAppStatus().status });
    return;
  }

  if (req.url === '/printers' && req.method === 'GET') {
    const printers = await listWindowsPrinters();
    sendJson(res, 200, { printers });
    return;
  }

  if (req.url === '/print-tspl' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      if (!body.printerName || !body.tspl) {
        sendJson(res, 400, { success: false, failureReason: 'printerName and tspl are required' });
        return;
      }
      const result = await sendRawToWindowsPrinter(String(body.printerName), String(body.tspl));
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 500, { success: false, failureReason: err.message });
    }
    return;
  }

  // WhatsApp Connect routes
  if (req.url === '/wa/status' && req.method === 'GET') {
    sendJson(res, 200, getWhatsAppStatus());
    return;
  }

  if (req.url === '/wa/connect' && req.method === 'POST') {
    const status = await connectWhatsApp();
    sendJson(res, 200, status);
    return;
  }

  if (req.url === '/wa/disconnect' && req.method === 'POST') {
    const status = await disconnectWhatsApp();
    sendJson(res, 200, status);
    return;
  }

  if (req.url === '/wa/send' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const resSend = await sendWhatsAppMessage({
        mobile: body.mobile,
        text: body.text,
        imageBase64: body.imageBase64,
      });
      sendJson(res, 200, resSend);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`VastraDesk POS Print + WhatsApp Bridge listening on http://${HOST}:${PORT}`);
  autoRestoreWhatsApp();
});

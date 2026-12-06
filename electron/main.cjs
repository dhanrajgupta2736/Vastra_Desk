const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 840,
    minWidth: 1024,
    minHeight: 680,
    title: 'VastraDesk POS — VastraDesk Apparel',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Forward counter shortcuts (Ctrl+T, Ctrl+W, Ctrl+P, Ctrl+M, F2-F12) straight to React UI
  mainWindow.webContents.on('before-input-event', (_event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.control && ['t', 'w', 'p', 'm'].includes(input.key.toLowerCase())) {
      // Allow renderer keydown listener to handle these cleanly without Electron menu interception
      return;
    }
  });

  const isDev = process.env.NODE_ENV === 'development';
  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('kst:list-printers', async () => {
  if (!mainWindow) return [];
  const printers = await mainWindow.webContents.getPrintersAsync();
  return printers.map((p) => ({
    name: p.name,
    displayName: p.displayName || p.name,
    isDefault: Boolean(p.isDefault),
    status: p.status,
  }));
});

ipcMain.handle('kst:print-html', async (_event, payload) => {
  const { html, printerName, silent = true, pageWidthMm, pageHeightMm } = payload;
  const printWin = new BrowserWindow({
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  try {
    const tmpHtml = path.join(os.tmpdir(), `kst-print-${Date.now()}.html`);
    fs.writeFileSync(tmpHtml, html, 'utf8');
    await printWin.loadFile(tmpHtml);
    await new Promise((r) => setTimeout(r, 200));

    const printOptions = {
      silent: Boolean(silent),
      printBackground: true,
      margins: { marginType: 'none' },
      ...(printerName ? { deviceName: printerName } : {}),
      ...(pageWidthMm && pageHeightMm
        ? {
            pageSize: {
              width: Math.round(pageWidthMm * 1000),
              height: Math.round(pageHeightMm * 1000),
            },
          }
        : {}),
    };

    const result = await new Promise((resolve) => {
      printWin.webContents.print(printOptions, (success, failureReason) => {
        resolve({ success, failureReason });
      });
    });

    try {
      fs.unlinkSync(tmpHtml);
    } catch {
      // ignore temp cleanup failure
    }
    return result;
  } finally {
    if (!printWin.isDestroyed()) printWin.close();
  }
});

ipcMain.handle('kst:print-tspl-raw', async (_event, payload) => {
  const { tspl, printerName } = payload;
  if (!printerName) {
    return { success: false, failureReason: 'No printer selected' };
  }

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
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', tmpScriptFile, '-PrinterName', printerName, '-DataFile', tmpDataFile],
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
});

using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

[assembly: AssemblyTitle("VastraDesk POS")]
[assembly: AssemblyDescription("VastraDesk POS — VastraDesk Apparel POS & Mobile Sync")]
[assembly: AssemblyProduct("VastraDesk POS")]

namespace VastraDeskLauncher
{
    internal static class Program
    {
        private const string AppDisplayName = "VastraDesk POS";
        private const string AppTitleKeyword = "VastraDesk POS";
        private const string AppUserModelId = "VastraDesk.POS.DesktopApp";
        private const string AppMutexName = "Local\\VastraDesk_POS_Taskbar_Watch_v1";
        private const string IconRelativePath = "public\\vastradesk.ico";
        private const string AppUrl = "http://localhost:5173";

        private static readonly Guid PROPERTY_STORE_IID = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
        private static readonly Guid PKEY_FMTID_APPUSERMODEL = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");

        private static PROPERTYKEY PKEY_AppUserModel_RelaunchCommand = new PROPERTYKEY { fmtid = PKEY_FMTID_APPUSERMODEL, pid = 2 };
        private static PROPERTYKEY PKEY_AppUserModel_RelaunchIconResource = new PROPERTYKEY { fmtid = PKEY_FMTID_APPUSERMODEL, pid = 3 };
        private static PROPERTYKEY PKEY_AppUserModel_RelaunchDisplayNameResource = new PROPERTYKEY { fmtid = PKEY_FMTID_APPUSERMODEL, pid = 4 };
        private static PROPERTYKEY PKEY_AppUserModel_ID = new PROPERTYKEY { fmtid = PKEY_FMTID_APPUSERMODEL, pid = 5 };

        private const int WM_SETICON = 0x0080;
        private const int ICON_SMALL = 0;
        private const int ICON_BIG = 1;
        private const int SW_RESTORE = 9;

        private static Icon _keepAliveIcon;

        [STAThread]
        private static int Main(string[] args)
        {
            SetCurrentProcessExplicitAppUserModelID(AppUserModelId);

            string selfExe = Assembly.GetExecutingAssembly().Location;
            string projectRoot = Path.GetDirectoryName(selfExe);
            if (string.IsNullOrEmpty(projectRoot))
            {
                projectRoot = AppDomain.CurrentDomain.BaseDirectory;
            }
            projectRoot = projectRoot.TrimEnd('\\');

            if (args.Length >= 2 && string.Equals(args[0], "--create-shortcut", StringComparison.OrdinalIgnoreCase))
            {
                string lnkPath = args[1];
                string desc = args.Length >= 3 ? args[2] : AppDisplayName;
                CreateShortcut(lnkPath, selfExe, projectRoot, Path.Combine(projectRoot, IconRelativePath), desc);
                return 0;
            }

            bool noWindow = false;
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals(args[i], "--no-window", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(args[i], "-NoWindow", StringComparison.OrdinalIgnoreCase))
                {
                    noWindow = true;
                }
            }

            EnsureLocalServers(projectRoot);
            if (noWindow)
            {
                return 0;
            }

            IntPtr existingHwnd = FindAppWindow();
            if (existingHwnd == IntPtr.Zero)
            {
                LaunchAppBrowserWindow(projectRoot);
            }
            else
            {
                if (IsIconic(existingHwnd))
                {
                    ShowWindow(existingHwnd, SW_RESTORE);
                }
                SetForegroundWindow(existingHwnd);
                ApplyWindowPinProperties(existingHwnd, selfExe);
            }

            bool createdNew = false;
            Mutex watchMutex = null;
            try
            {
                watchMutex = new Mutex(true, AppMutexName, out createdNew);
                if (!createdNew)
                {
                    IntPtr w = WaitForAppWindow(8000);
                    if (w != IntPtr.Zero)
                    {
                        ApplyWindowPinProperties(w, selfExe);
                    }
                    return 0;
                }

                IntPtr hwnd = WaitForAppWindow(20000);
                if (hwnd == IntPtr.Zero)
                {
                    return 0;
                }

                ApplyWindowPinProperties(hwnd, selfExe);

                while (IsWindow(hwnd))
                {
                    Thread.Sleep(1500);
                    if (!IsWindow(hwnd)) break;
                    ApplyWindowPinProperties(hwnd, selfExe);
                }
            }
            finally
            {
                if (watchMutex != null)
                {
                    if (createdNew)
                    {
                        try { watchMutex.ReleaseMutex(); } catch { }
                    }
                    watchMutex.Close();
                }
            }

            return 0;
        }

        private static void EnsureLocalServers(string projectRoot)
        {
            string nodeExe = FindNodeExe();
            string npmCmd = FindNpmCmd();

            string distIndex = Path.Combine(projectRoot, "dist\\index.html");
            if (!File.Exists(distIndex))
            {
                RunHiddenProcess(
                    Environment.GetEnvironmentVariable("ComSpec") ?? "cmd.exe",
                    "/c \"" + npmCmd + "\" run build",
                    projectRoot,
                    true
                );
            }

            if (!IsPortOpen("127.0.0.1", 17440))
            {
                string bridgeScript = Path.Combine(projectRoot, "server\\printBridge.mjs");
                if (File.Exists(bridgeScript))
                {
                    RunHiddenProcess(nodeExe, "\"server\\printBridge.mjs\"", projectRoot, false);
                    WaitForPort("127.0.0.1", 17440, 5000);
                }
            }

            if (!IsPortOpen("127.0.0.1", 5173))
            {
                string viteJs = Path.Combine(projectRoot, "node_modules\\vite\\bin\\vite.js");
                if (File.Exists(viteJs))
                {
                    RunHiddenProcess(
                        nodeExe,
                        "\"node_modules\\vite\\bin\\vite.js\" preview --port 5173 --host --strictPort",
                        projectRoot,
                        false
                    );
                    WaitForPort("127.0.0.1", 5173, 15000);
                }
            }
        }

        private static void LaunchAppBrowserWindow(string projectRoot)
        {
            string profileDir = Path.Combine(projectRoot, ".kst-app-profile");
            string edgeExe = FirstExistingPath(new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft\\Edge\\Application\\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft\\Edge\\Application\\msedge.exe")
            });
            string chromeExe = FirstExistingPath(new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Google\\Chrome\\Application\\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Google\\Chrome\\Application\\chrome.exe")
            });

            string browserExe = edgeExe ?? chromeExe;
            if (browserExe != null)
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = browserExe;
                psi.Arguments = "--app=" + AppUrl + " --user-data-dir=\"" + profileDir + "\" --start-maximized";
                psi.WorkingDirectory = projectRoot;
                psi.UseShellExecute = false;
                Process.Start(psi);
            }
            else
            {
                Process.Start(AppUrl);
            }
        }

        private static IntPtr WaitForAppWindow(int timeoutMs)
        {
            Stopwatch sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                IntPtr hwnd = FindAppWindow();
                if (hwnd != IntPtr.Zero)
                {
                    return hwnd;
                }
                Thread.Sleep(250);
            }
            return IntPtr.Zero;
        }

        private static IntPtr FindAppWindow()
        {
            IntPtr found = IntPtr.Zero;
            EnumWindows(delegate(IntPtr hwnd, IntPtr lParam)
            {
                if (!IsWindowVisible(hwnd)) return true;

                StringBuilder cls = new StringBuilder(128);
                GetClassName(hwnd, cls, cls.Capacity);
                if (!string.Equals(cls.ToString(), "Chrome_WidgetWin_1", StringComparison.Ordinal))
                {
                    return true;
                }

                int len = GetWindowTextLength(hwnd);
                if (len <= 0) return true;
                StringBuilder title = new StringBuilder(len + 2);
                GetWindowText(hwnd, title, title.Capacity);
                string t = title.ToString();

                if (t.IndexOf(AppTitleKeyword, StringComparison.OrdinalIgnoreCase) >= 0 &&
                    t.IndexOf(" - Microsoft Edge", StringComparison.OrdinalIgnoreCase) < 0 &&
                    t.IndexOf(" - Google Chrome", StringComparison.OrdinalIgnoreCase) < 0)
                {
                    found = hwnd;
                    return false;
                }
                return true;
            }, IntPtr.Zero);
            return found;
        }

        private static void ApplyWindowPinProperties(IntPtr hwnd, string selfExePath)
        {
            try
            {
                Guid iid = PROPERTY_STORE_IID;
                IPropertyStore store;
                int hr = SHGetPropertyStoreForWindow(hwnd, ref iid, out store);
                if (hr == 0 && store != null)
                {
                    try
                    {
                        if (!HasMatchingAppId(store))
                        {
                            SetPropString(store, ref PKEY_AppUserModel_ID, AppUserModelId);
                            SetPropString(store, ref PKEY_AppUserModel_RelaunchCommand, "\"" + selfExePath + "\"");
                            SetPropString(store, ref PKEY_AppUserModel_RelaunchDisplayNameResource, AppDisplayName);
                            SetPropString(store, ref PKEY_AppUserModel_RelaunchIconResource, selfExePath + ",0");
                            store.Commit();
                        }
                    }
                    finally
                    {
                        Marshal.ReleaseComObject(store);
                    }
                }
            }
            catch
            {
            }

            try
            {
                if (_keepAliveIcon == null)
                {
                    string icoPath = Path.Combine(Path.GetDirectoryName(selfExePath) ?? "", IconRelativePath);
                    if (File.Exists(icoPath))
                    {
                        _keepAliveIcon = new Icon(icoPath);
                    }
                }
                if (_keepAliveIcon != null)
                {
                    UIntPtr unused;
                    SendMessageTimeout(hwnd, WM_SETICON, (UIntPtr)ICON_SMALL, _keepAliveIcon.Handle, 2, 200, out unused);
                    SendMessageTimeout(hwnd, WM_SETICON, (UIntPtr)ICON_BIG, _keepAliveIcon.Handle, 2, 200, out unused);
                }
            }
            catch
            {
            }
        }

        private static bool HasMatchingAppId(IPropertyStore store)
        {
            PROPVARIANT current;
            int hr = store.GetValue(ref PKEY_AppUserModel_ID, out current);
            try
            {
                if (hr == 0 && current.vt == 31 && current.pwszVal != IntPtr.Zero)
                {
                    string existing = Marshal.PtrToStringUni(current.pwszVal);
                    return string.Equals(existing, AppUserModelId, StringComparison.Ordinal);
                }
            }
            finally
            {
                PropVariantClear(ref current);
            }
            return false;
        }

        private static void CreateShortcut(string lnkPath, string exePath, string workingDir, string iconPath, string description)
        {
            string parentDir = Path.GetDirectoryName(lnkPath);
            if (!string.IsNullOrEmpty(parentDir) && !Directory.Exists(parentDir))
            {
                Directory.CreateDirectory(parentDir);
            }

            IShellLinkW link = (IShellLinkW)new CShellLink();
            try
            {
                link.SetPath(exePath);
                link.SetArguments("");
                link.SetWorkingDirectory(workingDir);
                link.SetIconLocation(File.Exists(iconPath) ? iconPath : exePath, 0);
                link.SetDescription(description);

                IPropertyStore store = (IPropertyStore)link;
                SetPropString(store, ref PKEY_AppUserModel_ID, AppUserModelId);
                SetPropString(store, ref PKEY_AppUserModel_RelaunchCommand, "\"" + exePath + "\"");
                SetPropString(store, ref PKEY_AppUserModel_RelaunchDisplayNameResource, AppDisplayName);
                SetPropString(store, ref PKEY_AppUserModel_RelaunchIconResource, exePath + ",0");
                store.Commit();

                IPersistFile persist = (IPersistFile)link;
                persist.Save(lnkPath, true);
            }
            finally
            {
                Marshal.ReleaseComObject(link);
            }
        }

        private static void SetPropString(IPropertyStore store, ref PROPERTYKEY key, string value)
        {
            PROPVARIANT pv = new PROPVARIANT();
            pv.vt = 31;
            pv.pwszVal = Marshal.StringToCoTaskMemUni(value ?? "");
            try
            {
                store.SetValue(ref key, ref pv);
            }
            finally
            {
                PropVariantClear(ref pv);
            }
        }

        private static void RunHiddenProcess(string fileName, string arguments, string workingDir, bool waitForExit)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = fileName;
                psi.Arguments = arguments;
                psi.WorkingDirectory = workingDir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                Process p = Process.Start(psi);
                if (waitForExit && p != null)
                {
                    p.WaitForExit();
                }
            }
            catch
            {
            }
        }

        private static bool IsPortOpen(string host, int port)
        {
            try
            {
                using (TcpClient client = new TcpClient())
                {
                    IAsyncResult res = client.BeginConnect(host, port, null, null);
                    bool ok = res.AsyncWaitHandle.WaitOne(200, false);
                    if (ok && client.Connected)
                    {
                        client.EndConnect(res);
                        return true;
                    }
                }
            }
            catch
            {
            }
            return false;
        }

        private static void WaitForPort(string host, int port, int timeoutMs)
        {
            Stopwatch sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                if (IsPortOpen(host, port)) return;
                Thread.Sleep(250);
            }
        }

        private static string FindNodeExe()
        {
            string fromPath = FindInPath("node.exe");
            if (fromPath != null) return fromPath;
            return FirstExistingPath(new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs\\node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs\\node.exe")
            }) ?? "node.exe";
        }

        private static string FindNpmCmd()
        {
            string fromPath = FindInPath("npm.cmd");
            if (fromPath != null) return fromPath;
            return FirstExistingPath(new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs\\npm.cmd"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs\\npm.cmd")
            }) ?? "npm.cmd";
        }

        private static string FindInPath(string fileName)
        {
            string pathVar = Environment.GetEnvironmentVariable("PATH") ?? "";
            string[] dirs = pathVar.Split(';');
            for (int i = 0; i < dirs.Length; i++)
            {
                string d = dirs[i].Trim().Trim('"');
                if (string.IsNullOrEmpty(d)) continue;
                string full = Path.Combine(d, fileName);
                if (File.Exists(full)) return full;
            }
            return null;
        }

        private static string FirstExistingPath(string[] paths)
        {
            for (int i = 0; i < paths.Length; i++)
            {
                if (!string.IsNullOrEmpty(paths[i]) && File.Exists(paths[i])) return paths[i];
            }
            return null;
        }

        private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll")]
        private static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern IntPtr SendMessageTimeout(
            IntPtr hWnd,
            int Msg,
            UIntPtr wParam,
            IntPtr lParam,
            uint fuFlags,
            uint uTimeout,
            out UIntPtr lpdwResult
        );

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SetCurrentProcessExplicitAppUserModelID(string AppID);

        [DllImport("shell32.dll")]
        private static extern int SHGetPropertyStoreForWindow(
            IntPtr hwnd,
            ref Guid iid,
            [Out, MarshalAs(UnmanagedType.Interface)] out IPropertyStore propertyStore
        );

        [DllImport("ole32.dll")]
        private static extern int PropVariantClear(ref PROPVARIANT pvar);

        [StructLayout(LayoutKind.Sequential, Pack = 4)]
        private struct PROPERTYKEY
        {
            public Guid fmtid;
            public uint pid;
        }

        [StructLayout(LayoutKind.Explicit, Size = 24)]
        private struct PROPVARIANT
        {
            [FieldOffset(0)]
            public ushort vt;
            [FieldOffset(8)]
            public IntPtr pwszVal;
        }

        [ComImport]
        [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IPropertyStore
        {
            int GetCount(out uint cProps);
            int GetAt(uint iProp, out PROPERTYKEY pkey);
            int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
            int SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
            int Commit();
        }

        [ComImport]
        [Guid("00021401-0000-0000-C000-000000000046")]
        private class CShellLink
        {
        }

        [ComImport]
        [Guid("000214F9-0000-0000-C000-000000000046")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IShellLinkW
        {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cchMaxPath, IntPtr pfd, int fFlags);
            void GetIDList(out IntPtr ppidl);
            void SetIDList(IntPtr pidl);
            void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cchMaxName);
            void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
            void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cchMaxPath);
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cchMaxPath);
            void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
            void GetHotkey(out short pwHotkey);
            void SetHotkey(short wHotkey);
            void GetShowCmd(out int piShowCmd);
            void SetShowCmd(int iShowCmd);
            void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cchIconPath, out int piIcon);
            void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
            void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, int dwReserved);
            void Resolve(IntPtr hwnd, int fFlags);
            void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
        }

        [ComImport]
        [Guid("0000010b-0000-0000-C000-000000000046")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IPersistFile
        {
            void GetClassID(out Guid pClassID);
            [PreserveSig]
            int IsDirty();
            void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
            void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
            void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
            void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
        }
    }
}

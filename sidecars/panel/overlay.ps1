param(
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Net.Http
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$win32Code = @'
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;

public static class CmWin32 {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("dwmapi.dll")]
    public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

    [DllImport("user32.dll")]
    private static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    private static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);

    [DllImport("user32.dll", EntryPoint = "GetWindowLong")]
    private static extern int GetWindowLong32(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "SetWindowLong")]
    private static extern int SetWindowLong32(IntPtr hWnd, int nIndex, int dwNewLong);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtr")]
    private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtr")]
    private static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

    public static void HideFromAltTab(IntPtr hwnd) {
        const int GWL_EXSTYLE = -20;
        const int WS_EX_TOOLWINDOW = 0x00000080;
        if (IntPtr.Size == 8) {
            long style = GetWindowLongPtr64(hwnd, GWL_EXSTYLE).ToInt64();
            SetWindowLongPtr64(hwnd, GWL_EXSTYLE, new IntPtr(style | WS_EX_TOOLWINDOW));
        } else {
            int style = GetWindowLong32(hwnd, GWL_EXSTYLE);
            SetWindowLong32(hwnd, GWL_EXSTYLE, style | WS_EX_TOOLWINDOW);
        }
    }

    public static bool GetRect(IntPtr hwnd, out RECT rect) {
        if (DwmGetWindowAttribute(hwnd, 9, out rect, Marshal.SizeOf(typeof(RECT))) == 0) {
            return true;
        }
        return GetWindowRect(hwnd, out rect);
    }

    public static string GetTitle(IntPtr hwnd) {
        if (hwnd == IntPtr.Zero) return "";
        StringBuilder sb = new StringBuilder(512);
        GetWindowText(hwnd, sb, sb.Capacity);
        return sb.ToString();
    }

    public static int GetProcessIdForHwnd(IntPtr hwnd) {
        if (hwnd == IntPtr.Zero) return 0;
        uint pid = 0;
        GetWindowThreadProcessId(hwnd, out pid);
        return (int)pid;
    }

    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

    [DllImport("user32.dll")]
    public static extern uint GetDpiForWindow(IntPtr hwnd);

    [DllImport("user32.dll")]
    public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
    public struct MONITORINFO {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

    [StructLayout(LayoutKind.Sequential)]
    private struct INPUT {
        public uint type;
        public INPUTUNION u;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct INPUTUNION {
        [FieldOffset(0)] public KEYBDINPUT ki;
        [FieldOffset(0)] public MOUSEINPUT mi;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KEYBDINPUT {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public UIntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MOUSEINPUT {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public UIntPtr dwExtraInfo;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    public static void EnablePerMonitorDpiV2() {
        try {
            SetProcessDpiAwarenessContext(new IntPtr(-4));
        } catch { }
    }

    public static int GetWindowDpi(IntPtr hwnd) {
        if (hwnd == IntPtr.Zero) return 96;
        try {
            uint dpi = GetDpiForWindow(hwnd);
            if (dpi >= 72 && dpi <= 480) return (int)dpi;
        } catch { }
        return 96;
    }

    public static bool GetWorkArea(IntPtr hwnd, out RECT workRect) {
        workRect = new RECT();
        if (hwnd == IntPtr.Zero) return false;
        try {
            IntPtr mon = MonitorFromWindow(hwnd, 2);
            if (mon == IntPtr.Zero) return false;
            MONITORINFO info = new MONITORINFO();
            info.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            if (GetMonitorInfo(mon, ref info)) {
                workRect = info.rcWork;
                return true;
            }
        } catch { }
        return false;
    }

    public static void SendUnicodeText(string text) {
        if (string.IsNullOrEmpty(text)) return;
        const uint INPUT_KEYBOARD = 1;
        const uint KEYEVENTF_UNICODE = 0x0004;
        const uint KEYEVENTF_KEYUP = 0x0002;
        INPUT[] inputs = new INPUT[text.Length * 2];
        for (int i = 0; i < text.Length; i++) {
            inputs[i * 2].type = INPUT_KEYBOARD;
            inputs[i * 2].u.ki.wScan = text[i];
            inputs[i * 2].u.ki.dwFlags = KEYEVENTF_UNICODE;
            inputs[i * 2 + 1].type = INPUT_KEYBOARD;
            inputs[i * 2 + 1].u.ki.wScan = text[i];
            inputs[i * 2 + 1].u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
        }
        SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void SendSelectAllDelete() {
        const byte VK_CONTROL = 0x11;
        const byte VK_A = 0x41;
        const byte VK_BACK = 0x08;
        const uint KEYEVENTF_KEYUP = 0x0002;
        keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
        keybd_event(VK_A, 0, 0, UIntPtr.Zero);
        keybd_event(VK_A, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        keybd_event(VK_BACK, 0, 0, UIntPtr.Zero);
        keybd_event(VK_BACK, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }

    public static void SendCtrlShiftB() {
        const byte VK_CONTROL = 0x11;
        const byte VK_SHIFT = 0x10;
        const byte VK_B = 0x42;
        const uint KEYEVENTF_KEYUP = 0x0002;
        keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
        keybd_event(VK_SHIFT, 0, 0, UIntPtr.Zero);
        keybd_event(VK_B, 0, 0, UIntPtr.Zero);
        keybd_event(VK_B, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        keybd_event(VK_SHIFT, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }

    public static void SendCtrlAltO() {
        const byte VK_CONTROL = 0x11;
        const byte VK_MENU = 0x12;
        const byte VK_O = 0x4F;
        const uint KEYEVENTF_KEYUP = 0x0002;
        keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
        keybd_event(VK_MENU, 0, 0, UIntPtr.Zero);
        keybd_event(VK_O, 0, 0, UIntPtr.Zero);
        keybd_event(VK_O, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }

    public static void MoveAndClick(int x, int y, bool doClick) {
        const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        const uint MOUSEEVENTF_LEFTUP = 0x0004;
        SetCursorPos(x, y);
        if (doClick) {
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
        }
    }

    [DllImport("user32.dll")]
    private static extern IntPtr GetDC(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

    [DllImport("gdi32.dll")]
    private static extern uint GetPixel(IntPtr hdc, int nXPos, int nYPos);

    public static double SampleTitlebarLuminance(IntPtr hwnd, int winLeft, int winTop, int winRight, int capLeftPx, int capRightPx) {
        if (winRight - winLeft < 80) return -1.0;
        IntPtr hdc = GetDC(IntPtr.Zero);
        if (hdc == IntPtr.Zero) return -1.0;
        try {
            int y = winTop + 18;
            int[] candidates = new int[] {
                winLeft + 220,
                (winLeft + winRight) / 2,
                winRight - 220,
                winLeft + 140,
                winLeft + 340
            };
            double[] samples = new double[3];
            int count = 0;
            foreach (int x in candidates) {
                if (count >= 3) break;
                if (x <= winLeft + 12 || x >= winRight - 12) continue;
                if (capRightPx > capLeftPx && x >= capLeftPx - 12 && x <= capRightPx + 12) continue;
                uint pixel = GetPixel(hdc, x, y);
                if (pixel == 0xFFFFFFFF) continue;
                int r = (int)(pixel & 0xFF);
                int g = (int)((pixel >> 8) & 0xFF);
                int b = (int)((pixel >> 16) & 0xFF);
                samples[count++] = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255.0;
            }
            if (count == 0) return -1.0;
            Array.Sort(samples, 0, count);
            return count == 2 ? (samples[0] + samples[1]) / 2.0 : samples[count / 2];
        } catch {
            return -1.0;
        } finally {
            ReleaseDC(IntPtr.Zero, hdc);
        }
    }

    public static int GetForegroundInfo(out IntPtr hwnd, out string procName) {
        hwnd = GetForegroundWindow();
        procName = "";
        if (hwnd == IntPtr.Zero) return 0;
        uint pid = 0;
        GetWindowThreadProcessId(hwnd, out pid);
        if (pid == 0) return 0;
        try {
            procName = Process.GetProcessById((int)pid).ProcessName;
        } catch {
            procName = "";
        }
        return (int)pid;
    }

    private static readonly string[] ArcPathCache = BuildArcPathCache();

    private static string[] BuildArcPathCache() {
        string[] arr = new string[101];
        arr[0] = "";
        for (int i = 1; i <= 100; i++) {
            arr[i] = ComputeArcPath((double)i);
        }
        return arr;
    }

    private static string ComputeArcPath(double pct) {
        if (pct <= 0.0) return "";
        if (pct >= 99.9) return "M 8,2 A 6,6 0 1 1 7.99,2";
        double theta = (pct / 100.0) * 2.0 * Math.PI;
        double x = Math.Round(8.0 + 6.0 * Math.Sin(theta), 2, MidpointRounding.ToEven);
        double y = Math.Round(8.0 - 6.0 * Math.Cos(theta), 2, MidpointRounding.ToEven);
        int large = pct > 50.0 ? 1 : 0;
        return string.Format(CultureInfo.InvariantCulture, "M 8,2 A 6,6 0 {0} 1 {1},{2}", large, x, y);
    }

    public static string GetArcPath(double pct) {
        if (pct <= 0.0) return "";
        if (pct >= 99.9) return "M 8,2 A 6,6 0 1 1 7.99,2";
        int idx = (int)pct;
        if ((double)idx == pct && idx >= 0 && idx <= 100) return ArcPathCache[idx];
        return ComputeArcPath(pct);
    }

    public static string FormatCompactTokens(double num) {
        if (num >= 1000000.0) return (num / 1000000.0).ToString("N1", CultureInfo.CurrentCulture) + "M";
        if (num >= 1000.0) return (num / 1000.0).ToString("N1", CultureInfo.CurrentCulture) + "K";
        return ((long)Math.Round(num, MidpointRounding.ToEven)).ToString(CultureInfo.CurrentCulture);
    }

    private static double FastDouble(object o) {
        if (o is double) return (double)o;
        if (o is int) return (double)(int)o;
        if (o is long) return (double)(long)o;
        return Convert.ToDouble(o);
    }

    public static Hashtable ComputeStandaloneDockRectHt(
        IDictionary agBoundsPx, IDictionary workAreaPx,
        double scaleX, double preferredWidthDip)
    {
        return ComputeStandaloneDockRect(
            FastDouble(agBoundsPx["Left"]), FastDouble(agBoundsPx["Top"]),
            FastDouble(agBoundsPx["Width"]), FastDouble(agBoundsPx["Height"]),
            FastDouble(workAreaPx["LeftPx"]), FastDouble(workAreaPx["TopPx"]),
            FastDouble(workAreaPx["RightPx"]), FastDouble(workAreaPx["BottomPx"]),
            scaleX, preferredWidthDip
        );
    }

    public static Hashtable ComputeStandaloneDockRect(
        double agLeft, double agTop, double agWidth, double agHeight,
        double workLeftPx, double workTopPx, double workRightPx, double workBottomPx,
        double scaleX, double preferredWidthDip)
    {
        double workWidthPx = Math.Max(320.0, workRightPx - workLeftPx);
        double workHeightPx = Math.Max(360.0, workBottomPx - workTopPx);
        double widthPx = Math.Min(Math.Round(preferredWidthDip / scaleX, MidpointRounding.ToEven), workWidthPx);
        double agRightPx = agLeft + agWidth;
        double heightPx = Math.Min(Math.Max(agHeight, Math.Round(520.0 / scaleX, MidpointRounding.ToEven)), workHeightPx);
        double topPx = Math.Max(workTopPx, Math.Min(agTop, workBottomPx - heightPx));
        double rightSpaceDip = (workRightPx - agRightPx) * scaleX;
        double leftPx = (rightSpaceDip >= preferredWidthDip) ? agRightPx : (agRightPx - widthPx);
        leftPx = Math.Max(workLeftPx, Math.Min(leftPx, workRightPx - widthPx));

        var ht = new Hashtable(8);
        ht["LeftPx"] = (int)Math.Round(leftPx, MidpointRounding.ToEven);
        ht["TopPx"] = (int)Math.Round(topPx, MidpointRounding.ToEven);
        ht["WidthPx"] = (int)Math.Round(widthPx, MidpointRounding.ToEven);
        ht["HeightPx"] = (int)Math.Round(heightPx, MidpointRounding.ToEven);
        ht["LeftDip"] = (int)Math.Round(leftPx * scaleX, MidpointRounding.ToEven);
        ht["TopDip"] = (int)Math.Round(topPx * scaleX, MidpointRounding.ToEven);
        ht["WidthDip"] = (int)Math.Round(widthPx * scaleX, MidpointRounding.ToEven);
        ht["HeightDip"] = (int)Math.Round(heightPx * scaleX, MidpointRounding.ToEven);
        return ht;
    }

    private static bool ContainsIgnoreCase(string[] arr, string val) {
        if (arr == null || string.IsNullOrEmpty(val)) return false;
        for (int i = 0; i < arr.Length; i++) {
            if (string.Equals(arr[i], val, StringComparison.OrdinalIgnoreCase)) return true;
        }
        return false;
    }

    public static object ResolveTopBarAnchorLeftPxBoxed(
        object[] buttons, double boundsLeft, double scaleX,
        string[] leftNavNames, string[] winCtrlNames)
    {
        double v = ResolveTopBarAnchorLeftPx(buttons, boundsLeft, scaleX, leftNavNames, winCtrlNames);
        return double.IsNaN(v) ? null : (object)v;
    }

    public static double ResolveTopBarAnchorLeftPx(
        object[] buttons, double boundsLeft, double scaleX,
        string[] leftNavNames, string[] winCtrlNames)
    {
        if (buttons == null || buttons.Length == 0) return double.NaN;
        int n = buttons.Length;
        string[] names = new string[n];
        double[] lefts = new double[n];
        double[] rights = new double[n];
        for (int i = 0; i < n; i++) {
            IDictionary d = buttons[i] as IDictionary;
            if (d == null) return double.NaN;
            object nm = d["Name"];
            string s = nm as string;
            names[i] = s != null ? s.Trim() : (nm != null ? nm.ToString().Trim() : "");
            lefts[i] = FastDouble(d["Left"]);
            rights[i] = FastDouble(d["Right"]);
        }
        // Insertion sort (stable) by left ascending
        for (int i = 1; i < n; i++) {
            double kl = lefts[i];
            double kr = rights[i];
            string kn = names[i];
            int j = i - 1;
            while (j >= 0 && lefts[j] > kl) {
                lefts[j + 1] = lefts[j];
                rights[j + 1] = rights[j];
                names[j + 1] = names[j];
                j--;
            }
            lefts[j + 1] = kl;
            rights[j + 1] = kr;
            names[j + 1] = kn;
        }

        // Dedupe & filter in a single pass
        int fCount = 0;
        double[] fLeft = new double[n];
        double[] fRight = new double[n];
        string[] fName = new string[n];
        bool hasPrev = false;
        double prevLeft = 0.0, prevRight = 0.0;
        for (int i = 0; i < n; i++) {
            if (hasPrev && (lefts[i] - prevLeft) * scaleX < 6.0 && rights[i] <= prevRight + 6.0) {
                continue;
            }
            hasPrev = true;
            prevLeft = lefts[i];
            prevRight = rights[i];

            string nm = names[i];
            if (nm.Length > 0 && ContainsIgnoreCase(leftNavNames, nm)) continue;
            if (nm.Length == 0) {
                double sDip = (lefts[i] - boundsLeft) * scaleX;
                double eDip = (rights[i] - boundsLeft) * scaleX;
                if (sDip < 180.0 || eDip < 250.0) continue;
            }
            fLeft[fCount] = lefts[i];
            fRight[fCount] = rights[i];
            fName[fCount] = nm;
            fCount++;
        }
        if (fCount == 0) return double.NaN;

        // Group by gap > 28 DIP, track rightGroups
        int[] rgStart = new int[fCount];
        int[] rgEnd = new int[fCount];
        int rgCount = 0;
        int curStart = 0;
        for (int i = 1; i <= fCount; i++) {
            bool split = (i == fCount) || ((fLeft[i] - fRight[i - 1]) * scaleX > 28.0);
            if (split) {
                double startDip = (fLeft[curStart] - boundsLeft) * scaleX;
                double endDip = (fRight[i - 1] - boundsLeft) * scaleX;
                if (!(startDip < 120.0 && endDip < 220.0)) {
                    rgStart[rgCount] = curStart;
                    rgEnd[rgCount] = i - 1;
                    rgCount++;
                }
                curStart = i;
            }
        }
        if (rgCount == 0) return double.NaN;
        if (rgCount >= 2) return fLeft[rgStart[rgCount - 2]];

        bool hasNamedInfo = false;
        bool hasNonWinCtrl = false;
        for (int i = rgStart[0]; i <= rgEnd[0]; i++) {
            string nm = fName[i];
            if (nm.Length > 0) {
                hasNamedInfo = true;
                if (!ContainsIgnoreCase(winCtrlNames, nm)) {
                    hasNonWinCtrl = true;
                    break;
                }
            }
        }
        if (hasNamedInfo && !hasNonWinCtrl) return double.NaN;
        return fLeft[rgStart[0]];
    }
}
'@

if (-not ([System.Management.Automation.PSTypeName]'CmWin32').Type) {
    Add-Type -TypeDefinition $win32Code -Language CSharp
}

[CmWin32]::EnablePerMonitorDpiV2()

$labels = ConvertFrom-Json @'
{
  "quota": "\u6a21\u578b\u984d\u5ea6",
  "ctx": "\u4e0a\u4e0b\u6587\u4f7f\u7528\u6bd4\u4f8b",
  "breakdownTitle": "\u4e0a\u4e0b\u6587\u8996\u7a97\u7d44\u6210\u62c6\u89e3",
  "baseLabel": "\u5e95\u5ea7",
  "dynLabel": "\u52d5\u614b",
  "speed": "\u8f38\u51fa\u901f\u5ea6\u5c0d\u6bd4",
  "tokens": "Token \u7d2f\u8a08\u7528\u91cf",
  "cache": "\u5feb\u53d6\u547d\u4e2d\u7387",
  "moreInfo": "\u5728\u5074\u908a\u6b04\u958b\u555f\u8cc7\u8a0a\u9762\u677f",
  "refresh": "\u91cd\u65b0\u6574\u7406\uff08\u5c0d\u8a71\uff0b\u984d\u5ea6\uff09",
  "hideBar": "\u96b1\u85cf\u61f8\u6d6e\u5217",
  "openPluginPage": "\u958b\u555f\u8a72\u5916\u639b\u9801\u9762",
  "autoFollow": "\u81ea\u52d5\u8ddf\u96a8\u76ee\u524d\u5c0d\u8a71",
  "autoQuota": "\u81ea\u52d5\u8ffd\u8e64\u6700\u4f4e",
  "capsuleTooltip": "\u5de6\u9375\u958b\u555f\u9078\u55ae\uff5c\u53f3\u9375\u6309\u4f4f\u62d6\u66f3\u8abf\u6574\u4f4d\u7f6e",
  "alignAuto": "\u91cd\u8a2d\u5c0d\u9f4a\uff08\u76ee\u524d\uff1a\u81ea\u52d5\u5c0d\u9f4a\u6309\u9215\uff5c\u53ef\u53f3\u9375\u62d6\u66f3\uff09",
  "alignManual": "\u6062\u5fa9\u81ea\u52d5\u5c0d\u9f4a\uff08\u76ee\u524d\uff1a\u624b\u52d5\u81ea\u8a02\u4f4d\u7f6e\uff09",
  "rounds": "\u8f2a",
  "stepsUnit": "\u6b65",
  "loading": "\u8f09\u5165\u4e2d..."
}
'@

$uiaI18n = ConvertFrom-Json @'
{
  "leftNavNames": [
    "Application Menu", "Toggle Sidebar", "Go Back", "Go Forward", "Search Conversations",
    "\u61c9\u7528\u7a0b\u5f0f\u9078\u55ae", "\u5207\u63db\u5074\u908a\u6b04", "\u8fd4\u56de", "\u524d\u9032", "\u641c\u5c0b\u5c0d\u8a71",
    "\u5e94\u7528\u7a0b\u5e8f\u83dc\u5355", "\u5207\u6362\u4fa7\u8fb9\u680f", "\u540e\u9000", "\u524d\u8fdb", "\u641c\u7d22\u5bf9\u8bdd"
  ],
  "windowCtrlNames": [
    "Minimize", "Restore", "Maximize", "Close",
    "\u6700\u5c0f\u5316", "\u9084\u539f", "\u6700\u5927\u5316", "\u95dc\u9589",
    "\u8fd8\u539f", "\u5173\u95ed"
  ],
  "pluginsNavPattern": "^(Plugins|Customizations|Extensions|\u5916\u639b\u7a0b\u5f0f|\u5916\u639b|\u64f4\u5145\u529f\u80fd|\u63d2\u4ef6|\u6269\u5c55)(\\b|\\s|$)",
  "pluginsExactNames": ["Plugins", "\u5916\u639b\u7a0b\u5f0f", "\u63d2\u4ef6"],
  "installedNames": ["Installed", "\u5df2\u5b89\u88dd", "\u5df2\u5b89\u88c5"],
  "pluginsSearchPattern": "Search plugins|\u641c\u5c0b\u5916\u639b\u7a0b\u5f0f|\u641c\u5c0b\u5916\u639b|\u641c\u5c0b\u64f4\u5145\u529f\u80fd|\u641c\u7d22\u63d2\u4ef6|\u641c\u7d22\u6269\u5c55",
  "sidePanelTogglePattern": "^(Toggle Side Panel|\u5207\u63db\u5074\u908a\u9762\u677f|\u5207\u63db\u5074\u9762\u677f|\u5207\u63db\u5074\u908a\u6b04\u9762\u677f|\u5207\u6362\u4fa7\u8fb9\u9762\u677f|\u5207\u6362\u4fa7\u8fb9\u680f\u9762\u677f|\u663e\u793a/\u9690\u85cf\u4fa7\u8fb9\u680f)(\\b|$)",
  "overviewTogglePattern": "Toggle Overview Panel|^Overview(\\b|$)|\u5207\u63db\u300c\u7e3d\u89bd\u300d\u9762\u677f|\u5207\u63db\u7e3d\u89bd\u9762\u677f|\u5207\u6362\u201c\u6982\u89c8\u201d\u9762\u677f|\u5207\u6362\u6982\u89c8\u9762\u677f|\u663e\u793a/\u9690\u85cf\u6982\u89c8\u9762\u677f",
  "newTabPattern": "^(New Tab|Add Tab|Open New Tab|\u65b0\u589e\u5206\u9801|\u65b0\u5206\u9801|\u958b\u555f\u65b0\u5206\u9801|\u65b0\u5efa\u6a19\u7c64\u9801|\u65b0\u5efa\u6807\u7b7e\u9875|\u65b0\u6807\u7b7e\u9875|\u6253\u5f00\u65b0\u6807\u7b7e\u9875)$",
  "localSearchBoxPattern": "Search or enter a URL|Search for something to open|\u641c\u5c0b\u6216\u8f38\u5165\\s*URL|\u641c\u5c0b\u6216\u8f38\u5165\u7db2\u5740|\u641c\u5c0b\u8981\u958b\u555f\u7684\u5167\u5bb9|\u641c\u7d22\u6216\u8f93\u5165\\s*URL|\u641c\u7d22\u6216\u8f93\u5165\u7f51\u5740|\u641c\u7d22\u8981\u6253\u5f00\u7684\u5185\u5bb9",
  "remoteSearchBoxPattern": "Search tabs,\\s*files and more|\u641c\u5c0b\u5206\u9801[\u3001,]\\s*\u6a94\u6848|\u641c\u5c0b\u6a19\u7c64\u9801[\u3001,]\\s*\u6a94\u6848|\u641c\u7d22\u6807\u7b7e\u9875[\u3001,]\\s*\u6587\u4ef6",
  "excludeSearchResultPattern": "Search Google|Google\\s*\u641c\u5c0b|Google\\s*\u641c\u7d22|\u4f7f\u7528\\s*Google\\s*\u641c\u5c0b|\u900f\u904e\\s*Google\\s*\u641c\u5c0b|\u5728\\s*Google\\s*\u4e0a?\u641c\u5c0b|\u4f7f\u7528\\s*Google\\s*\u641c\u7d22|\u901a\u8fc7\\s*Google\\s*\u641c\u7d22|\u5728\\s*Google\\s*\u4e2d?\u641c\u7d22|Close Context & Token Meter|\u95dc\u9589\\s*Context & Token Meter|\u5173\u95ed\\s*Context & Token Meter"
}
'@

function Get-ArcPath {
    param([double]$Pct)
    return [CmWin32]::GetArcPath($Pct)
}

function Format-CompactTokens {
    param([double]$Num)
    return [CmWin32]::FormatCompactTokens($Num)
}

[string[]]$LEFT_NAV_BUTTON_NAMES = @($uiaI18n.leftNavNames)
[string[]]$WINDOW_CTRL_BUTTON_NAMES = @($uiaI18n.windowCtrlNames)

function Get-WindowScaleFromDpi {
    param([IntPtr]$Hwnd)
    $dpi = [CmWin32]::GetWindowDpi($Hwnd)
    if ($dpi -le 0) { $dpi = 96 }
    return (96.0 / [double]$dpi)
}

function Get-WorkAreaForWindow {
    param(
        [IntPtr]$Hwnd,
        [double]$ScaleX = 1.0
    )
    $wr = New-Object CmWin32+RECT
    if ([CmWin32]::GetWorkArea($Hwnd, [ref]$wr)) {
        return @{
            LeftPx = [double]$wr.Left
            TopPx = [double]$wr.Top
            RightPx = [double]$wr.Right
            BottomPx = [double]$wr.Bottom
            LeftDip = [double]$wr.Left * $ScaleX
            TopDip = [double]$wr.Top * $ScaleX
            RightDip = [double]$wr.Right * $ScaleX
            BottomDip = [double]$wr.Bottom * $ScaleX
        }
    }
    $sw = [System.Windows.SystemParameters]::WorkArea
    return @{
        LeftPx = [double]($sw.Left / $ScaleX)
        TopPx = [double]($sw.Top / $ScaleX)
        RightPx = [double]($sw.Right / $ScaleX)
        BottomPx = [double]($sw.Bottom / $ScaleX)
        LeftDip = [double]$sw.Left
        TopDip = [double]$sw.Top
        RightDip = [double]$sw.Right
        BottomDip = [double]$sw.Bottom
    }
}

function Compute-StandaloneDockRect {
    param(
        $AgBoundsPx,
        $WorkAreaPx,
        [double]$ScaleX = 1.0,
        [double]$PreferredWidthDip = 420.0
    )
    return [CmWin32]::ComputeStandaloneDockRectHt($AgBoundsPx, $WorkAreaPx, $ScaleX, $PreferredWidthDip)
}

function Resolve-TopBarAnchorLeftPx {
    param(
        $Buttons,
        $Bounds,
        [double]$ScaleX = 1.0
    )
    if (-not $Buttons -or $Buttons.Count -eq 0 -or -not $Bounds) { return $null }
    return [CmWin32]::ResolveTopBarAnchorLeftPxBoxed(
        $Buttons, [double]$Bounds.Left, $ScaleX,
        $LEFT_NAV_BUTTON_NAMES, $WINDOW_CTRL_BUTTON_NAMES
    )
}

$capsuleXaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        ShowInTaskbar="False" Topmost="True" ResizeMode="NoResize"
        SizeToContent="WidthAndHeight">
  <Border x:Name="CapsuleRoot" CornerRadius="11" Background="#F6FFFFFF"
          BorderBrush="#D8DEE9" BorderThickness="1" Padding="9,4" Margin="4"
          Cursor="Hand">
    <Border.Effect>
      <DropShadowEffect Color="#000000" BlurRadius="8" ShadowDepth="1" Opacity="0.14"/>
    </Border.Effect>
    <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
      <StackPanel Orientation="Horizontal" VerticalAlignment="Center" Margin="0,0,9,0">
        <Grid Width="16" Height="16" Margin="0,0,4,0">
          <Ellipse x:Name="QuotaTrackRing" Width="12" Height="12" Stroke="#E2E8F0" StrokeThickness="2.2" HorizontalAlignment="Center" VerticalAlignment="Center"/>
          <Path x:Name="QuotaRing" Stroke="#10B981" StrokeThickness="2.2" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>
        </Grid>
        <TextBlock x:Name="QuotaPctText" Text="--%" FontSize="11.5" FontWeight="SemiBold" Foreground="#1E293B" VerticalAlignment="Center"/>
        <TextBlock x:Name="QuotaWinText" Text="" FontSize="9" Foreground="#64748B" VerticalAlignment="Top" Margin="2,0,0,0"/>
      </StackPanel>
      <StackPanel Orientation="Horizontal" VerticalAlignment="Center" Margin="0,0,9,0">
        <Grid Width="16" Height="16" Margin="0,0,4,0">
          <Ellipse x:Name="CtxTrackRing" Width="12" Height="12" Stroke="#E2E8F0" StrokeThickness="2.2" HorizontalAlignment="Center" VerticalAlignment="Center"/>
          <Path x:Name="CtxRing" Stroke="#0F172A" StrokeThickness="2.2" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>
        </Grid>
        <TextBlock x:Name="CtxPctText" Text="--%" FontSize="11.5" FontWeight="SemiBold" Foreground="#1E293B" VerticalAlignment="Center"/>
      </StackPanel>
      <Border x:Name="SpeedBadge" CornerRadius="8" Background="#EEF2FF" Padding="6,2" Margin="0,0,8,0" VerticalAlignment="Center">
        <StackPanel Orientation="Horizontal">
          <TextBlock x:Name="SpeedStar" Text="&#x2605;" FontSize="10" Foreground="#8B5CF6" Margin="0,0,3,0" VerticalAlignment="Center"/>
          <TextBlock x:Name="SpeedText" Text="-- tok/s" FontSize="11" FontWeight="SemiBold" Foreground="#334155" VerticalAlignment="Center"/>
        </StackPanel>
      </Border>
      <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
        <TextBlock x:Name="TotalTokBar" Text="&#x258D;" FontSize="11" Foreground="#A855F7" Margin="0,0,2,0" VerticalAlignment="Center"/>
        <TextBlock x:Name="TotalTokText" Text="0" FontSize="11.5" FontWeight="SemiBold" Foreground="#334155" VerticalAlignment="Center"/>
      </StackPanel>
    </StackPanel>
  </Border>
</Window>
'@

$menuXaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        ShowInTaskbar="False" Topmost="True" ResizeMode="NoResize"
        SizeToContent="WidthAndHeight">
  <Window.Resources>
    <SolidColorBrush x:Key="CmComboBgBrush" Color="#F8FAFC"/>
    <SolidColorBrush x:Key="CmComboFgBrush" Color="#0F172A"/>
    <SolidColorBrush x:Key="CmComboBorderBrush" Color="#CBD5E1"/>
    <SolidColorBrush x:Key="CmComboArrowBrush" Color="#475569"/>
    <SolidColorBrush x:Key="CmComboDropBgBrush" Color="#FFFFFF"/>
    <SolidColorBrush x:Key="CmComboItemHoverBrush" Color="#E2E8F0"/>
    <SolidColorBrush x:Key="CmComboItemSelectedBrush" Color="#DBEAFE"/>
    <Style TargetType="{x:Type ComboBoxItem}">
      <Setter Property="Foreground" Value="{DynamicResource CmComboFgBrush}"/>
      <Setter Property="Background" Value="Transparent"/>
      <Setter Property="Padding" Value="6,4"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="{x:Type ComboBoxItem}">
            <Border x:Name="ItemBorder" Background="{TemplateBinding Background}" Padding="{TemplateBinding Padding}" CornerRadius="4" Margin="2,1">
              <ContentPresenter TextElement.Foreground="{DynamicResource CmComboFgBrush}" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsSelected" Value="True">
                <Setter TargetName="ItemBorder" Property="Background" Value="{DynamicResource CmComboItemSelectedBrush}"/>
              </Trigger>
              <Trigger Property="IsHighlighted" Value="True">
                <Setter TargetName="ItemBorder" Property="Background" Value="{DynamicResource CmComboItemHoverBrush}"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
    <Style TargetType="{x:Type ComboBox}">
      <Setter Property="Foreground" Value="{DynamicResource CmComboFgBrush}"/>
      <Setter Property="Background" Value="{DynamicResource CmComboBgBrush}"/>
      <Setter Property="BorderBrush" Value="{DynamicResource CmComboBorderBrush}"/>
      <Setter Property="SnapsToDevicePixels" Value="True"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="{x:Type ComboBox}">
            <Grid>
              <ToggleButton x:Name="ToggleButton" Focusable="False" ClickMode="Press"
                            IsChecked="{Binding IsDropDownOpen, Mode=TwoWay, RelativeSource={RelativeSource TemplatedParent}}">
                <ToggleButton.Template>
                  <ControlTemplate TargetType="{x:Type ToggleButton}">
                    <Border Background="{DynamicResource CmComboBgBrush}" BorderBrush="{DynamicResource CmComboBorderBrush}"
                            BorderThickness="1" CornerRadius="6">
                      <Grid>
                        <Grid.ColumnDefinitions>
                          <ColumnDefinition Width="*"/>
                          <ColumnDefinition Width="22"/>
                        </Grid.ColumnDefinitions>
                        <Path Grid.Column="1" Data="M 0 0 L 4 4 L 8 0 Z" Fill="{DynamicResource CmComboArrowBrush}"
                              HorizontalAlignment="Center" VerticalAlignment="Center"/>
                      </Grid>
                    </Border>
                  </ControlTemplate>
                </ToggleButton.Template>
              </ToggleButton>
              <ContentPresenter x:Name="ContentSite" IsHitTestVisible="False"
                                Content="{TemplateBinding SelectionBoxItem}"
                                ContentTemplate="{TemplateBinding ItemTemplate}"
                                Margin="8,4,24,4" VerticalAlignment="Center" HorizontalAlignment="Left"
                                TextElement.Foreground="{DynamicResource CmComboFgBrush}"/>
              <Popup x:Name="Popup" Placement="Bottom" IsOpen="{TemplateBinding IsDropDownOpen}"
                     AllowsTransparency="True" Focusable="False" PopupAnimation="Fade">
                <Border Background="{DynamicResource CmComboDropBgBrush}" BorderBrush="{DynamicResource CmComboBorderBrush}"
                        BorderThickness="1" CornerRadius="6" Margin="0,2,0,0"
                        MinWidth="{TemplateBinding ActualWidth}" MaxHeight="260">
                  <ScrollViewer VerticalScrollBarVisibility="Auto">
                    <StackPanel IsItemsHost="True" KeyboardNavigation.DirectionalNavigation="Contained"/>
                  </ScrollViewer>
                </Border>
              </Popup>
            </Grid>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
  </Window.Resources>
  <Border x:Name="MenuRoot" CornerRadius="12" Background="#FFFFFF" BorderBrush="#E2E8F0" BorderThickness="1"
          Width="260" Padding="8" Margin="6">
    <Border.Effect>
      <DropShadowEffect Color="#000000" BlurRadius="16" ShadowDepth="3" Opacity="0.18"/>
    </Border.Effect>
    <StackPanel>
      <ComboBox x:Name="MenuConvCombo" SelectedValuePath="Id"
                FontSize="11" Margin="2,0,2,5" Padding="6,3">
        <ComboBox.ItemTemplate>
          <DataTemplate>
            <TextBlock Text="{Binding Label}" TextTrimming="CharacterEllipsis"/>
          </DataTemplate>
        </ComboBox.ItemTemplate>
      </ComboBox>
      <TextBlock x:Name="MenuModelHeader" Text="..." FontSize="10.5" FontWeight="SemiBold" Foreground="#64748B" Margin="4,0,4,5" TextTrimming="CharacterEllipsis"/>
      <Border x:Name="MenuStatsBox" Background="#F8FAFC" CornerRadius="8" Padding="4">
        <StackPanel>
          <Grid Margin="4,3">
            <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
            <TextBlock x:Name="LblQuota" FontSize="11.5" Foreground="#334155"/>
            <TextBlock x:Name="ValQuota" Grid.Column="1" Text="--" FontSize="11.5" FontWeight="SemiBold" Foreground="#0F172A"/>
          </Grid>
          <Border x:Name="MenuCtxHighlight" Background="#E2E8F0" CornerRadius="6" Padding="4,3" Margin="0,1">
            <Grid>
              <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
              <TextBlock x:Name="LblCtx" FontSize="11.5" FontWeight="SemiBold" Foreground="#0F172A"/>
              <TextBlock x:Name="ValCtx" Grid.Column="1" Text="--" FontSize="11.5" FontWeight="Bold" Foreground="#0F172A"/>
            </Grid>
          </Border>
          <Grid Margin="4,3">
            <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
            <TextBlock x:Name="LblSpeed" FontSize="11.5" Foreground="#334155"/>
            <TextBlock x:Name="ValSpeed" Grid.Column="1" Text="--" FontSize="11.5" FontWeight="SemiBold" Foreground="#0F172A"/>
          </Grid>
          <Grid Margin="4,3">
            <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
            <TextBlock x:Name="LblTokens" FontSize="11.5" Foreground="#334155"/>
            <TextBlock x:Name="ValTokens" Grid.Column="1" Text="--" FontSize="11.5" FontWeight="SemiBold" Foreground="#0F172A"/>
          </Grid>
          <Grid Margin="4,3">
            <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
            <TextBlock x:Name="LblCache" FontSize="11.5" Foreground="#334155"/>
            <TextBlock x:Name="ValCache" Grid.Column="1" Text="--" FontSize="11.5" FontWeight="SemiBold" Foreground="#0F172A"/>
          </Grid>
        </StackPanel>
      </Border>
      <Border x:Name="MenuBreakdownCard" Background="#F8FAFC" BorderBrush="#E2E8F0" BorderThickness="1"
              CornerRadius="8" Padding="7,6" Margin="0,6,0,0" Visibility="Visible">
        <StackPanel>
          <Grid Margin="0,0,0,4">
            <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
            <TextBlock x:Name="LblBreakdownTitle" FontSize="11" FontWeight="SemiBold" Foreground="#0F172A"/>
            <TextBlock x:Name="ValBreakdownSummary" Grid.Column="1" Text="--" FontSize="9.5" Foreground="#64748B" VerticalAlignment="Center"/>
          </Grid>
          <Border CornerRadius="3" Height="6" ClipToBounds="True" Margin="0,0,0,5" Background="#E2E8F0" x:Name="BdRatioTrack">
            <Grid>
              <Grid.ColumnDefinitions>
                <ColumnDefinition x:Name="BdBaseCol" Width="1*"/>
                <ColumnDefinition x:Name="BdDynCol" Width="1*"/>
              </Grid.ColumnDefinitions>
              <Border Grid.Column="0" Background="#4F46E5" x:Name="BdBaseBar"/>
              <Border Grid.Column="1" Background="#0284C7" x:Name="BdDynBar"/>
            </Grid>
          </Border>
          <StackPanel x:Name="MenuBreakdownList"/>
        </StackPanel>
      </Border>
      <Separator x:Name="MenuSeparator" Margin="2,8,2,6" Background="#E2E8F0"/>
      <Button x:Name="BtnMoreInfo" Content="More" HorizontalContentAlignment="Left" Padding="8,6" Margin="0,1"
              Background="#EEF2FF" Foreground="#1D4ED8" BorderThickness="0" FontSize="11.5" FontWeight="SemiBold" Cursor="Hand"/>
      <Button x:Name="BtnRefresh" Content="Refresh" HorizontalContentAlignment="Left" Padding="8,5" Margin="0,1"
              Background="Transparent" Foreground="#334155" BorderThickness="0" FontSize="11.5" Cursor="Hand"/>
      <Button x:Name="BtnAlignMode" Content="Align" HorizontalContentAlignment="Left" Padding="8,5" Margin="0,1"
              Background="Transparent" Foreground="#334155" BorderThickness="0" FontSize="11" Cursor="Hand"/>
      <Button x:Name="BtnHide" Content="Hide" HorizontalContentAlignment="Left" Padding="8,5" Margin="0,1"
              Background="Transparent" Foreground="#64748B" BorderThickness="0" FontSize="11.5" Cursor="Hand"/>
      <Button x:Name="BtnPluginPage" Content="Plugin" HorizontalContentAlignment="Left" Padding="8,5" Margin="0,1"
              Background="Transparent" Foreground="#64748B" BorderThickness="0" FontSize="11.5" Cursor="Hand"/>
    </StackPanel>
  </Border>
</Window>
'@

$capsuleWin = [System.Windows.Markup.XamlReader]::Parse($capsuleXaml)
$menuWin = [System.Windows.Markup.XamlReader]::Parse($menuXaml)

$menuWin.FindName('LblQuota').Text = $labels.quota
$menuWin.FindName('LblCtx').Text = $labels.ctx
$menuWin.FindName('LblBreakdownTitle').Text = $labels.breakdownTitle
$menuWin.FindName('LblSpeed').Text = $labels.speed
$menuWin.FindName('LblTokens').Text = $labels.tokens
$menuWin.FindName('LblCache').Text = $labels.cache
$capsuleWin.FindName('CapsuleRoot').ToolTip = $labels.capsuleTooltip
$menuWin.FindName('BtnMoreInfo').Content = $labels.moreInfo
$menuWin.FindName('BtnRefresh').Content = $labels.refresh
$menuWin.FindName('BtnAlignMode').Content = $labels.alignAuto
$menuWin.FindName('BtnHide').Content = $labels.hideBar
$menuWin.FindName('BtnPluginPage').Content = $labels.openPluginPage
$menuWin.FindName('MenuModelHeader').Text = $labels.loading

$UiaInteractiveCondition = [System.Windows.Automation.OrCondition]::new([System.Windows.Automation.Condition[]]@(
    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem),
    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::MenuItem),
    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button),
    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::ListItem),
    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Hyperlink)
))

$script:brushConverter = [System.Windows.Media.BrushConverter]::new()

function New-HexBrush {
    param([string]$Hex)
    return $script:brushConverter.ConvertFromString($Hex)
}

function Apply-OverlayLabels {
    param($NewLabels, [string]$Locale = '')
    if (-not $NewLabels) { return }
    $script:labels = $NewLabels
    $menuWin.FindName('LblQuota').Text = $script:labels.quota
    $menuWin.FindName('LblCtx').Text = $script:labels.ctx
    $menuWin.FindName('LblBreakdownTitle').Text = $script:labels.breakdownTitle
    $menuWin.FindName('LblSpeed').Text = $script:labels.speed
    $menuWin.FindName('LblTokens').Text = $script:labels.tokens
    $menuWin.FindName('LblCache').Text = $script:labels.cache
    $capsuleWin.FindName('CapsuleRoot').ToolTip = $script:labels.capsuleTooltip
    $menuWin.FindName('BtnMoreInfo').Content = $script:labels.moreInfo
    $menuWin.FindName('BtnRefresh').Content = $script:labels.refresh
    $menuWin.FindName('BtnHide').Content = $script:labels.hideBar
    $menuWin.FindName('BtnPluginPage').Content = $script:labels.openPluginPage
    $alignBtn = $menuWin.FindName('BtnAlignMode')
    if ($alignBtn) {
        $isManual = ($null -ne $state -and $state.posMode -eq 'manual')
        $alignBtn.Content = if ($isManual) { $script:labels.alignManual } else { $script:labels.alignAuto }
    }
    if ($null -ne $state -and $Locale) {
        $state.appliedLocale = $Locale
    }
}

function Apply-OverlayTheme {
    param([string]$Theme)
    $isDark = ($Theme -eq 'dark')
    if ($isDark) {
        $capsuleWin.FindName('CapsuleRoot').Background = New-HexBrush '#F2181B22'
        $capsuleWin.FindName('CapsuleRoot').BorderBrush = New-HexBrush '#334155'
        $capsuleWin.FindName('QuotaTrackRing').Stroke = New-HexBrush '#334155'
        $capsuleWin.FindName('CtxTrackRing').Stroke = New-HexBrush '#334155'
        $capsuleWin.FindName('QuotaPctText').Foreground = New-HexBrush '#F1F5F9'
        $capsuleWin.FindName('QuotaWinText').Foreground = New-HexBrush '#94A3B8'
        $capsuleWin.FindName('CtxPctText').Foreground = New-HexBrush '#F1F5F9'
        $capsuleWin.FindName('SpeedBadge').Background = New-HexBrush '#23293A'
        $capsuleWin.FindName('SpeedStar').Foreground = New-HexBrush '#A78BFA'
        $capsuleWin.FindName('SpeedText').Foreground = New-HexBrush '#E2E8F0'
        $capsuleWin.FindName('TotalTokBar').Foreground = New-HexBrush '#C084FC'
        $capsuleWin.FindName('TotalTokText').Foreground = New-HexBrush '#E2E8F0'

        $menuWin.FindName('MenuRoot').Background = New-HexBrush '#161922'
        $menuWin.FindName('MenuRoot').BorderBrush = New-HexBrush '#2B3344'
        $menuWin.FindName('MenuModelHeader').Foreground = New-HexBrush '#94A3B8'
        $menuWin.FindName('MenuStatsBox').Background = New-HexBrush '#1F2430'
        $menuWin.FindName('MenuCtxHighlight').Background = New-HexBrush '#2B3344'
        $menuWin.FindName('MenuBreakdownCard').Background = New-HexBrush '#1F2430'
        $menuWin.FindName('MenuBreakdownCard').BorderBrush = New-HexBrush '#2B3344'
        $menuWin.FindName('LblBreakdownTitle').Foreground = New-HexBrush '#F8FAFC'
        $menuWin.FindName('ValBreakdownSummary').Foreground = New-HexBrush '#94A3B8'
        $menuWin.FindName('BdRatioTrack').Background = New-HexBrush '#334155'
        $menuWin.FindName('BdBaseBar').Background = New-HexBrush '#6366F1'
        $menuWin.FindName('BdDynBar').Background = New-HexBrush '#0EA5E9'
        $menuWin.FindName('MenuSeparator').Background = New-HexBrush '#2B3344'
        foreach ($lbl in @('LblQuota','LblSpeed','LblTokens','LblCache')) {
            $menuWin.FindName($lbl).Foreground = New-HexBrush '#CBD5E1'
        }
        $menuWin.FindName('LblCtx').Foreground = New-HexBrush '#F8FAFC'
        foreach ($val in @('ValQuota','ValCtx','ValSpeed','ValTokens','ValCache')) {
            $menuWin.FindName($val).Foreground = New-HexBrush '#F8FAFC'
        }
        $menuWin.FindName('BtnMoreInfo').Background = New-HexBrush '#1E3A5F'
        $menuWin.FindName('BtnMoreInfo').Foreground = New-HexBrush '#93C5FD'
        $menuWin.FindName('BtnRefresh').Foreground = New-HexBrush '#E2E8F0'
        $menuWin.FindName('BtnHide').Foreground = New-HexBrush '#94A3B8'
        $menuWin.FindName('BtnPluginPage').Foreground = New-HexBrush '#94A3B8'

        $menuWin.Resources['CmComboBgBrush'] = New-HexBrush '#2B3344'
        $menuWin.Resources['CmComboFgBrush'] = New-HexBrush '#F1F5F9'
        $menuWin.Resources['CmComboBorderBrush'] = New-HexBrush '#475569'
        $menuWin.Resources['CmComboArrowBrush'] = New-HexBrush '#CBD5E1'
        $menuWin.Resources['CmComboDropBgBrush'] = New-HexBrush '#1F2430'
        $menuWin.Resources['CmComboItemHoverBrush'] = New-HexBrush '#334155'
        $menuWin.Resources['CmComboItemSelectedBrush'] = New-HexBrush '#1D4ED8'
    } else {
        $capsuleWin.FindName('CapsuleRoot').Background = New-HexBrush '#F6FFFFFF'
        $capsuleWin.FindName('CapsuleRoot').BorderBrush = New-HexBrush '#D8DEE9'
        $capsuleWin.FindName('QuotaTrackRing').Stroke = New-HexBrush '#E2E8F0'
        $capsuleWin.FindName('CtxTrackRing').Stroke = New-HexBrush '#E2E8F0'
        $capsuleWin.FindName('QuotaPctText').Foreground = New-HexBrush '#1E293B'
        $capsuleWin.FindName('QuotaWinText').Foreground = New-HexBrush '#64748B'
        $capsuleWin.FindName('CtxPctText').Foreground = New-HexBrush '#1E293B'
        $capsuleWin.FindName('SpeedBadge').Background = New-HexBrush '#EEF2FF'
        $capsuleWin.FindName('SpeedStar').Foreground = New-HexBrush '#8B5CF6'
        $capsuleWin.FindName('SpeedText').Foreground = New-HexBrush '#334155'
        $capsuleWin.FindName('TotalTokBar').Foreground = New-HexBrush '#A855F7'
        $capsuleWin.FindName('TotalTokText').Foreground = New-HexBrush '#334155'

        $menuWin.FindName('MenuRoot').Background = New-HexBrush '#FFFFFF'
        $menuWin.FindName('MenuRoot').BorderBrush = New-HexBrush '#E2E8F0'
        $menuWin.FindName('MenuModelHeader').Foreground = New-HexBrush '#64748B'
        $menuWin.FindName('MenuStatsBox').Background = New-HexBrush '#F8FAFC'
        $menuWin.FindName('MenuCtxHighlight').Background = New-HexBrush '#E2E8F0'
        $menuWin.FindName('MenuBreakdownCard').Background = New-HexBrush '#F8FAFC'
        $menuWin.FindName('MenuBreakdownCard').BorderBrush = New-HexBrush '#E2E8F0'
        $menuWin.FindName('LblBreakdownTitle').Foreground = New-HexBrush '#0F172A'
        $menuWin.FindName('ValBreakdownSummary').Foreground = New-HexBrush '#64748B'
        $menuWin.FindName('BdRatioTrack').Background = New-HexBrush '#E2E8F0'
        $menuWin.FindName('BdBaseBar').Background = New-HexBrush '#4F46E5'
        $menuWin.FindName('BdDynBar').Background = New-HexBrush '#0284C7'
        $menuWin.FindName('MenuSeparator').Background = New-HexBrush '#E2E8F0'
        foreach ($lbl in @('LblQuota','LblSpeed','LblTokens','LblCache')) {
            $menuWin.FindName($lbl).Foreground = New-HexBrush '#334155'
        }
        $menuWin.FindName('LblCtx').Foreground = New-HexBrush '#0F172A'
        foreach ($val in @('ValQuota','ValCtx','ValSpeed','ValTokens','ValCache')) {
            $menuWin.FindName($val).Foreground = New-HexBrush '#0F172A'
        }
        $menuWin.FindName('BtnMoreInfo').Background = New-HexBrush '#EEF2FF'
        $menuWin.FindName('BtnMoreInfo').Foreground = New-HexBrush '#1D4ED8'
        $menuWin.FindName('BtnRefresh').Foreground = New-HexBrush '#334155'
        $menuWin.FindName('BtnHide').Foreground = New-HexBrush '#64748B'
        $menuWin.FindName('BtnPluginPage').Foreground = New-HexBrush '#64748B'

        $menuWin.Resources['CmComboBgBrush'] = New-HexBrush '#F8FAFC'
        $menuWin.Resources['CmComboFgBrush'] = New-HexBrush '#0F172A'
        $menuWin.Resources['CmComboBorderBrush'] = New-HexBrush '#CBD5E1'
        $menuWin.Resources['CmComboArrowBrush'] = New-HexBrush '#475569'
        $menuWin.Resources['CmComboDropBgBrush'] = New-HexBrush '#FFFFFF'
        $menuWin.Resources['CmComboItemHoverBrush'] = New-HexBrush '#E2E8F0'
        $menuWin.Resources['CmComboItemSelectedBrush'] = New-HexBrush '#DBEAFE'
    }
    if ($state -and $state.ContainsKey('appliedTheme')) {
        $state.appliedTheme = if ($isDark) { 'dark' } else { 'light' }
    }
    if ($state -and $state.ContainsKey('lastCtxStatusLevel')) {
        $cRing = $capsuleWin.FindName('CtxRing')
        $lvl = [string]$state.lastCtxStatusLevel
        $safeColor = if ($isDark) { '#38BDF8' } else { '#0F172A' }
        $cColor = if ($lvl -eq 'danger') { '#EF4444' } elseif ($lvl -eq 'warn') { '#F59E0B' } else { $safeColor }
        $cRing.Stroke = New-HexBrush $cColor
    }
}

function Get-WindowsAppThemeFallback {
    try {
        $val = Get-ItemPropertyValue -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' -Name 'AppsUseLightTheme' -ErrorAction Stop
        if ([int]$val -eq 0) { return 'dark' }
        return 'light'
    } catch {
        return 'dark'
    }
}

function Resolve-EffectiveOverlayTheme {
    param([bool]$AllowPixelSample = $false)
    $pref = if ($state.overlayThemePref -in @('light', 'dark', 'auto')) { $state.overlayThemePref } else { 'auto' }
    if ($pref -eq 'light' -or $pref -eq 'dark') {
        return $pref
    }
    if ($AllowPixelSample -and $state.lastAgHwnd -ne [IntPtr]::Zero -and [CmWin32]::IsWindow($state.lastAgHwnd) -and -not [CmWin32]::IsIconic($state.lastAgHwnd)) {
        $nowUtc = [DateTime]::UtcNow
        if (($nowUtc - $state.lastLumSampleAt).TotalMilliseconds -ge 2000) {
            $state.lastLumSampleAt = $nowUtc
            $wr = New-Object CmWin32+RECT
            if ([CmWin32]::GetRect($state.lastAgHwnd, [ref]$wr)) {
                $scaleX = Get-WindowScaleFromDpi -Hwnd $state.lastAgHwnd
                $capLeftPx = if ($capsuleWin.IsVisible -and $scaleX -gt 0) { [int][Math]::Round($capsuleWin.Left / $scaleX) } else { 0 }
                $capRightPx = if ($capsuleWin.IsVisible -and $scaleX -gt 0) { [int][Math]::Round(($capsuleWin.Left + $capsuleWin.ActualWidth) / $scaleX) } else { 0 }
                $lum = [CmWin32]::SampleTitlebarLuminance($state.lastAgHwnd, $wr.Left, $wr.Top, $wr.Right, $capLeftPx, $capRightPx)
                $state.lastSampledLum = $lum
            }
        }
        if ($state.lastSampledLum -ge 0.0) {
            if ($state.lastSampledLum -ge 0.5) { return 'light' }
            return 'dark'
        }
    }
    if ($state.detectedAppTheme -eq 'light' -or $state.detectedAppTheme -eq 'dark') {
        return $state.detectedAppTheme
    }
    return Get-WindowsAppThemeFallback
}

if ($DryRun) {
    $testArc = Get-ArcPath -Pct 75
    $testTok = Format-CompactTokens -Num 11400000
    if (-not $testArc -or $testTok -ne '11.4M') {
        throw "DryRun formatter assertion failed"
    }
    $cmType = [CmWin32]
    foreach ($m in @('SendCtrlAltO', 'MoveAndClick', 'GetProcessIdForHwnd')) {
        if (-not $cmType.GetMethod($m)) {
            throw "DryRun CmWin32 method missing: $m"
        }
    }
    if ([System.Windows.Automation.ControlType]::TabItem.ProgrammaticName -ne 'ControlType.TabItem') {
        throw "DryRun UIA ControlType assertion failed"
    }
    if (-not $UiaInteractiveCondition) {
        throw "DryRun UIA OrCondition assertion failed"
    }
    $mockBounds = @{ Left = 0.0; Top = 0.0; Width = 1280.0; Height = 800.0 }
    # Case 1: sidebar open (left nav + middle chat actions at 650..716 + right window controls at 1116..1276)
    $btnsOpen = @(
        @{ Left = 16; Right = 48; Top = 8; Bottom = 36; Width = 32; Height = 28 },
        @{ Left = 56; Right = 88; Top = 8; Bottom = 36; Width = 32; Height = 28 },
        @{ Left = 650; Right = 682; Top = 8; Bottom = 36; Width = 32; Height = 28 },
        @{ Left = 688; Right = 720; Top = 8; Bottom = 36; Width = 32; Height = 28 },
        @{ Left = 1116; Right = 1144; Top = 8; Bottom = 36; Width = 28; Height = 28 },
        @{ Left = 1148; Right = 1176; Top = 8; Bottom = 36; Width = 28; Height = 28 },
        @{ Left = 1180; Right = 1208; Top = 8; Bottom = 36; Width = 28; Height = 28 },
        @{ Left = 1212; Right = 1240; Top = 8; Bottom = 36; Width = 28; Height = 28 },
        @{ Left = 1244; Right = 1272; Top = 8; Bottom = 36; Width = 28; Height = 28 }
    )
    $anchorOpen = Resolve-TopBarAnchorLeftPx -Buttons $btnsOpen -Bounds $mockBounds -ScaleX 1.0
    if ($anchorOpen -ne 650.0) { throw "DryRun Resolve-TopBarAnchorLeftPx sidebar-open expected 650, got $anchorOpen" }
    # Case 2: sidebar closed (left nav + unified right actions starting at 1044)
    $btnsClosed = @(
        @{ Left = 16; Right = 48; Top = 8; Bottom = 36; Width = 32; Height = 28 },
        @{ Left = 1044; Right = 1076; Top = 8; Bottom = 36; Width = 32; Height = 28 },
        @{ Left = 1080; Right = 1112; Top = 8; Bottom = 36; Width = 32; Height = 28 },
        @{ Left = 1116; Right = 1144; Top = 8; Bottom = 36; Width = 28; Height = 28 },
        @{ Left = 1244; Right = 1272; Top = 8; Bottom = 36; Width = 28; Height = 28 }
    )
    $anchorClosed = Resolve-TopBarAnchorLeftPx -Buttons $btnsClosed -Bounds $mockBounds -ScaleX 1.0
    if ($anchorClosed -ne 1044.0) { throw "DryRun Resolve-TopBarAnchorLeftPx sidebar-closed expected 1044, got $anchorClosed" }
    # Case 3: only left group -> null fallback
    $btnsLeftOnly = @(@{ Left = 16; Right = 48; Top = 8; Bottom = 36; Width = 32; Height = 28 })
    $anchorNone = Resolve-TopBarAnchorLeftPx -Buttons $btnsLeftOnly -Bounds $mockBounds -ScaleX 1.0
    if ($null -ne $anchorNone) { throw "DryRun Resolve-TopBarAnchorLeftPx left-only expected null, got $anchorNone" }
    # Case 4: cold start with only window controls -> null guard
    $btnsWinOnly = @(
        @{ Name = 'Minimize'; Left = 1180; Right = 1208; Top = 8; Bottom = 36; Width = 28; Height = 28 },
        @{ Name = 'Restore'; Left = 1212; Right = 1240; Top = 8; Bottom = 36; Width = 28; Height = 28 },
        @{ Name = 'Close'; Left = 1244; Right = 1272; Top = 0; Bottom = 36; Width = 28; Height = 36 }
    )
    $anchorWinOnly = Resolve-TopBarAnchorLeftPx -Buttons $btnsWinOnly -Bounds $mockBounds -ScaleX 1.0
    if ($null -ne $anchorWinOnly) { throw "DryRun Resolve-TopBarAnchorLeftPx win-only expected null, got $anchorWinOnly" }
    # Case 5: simplified Knowledge Work / Welcome layout with Toggle Side Panel -> align left of Toggle Side Panel
    $btnsSimple = @(
        @{ Name = 'Toggle Sidebar'; Left = 58; Right = 86; Top = 8; Bottom = 36; Width = 28; Height = 28 },
        @{ Name = 'Toggle Side Panel'; Left = 1148; Right = 1176; Top = 8; Bottom = 36; Width = 28; Height = 28 },
        @{ Name = 'Minimize'; Left = 1180; Right = 1208; Top = 8; Bottom = 36; Width = 28; Height = 28 },
        @{ Name = 'Close'; Left = 1244; Right = 1272; Top = 0; Bottom = 36; Width = 28; Height = 36 }
    )
    $anchorSimple = Resolve-TopBarAnchorLeftPx -Buttons $btnsSimple -Bounds $mockBounds -ScaleX 1.0
    if ($anchorSimple -ne 1148.0) { throw "DryRun Resolve-TopBarAnchorLeftPx simple expected 1148, got $anchorSimple" }
    # Case 6: standalone dock rect (non-maximized with room on right vs maximized)
    $dockOutside = Compute-StandaloneDockRect -AgBoundsPx @{ Left = 100; Top = 50; Width = 900; Height = 800 } -WorkAreaPx @{ LeftPx = 0; TopPx = 0; RightPx = 1920; BottomPx = 1040 } -ScaleX 1.0 -PreferredWidthDip 420
    if ($dockOutside.LeftPx -ne 1000 -or $dockOutside.WidthPx -ne 420) { throw "DryRun Compute-StandaloneDockRect outside failed: $($dockOutside.LeftPx),$($dockOutside.WidthPx)" }
    $dockInside = Compute-StandaloneDockRect -AgBoundsPx @{ Left = 0; Top = 0; Width = 1920; Height = 1040 } -WorkAreaPx @{ LeftPx = 0; TopPx = 0; RightPx = 1920; BottomPx = 1040 } -ScaleX 0.5 -PreferredWidthDip 420
    if ($dockInside.WidthPx -ne 840 -or $dockInside.LeftPx -ne 1080) { throw "DryRun Compute-StandaloneDockRect inside 200% DPI failed: $($dockInside.LeftPx),$($dockInside.WidthPx)" }
    foreach ($m in @('EnablePerMonitorDpiV2', 'GetWindowDpi', 'GetWorkArea', 'SetWindowPos', 'SendUnicodeText', 'SendSelectAllDelete', 'SampleTitlebarLuminance')) {
        if (-not $cmType.GetMethod($m)) {
            throw "DryRun CmWin32 method missing: $m"
        }
    }
    foreach ($n in @('QuotaTrackRing', 'CtxTrackRing', 'SpeedBadge', 'SpeedStar', 'TotalTokBar')) {
        if (-not $capsuleWin.FindName($n)) {
            throw "DryRun capsule named element missing: $n"
        }
    }
    foreach ($n in @('MenuRoot', 'MenuStatsBox', 'MenuCtxHighlight', 'MenuBreakdownCard', 'MenuBreakdownList', 'BdBaseCol', 'BdDynCol', 'MenuSeparator')) {
        if (-not $menuWin.FindName($n)) {
            throw "DryRun menu named element missing: $n"
        }
    }
    foreach ($removed in @('MenuQuotaCombo', 'LblCtxHist', 'ValCtxHist', 'LblSteps', 'ValSteps')) {
        if ($null -ne $menuWin.FindName($removed)) {
            throw "DryRun removed menu element still exists: $removed"
        }
    }
    Apply-OverlayTheme -Theme 'light'
    Apply-OverlayTheme -Theme 'dark'
    foreach ($rk in @('CmComboBgBrush','CmComboFgBrush','CmComboBorderBrush','CmComboArrowBrush','CmComboDropBgBrush','CmComboItemHoverBrush','CmComboItemSelectedBrush')) {
        if (-not $menuWin.Resources[$rk]) {
            throw "DryRun resource missing: $rk"
        }
    }
    $dryCombo = $menuWin.FindName('MenuConvCombo')
    if (-not $dryCombo.ItemTemplate) {
        throw "DryRun MenuConvCombo ItemTemplate missing"
    }
    $dryCombo.ItemsSource = @([PSCustomObject]@{ Id = ''; Label = 'Test Label' })
    $dryCombo.SelectedValue = ''
    $i18nSamples = ConvertFrom-Json @'
{
  "localZhTw": "\u641c\u5c0b\u8981\u958b\u555f\u7684\u5167\u5bb9 \u641c\u5c0b\u6216\u8f38\u5165 URL",
  "localZhCn": "\u641c\u7d22\u8981\u6253\u5f00\u7684\u5185\u5bb9 \u641c\u7d22\u6216\u8f93\u5165 URL",
  "remoteZhTw": "\u641c\u5c0b\u5206\u9801\u3001\u6a94\u6848\u548c\u66f4\u591a\u9805\u76ee",
  "remoteZhCn": "\u641c\u7d22\u6807\u7b7e\u9875\u3001\u6587\u4ef6\u548c\u66f4\u591a",
  "pluginsZhTw": "\u5916\u639b\u7a0b\u5f0f",
  "pluginsZhCn": "\u63d2\u4ef6",
  "installedZhTw": "\u5df2\u5b89\u88dd",
  "installedZhCn": "\u5df2\u5b89\u88c5",
  "pluginsSearchZhTw": "\u641c\u5c0b\u5916\u639b\u7a0b\u5f0f...",
  "pluginsSearchZhCn": "\u641c\u7d22\u63d2\u4ef6...",
  "sidePanelZhTw": "\u5207\u63db\u5074\u908a\u9762\u677f",
  "sidePanelAltZhTw": "\u5207\u63db\u5074\u9762\u677f",
  "sidePanelZhCn": "\u5207\u6362\u4fa7\u8fb9\u9762\u677f",
  "sidePanelAltZhCn": "\u663e\u793a/\u9690\u85cf\u4fa7\u8fb9\u680f",
  "overviewZhTw": "\u5207\u63db\u300c\u7e3d\u89bd\u300d\u9762\u677f",
  "overviewZhCn": "\u5207\u6362\u201c\u6982\u89c8\u201d\u9762\u677f",
  "overviewAltZhCn": "\u663e\u793a/\u9690\u85cf\u6982\u89c8\u9762\u677f",
  "newTabZhTw": "\u65b0\u589e\u5206\u9801",
  "newTabAltZhTw": "\u65b0\u5206\u9801",
  "newTabZhCn": "\u65b0\u5efa\u6807\u7b7e\u9875",
  "newTabAltZhCn": "\u65b0\u6807\u7b7e\u9875",
  "exclGoogleZhTw": "\u4f7f\u7528 Google \u641c\u5c0b \"Context & Token Meter\"",
  "exclViaGoogleZhTw": "\u900f\u904e Google \u641c\u5c0b\u300cContext & Token Meter\u300d",
  "exclGoogleZhCn": "\u4f7f\u7528 Google \u641c\u7d22 \"Context & Token Meter\"",
  "exclCloseZhTw": "\u95dc\u9589 Context & Token Meter",
  "toggleSidebarZhTw": "\u5207\u63db\u5074\u908a\u6b04",
  "minZhTw": "\u6700\u5c0f\u5316",
  "restoreZhTw": "\u9084\u539f",
  "closeZhTw": "\u95dc\u9589"
}
'@
    foreach ($pair in @(
        @{ Pat = $uiaI18n.localSearchBoxPattern; Val = $i18nSamples.localZhTw; Label = 'localZhTw' },
        @{ Pat = $uiaI18n.localSearchBoxPattern; Val = $i18nSamples.localZhCn; Label = 'localZhCn' },
        @{ Pat = $uiaI18n.localSearchBoxPattern; Val = 'Search or enter a URL'; Label = 'localEn' },
        @{ Pat = $uiaI18n.remoteSearchBoxPattern; Val = $i18nSamples.remoteZhTw; Label = 'remoteZhTw' },
        @{ Pat = $uiaI18n.remoteSearchBoxPattern; Val = $i18nSamples.remoteZhCn; Label = 'remoteZhCn' },
        @{ Pat = $uiaI18n.remoteSearchBoxPattern; Val = 'Search tabs, files and more'; Label = 'remoteEn' },
        @{ Pat = $uiaI18n.pluginsNavPattern; Val = $i18nSamples.pluginsZhTw; Label = 'pluginsZhTw' },
        @{ Pat = $uiaI18n.pluginsNavPattern; Val = $i18nSamples.pluginsZhCn; Label = 'pluginsZhCn' },
        @{ Pat = $uiaI18n.pluginsNavPattern; Val = 'Plugins'; Label = 'pluginsEn' },
        @{ Pat = $uiaI18n.pluginsSearchPattern; Val = $i18nSamples.pluginsSearchZhTw; Label = 'pluginsSearchZhTw' },
        @{ Pat = $uiaI18n.pluginsSearchPattern; Val = $i18nSamples.pluginsSearchZhCn; Label = 'pluginsSearchZhCn' },
        @{ Pat = $uiaI18n.pluginsSearchPattern; Val = 'Search plugins...'; Label = 'pluginsSearchEn' },
        @{ Pat = $uiaI18n.sidePanelTogglePattern; Val = $i18nSamples.sidePanelZhTw; Label = 'sidePanelZhTw' },
        @{ Pat = $uiaI18n.sidePanelTogglePattern; Val = $i18nSamples.sidePanelAltZhTw; Label = 'sidePanelAltZhTw' },
        @{ Pat = $uiaI18n.sidePanelTogglePattern; Val = $i18nSamples.sidePanelZhCn; Label = 'sidePanelZhCn' },
        @{ Pat = $uiaI18n.sidePanelTogglePattern; Val = $i18nSamples.sidePanelAltZhCn; Label = 'sidePanelAltZhCn' },
        @{ Pat = $uiaI18n.sidePanelTogglePattern; Val = 'Toggle Side Panel'; Label = 'sidePanelEn' },
        @{ Pat = $uiaI18n.overviewTogglePattern; Val = $i18nSamples.overviewZhTw; Label = 'overviewZhTw' },
        @{ Pat = $uiaI18n.overviewTogglePattern; Val = $i18nSamples.overviewZhCn; Label = 'overviewZhCn' },
        @{ Pat = $uiaI18n.overviewTogglePattern; Val = $i18nSamples.overviewAltZhCn; Label = 'overviewAltZhCn' },
        @{ Pat = $uiaI18n.overviewTogglePattern; Val = 'Toggle Overview Panel'; Label = 'overviewEn' },
        @{ Pat = $uiaI18n.newTabPattern; Val = $i18nSamples.newTabZhTw; Label = 'newTabZhTw' },
        @{ Pat = $uiaI18n.newTabPattern; Val = $i18nSamples.newTabAltZhTw; Label = 'newTabAltZhTw' },
        @{ Pat = $uiaI18n.newTabPattern; Val = $i18nSamples.newTabZhCn; Label = 'newTabZhCn' },
        @{ Pat = $uiaI18n.newTabPattern; Val = $i18nSamples.newTabAltZhCn; Label = 'newTabAltZhCn' },
        @{ Pat = $uiaI18n.newTabPattern; Val = 'New Tab'; Label = 'newTabEn' },
        @{ Pat = $uiaI18n.excludeSearchResultPattern; Val = $i18nSamples.exclGoogleZhTw; Label = 'exclGoogleZhTw' },
        @{ Pat = $uiaI18n.excludeSearchResultPattern; Val = $i18nSamples.exclViaGoogleZhTw; Label = 'exclViaGoogleZhTw' },
        @{ Pat = $uiaI18n.excludeSearchResultPattern; Val = $i18nSamples.exclGoogleZhCn; Label = 'exclGoogleZhCn' },
        @{ Pat = $uiaI18n.excludeSearchResultPattern; Val = 'Search Google for Context & Token Meter'; Label = 'exclGoogleEn' },
        @{ Pat = $uiaI18n.excludeSearchResultPattern; Val = $i18nSamples.exclCloseZhTw; Label = 'exclCloseZhTw' }
    )) {
        if ($pair.Val -inotmatch $pair.Pat) {
            throw "DryRun i18n regex mismatch for $($pair.Label)"
        }
    }
    foreach ($instName in @($i18nSamples.installedZhTw, $i18nSamples.installedZhCn, 'Installed')) {
        if (@($uiaI18n.installedNames) -inotcontains $instName) {
            throw "DryRun installedNames missing expected entry"
        }
    }
    $btnsZhTw = @(
        @{ Name = $i18nSamples.toggleSidebarZhTw; Left = 58; Right = 86; Top = 8; Bottom = 36; Width = 28; Height = 28 },
        @{ Name = $i18nSamples.sidePanelZhTw; Left = 1148; Right = 1176; Top = 8; Bottom = 36; Width = 28; Height = 28 },
        @{ Name = $i18nSamples.minZhTw; Left = 1180; Right = 1208; Top = 8; Bottom = 36; Width = 28; Height = 28 },
        @{ Name = $i18nSamples.closeZhTw; Left = 1244; Right = 1272; Top = 0; Bottom = 36; Width = 28; Height = 36 }
    )
    $anchorZhTw = Resolve-TopBarAnchorLeftPx -Buttons $btnsZhTw -Bounds $mockBounds -ScaleX 1.0
    if ($anchorZhTw -ne 1148.0) { throw "DryRun Resolve-TopBarAnchorLeftPx zh-TW expected 1148, got $anchorZhTw" }
    $btnsZhTwWinOnly = @(
        @{ Name = $i18nSamples.minZhTw; Left = 1180; Right = 1208; Top = 8; Bottom = 36; Width = 28; Height = 28 },
        @{ Name = $i18nSamples.restoreZhTw; Left = 1212; Right = 1240; Top = 8; Bottom = 36; Width = 28; Height = 28 },
        @{ Name = $i18nSamples.closeZhTw; Left = 1244; Right = 1272; Top = 0; Bottom = 36; Width = 28; Height = 36 }
    )
    $anchorZhTwWinOnly = Resolve-TopBarAnchorLeftPx -Buttons $btnsZhTwWinOnly -Bounds $mockBounds -ScaleX 1.0
    if ($null -ne $anchorZhTwWinOnly) { throw "DryRun Resolve-TopBarAnchorLeftPx zh-TW win-only expected null, got $anchorZhTwWinOnly" }
    $mockSearchFound = New-Object System.Collections.ArrayList
    foreach ($candName in @($i18nSamples.exclViaGoogleZhTw, 'Context & Token Meter', 'Context & Token Meter extra')) {
        if ($candName -imatch $uiaI18n.excludeSearchResultPattern) { continue }
        if ($candName -inotmatch '^Context & Token Meter(\s|$)') { continue }
        $rank = if ($candName -ieq 'Context & Token Meter') { 0 } else { 1 }
        [void]$mockSearchFound.Add([PSCustomObject]@{ Rank = $rank; Top = 163; Name = $candName })
    }
    $pickedSearch = ($mockSearchFound | Sort-Object -Property Rank, Top | Select-Object -First 1)
    if ($mockSearchFound.Count -ne 2 -or $pickedSearch.Name -ne 'Context & Token Meter') {
        throw "DryRun search result ranking failed: count=$($mockSearchFound.Count) picked=$($pickedSearch.Name)"
    }
    $selfText = [System.IO.File]::ReadAllText($PSCommandPath, [System.Text.Encoding]::UTF8)
    if ($selfText -match '(?m)^\s*\$matches\s*=') {
        throw "DryRun detected assignment to automatic variable `$matches"
    }
    $mockEnLabels = [PSCustomObject]@{
        quota = 'Model Quota'; ctx = 'Context Ratio'; breakdownTitle = 'Context Breakdown';
        baseLabel = 'Base'; dynLabel = 'Dynamic'; speed = 'Output Speed'; tokens = 'Total Tokens';
        cache = 'Cache Hit Rate'; moreInfo = 'Open in Side Panel'; refresh = 'Refresh';
        hideBar = 'Hide Overlay'; openPluginPage = 'Open Plugin Page'; autoFollow = 'Follow active conversation';
        autoQuota = 'Auto-track lowest'; capsuleTooltip = 'Tooltip EN'; alignAuto = 'Align Auto EN';
        alignManual = 'Align Manual EN'; rounds = 'turns'; stepsUnit = 'steps'; loading = 'Loading...'
    }
    Apply-OverlayLabels -NewLabels $mockEnLabels -Locale 'en'
    if ($menuWin.FindName('LblQuota').Text -ne 'Model Quota' -or $menuWin.FindName('BtnMoreInfo').Content -ne 'Open in Side Panel') {
        throw "DryRun Apply-OverlayLabels EN failed"
    }
    $mockCnLabels = ConvertFrom-Json @'
{
  "quota": "\u6a21\u578b\u989d\u5ea6", "ctx": "\u4e0a\u4e0b\u6587\u4f7f\u7528\u6bd4\u4f8b", "breakdownTitle": "\u4e0a\u4e0b\u6587\u7a97\u53e3\u7ec4\u6210\u62c6\u89e3",
  "baseLabel": "\u5e95\u5ea7", "dynLabel": "\u52a8\u6001", "speed": "\u8f93\u51fa\u901f\u5ea6", "tokens": "Token \u7d2f\u8ba1",
  "cache": "\u7f13\u5b58\u547d\u4e2d\u7387", "moreInfo": "\u5728\u4fa7\u8fb9\u9762\u677f\u6253\u5f00", "refresh": "\u5237\u65b0",
  "hideBar": "\u9690\u85cf\u60ac\u6d6e\u680f", "openPluginPage": "\u6253\u5f00\u63d2\u4ef6\u9875\u9762", "autoFollow": "\u81ea\u52a8\u8ddf\u968f",
  "autoQuota": "\u81ea\u52a8\u8ffd\u8e2a", "capsuleTooltip": "CN Tip", "alignAuto": "CN Auto",
  "alignManual": "CN Manual", "rounds": "R", "stepsUnit": "S", "loading": "..."
}
'@
    Apply-OverlayLabels -NewLabels $mockCnLabels -Locale 'zh-CN'
    if ($menuWin.FindName('LblQuota').Text -ne $mockCnLabels.quota -or $menuWin.FindName('BtnMoreInfo').Content -ne $mockCnLabels.moreInfo) {
        throw "DryRun Apply-OverlayLabels zh-CN failed"
    }
    Write-Output "OVERLAY_DRYRUN_OK"
    exit 0
}

$createdNew = $false
$mutex = New-Object System.Threading.Mutex($false, 'Local\AntigravityContextMeterOverlay', [ref]$createdNew)
if (-not $mutex.WaitOne(0, $false)) {
    exit 0
}

$sidecarUrl = [string]$env:CM_SIDECAR_URL
$sidecarToken = [string]$env:CM_SIDECAR_TOKEN
$parentPid = 0
[void][int]::TryParse([string]$env:CM_PARENT_PID, [ref]$parentPid)
if (-not $sidecarUrl) { exit 1 }

$httpClient = New-Object System.Net.Http.HttpClient
$httpClient.Timeout = [TimeSpan]::FromSeconds(2.5)

$DEFAULT_RIGHT_MARGIN = 244.0
$DEFAULT_TOP_OFFSET = 4.0
$ANCHOR_GAP_DIP = 8.0

$state = @{
    posMode = 'auto'
    autoRightMargin = $DEFAULT_RIGHT_MARGIN
    rightMargin = $DEFAULT_RIGHT_MARGIN
    topOffset = $DEFAULT_TOP_OFFSET
    dragging = $false
    dragMoved = $false
    dragStartScreen = [System.Windows.Point]::new(0, 0)
    dragStartRightMargin = $DEFAULT_RIGHT_MARGIN
    dragStartTopOffset = $DEFAULT_TOP_OFFSET
    lastAgHwnd = [IntPtr]::Zero
    lastAgRightDip = 0.0
    lastAgWidthDip = 1200.0
    lastAgHeightDip = 800.0
    lastAgWidthPx = 0
    lastScanHwnd = [IntPtr]::Zero
    lastAnchorScanAt = [DateTime]::MinValue
    forceAnchorScan = $true
    posLoaded = $false
    lastAgTitle = ""
    manualCascadeId = ""
    updatingCombo = $false
    updatingQuotaCombo = $false
    pendingTask = $null
    lastPollAt = [DateTime]::MinValue
    lastHoverClick = [DateTime]::MinValue
    openTimer = $null
    openSeq = $null
    standaloneProc = $null
    overlayThemePref = 'auto'
    showContextBreakdown = $true
    detectedAppTheme = ''
    appliedTheme = ''
    appliedLocale = ''
    lastCtxStatusLevel = 'safe'
    lastLumSampleAt = [DateTime]::MinValue
    lastSampledLum = -1.0
    shuttingDown = $false
}

function Update-AlignButtonText {
    $btn = $menuWin.FindName('BtnAlignMode')
    if (-not $btn) { return }
    $isDark = ($state.appliedTheme -eq 'dark')
    if ($state.posMode -eq 'manual') {
        $btn.Content = $labels.alignManual
        $hex = if ($isDark) { '#93C5FD' } else { '#1D4ED8' }
        $btn.Foreground = New-HexBrush $hex
    } else {
        $btn.Content = $labels.alignAuto
        $hex = if ($isDark) { '#E2E8F0' } else { '#334155' }
        $btn.Foreground = New-HexBrush $hex
    }
}

function Sync-OverlayPosition {
    param([string]$Action = 'get')
    try {
        $req = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, "$sidecarUrl/api/overlay-position")
        if ($sidecarToken) {
            [void]$req.Headers.TryAddWithoutValidation('x-sidecar-token', $sidecarToken)
        }
        $bodyObj = @{ action = $Action }
        if ($Action -eq 'set') {
            $bodyObj.mode = $state.posMode
            $bodyObj.rightMargin = [Math]::Round([double]$state.rightMargin, 1)
            $bodyObj.topOffset = [Math]::Round([double]$state.topOffset, 1)
        }
        $payload = $bodyObj | ConvertTo-Json -Compress
        $req.Content = New-Object System.Net.Http.StringContent($payload, [System.Text.Encoding]::UTF8, 'application/json')
        $resp = $httpClient.SendAsync($req).GetAwaiter().GetResult()
        if ($resp.IsSuccessStatusCode) {
            $parsed = ($resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()) | ConvertFrom-Json
            if ($parsed) {
                $state.posMode = if ($parsed.mode -eq 'manual') { 'manual' } else { 'auto' }
                if ($state.posMode -eq 'manual') {
                    $state.rightMargin = [double]$parsed.rightMargin
                    $state.topOffset = [double]$parsed.topOffset
                } elseif ($Action -eq 'reset') {
                    $state.autoRightMargin = $DEFAULT_RIGHT_MARGIN
                    $state.rightMargin = $DEFAULT_RIGHT_MARGIN
                    $state.topOffset = $DEFAULT_TOP_OFFSET
                    $state.forceAnchorScan = $true
                }
            }
        }
    } catch { }
    Update-AlignButtonText
}

function Request-Snapshot {
    param([bool]$ForceQuota = $false)
    if ($state.pendingTask -ne $null -and -not $state.pendingTask.IsCompleted) { return }
    $endpoint = if ($ForceQuota) { "$sidecarUrl/api/refresh-quota" } else { "$sidecarUrl/api/snapshot" }
    $req = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, $endpoint)
    if ($sidecarToken) {
        [void]$req.Headers.TryAddWithoutValidation('x-sidecar-token', $sidecarToken)
    }
    $payload = @{
        cascadeId = $state.manualCascadeId
        windowTitle = $state.lastAgTitle
        source = 'overlay'
    } | ConvertTo-Json -Compress
    $req.Content = New-Object System.Net.Http.StringContent($payload, [System.Text.Encoding]::UTF8, 'application/json')
    $state.pendingTask = $httpClient.SendAsync($req)
    $state.lastPollAt = [DateTime]::UtcNow
}

function Update-MenuPosition {
    $menuW = if ($menuWin.ActualWidth -gt 100) { $menuWin.ActualWidth } else { 268.0 }
    $scaleX = Get-WindowScaleFromDpi -Hwnd $state.lastAgHwnd
    $wa = Get-WorkAreaForWindow -Hwnd $state.lastAgHwnd -ScaleX $scaleX
    $desiredLeft = $capsuleWin.Left
    if ($state.lastAgRightDip -gt $wa.LeftDip) {
        $desiredLeft = [Math]::Min($capsuleWin.Left, $state.lastAgRightDip - $menuW)
    }
    $minLeft = $wa.LeftDip + 8.0
    $maxLeft = [Math]::Max($minLeft, $wa.RightDip - $menuW - 8.0)
    $menuWin.Left = [Math]::Max($minLeft, [Math]::Min($maxLeft, $desiredLeft))
    $menuWin.Top = $capsuleWin.Top + $capsuleWin.ActualHeight + 2
}

$script:bdDarkColors = @{
    systemPrompt = '#60A5FA'; toolDefs = '#818CF8'; userRules = '#A78BFA'; skills = '#22D3EE'
    compactionSummary = '#FBBF24'; userMessages = '#34D399'; assistantReplies = '#38BDF8'
    thinking = '#C084FC'; toolResults = '#F97316'; subagentAndNotices = '#F472B6'
}
$script:bdLightColors = @{
    systemPrompt = '#2563EB'; toolDefs = '#4F46E5'; userRules = '#7C3AED'; skills = '#0891B2'
    compactionSummary = '#D97706'; userMessages = '#059669'; assistantReplies = '#0284C7'
    thinking = '#9333EA'; toolResults = '#EA580C'; subagentAndNotices = '#DB2777'
}

function Update-OverlayBreakdownCard {
    param($breakdown, [bool]$ShowCard)
    $card = $menuWin.FindName('MenuBreakdownCard')
    if (-not $card) { return }
    if (-not $ShowCard) {
        $card.Visibility = [System.Windows.Visibility]::Collapsed
        return
    }
    $card.Visibility = [System.Windows.Visibility]::Visible
    $basePct = if ($breakdown -and $null -ne $breakdown.basePct) { [double]$breakdown.basePct } else { 0.0 }
    $dynPct = if ($breakdown -and $null -ne $breakdown.dynamicPct) { [double]$breakdown.dynamicPct } else { 0.0 }
    $menuWin.FindName('ValBreakdownSummary').Text = "$($labels.baseLabel) $basePct% · $($labels.dynLabel) $dynPct%"
    $baseCol = $menuWin.FindName('BdBaseCol')
    $dynCol = $menuWin.FindName('BdDynCol')
    $bWeight = if ($basePct -gt 0 -or $dynPct -gt 0) { [Math]::Max(0.01, $basePct) } else { 1.0 }
    $dWeight = if ($basePct -gt 0 -or $dynPct -gt 0) { [Math]::Max(0.01, $dynPct) } else { 1.0 }
    $baseCol.Width = New-Object System.Windows.GridLength($bWeight, [System.Windows.GridUnitType]::Star)
    $dynCol.Width = New-Object System.Windows.GridLength($dWeight, [System.Windows.GridUnitType]::Star)

    $list = $menuWin.FindName('MenuBreakdownList')
    $list.Children.Clear()
    $isDark = ($state.appliedTheme -eq 'dark')
    $palette = if ($isDark) { $script:bdDarkColors } else { $script:bdLightColors }
    $fgHex = if ($isDark) { '#E2E8F0' } else { '#334155' }
    $mutedHex = if ($isDark) { '#94A3B8' } else { '#64748B' }
    $fgBrush = New-HexBrush $fgHex
    $mutedBrush = New-HexBrush $mutedHex

    foreach ($cat in @($breakdown.categories)) {
        if (-not $cat) { continue }
        $row = New-Object System.Windows.Controls.Grid
        $row.Margin = New-Object System.Windows.Thickness(0, 1, 0, 1)
        $c0 = New-Object System.Windows.Controls.ColumnDefinition; $c0.Width = [System.Windows.GridLength]::Auto
        $c1 = New-Object System.Windows.Controls.ColumnDefinition; $c1.Width = New-Object System.Windows.GridLength(1, [System.Windows.GridUnitType]::Star)
        $c2 = New-Object System.Windows.Controls.ColumnDefinition; $c2.Width = [System.Windows.GridLength]::Auto
        [void]$row.ColumnDefinitions.Add($c0)
        [void]$row.ColumnDefinitions.Add($c1)
        [void]$row.ColumnDefinitions.Add($c2)

        $key = [string]$cat.key
        $dotColor = if ($palette.ContainsKey($key)) { $palette[$key] } else { '#3B82F6' }
        $dot = New-Object System.Windows.Shapes.Ellipse
        $dot.Width = 5; $dot.Height = 5
        $dot.Fill = New-HexBrush $dotColor
        $dot.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
        $dot.Margin = New-Object System.Windows.Thickness(0, 0, 5, 0)
        [System.Windows.Controls.Grid]::SetColumn($dot, 0)
        [void]$row.Children.Add($dot)

        $nameTb = New-Object System.Windows.Controls.TextBlock
        $catLabel = [string]$cat.label
        if ($script:labels.breakdownLabels) {
            $lblProp = $script:labels.breakdownLabels.PSObject.Properties[$key]
            if ($lblProp -and $lblProp.Value) {
                $catLabel = [string]$lblProp.Value
            }
        }
        $nameTb.Text = $catLabel
        $nameTb.FontSize = 10
        $nameTb.Foreground = $fgBrush
        $nameTb.TextTrimming = [System.Windows.TextTrimming]::CharacterEllipsis
        [System.Windows.Controls.Grid]::SetColumn($nameTb, 1)
        [void]$row.Children.Add($nameTb)

        $valTb = New-Object System.Windows.Controls.TextBlock
        $valTb.FontSize = 10
        $valTb.Foreground = $mutedBrush
        $valTb.Margin = New-Object System.Windows.Thickness(6, 0, 0, 0)
        if ($cat.unavailable) {
            $valTb.Text = '--'
        } else {
            $tokStr = Format-CompactTokens -Num ([double]$cat.tokens)
            $valTb.Text = "$tokStr ($($cat.pct)%)"
        }
        [System.Windows.Controls.Grid]::SetColumn($valTb, 2)
        [void]$row.Children.Add($valTb)

        [void]$list.Children.Add($row)
    }
}

function Update-UiFromSnapshot {
    param($snap)
    if (-not $snap) { return }
    if ($snap.uiTheme -and $snap.uiTheme.overlay) {
        $ov = [string]$snap.uiTheme.overlay
        if ($ov -in @('light', 'dark', 'auto')) {
            $state.overlayThemePref = $ov
        }
    }
    if ($snap.overlayOptions -and $null -ne $snap.overlayOptions.showContextBreakdown) {
        $state.showContextBreakdown = [bool]$snap.overlayOptions.showContextBreakdown
    }
    if ($null -ne $snap.detectedAppTheme) {
        $det = [string]$snap.detectedAppTheme
        if ($det -in @('', 'light', 'dark')) {
            $state.detectedAppTheme = $det
        }
    }
    $effLocale = if ($snap.effectiveLocale) { [string]$snap.effectiveLocale } else { '' }
    if ($snap.overlayLabels -and $effLocale -ne $state.appliedLocale) {
        Apply-OverlayLabels -NewLabels $snap.overlayLabels -Locale $effLocale
    }
    $effTheme = Resolve-EffectiveOverlayTheme -AllowPixelSample $capsuleWin.IsVisible
    if ($effTheme -ne $state.appliedTheme) {
        Apply-OverlayTheme -Theme $effTheme
        Update-AlignButtonText
    }
    $latest = $snap.telemetry.latest
    $totals = $snap.telemetry.sessionTotals
    $quota = $snap.quota

    $tracked = $quota.tracked
    $qPct = if ($tracked -and $null -ne $tracked.remainingPct) { $tracked.remainingPct } else { $quota.tightestRemainingPct }
    $rawWin = if ($tracked -and $tracked.window) { [string]$tracked.window } else { [string]$quota.tightestWindow }
    $qWin = if ($rawWin -eq 'weekly') { '7d' } elseif ($rawWin -eq '5h') { '5h' } else { '' }
    if ($null -ne $qPct) {
        $qRound = [Math]::Round([double]$qPct)
        $capsuleWin.FindName('QuotaPctText').Text = "$qRound%"
        $capsuleWin.FindName('QuotaWinText').Text = $qWin
        $qRing = $capsuleWin.FindName('QuotaRing')
        $qRing.Data = [System.Windows.Media.Geometry]::Parse((Get-ArcPath -Pct ([double]$qPct)))
        $qColor = if ([double]$qPct -le 15) { '#EF4444' } elseif ([double]$qPct -le 35) { '#F59E0B' } else { '#10B981' }
        $qRing.Stroke = ([System.Windows.Media.BrushConverter]::new()).ConvertFromString($qColor)
        $menuWin.FindName('ValQuota').Text = if ($qWin) { "$qPct% · $qWin" } else { "$qPct%" }
    }

    $cPct = [double]($latest.contextPct)
    $cRound = [Math]::Round($cPct)
    $capsuleWin.FindName('CtxPctText').Text = "$cRound%"
    $cRing = $capsuleWin.FindName('CtxRing')
    $cRing.Data = [System.Windows.Media.Geometry]::Parse((Get-ArcPath -Pct $cPct))
    $state.lastCtxStatusLevel = [string]$latest.statusLevel
    $safeCtxColor = if ($state.appliedTheme -eq 'dark') { '#38BDF8' } else { '#0F172A' }
    $cColor = if ($latest.statusLevel -eq 'danger') { '#EF4444' } elseif ($latest.statusLevel -eq 'warn') { '#F59E0B' } else { $safeCtxColor }
    $cRing.Stroke = New-HexBrush $cColor

    $tpsVal = if ($null -ne $latest.tps) { "$($latest.tps) tok/s" } else { "-- tok/s" }
    $capsuleWin.FindName('SpeedText').Text = $tpsVal
    $totCompact = Format-CompactTokens -Num ([double]($totals.totalTokens))
    $capsuleWin.FindName('TotalTokText').Text = $totCompact

    $activeTitle = ''
    if ($snap.activeConversation) {
        if ($snap.activeConversation.isUntitled -and $script:labels.untitledConv) {
            $activeTitle = [string]$script:labels.untitledConv
        } elseif ($snap.activeConversation.isCurrentFallback -and $script:labels.currentConv) {
            $activeTitle = [string]$script:labels.currentConv
        } elseif ($snap.activeConversation.title) {
            $activeTitle = [string]$snap.activeConversation.title
        }
    }
    $modelLbl = [string]$latest.modelLabel
    if ($latest.hasModelResponse -eq $false -and $script:labels.noModelResponse) {
        $modelLbl = [string]$script:labels.noModelResponse
    }
    $menuWin.FindName('MenuModelHeader').Text = "$modelLbl $([char]0x00B7) $(Format-CompactTokens -Num ([double]($latest.contextTokens))) / $(Format-CompactTokens -Num ([double]($latest.budgetTokens)))"
    $menuWin.FindName('ValCtx').Text = "$cPct%"
    $menuWin.FindName('ValSpeed').Text = $tpsVal
    $menuWin.FindName('ValTokens').Text = $totCompact
    $menuWin.FindName('ValCache').Text = "$($latest.cacheHitPct)%"

    $showBd = if ($state.ContainsKey('showContextBreakdown')) { [bool]$state.showContextBreakdown } else { $true }
    Update-OverlayBreakdownCard -breakdown $snap.telemetry.contextBreakdown -ShowCard $showBd

    $combo = $menuWin.FindName('MenuConvCombo')
    if (-not $combo.IsDropDownOpen) {
        $state.updatingCombo = $true
        try {
            $autoLabel = if ($activeTitle) { "$($labels.autoFollow): $activeTitle" } else { $labels.autoFollow }
            $items = @([PSCustomObject]@{ Id = ''; Label = $autoLabel })
            foreach ($c in @($snap.conversations)) {
                $cTitle = if ($c.isUntitled -and $script:labels.untitledConv) { [string]$script:labels.untitledConv } else { [string]$c.title }
                $items += [PSCustomObject]@{ Id = [string]$c.id; Label = "$cTitle ($($c.stepCount) $($script:labels.stepsUnit))" }
            }
            $combo.ItemsSource = $items
            $combo.SelectedValue = $state.manualCascadeId
        } finally {
            $state.updatingCombo = $false
        }
    }
}

$capsuleWin.Add_SourceInitialized({
    $helper = New-Object System.Windows.Interop.WindowInteropHelper($capsuleWin)
    [CmWin32]::HideFromAltTab($helper.Handle)
})

$menuWin.Add_SourceInitialized({
    $helper = New-Object System.Windows.Interop.WindowInteropHelper($menuWin)
    [CmWin32]::HideFromAltTab($helper.Handle)
})

$capsuleWin.Add_MouseLeftButtonUp({
    if ($menuWin.IsVisible) {
        $menuWin.Hide()
    } else {
        $state.lastHoverClick = [DateTime]::UtcNow
        Update-MenuPosition
        $menuWin.Show()
        $menuWin.Activate() | Out-Null
    }
})

$capsuleWin.Add_MouseRightButtonDown({
    param($s, $e)
    $state.dragging = $true
    $state.dragMoved = $false
    $state.dragStartScreen = $capsuleWin.PointToScreen($e.GetPosition($capsuleWin))
    $state.dragStartRightMargin = $state.rightMargin
    $state.dragStartTopOffset = $state.topOffset
    $capsuleWin.CaptureMouse() | Out-Null
})

$capsuleWin.Add_MouseMove({
    param($s, $e)
    if (-not $state.dragging) { return }
    $cur = $capsuleWin.PointToScreen($e.GetPosition($capsuleWin))
    $src = [System.Windows.PresentationSource]::FromVisual($capsuleWin)
    $scaleX = if ($src -and $src.CompositionTarget) { $src.CompositionTarget.TransformFromDevice.M11 } else { 1.0 }
    $scaleY = if ($src -and $src.CompositionTarget) { $src.CompositionTarget.TransformFromDevice.M22 } else { 1.0 }
    $deltaX = ($cur.X - $state.dragStartScreen.X) * $scaleX
    $deltaY = ($cur.Y - $state.dragStartScreen.Y) * $scaleY
    if ([Math]::Abs($deltaX) -gt 2.0 -or [Math]::Abs($deltaY) -gt 2.0) {
        $state.dragMoved = $true
    }
    $capW = if ($capsuleWin.ActualWidth -gt 20) { $capsuleWin.ActualWidth } else { 280.0 }
    $maxRightMargin = [Math]::Max(80.0, $state.lastAgWidthDip - $capW - 8.0)
    $maxTopOffset = [Math]::Max(40.0, $state.lastAgHeightDip - 40.0)
    $state.rightMargin = [Math]::Max(8.0, [Math]::Min($maxRightMargin, $state.dragStartRightMargin - $deltaX))
    $state.topOffset = [Math]::Max(0.0, [Math]::Min($maxTopOffset, $state.dragStartTopOffset + $deltaY))
})

$capsuleWin.Add_MouseRightButtonUp({
    if ($state.dragging) {
        $state.dragging = $false
        $capsuleWin.ReleaseMouseCapture()
        if ($state.dragMoved) {
            $state.posMode = 'manual'
            Sync-OverlayPosition -Action 'set'
        }
    }
})

$menuWin.Add_Deactivated({
    if ($menuWin.FindName('MenuConvCombo').IsDropDownOpen) { return }
    if (([DateTime]::UtcNow - $state.lastHoverClick).TotalMilliseconds -gt 250) {
        $menuWin.Hide()
    }
})

$menuWin.FindName('MenuConvCombo').Add_SelectionChanged({
    if ($state.updatingCombo) { return }
    $sel = $menuWin.FindName('MenuConvCombo').SelectedValue
    $state.manualCascadeId = if ($null -eq $sel) { '' } else { [string]$sel }
    Request-Snapshot -ForceQuota $true
})

function Get-ValidElementRect {
    param($El)
    if ($null -eq $El) { return $null }
    try {
        $cur = $El.Current
        if (-not $cur.IsEnabled -or $cur.IsOffscreen) { return $null }
        $rect = $cur.BoundingRectangle
        if ($rect.IsEmpty -or $rect.Width -le 1 -or $rect.Height -le 1) { return $null }
        return $rect
    } catch {
        return $null
    }
}

function Get-AgWindowBounds {
    param([IntPtr]$Hwnd)
    $rect = New-Object CmWin32+RECT
    if ([CmWin32]::GetRect($Hwnd, [ref]$rect)) {
        $w = $rect.Right - $rect.Left
        $h = $rect.Bottom - $rect.Top
        if ($w -gt 0 -and $h -gt 0) {
            return @{
                Left = [double]$rect.Left
                Top = [double]$rect.Top
                Width = [double]$w
                Height = [double]$h
                Right = [double]$rect.Right
                Bottom = [double]$rect.Bottom
            }
        }
    }
    try {
        $agEl = [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd)
        if ($agEl) {
            $r = $agEl.Current.BoundingRectangle
            if (-not $r.IsEmpty -and $r.Width -gt 0 -and $r.Height -gt 0) {
                return @{
                    Left = [double]$r.Left
                    Top = [double]$r.Top
                    Width = [double]$r.Width
                    Height = [double]$r.Height
                    Right = [double]$r.Left + [double]$r.Width
                    Bottom = [double]$r.Top + [double]$r.Height
                }
            }
        }
    } catch { }
    return @{ Left = 0.0; Top = 0.0; Width = 1200.0; Height = 800.0; Right = 1200.0; Bottom = 800.0 }
}

function Get-UiaInteractiveControls {
    param(
        [IntPtr]$Hwnd,
        [bool]$IncludeSamePidPopups = $false
    )
    $results = New-Object System.Collections.ArrayList
    if ($Hwnd -eq [IntPtr]::Zero) { return @() }
    try {
        $rootEl = [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd)
        if ($rootEl) {
            $found = $rootEl.FindAll([System.Windows.Automation.TreeScope]::Descendants, $UiaInteractiveCondition)
            foreach ($item in $found) {
                [void]$results.Add([PSCustomObject]@{ Element = $item; IsPopup = $false })
            }
        }
    } catch { }

    if ($IncludeSamePidPopups) {
        try {
            $targetPid = [CmWin32]::GetProcessIdForHwnd($Hwnd)
            $selfPid = [System.Diagnostics.Process]::GetCurrentProcess().Id
            if ($targetPid -gt 0 -and $targetPid -ne $selfPid) {
                $pidCond = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $targetPid)
                $topWins = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $pidCond)
                $hwndLong = $Hwnd.ToInt64()
                foreach ($win in $topWins) {
                    try {
                        if ([int64]$win.Current.NativeWindowHandle -eq $hwndLong) { continue }
                        $popFound = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, $UiaInteractiveCondition)
                        foreach ($item in $popFound) {
                            [void]$results.Add([PSCustomObject]@{ Element = $item; IsPopup = $true })
                        }
                    } catch { }
                }
            }
        } catch { }
    }
    return $results.ToArray()
}

function Find-ContextMeterTarget {
    param(
        [IntPtr]$Hwnd,
        [bool]$IncludeSamePidPopups = $false,
        [bool]$RequireTabOrRightPane = $false
    )
    $bounds = Get-AgWindowBounds -Hwnd $Hwnd
    $items = Get-UiaInteractiveControls -Hwnd $Hwnd -IncludeSamePidPopups $IncludeSamePidPopups
    $fallbackMatches = New-Object System.Collections.ArrayList

    foreach ($entry in $items) {
        $el = $entry.Element
        try {
            $cur = $el.Current
            $name = [string]$cur.Name
            if (-not $name -or ($name -inotmatch '^Context & Token Meter(\b|$|\s)')) { continue }
            $rect = Get-ValidElementRect -El $el
            if ($null -eq $rect) { continue }
            $ct = $cur.ControlType

            if ($ct -eq [System.Windows.Automation.ControlType]::TabItem) {
                return $el
            }
            if ($IncludeSamePidPopups) {
                if ($ct -eq [System.Windows.Automation.ControlType]::MenuItem -or $ct -eq [System.Windows.Automation.ControlType]::Button -or $ct -eq [System.Windows.Automation.ControlType]::ListItem) {
                    $inRightOrPopup = $entry.IsPopup -or ($rect.Left -ge ($bounds.Left + $bounds.Width * 0.35))
                    $rank = if ($inRightOrPopup) { 0 } else { 1 }
                    [void]$fallbackMatches.Add([PSCustomObject]@{ Rank = $rank; Element = $el })
                }
            } elseif ($RequireTabOrRightPane) {
                if (($ct -eq [System.Windows.Automation.ControlType]::Button -or $ct -eq [System.Windows.Automation.ControlType]::ListItem) -and
                    $rect.Left -ge ($bounds.Left + $bounds.Width * 0.45) -and
                    $rect.Top -le ($bounds.Top + 140.0)) {
                    [void]$fallbackMatches.Add([PSCustomObject]@{ Rank = 0; Element = $el })
                }
            }
        } catch { }
    }

    if ($fallbackMatches.Count -gt 0) {
        return ($fallbackMatches | Sort-Object -Property Rank | Select-Object -First 1).Element
    }
    return $null
}

function Find-PluginsTrigger {
    param([IntPtr]$Hwnd)
    $bounds = Get-AgWindowBounds -Hwnd $Hwnd
    $items = Get-UiaInteractiveControls -Hwnd $Hwnd -IncludeSamePidPopups $false
    $candidates = New-Object System.Collections.ArrayList
    foreach ($entry in $items) {
        $el = $entry.Element
        try {
            $cur = $el.Current
            $name = [string]$cur.Name
            if (-not $name) { continue }
            $rect = Get-ValidElementRect -El $el
            if ($null -eq $rect) { continue }
            if ($rect.Left -lt ($bounds.Left + $bounds.Width * 0.40)) { continue }
            $rank = -1
            if ($name -ieq 'Plugins') {
                $rank = 0
            } elseif ($name -imatch '^Plugins(\b|$|\s)') {
                $rank = 1
            } elseif ($name.Length -le 32 -and $name -imatch 'Plugins') {
                $rank = 2
            }
            if ($rank -ge 0) {
                [void]$candidates.Add([PSCustomObject]@{ Rank = $rank; Element = $el })
            }
        } catch { }
    }
    if ($candidates.Count -gt 0) {
        return ($candidates | Sort-Object -Property Rank | Select-Object -First 1).Element
    }
    return $null
}

function Find-OverviewToggleButton {
    param([IntPtr]$Hwnd)
    $bounds = Get-AgWindowBounds -Hwnd $Hwnd
    $items = Get-UiaInteractiveControls -Hwnd $Hwnd -IncludeSamePidPopups $false
    foreach ($entry in $items) {
        $el = $entry.Element
        try {
            $cur = $el.Current
            if ($cur.ControlType -ne [System.Windows.Automation.ControlType]::Button) { continue }
            $name = [string]$cur.Name
            if (-not $name -or ($name -inotmatch $uiaI18n.overviewTogglePattern)) { continue }
            $rect = Get-ValidElementRect -El $el
            if ($null -eq $rect) { continue }
            if ($rect.Left -lt ($bounds.Left + $bounds.Width * 0.40)) { continue }
            return $el
        } catch { }
    }
    return $null
}

function Invoke-UiaElement {
    param(
        $El,
        [bool]$HoverOnly = $false
    )
    $rect = Get-ValidElementRect -El $El
    if ($null -eq $rect) { return $false }
    $x = [int][Math]::Round($rect.Left + $rect.Width / 2.0)
    $y = [int][Math]::Round($rect.Top + $rect.Height / 2.0)
    if ($HoverOnly) {
        [CmWin32]::MoveAndClick($x, $y, $false)
        return $true
    }
    try {
        $isTab = $El.Current.ControlType -eq [System.Windows.Automation.ControlType]::TabItem
        $pat = $null
        if ($isTab) {
            if ($El.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pat)) {
                $pat.Select()
                return $true
            }
            if ($El.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pat)) {
                $pat.Invoke()
                return $true
            }
        } else {
            if ($El.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pat)) {
                $pat.Invoke()
                return $true
            }
            if ($El.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pat)) {
                $pat.Select()
                return $true
            }
        }
    } catch { }
    [CmWin32]::MoveAndClick($x, $y, $true)
    return $true
}

function Write-UiaDiag {
    param([IntPtr]$Hwnd)
    $dataDir = [string]$env:ANTIGRAVITY_EXECUTABLE_DATA_DIR
    if (-not $dataDir -or -not (Test-Path -LiteralPath $dataDir)) { return }
    try {
        $bounds = Get-AgWindowBounds -Hwnd $Hwnd
        $items = Get-UiaInteractiveControls -Hwnd $Hwnd -IncludeSamePidPopups $true
        $lines = New-Object System.Collections.ArrayList
        foreach ($entry in $items) {
            if ($lines.Count -ge 80) { break }
            $el = $entry.Element
            try {
                $cur = $el.Current
                $name = ([string]$cur.Name).Trim()
                if (-not $name -or $name.Length -gt 48) { continue }
                $rect = Get-ValidElementRect -El $el
                if ($null -eq $rect) { continue }
                if (-not $entry.IsPopup -and $rect.Left -lt ($bounds.Left + $bounds.Width * 0.40) -and $rect.Top -gt ($bounds.Top + 120.0)) {
                    continue
                }
                $ctName = ($cur.ControlType.ProgrammaticName -replace '^ControlType\.', '')
                $cleanName = $name -replace "[\r\n]+", ' '
                [void]$lines.Add(("{0} | {1} | {2},{3}" -f $ctName, $cleanName, [int]$rect.Left, [int]$rect.Top))
            } catch { }
        }
        $outPath = Join-Path $dataDir 'overlay_uia_diag.txt'
        [System.IO.File]::WriteAllLines($outPath, [string[]]$lines.ToArray([string]), [System.Text.Encoding]::UTF8)
    } catch { }
}

function Find-SidePanelToggleButton {
    param([IntPtr]$Hwnd)
    $bounds = Get-AgWindowBounds -Hwnd $Hwnd
    $items = Get-UiaInteractiveControls -Hwnd $Hwnd -IncludeSamePidPopups $false
    foreach ($entry in $items) {
        $el = $entry.Element
        try {
            $cur = $el.Current
            if ($cur.ControlType -ne [System.Windows.Automation.ControlType]::Button) { continue }
            $name = [string]$cur.Name
            if (-not $name -or ($name -inotmatch $uiaI18n.sidePanelTogglePattern)) { continue }
            $rect = Get-ValidElementRect -El $el
            if ($null -eq $rect) { continue }
            if ($rect.Left -lt ($bounds.Left + $bounds.Width * 0.40)) { continue }
            return $el
        } catch { }
    }
    return $null
}

function Find-NewTabButton {
    param([IntPtr]$Hwnd)
    $bounds = Get-AgWindowBounds -Hwnd $Hwnd
    $items = Get-UiaInteractiveControls -Hwnd $Hwnd -IncludeSamePidPopups $false
    $candidates = New-Object System.Collections.ArrayList
    foreach ($entry in $items) {
        $el = $entry.Element
        try {
            $cur = $el.Current
            if ($cur.ControlType -ne [System.Windows.Automation.ControlType]::Button) { continue }
            $name = ([string]$cur.Name).Trim()
            if (-not $name -or ($name -inotmatch $uiaI18n.newTabPattern)) { continue }
            $rect = Get-ValidElementRect -El $el
            if ($null -eq $rect) { continue }
            if ($rect.Left -lt ($bounds.Left + $bounds.Width * 0.35)) { continue }
            [void]$candidates.Add([PSCustomObject]@{ Left = $rect.Left; Element = $el })
        } catch { }
    }
    if ($candidates.Count -gt 0) {
        return ($candidates | Sort-Object -Property Left -Descending | Select-Object -First 1).Element
    }
    return $null
}

function Get-UiaInputTextElements {
    param([IntPtr]$Hwnd)
    $list = New-Object System.Collections.ArrayList
    if ($Hwnd -eq [IntPtr]::Zero) { return @() }
    try {
        $rootEl = [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd)
        if (-not $rootEl) { return @() }
        $cond = [System.Windows.Automation.OrCondition]::new([System.Windows.Automation.Condition[]]@(
            [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit),
            [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::ComboBox)
        ))
        $found = $rootEl.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
        foreach ($el in $found) {
            [void]$list.Add($el)
        }
    } catch { }
    return $list.ToArray()
}

function Find-SidebarSearchBox {
    param([IntPtr]$Hwnd)
    $bounds = Get-AgWindowBounds -Hwnd $Hwnd
    $scaleX = Get-WindowScaleFromDpi -Hwnd $Hwnd
    $inputs = Get-UiaInputTextElements -Hwnd $Hwnd
    foreach ($el in $inputs) {
        try {
            $cur = $el.Current
            $rect = Get-ValidElementRect -El $el
            if ($null -eq $rect) { continue }
            if ($rect.Left -lt ($bounds.Left + [Math]::Min(260.0 / $scaleX, $bounds.Width * 0.30))) { continue }
            $name = ([string]$cur.Name).Trim()
            $help = ([string]$cur.HelpText).Trim()
            $combined = "$name $help"
            if ($combined -imatch $uiaI18n.remoteSearchBoxPattern) {
                return @{ Element = $el; Kind = 'remote' }
            }
            if ($combined -imatch $uiaI18n.localSearchBoxPattern) {
                return @{ Element = $el; Kind = 'local' }
            }
        } catch { }
    }
    return $null
}

function Set-UiaInputText {
    param(
        $El,
        [string]$Text
    )
    if ($null -eq $El) { return $false }
    try {
        $pat = $null
        if ($El.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pat)) {
            $El.SetFocus()
            $pat.SetValue($Text)
            return $true
        }
    } catch { }
    try {
        $El.SetFocus()
    } catch { }
    if (-not (Click-UiaCenter -El $El)) { return $false }
    Start-Sleep -Milliseconds 40
    [CmWin32]::SendSelectAllDelete()
    Start-Sleep -Milliseconds 30
    [CmWin32]::SendUnicodeText($Text)
    return $true
}

function Find-SearchContextMeterResult {
    param([IntPtr]$Hwnd)
    $bounds = Get-AgWindowBounds -Hwnd $Hwnd
    $scaleX = Get-WindowScaleFromDpi -Hwnd $Hwnd
    $minLeft = $bounds.Left + [Math]::Min(260.0 / $scaleX, $bounds.Width * 0.30)
    $items = Get-UiaInteractiveControls -Hwnd $Hwnd -IncludeSamePidPopups $true
    $foundItems = New-Object System.Collections.ArrayList
    foreach ($entry in $items) {
        $el = $entry.Element
        try {
            $cur = $el.Current
            $ct = $cur.ControlType
            if ($ct -eq [System.Windows.Automation.ControlType]::Edit -or $ct -eq [System.Windows.Automation.ControlType]::ComboBox) { continue }
            $name = ([string]$cur.Name).Trim()
            if (-not $name) { continue }
            if ($name -imatch $uiaI18n.excludeSearchResultPattern) { continue }
            if ($name -inotmatch '^Context & Token Meter(\s|$)') { continue }
            $rect = Get-ValidElementRect -El $el
            if ($null -eq $rect) { continue }
            if (-not $entry.IsPopup -and $rect.Left -lt $minLeft) { continue }
            $rank = if ($name -ieq 'Context & Token Meter') { 0 } else { 1 }
            [void]$foundItems.Add([PSCustomObject]@{ Rank = $rank; Top = $rect.Top; Element = $el })
        } catch { }
    }
    if ($foundItems.Count -gt 0) {
        return ($foundItems | Sort-Object -Property Rank, Top | Select-Object -First 1).Element
    }
    return $null
}

function Find-EdgeExecutable {
    $cmd = Get-Command 'msedge.exe' -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -and (Test-Path -LiteralPath $cmd.Source)) {
        return $cmd.Source
    }
    $candidates = @(
        (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
        (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\Application\msedge.exe')
    )
    foreach ($p in $candidates) {
        if ($p -and (Test-Path -LiteralPath $p)) { return $p }
    }
    return $null
}

function Open-StandalonePanelWindow {
    param([IntPtr]$TargetHwnd)
    $existing = $state.standaloneProc
    if ($existing -ne $null) {
        try {
            if (-not $existing.HasExited -and $existing.MainWindowHandle -ne [IntPtr]::Zero) {
                [void][CmWin32]::SetForegroundWindow($existing.MainWindowHandle)
                return $true
            }
        } catch { }
        $state.standaloneProc = $null
    }

    $edgePath = Find-EdgeExecutable
    if (-not $edgePath) { return $false }

    $ticketUrl = $null
    try {
        $req = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, "$sidecarUrl/api/standalone-ticket")
        if ($sidecarToken) {
            [void]$req.Headers.TryAddWithoutValidation('x-sidecar-token', $sidecarToken)
        }
        $req.Content = New-Object System.Net.Http.StringContent('{}', [System.Text.Encoding]::UTF8, 'application/json')
        $resp = $httpClient.SendAsync($req).GetAwaiter().GetResult()
        if ($resp.IsSuccessStatusCode) {
            $parsed = ($resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()) | ConvertFrom-Json
            if ($parsed -and $parsed.url) {
                $ticketUrl = [string]$parsed.url
            }
        }
    } catch { }
    if (-not $ticketUrl) { return $false }

    $scaleX = Get-WindowScaleFromDpi -Hwnd $TargetHwnd
    $agBounds = Get-AgWindowBounds -Hwnd $TargetHwnd
    $wa = Get-WorkAreaForWindow -Hwnd $TargetHwnd -ScaleX $scaleX
    $dock = Compute-StandaloneDockRect -AgBoundsPx $agBounds -WorkAreaPx $wa -ScaleX $scaleX -PreferredWidthDip 420.0

    $profileDir = Join-Path $env:LOCALAPPDATA 'AntigravityContextMeter\edge-profile'
    try {
        if (-not (Test-Path -LiteralPath $profileDir)) {
            [void](New-Item -ItemType Directory -Path $profileDir -Force)
        }
    } catch { }

    $argList = @(
        "--app=$ticketUrl",
        "--window-position=$($dock.LeftDip),$($dock.TopDip)",
        "--window-size=$($dock.WidthDip),$($dock.HeightDip)",
        "--user-data-dir=`"$profileDir`"",
        '--no-first-run',
        '--no-default-browser-check'
    )
    try {
        $proc = Start-Process -FilePath $edgePath -ArgumentList $argList -PassThru
        $state.standaloneProc = $proc
        $state.dockPendingHwnd = $TargetHwnd
        $state.dockPendingRect = $dock
        $dockTimer = New-Object System.Windows.Threading.DispatcherTimer
        $dockTimer.Interval = [TimeSpan]::FromMilliseconds(450)
        $dockTimer.Add_Tick({
            param($ds, $de)
            $ds.Stop()
            $p = $state.standaloneProc
            $d = $state.dockPendingRect
            if ($p -ne $null -and $d -ne $null) {
                try {
                    $p.Refresh()
                    if (-not $p.HasExited -and $p.MainWindowHandle -ne [IntPtr]::Zero) {
                        [void][CmWin32]::SetWindowPos($p.MainWindowHandle, [IntPtr]::Zero, [int]$d.LeftPx, [int]$d.TopPx, [int]$d.WidthPx, [int]$d.HeightPx, 0x0044)
                    }
                } catch { }
            }
        })
        $dockTimer.Start()
        return $true
    } catch {
        return $false
    }
}

function Close-SidePanelIfOpenedByScript {
    param($Seq)
    if ($Seq -and $Seq.openedSidePanel) {
        $spBtn = Find-SidePanelToggleButton -Hwnd $Seq.hwnd
        if ($spBtn) {
            [void](Invoke-UiaElement -El $spBtn -HoverOnly $false)
        } else {
            [CmWin32]::SendCtrlShiftB()
        }
        $Seq.openedSidePanel = $false
    }
}

function Start-OpenContextMeterSequence {
    param([IntPtr]$TargetHwnd)
    if ($TargetHwnd -eq [IntPtr]::Zero -or -not [CmWin32]::IsWindow($TargetHwnd)) { return }
    if ($state.openTimer -ne $null) {
        $state.openTimer.Stop()
        $state.openTimer = $null
    }
    [void][CmWin32]::SetForegroundWindow($TargetHwnd)
    $state.openSeq = @{
        step = 'scan1'
        hwnd = $TargetHwnd
        openedSidePanel = $false
        retries = 0
        searchEl = $null
    }
    $seqTimer = New-Object System.Windows.Threading.DispatcherTimer
    $seqTimer.Interval = [TimeSpan]::FromMilliseconds(80)
    $seqTimer.Add_Tick({
        param($s, $e)
        $s.Stop()
        $seq = $state.openSeq
        if ($state.shuttingDown -or -not $seq -or -not [CmWin32]::IsWindow($seq.hwnd)) {
            $state.openTimer = $null
            return
        }

        if ($seq.step -eq 'scan1') {
            $t = Find-ContextMeterTarget -Hwnd $seq.hwnd -IncludeSamePidPopups $false -RequireTabOrRightPane $true
            if ($t) {
                [void](Invoke-UiaElement -El $t -HoverOnly $false)
                $state.openTimer = $null
                return
            }
            $sb = Find-SidebarSearchBox -Hwnd $seq.hwnd
            if ($sb) {
                $seq.step = 'inspectSearch'
            } else {
                $nt = Find-NewTabButton -Hwnd $seq.hwnd
                if ($nt) {
                    [void](Invoke-UiaElement -El $nt -HoverOnly $false)
                    $seq.retries = 0
                    $seq.step = 'inspectSearch'
                    $s.Interval = [TimeSpan]::FromMilliseconds(180)
                    $s.Start()
                    return
                }
                $sp = Find-SidePanelToggleButton -Hwnd $seq.hwnd
                if ($sp) {
                    [void](Invoke-UiaElement -El $sp -HoverOnly $false)
                } else {
                    [CmWin32]::SendCtrlShiftB()
                }
                $seq.openedSidePanel = $true
                $seq.retries = 0
                $seq.step = 'afterSidePanelOpen'
                $s.Interval = [TimeSpan]::FromMilliseconds(260)
                $s.Start()
                return
            }
        }

        if ($seq.step -eq 'afterSidePanelOpen') {
            $t = Find-ContextMeterTarget -Hwnd $seq.hwnd -IncludeSamePidPopups $false -RequireTabOrRightPane $true
            if ($t) {
                [void](Invoke-UiaElement -El $t -HoverOnly $false)
                $state.openTimer = $null
                return
            }
            $sb = Find-SidebarSearchBox -Hwnd $seq.hwnd
            if ($sb) {
                $seq.step = 'inspectSearch'
            } else {
                $nt = Find-NewTabButton -Hwnd $seq.hwnd
                if ($nt) {
                    [void](Invoke-UiaElement -El $nt -HoverOnly $false)
                    $seq.retries = 0
                    $seq.step = 'inspectSearch'
                    $s.Interval = [TimeSpan]::FromMilliseconds(180)
                    $s.Start()
                    return
                }
                if ($seq.retries -lt 2) {
                    $seq.retries += 1
                    $s.Interval = [TimeSpan]::FromMilliseconds(200)
                    $s.Start()
                    return
                }
                Write-UiaDiag -Hwnd $seq.hwnd
                Close-SidePanelIfOpenedByScript -Seq $seq
                [void](Open-StandalonePanelWindow -TargetHwnd $seq.hwnd)
                $state.openTimer = $null
                return
            }
        }

        if ($seq.step -eq 'inspectSearch') {
            $sb = Find-SidebarSearchBox -Hwnd $seq.hwnd
            if (-not $sb) {
                if ($seq.retries -lt 2) {
                    $seq.retries += 1
                    $s.Interval = [TimeSpan]::FromMilliseconds(180)
                    $s.Start()
                    return
                }
                Write-UiaDiag -Hwnd $seq.hwnd
                Close-SidePanelIfOpenedByScript -Seq $seq
                [void](Open-StandalonePanelWindow -TargetHwnd $seq.hwnd)
                $state.openTimer = $null
                return
            }
            if ($sb.Kind -eq 'remote') {
                Close-SidePanelIfOpenedByScript -Seq $seq
                [void](Open-StandalonePanelWindow -TargetHwnd $seq.hwnd)
                $state.openTimer = $null
                return
            }
            $seq.searchEl = $sb.Element
            [void](Set-UiaInputText -El $sb.Element -Text 'Context & Token Meter')
            $seq.retries = 0
            $seq.step = 'pickSearchResult'
            $s.Interval = [TimeSpan]::FromMilliseconds(260)
            $s.Start()
            return
        }

        if ($seq.step -eq 'pickSearchResult') {
            $res = Find-SearchContextMeterResult -Hwnd $seq.hwnd
            if ($res) {
                $invoked = $false
                try {
                    $pat = $null
                    if ($res.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pat)) {
                        $pat.Invoke()
                        $invoked = $true
                    }
                } catch { }
                if (-not $invoked) {
                    [void](Click-UiaCenter -El $res)
                }
                $state.openTimer = $null
                return
            }
            if ($seq.retries -lt 2) {
                $seq.retries += 1
                $s.Interval = [TimeSpan]::FromMilliseconds(200)
                $s.Start()
                return
            }
            Write-UiaDiag -Hwnd $seq.hwnd
            Close-SidePanelIfOpenedByScript -Seq $seq
            [void](Open-StandalonePanelWindow -TargetHwnd $seq.hwnd)
            $state.openTimer = $null
        }
    })
    $state.openTimer = $seqTimer
    $seqTimer.Start()
}

$menuWin.FindName('BtnMoreInfo').Add_Click({
    $menuWin.Hide()
    Start-OpenContextMeterSequence -TargetHwnd $state.lastAgHwnd
})

$menuWin.FindName('BtnRefresh').Add_Click({
    Request-Snapshot -ForceQuota $true
})

$menuWin.FindName('BtnAlignMode').Add_Click({
    $menuWin.Hide()
    $state.posMode = 'auto'
    Sync-OverlayPosition -Action 'reset'
    $state.forceAnchorScan = $true
})

$menuWin.FindName('BtnHide').Add_Click({
    $state.shuttingDown = $true
    $menuWin.Close()
    $capsuleWin.Close()
})

function Find-AnyUiaByNames {
    param(
        [IntPtr]$Hwnd,
        [string[]]$Names,
        [switch]$PartialMatch
    )
    if ($Hwnd -eq [IntPtr]::Zero) { return $null }
    try {
        $rootEl = [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd)
        if (-not $rootEl) { return $null }
        if (-not $PartialMatch) {
            $conds = @($Names | ForEach-Object {
                [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $_)
            })
            $cond = if ($conds.Count -eq 1) { $conds[0] } else { [System.Windows.Automation.OrCondition]::new([System.Windows.Automation.Condition[]]$conds) }
            $found = $rootEl.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
            foreach ($el in $found) {
                if ($null -ne (Get-ValidElementRect -El $el)) { return $el }
            }
        } else {
            $all = $rootEl.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
            foreach ($el in $all) {
                try {
                    $n = [string]$el.Current.Name
                    if (-not $n -or $n.Length -gt 64) { continue }
                    foreach ($pat in $Names) {
                        if ($n -imatch $pat -and $null -ne (Get-ValidElementRect -El $el)) { return $el }
                    }
                } catch { }
            }
        }
    } catch { }
    return $null
}

function Click-UiaCenter {
    param($El)
    if (-not $El) { return $false }
    $rect = Get-ValidElementRect -El $El
    if ($null -eq $rect) { return $false }
    $x = [int][Math]::Round($rect.Left + $rect.Width / 2.0)
    $y = [int][Math]::Round($rect.Top + $rect.Height / 2.0)
    [CmWin32]::MoveAndClick($x, $y, $true)
    return $true
}

function Invoke-UiaElementStable {
    param(
        $El,
        [IntPtr]$Hwnd
    )
    if (-not $El) { return $false }
    try {
        $pat = $null
        if ($El.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pat)) {
            $pat.Select()
            return $true
        }
        if ($El.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pat)) {
            $pat.Invoke()
            return $true
        }
        if ($El.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pat)) {
            $pat.Toggle()
            return $true
        }
    } catch { }
    $scaleX = Get-WindowScaleFromDpi -Hwnd $Hwnd
    $maxDeltaPx = 3.0 / $scaleX
    $r1 = Get-ValidElementRect -El $El
    if ($null -eq $r1) { return $false }
    Start-Sleep -Milliseconds 120
    $r2 = Get-ValidElementRect -El $El
    if ($null -eq $r2) { return $false }
    $dx = [Math]::Abs($r2.Left - $r1.Left)
    $dy = [Math]::Abs($r2.Top - $r1.Top)
    if ($dx -gt $maxDeltaPx -or $dy -gt $maxDeltaPx) {
        return $false
    }
    $x = [int][Math]::Round($r2.Left + $r2.Width / 2.0)
    $y = [int][Math]::Round($r2.Top + $r2.Height / 2.0)
    [CmWin32]::MoveAndClick($x, $y, $true)
    return $true
}

function Test-UiaElementSelected {
    param($El)
    if (-not $El) { return $false }
    try {
        $pat = $null
        if ($El.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pat)) {
            return [bool]$pat.Current.IsSelected
        }
        if ($El.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pat)) {
            return ($pat.Current.ToggleState -eq [System.Windows.Automation.ToggleState]::On)
        }
    } catch { }
    return $false
}

function Find-LeftNavPluginsItem {
    param([IntPtr]$Hwnd)
    $bounds = Get-AgWindowBounds -Hwnd $Hwnd
    $scaleX = Get-WindowScaleFromDpi -Hwnd $Hwnd
    $maxLeft = $bounds.Left + [Math]::Min(320.0 / $scaleX, $bounds.Width * 0.45)
    $minTop = $bounds.Top + (32.0 / $scaleX)
    $maxTop = $bounds.Top + (420.0 / $scaleX)
    $items = Get-UiaInteractiveControls -Hwnd $Hwnd -IncludeSamePidPopups $false
    $exactNames = @($uiaI18n.pluginsExactNames)
    $candidates = New-Object System.Collections.ArrayList
    foreach ($entry in $items) {
        $el = $entry.Element
        try {
            $cur = $el.Current
            $name = ([string]$cur.Name).Trim()
            if (-not $name -or $name -inotmatch $uiaI18n.pluginsNavPattern) { continue }
            $rect = Get-ValidElementRect -El $el
            if ($null -eq $rect) { continue }
            if ($rect.Left -ge $maxLeft -or $rect.Top -lt $minTop -or $rect.Top -gt $maxTop) { continue }
            $rank = if ($exactNames -icontains $name) { 0 } else { 1 }
            [void]$candidates.Add([PSCustomObject]@{ Rank = $rank; Top = $rect.Top; Left = $rect.Left; Element = $el })
        } catch { }
    }
    if ($candidates.Count -gt 0) {
        return ($candidates | Sort-Object -Property Rank, Top, Left | Select-Object -First 1).Element
    }
    return $null
}

function Find-PluginsPageSearchBox {
    param([IntPtr]$Hwnd)
    $inputs = Get-UiaInputTextElements -Hwnd $Hwnd
    foreach ($el in $inputs) {
        try {
            $cur = $el.Current
            $rect = Get-ValidElementRect -El $el
            if ($null -eq $rect) { continue }
            $combined = "$($cur.Name) $($cur.HelpText)"
            if ($combined -imatch $uiaI18n.pluginsSearchPattern) {
                return $el
            }
        } catch { }
    }
    return $null
}

function Find-InstalledTabElement {
    param([IntPtr]$Hwnd)
    if ($Hwnd -eq [IntPtr]::Zero) { return $null }
    try {
        $rootEl = [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd)
        if (-not $rootEl) { return $null }
        $bounds = Get-AgWindowBounds -Hwnd $Hwnd
        $scaleX = Get-WindowScaleFromDpi -Hwnd $Hwnd
        $minLeft = $bounds.Left + [Math]::Min(200.0 / $scaleX, $bounds.Width * 0.25)
        $maxTop = $bounds.Top + (260.0 / $scaleX)
        $cond = [System.Windows.Automation.OrCondition]::new([System.Windows.Automation.Condition[]]@(
            [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button),
            [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem),
            [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Hyperlink),
            [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::RadioButton),
            [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::ListItem)
        ))
        $installedNames = @($uiaI18n.installedNames)
        $found = $rootEl.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
        foreach ($el in $found) {
            try {
                $name = ([string]$el.Current.Name).Trim()
                if (-not $name -or ($installedNames -inotcontains $name)) { continue }
                $rect = Get-ValidElementRect -El $el
                if ($null -eq $rect) { continue }
                if ($rect.Left -lt $minLeft -or $rect.Top -gt $maxTop) { continue }
                return $el
            } catch { }
        }
    } catch { }
    return $null
}

function Open-PluginSettingsPage {
    param([IntPtr]$TargetHwnd)
    if ($TargetHwnd -eq [IntPtr]::Zero -or -not [CmWin32]::IsWindow($TargetHwnd)) { return }
    [void][CmWin32]::SetForegroundWindow($TargetHwnd)
    if ($state.openTimer -ne $null) {
        $state.openTimer.Stop()
        $state.openTimer = $null
    }
    $state.openSeq = @{ step = 'findPlugins'; hwnd = $TargetHwnd; retries = 0; filtered = $false }
    $seqTimer = New-Object System.Windows.Threading.DispatcherTimer
    $seqTimer.Interval = [TimeSpan]::FromMilliseconds(120)
    $seqTimer.Add_Tick({
        param($s, $e)
        $s.Stop()
        $seq = $state.openSeq
        if ($state.shuttingDown -or -not $seq -or -not [CmWin32]::IsWindow($seq.hwnd)) {
            $state.openTimer = $null
            return
        }
        if ($seq.step -eq 'findPlugins') {
            $el = Find-LeftNavPluginsItem -Hwnd $seq.hwnd
            if ($el -and (Invoke-UiaElementStable -El $el -Hwnd $seq.hwnd)) {
                $seq.step = 'clickInstalled'
                $seq.retries = 0
                $s.Interval = [TimeSpan]::FromMilliseconds(260)
                $s.Start()
                return
            }
            if ($seq.retries -lt 3) {
                $seq.retries += 1
                $s.Interval = [TimeSpan]::FromMilliseconds(200)
                $s.Start()
                return
            }
            Write-UiaDiag -Hwnd $seq.hwnd
            $state.openTimer = $null
            return
        }
        if ($seq.step -eq 'clickInstalled') {
            $inst = Find-InstalledTabElement -Hwnd $seq.hwnd
            if ($inst) {
                if (Test-UiaElementSelected -El $inst) {
                    $seq.step = 'findPluginCard'
                    $seq.retries = 0
                } elseif (Invoke-UiaElementStable -El $inst -Hwnd $seq.hwnd) {
                    $seq.step = 'verifyInstalled'
                    $seq.retries = 0
                    $s.Interval = [TimeSpan]::FromMilliseconds(240)
                    $s.Start()
                    return
                }
            }
            if ($seq.step -eq 'clickInstalled') {
                if ($seq.retries -lt 4) {
                    $seq.retries += 1
                    $s.Interval = [TimeSpan]::FromMilliseconds(220)
                    $s.Start()
                    return
                }
                $seq.step = 'findPluginCard'
                $seq.retries = 0
            }
        }
        if ($seq.step -eq 'verifyInstalled') {
            $inst = Find-InstalledTabElement -Hwnd $seq.hwnd
            if ($inst -and (Test-UiaElementSelected -El $inst)) {
                $seq.step = 'findPluginCard'
                $seq.retries = 0
            } elseif ($inst -and $seq.retries -lt 3) {
                $seq.retries += 1
                [void](Invoke-UiaElementStable -El $inst -Hwnd $seq.hwnd)
                $s.Interval = [TimeSpan]::FromMilliseconds(240)
                $s.Start()
                return
            } else {
                $seq.step = 'findPluginCard'
                $seq.retries = 0
            }
        }
        if ($seq.step -eq 'findPluginCard') {
            $bounds = Get-AgWindowBounds -Hwnd $seq.hwnd
            $scaleX = Get-WindowScaleFromDpi -Hwnd $seq.hwnd
            $minLeft = $bounds.Left + [Math]::Min(200.0 / $scaleX, $bounds.Width * 0.25)
            $minTop = $bounds.Top + (60.0 / $scaleX)
            $card = $null
            $items = Get-UiaInteractiveControls -Hwnd $seq.hwnd -IncludeSamePidPopups $false
            foreach ($entry in $items) {
                try {
                    $el = $entry.Element
                    $name = ([string]$el.Current.Name).Trim()
                    if (-not $name -or $name.Length -gt 64) { continue }
                    if ($name -inotmatch 'Context & Token Meter|context-meter') { continue }
                    $rect = Get-ValidElementRect -El $el
                    if ($null -eq $rect) { continue }
                    if ($rect.Left -lt $minLeft -or $rect.Top -lt $minTop) { continue }
                    $card = $el
                    break
                } catch { }
            }
            if ($card -and (Invoke-UiaElementStable -El $card -Hwnd $seq.hwnd)) {
                $state.openTimer = $null
                return
            }
            if (-not $seq.filtered) {
                $searchBox = Find-PluginsPageSearchBox -Hwnd $seq.hwnd
                if ($searchBox) {
                    $seq.filtered = $true
                    [void](Set-UiaInputText -El $searchBox -Text 'Context & Token Meter')
                    $s.Interval = [TimeSpan]::FromMilliseconds(280)
                    $s.Start()
                    return
                }
            }
            if ($seq.retries -lt 3) {
                $seq.retries += 1
                $s.Interval = [TimeSpan]::FromMilliseconds(250)
                $s.Start()
                return
            }
            $state.openTimer = $null
        }
    })
    $state.openTimer = $seqTimer
    $seqTimer.Start()
}

$menuWin.FindName('BtnPluginPage').Add_Click({
    $menuWin.Hide()
    Open-PluginSettingsPage -TargetHwnd $state.lastAgHwnd
})

function Get-TopBarAnchorRightMargin {
    param(
        [IntPtr]$Hwnd,
        [double]$ScaleX,
        [double]$CapWidthDip
    )
    if ($Hwnd -eq [IntPtr]::Zero) { return $null }
    try {
        $rootEl = [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd)
        if (-not $rootEl) { return $null }
        $bounds = Get-AgWindowBounds -Hwnd $Hwnd
        if (-not $bounds -or $bounds.Width -le 0 -or $bounds.Height -le 0) { return $null }
        $topStripLimitPx = $bounds.Top + (74.0 / $ScaleX)
        $btnMaxTopPx = $bounds.Top + (56.0 / $ScaleX)
        $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
        $queue = New-Object System.Collections.Queue
        $queue.Enqueue([PSCustomObject]@{ El = $rootEl; Depth = 0 })
        $buttons = New-Object System.Collections.ArrayList
        $visited = 0

        while ($queue.Count -gt 0 -and $visited -lt 500) {
            $node = $queue.Dequeue()
            $visited += 1
            $el = $node.El
            try {
                $cur = $el.Current
                $rect = $cur.BoundingRectangle
                if ($node.Depth -gt 0) {
                    if ($rect.IsEmpty -or $cur.IsOffscreen) { continue }
                    # Prune any container starting below the title bar strip so chat DOM is never traversed
                    if ($rect.Top -gt $topStripLimitPx -or ($rect.Top + $rect.Height) -lt $bounds.Top) { continue }
                }
                if ($cur.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $cur.IsEnabled) {
                    $wDip = $rect.Width * $ScaleX
                    $hDip = $rect.Height * $ScaleX
                    if ($wDip -ge 14.0 -and $wDip -le 54.0 -and $hDip -ge 14.0 -and $hDip -le 44.0 -and $rect.Top -ge $bounds.Top -and $rect.Top -le $btnMaxTopPx) {
                        [void]$buttons.Add(@{
                            Name = ([string]$cur.Name).Trim()
                            Left = [double]$rect.Left
                            Right = [double]$rect.Left + [double]$rect.Width
                            Top = [double]$rect.Top
                            Bottom = [double]$rect.Top + [double]$rect.Height
                            Width = [double]$rect.Width
                            Height = [double]$rect.Height
                        })
                    }
                    continue
                }
                if ($node.Depth -lt 24) {
                    $child = $walker.GetFirstChild($el)
                    while ($null -ne $child) {
                        $queue.Enqueue([PSCustomObject]@{ El = $child; Depth = $node.Depth + 1 })
                        $child = $walker.GetNextSibling($child)
                    }
                }
            } catch { }
        }

        $anchorLeftPx = Resolve-TopBarAnchorLeftPx -Buttons $buttons.ToArray() -Bounds $bounds -ScaleX $ScaleX
        if ($null -eq $anchorLeftPx) { return $null }
        $newMarginDip = ($bounds.Right - $anchorLeftPx) * $ScaleX + $ANCHOR_GAP_DIP
        $maxSafeMargin = [Math]::Max(80.0, ($bounds.Width * $ScaleX) - $CapWidthDip - 200.0)
        if ($newMarginDip -lt 8.0 -or $newMarginDip -gt $maxSafeMargin) { return $null }
        return [Math]::Round($newMarginDip, 1)
    } catch {
        return $null
    }
}

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(180)
$timer.Add_Tick({
    if ($state.shuttingDown) { return }

    if ($parentPid -gt 0) {
        try {
            $null = [System.Diagnostics.Process]::GetProcessById($parentPid)
        } catch {
            $state.shuttingDown = $true
            $timer.Stop()
            $menuWin.Close()
            $capsuleWin.Close()
            return
        }
    }

    if ($state.pendingTask -ne $null -and $state.pendingTask.IsCompleted) {
        $t = $state.pendingTask
        $state.pendingTask = $null
        if ($t.Status -eq [System.Threading.Tasks.TaskStatus]::RanToCompletion -and $t.Result.IsSuccessStatusCode) {
            try {
                $body = $t.Result.Content.ReadAsStringAsync().GetAwaiter().GetResult()
                $snap = $body | ConvertFrom-Json
                Update-UiFromSnapshot -snap $snap
            } catch { }
        }
    }

    $fgHwnd = [IntPtr]::Zero
    $fgProc = ""
    $fgPid = [CmWin32]::GetForegroundInfo([ref]$fgHwnd, [ref]$fgProc)
    $selfPid = [System.Diagnostics.Process]::GetCurrentProcess().Id

    if ($fgProc -ieq 'Antigravity' -or $fgProc -ieq 'Antigravity IDE') {
        $state.lastAgHwnd = $fgHwnd
        $state.lastAgTitle = [CmWin32]::GetTitle($fgHwnd)
    }

    $isTargetActive = ($fgProc -ieq 'Antigravity' -or $fgProc -ieq 'Antigravity IDE' -or $fgPid -eq $selfPid)
    $trackHwnd = $state.lastAgHwnd

    if ($isTargetActive -and $trackHwnd -ne [IntPtr]::Zero -and [CmWin32]::IsWindow($trackHwnd) -and -not [CmWin32]::IsIconic($trackHwnd)) {
        if (-not $state.posLoaded) {
            $state.posLoaded = $true
            Sync-OverlayPosition -Action 'get'
        }
        $rect = New-Object CmWin32+RECT
        if ([CmWin32]::GetRect($trackHwnd, [ref]$rect)) {
            if (-not $capsuleWin.IsVisible) {
                $capsuleWin.Show()
            }
            $scaleX = Get-WindowScaleFromDpi -Hwnd $trackHwnd
            $scaleY = $scaleX
            $rightDip = $rect.Right * $scaleX
            $winWidthPx = $rect.Right - $rect.Left
            $state.lastAgRightDip = $rightDip
            $state.lastAgWidthDip = $winWidthPx * $scaleX
            $state.lastAgHeightDip = ($rect.Bottom - $rect.Top) * $scaleY
            $capW = if ($capsuleWin.ActualWidth -gt 20) { $capsuleWin.ActualWidth } else { 280.0 }

            if ($state.posMode -eq 'auto' -and -not $state.dragging) {
                $nowUtc = [DateTime]::UtcNow
                $winChanged = ($trackHwnd -ne $state.lastScanHwnd) -or ([Math]::Abs($winWidthPx - $state.lastAgWidthPx) -gt 4)
                $scanDue = $state.forceAnchorScan -or $winChanged -or (($nowUtc - $state.lastAnchorScanAt).TotalMilliseconds -ge 1000)
                if ($scanDue) {
                    $state.forceAnchorScan = $false
                    $state.lastScanHwnd = $trackHwnd
                    $state.lastAgWidthPx = $winWidthPx
                    $state.lastAnchorScanAt = $nowUtc
                    $detectedMargin = Get-TopBarAnchorRightMargin -Hwnd $trackHwnd -ScaleX $scaleX -CapWidthDip $capW
                    if ($null -ne $detectedMargin) {
                        $state.autoRightMargin = $detectedMargin
                    }
                }
                $state.rightMargin = $state.autoRightMargin
                $state.topOffset = $DEFAULT_TOP_OFFSET
            }

            $minLeftDip = if ($state.posMode -eq 'auto') { ($rect.Left * $scaleX) + 200.0 } else { ($rect.Left * $scaleX) + 8.0 }
            $capsuleWin.Left = [Math]::Max($minLeftDip, $rightDip - $capW - $state.rightMargin)
            $capsuleWin.Top = ($rect.Top * $scaleY) + $state.topOffset
            $tickTheme = Resolve-EffectiveOverlayTheme -AllowPixelSample ($fgProc -ieq 'Antigravity' -or $fgProc -ieq 'Antigravity IDE')
            if ($tickTheme -ne $state.appliedTheme) {
                Apply-OverlayTheme -Theme $tickTheme
                Update-AlignButtonText
            }
            if ($menuWin.IsVisible) {
                Update-MenuPosition
            }
        }
    } else {
        if ($menuWin.IsVisible) { $menuWin.Hide() }
        if ($capsuleWin.IsVisible) { $capsuleWin.Hide() }
    }

    if (([DateTime]::UtcNow - $state.lastPollAt).TotalMilliseconds -ge 4000 -and ($capsuleWin.IsVisible -or $state.lastPollAt -eq [DateTime]::MinValue)) {
        Request-Snapshot -ForceQuota $false
    }
})

$capsuleWin.Add_Closed({
    $timer.Stop()
    if ($state.openTimer -ne $null) {
        $state.openTimer.Stop()
        $state.openTimer = $null
    }
    $httpClient.Dispose()
    try { $mutex.ReleaseMutex() } catch { }
    $mutex.Dispose()
    [System.Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown()
})

$capsuleWin.Left = -32000
$capsuleWin.Top = -32000
$capsuleWin.Show()
$capsuleWin.Hide()
Request-Snapshot -ForceQuota $false
$timer.Start()

$app = New-Object System.Windows.Application
$app.ShutdownMode = [System.Windows.ShutdownMode]::OnExplicitShutdown
$null = $app.Run()

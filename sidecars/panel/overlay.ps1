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
using System.Diagnostics;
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
}
'@

if (-not ([System.Management.Automation.PSTypeName]'CmWin32').Type) {
    Add-Type -TypeDefinition $win32Code -Language CSharp
}

$labels = ConvertFrom-Json @'
{
  "quota": "\u6a21\u578b\u984d\u5ea6",
  "ctx": "\u76ee\u524d Context",
  "ctxHist": "Context \u8a73\u60c5\u8207\u6b77\u53f2",
  "speed": "\u8f38\u51fa\u901f\u5ea6\u5c0d\u6bd4",
  "tokens": "Token \u7d2f\u8a08\u7528\u91cf",
  "cache": "\u5feb\u53d6\u547d\u4e2d\u7387",
  "steps": "\u5373\u6642\u8acb\u6c42\u660e\u7d30",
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

function Get-ArcPath {
    param([double]$Pct)
    if ($Pct -le 0) { return "" }
    if ($Pct -ge 99.9) { return "M 8,2 A 6,6 0 1 1 7.99,2" }
    $theta = ($Pct / 100.0) * 2.0 * [Math]::PI
    $x = [Math]::Round(8.0 + 6.0 * [Math]::Sin($theta), 2)
    $y = [Math]::Round(8.0 - 6.0 * [Math]::Cos($theta), 2)
    $large = if ($Pct -gt 50.0) { 1 } else { 0 }
    return "M 8,2 A 6,6 0 $large 1 $x,$y"
}

function Format-CompactTokens {
    param([double]$Num)
    if ($Num -ge 1000000.0) { return ("{0:N1}M" -f ($Num / 1000000.0)) }
    if ($Num -ge 1000.0) { return ("{0:N1}K" -f ($Num / 1000.0)) }
    return ([Math]::Round($Num)).ToString()
}

function Resolve-TopBarAnchorLeftPx {
    param(
        [object[]]$Buttons,
        [hashtable]$Bounds,
        [double]$ScaleX = 1.0
    )
    if (-not $Buttons -or $Buttons.Count -eq 0 -or -not $Bounds) { return $null }
    $sorted = @($Buttons | Sort-Object { [double]$_.Left })
    $deduped = New-Object System.Collections.ArrayList
    foreach ($b in $sorted) {
        if ($deduped.Count -gt 0) {
            $prev = $deduped[$deduped.Count - 1]
            if (([double]$b.Left - [double]$prev.Left) * $ScaleX -lt 6.0 -and [double]$b.Right -le ([double]$prev.Right + 6.0)) {
                continue
            }
        }
        [void]$deduped.Add($b)
    }
    if ($deduped.Count -eq 0) { return $null }

    $groups = New-Object System.Collections.ArrayList
    $curGroup = New-Object System.Collections.ArrayList
    [void]$curGroup.Add($deduped[0])
    for ($i = 1; $i -lt $deduped.Count; $i++) {
        $prev = $deduped[$i - 1]
        $cur = $deduped[$i]
        $gapDip = ([double]$cur.Left - [double]$prev.Right) * $ScaleX
        if ($gapDip -gt 28.0) {
            [void]$groups.Add(@($curGroup.ToArray()))
            $curGroup = New-Object System.Collections.ArrayList
        }
        [void]$curGroup.Add($cur)
    }
    [void]$groups.Add(@($curGroup.ToArray()))

    $rightGroups = New-Object System.Collections.ArrayList
    foreach ($g in $groups) {
        $startDipFromLeft = ([double]$g[0].Left - [double]$Bounds.Left) * $ScaleX
        $endDipFromLeft = ([double]$g[$g.Count - 1].Right - [double]$Bounds.Left) * $ScaleX
        # Exclude the left-edge navigation group anchored near the window left edge
        if ($startDipFromLeft -lt 180.0 -or $endDipFromLeft -lt 250.0) {
            continue
        }
        [void]$rightGroups.Add($g)
    }

    if ($rightGroups.Count -ge 2) {
        # Sidebar open: last group is window/pane controls, second-to-last is main conversation top-right options (red-box button)
        $targetGroup = $rightGroups[$rightGroups.Count - 2]
        return [double]$targetGroup[0].Left
    }
    if ($rightGroups.Count -eq 1) {
        # Sidebar closed (or single right cluster): align left of its leftmost icon button
        $onlyGroup = $rightGroups[0]
        return [double]$onlyGroup[0].Left
    }
    return $null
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
          <Ellipse Width="12" Height="12" Stroke="#E2E8F0" StrokeThickness="2.2" HorizontalAlignment="Center" VerticalAlignment="Center"/>
          <Path x:Name="QuotaRing" Stroke="#10B981" StrokeThickness="2.2" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>
        </Grid>
        <TextBlock x:Name="QuotaPctText" Text="--%" FontSize="11.5" FontWeight="SemiBold" Foreground="#1E293B" VerticalAlignment="Center"/>
        <TextBlock x:Name="QuotaWinText" Text="" FontSize="9" Foreground="#64748B" VerticalAlignment="Top" Margin="2,0,0,0"/>
      </StackPanel>
      <StackPanel Orientation="Horizontal" VerticalAlignment="Center" Margin="0,0,9,0">
        <Grid Width="16" Height="16" Margin="0,0,4,0">
          <Ellipse Width="12" Height="12" Stroke="#E2E8F0" StrokeThickness="2.2" HorizontalAlignment="Center" VerticalAlignment="Center"/>
          <Path x:Name="CtxRing" Stroke="#0F172A" StrokeThickness="2.2" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>
        </Grid>
        <TextBlock x:Name="CtxPctText" Text="--%" FontSize="11.5" FontWeight="SemiBold" Foreground="#1E293B" VerticalAlignment="Center"/>
      </StackPanel>
      <Border CornerRadius="8" Background="#EEF2FF" Padding="6,2" Margin="0,0,8,0" VerticalAlignment="Center">
        <StackPanel Orientation="Horizontal">
          <TextBlock Text="&#x2605;" FontSize="10" Foreground="#8B5CF6" Margin="0,0,3,0" VerticalAlignment="Center"/>
          <TextBlock x:Name="SpeedText" Text="-- tok/s" FontSize="11" FontWeight="SemiBold" Foreground="#334155" VerticalAlignment="Center"/>
        </StackPanel>
      </Border>
      <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
        <TextBlock Text="&#x258D;" FontSize="11" Foreground="#A855F7" Margin="0,0,2,0" VerticalAlignment="Center"/>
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
  <Border CornerRadius="12" Background="#FFFFFF" BorderBrush="#E2E8F0" BorderThickness="1"
          Width="256" Padding="8" Margin="6">
    <Border.Effect>
      <DropShadowEffect Color="#000000" BlurRadius="16" ShadowDepth="3" Opacity="0.18"/>
    </Border.Effect>
    <StackPanel>
      <ComboBox x:Name="MenuConvCombo" DisplayMemberPath="Label" SelectedValuePath="Id"
                FontSize="11" Margin="2,0,2,5" Padding="6,3"/>
      <TextBlock x:Name="MenuModelHeader" Text="..." FontSize="10.5" FontWeight="SemiBold" Foreground="#64748B" Margin="4,0,4,5" TextTrimming="CharacterEllipsis"/>
      <Border Background="#F8FAFC" CornerRadius="8" Padding="4">
        <StackPanel>
          <Grid Margin="4,3">
            <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
            <TextBlock x:Name="LblQuota" FontSize="11.5" Foreground="#334155"/>
            <TextBlock x:Name="ValQuota" Grid.Column="1" Text="--" FontSize="11.5" FontWeight="SemiBold" Foreground="#0F172A"/>
          </Grid>
          <ComboBox x:Name="MenuQuotaCombo" DisplayMemberPath="Label" SelectedValuePath="Id"
                    FontSize="10.5" Margin="4,0,4,4" Padding="6,2"/>
          <Border Background="#E2E8F0" CornerRadius="6" Padding="4,3" Margin="0,1">
            <Grid>
              <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
              <TextBlock x:Name="LblCtx" FontSize="11.5" FontWeight="SemiBold" Foreground="#0F172A"/>
              <TextBlock x:Name="ValCtx" Grid.Column="1" Text="--" FontSize="11.5" FontWeight="Bold" Foreground="#0F172A"/>
            </Grid>
          </Border>
          <Grid Margin="4,3">
            <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
            <TextBlock x:Name="LblCtxHist" FontSize="11.5" Foreground="#334155"/>
            <TextBlock x:Name="ValCtxHist" Grid.Column="1" Text="--" FontSize="11.5" FontWeight="SemiBold" Foreground="#0F172A"/>
          </Grid>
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
          <Grid Margin="4,3">
            <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
            <TextBlock x:Name="LblSteps" FontSize="11.5" Foreground="#334155"/>
            <TextBlock x:Name="ValSteps" Grid.Column="1" Text="--" FontSize="11.5" FontWeight="SemiBold" Foreground="#0F172A"/>
          </Grid>
        </StackPanel>
      </Border>
      <Separator Margin="2,8,2,6" Background="#E2E8F0"/>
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
$menuWin.FindName('LblCtxHist').Text = $labels.ctxHist
$menuWin.FindName('LblSpeed').Text = $labels.speed
$menuWin.FindName('LblTokens').Text = $labels.tokens
$menuWin.FindName('LblCache').Text = $labels.cache
$menuWin.FindName('LblSteps').Text = $labels.steps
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
    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::ListItem)
))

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
    shuttingDown = $false
}

function Update-AlignButtonText {
    $btn = $menuWin.FindName('BtnAlignMode')
    if (-not $btn) { return }
    if ($state.posMode -eq 'manual') {
        $btn.Content = $labels.alignManual
        $btn.Foreground = ([System.Windows.Media.BrushConverter]::new()).ConvertFromString('#1D4ED8')
    } else {
        $btn.Content = $labels.alignAuto
        $btn.Foreground = ([System.Windows.Media.BrushConverter]::new()).ConvertFromString('#334155')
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
    $desiredLeft = $capsuleWin.Left
    if ($state.lastAgRightDip -gt 0) {
        $desiredLeft = [Math]::Min($capsuleWin.Left, $state.lastAgRightDip - 268.0)
    }
    $menuWin.Left = [Math]::Max(8.0, $desiredLeft)
    $menuWin.Top = $capsuleWin.Top + $capsuleWin.ActualHeight + 2
}

function Update-UiFromSnapshot {
    param($snap)
    if (-not $snap) { return }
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
    $cColor = if ($latest.statusLevel -eq 'danger') { '#EF4444' } elseif ($latest.statusLevel -eq 'warn') { '#F59E0B' } else { '#0F172A' }
    $cRing.Stroke = ([System.Windows.Media.BrushConverter]::new()).ConvertFromString($cColor)

    $tpsVal = if ($null -ne $latest.tps) { "$($latest.tps) tok/s" } else { "-- tok/s" }
    $capsuleWin.FindName('SpeedText').Text = $tpsVal
    $totCompact = Format-CompactTokens -Num ([double]($totals.totalTokens))
    $capsuleWin.FindName('TotalTokText').Text = $totCompact

    $activeTitle = if ($snap.activeConversation -and $snap.activeConversation.title) { $snap.activeConversation.title } else { '' }
    $menuWin.FindName('MenuModelHeader').Text = "$($latest.modelLabel) · $(Format-CompactTokens -Num ([double]($latest.contextTokens))) / $(Format-CompactTokens -Num ([double]($latest.budgetTokens)))"
    $menuWin.FindName('ValCtx').Text = "$cPct%"
    $menuWin.FindName('ValCtxHist').Text = "$($totals.stepCount) $($labels.rounds)"
    $menuWin.FindName('ValSpeed').Text = $tpsVal
    $menuWin.FindName('ValTokens').Text = $totCompact
    $menuWin.FindName('ValCache').Text = "$($latest.cacheHitPct)%"
    $menuWin.FindName('ValSteps').Text = "$($totals.stepCount)"

    $quotaCombo = $menuWin.FindName('MenuQuotaCombo')
    if (-not $quotaCombo.IsDropDownOpen) {
        $state.updatingQuotaCombo = $true
        try {
            $autoPctText = if ($null -ne $quota.tightestRemainingPct) { " ($($quota.tightestRemainingPct)%)" } else { '' }
            $qItems = @([PSCustomObject]@{ Id = ''; Label = "$($labels.autoQuota)$autoPctText" })
            foreach ($g in @($quota.groups)) {
                $gName = [string]$g.displayName
                foreach ($b in @($g.buckets)) {
                    $bId = [string]$b.bucketId
                    if (-not $bId) { continue }
                    $bWin = if ($b.window -eq 'weekly') { '7d' } elseif ($b.window -eq '5h') { '5h' } else { [string]$b.displayName }
                    $bPct = if ($null -ne $b.remainingPct) { " ($($b.remainingPct)%)" } else { '' }
                    $qItems += [PSCustomObject]@{ Id = $bId; Label = "$gName · $bWin$bPct" }
                }
            }
            $quotaCombo.ItemsSource = $qItems
            $quotaCombo.SelectedValue = if ($quota.trackedBucketId) { [string]$quota.trackedBucketId } else { '' }
        } finally {
            $state.updatingQuotaCombo = $false
        }
    }

    $combo = $menuWin.FindName('MenuConvCombo')
    if (-not $combo.IsDropDownOpen) {
        $state.updatingCombo = $true
        try {
            $autoLabel = if ($activeTitle) { "$($labels.autoFollow): $activeTitle" } else { $labels.autoFollow }
            $items = @([PSCustomObject]@{ Id = ''; Label = $autoLabel })
            foreach ($c in @($snap.conversations)) {
                $items += [PSCustomObject]@{ Id = [string]$c.id; Label = "$($c.title) ($($c.stepCount) $($labels.stepsUnit))" }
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
    if ($menuWin.FindName('MenuConvCombo').IsDropDownOpen -or $menuWin.FindName('MenuQuotaCombo').IsDropDownOpen) { return }
    if (([DateTime]::UtcNow - $state.lastHoverClick).TotalMilliseconds -gt 250) {
        $menuWin.Hide()
    }
})

$menuWin.FindName('MenuQuotaCombo').Add_SelectionChanged({
    if ($state.updatingQuotaCombo) { return }
    $sel = $menuWin.FindName('MenuQuotaCombo').SelectedValue
    $bucketId = if ($null -eq $sel) { '' } else { [string]$sel }
    try {
        $req = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, "$sidecarUrl/api/tracked-quota")
        if ($sidecarToken) {
            [void]$req.Headers.TryAddWithoutValidation('x-sidecar-token', $sidecarToken)
        }
        $payload = @{ bucketId = $bucketId } | ConvertTo-Json -Compress
        $req.Content = New-Object System.Net.Http.StringContent($payload, [System.Text.Encoding]::UTF8, 'application/json')
        [void]$httpClient.SendAsync($req).GetAwaiter().GetResult()
    } catch { }
    Request-Snapshot -ForceQuota $false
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
    try {
        $agEl = [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd)
        if ($agEl) {
            $r = $agEl.Current.BoundingRectangle
            if (-not $r.IsEmpty -and $r.Width -gt 0 -and $r.Height -gt 0) {
                return @{ Left = [double]$r.Left; Top = [double]$r.Top; Width = [double]$r.Width; Height = [double]$r.Height }
            }
        }
    } catch { }
    $rect = New-Object CmWin32+RECT
    if ([CmWin32]::GetRect($Hwnd, [ref]$rect)) {
        return @{
            Left = [double]$rect.Left
            Top = [double]$rect.Top
            Width = [double]($rect.Right - $rect.Left)
            Height = [double]($rect.Bottom - $rect.Top)
        }
    }
    return @{ Left = 0.0; Top = 0.0; Width = 1200.0; Height = 800.0 }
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
            if (-not $name -or ($name -inotmatch '^(Context Meter|Context & Token Meter)(\b|$|\s)')) { continue }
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
            if (-not $name -or ($name -inotmatch '(Toggle Overview Panel|^Overview(\b|$))')) { continue }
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

function Start-OpenContextMeterSequence {
    param([IntPtr]$TargetHwnd)
    if ($TargetHwnd -eq [IntPtr]::Zero -or -not [CmWin32]::IsWindow($TargetHwnd)) { return }
    if ($state.openTimer -ne $null) {
        $state.openTimer.Stop()
        $state.openTimer = $null
    }
    [void][CmWin32]::SetForegroundWindow($TargetHwnd)
    $state.openSeq = @{
        step = 'wake'
        hwnd = $TargetHwnd
        triedOverview = $false
        wakeRetried = $false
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

        if ($seq.step -eq 'wake') {
            $probe = Get-UiaInteractiveControls -Hwnd $seq.hwnd -IncludeSamePidPopups $false
            if (@($probe).Count -eq 0 -and -not $seq.wakeRetried) {
                $seq.wakeRetried = $true
                $seq.step = 'scan1'
                $s.Interval = [TimeSpan]::FromMilliseconds(150)
                $s.Start()
                return
            }
            $seq.step = 'scan1'
        }

        if ($seq.step -eq 'scan1') {
            $t = Find-ContextMeterTarget -Hwnd $seq.hwnd -IncludeSamePidPopups $false -RequireTabOrRightPane $true
            if ($t) {
                [void](Invoke-UiaElement -El $t -HoverOnly $false)
                $state.openTimer = $null
                return
            }
            $p = Find-PluginsTrigger -Hwnd $seq.hwnd
            if ($p) {
                [void](Invoke-UiaElement -El $p -HoverOnly $true)
                $seq.step = 'afterPluginsHover'
                $s.Interval = [TimeSpan]::FromMilliseconds(200)
                $s.Start()
                return
            }
            $ov = Find-OverviewToggleButton -Hwnd $seq.hwnd
            if ($ov) { [void](Invoke-UiaElement -El $ov -HoverOnly $false) } else { [CmWin32]::SendCtrlAltO() }
            $seq.triedOverview = $true
            $seq.step = 'afterOverview'
            $s.Interval = [TimeSpan]::FromMilliseconds(240)
            $s.Start()
            return
        }

        if ($seq.step -eq 'afterPluginsHover') {
            $t = Find-ContextMeterTarget -Hwnd $seq.hwnd -IncludeSamePidPopups $true -RequireTabOrRightPane $false
            if ($t) {
                [void](Invoke-UiaElement -El $t -HoverOnly $false)
                $state.openTimer = $null
                return
            }
            $p = Find-PluginsTrigger -Hwnd $seq.hwnd
            if ($p) {
                [void](Invoke-UiaElement -El $p -HoverOnly $false)
                $seq.step = 'afterPluginsClick'
                $s.Interval = [TimeSpan]::FromMilliseconds(200)
                $s.Start()
                return
            }
            $seq.step = 'tryOverviewOrFallback'
        }

        if ($seq.step -eq 'afterPluginsClick') {
            $t = Find-ContextMeterTarget -Hwnd $seq.hwnd -IncludeSamePidPopups $true -RequireTabOrRightPane $false
            if ($t) {
                [void](Invoke-UiaElement -El $t -HoverOnly $false)
                $state.openTimer = $null
                return
            }
            $seq.step = 'tryOverviewOrFallback'
        }

        if ($seq.step -eq 'tryOverviewOrFallback') {
            if (-not $seq.triedOverview) {
                $ov = Find-OverviewToggleButton -Hwnd $seq.hwnd
                if ($ov) { [void](Invoke-UiaElement -El $ov -HoverOnly $false) } else { [CmWin32]::SendCtrlAltO() }
                $seq.triedOverview = $true
                $seq.step = 'afterOverview'
                $s.Interval = [TimeSpan]::FromMilliseconds(240)
                $s.Start()
                return
            }
            $seq.step = 'fallback'
        }

        if ($seq.step -eq 'afterOverview') {
            $t = Find-ContextMeterTarget -Hwnd $seq.hwnd -IncludeSamePidPopups $true -RequireTabOrRightPane $false
            if ($t) {
                [void](Invoke-UiaElement -El $t -HoverOnly $false)
                $state.openTimer = $null
                return
            }
            $p = Find-PluginsTrigger -Hwnd $seq.hwnd
            if ($p) {
                [void](Invoke-UiaElement -El $p -HoverOnly $true)
                $seq.step = 'afterPluginsHover'
                $s.Interval = [TimeSpan]::FromMilliseconds(200)
                $s.Start()
                return
            }
            $seq.step = 'fallback'
        }

        if ($seq.step -eq 'fallback') {
            Write-UiaDiag -Hwnd $seq.hwnd
            [CmWin32]::SendCtrlShiftB()
            $seq.step = 'afterSidePanelFallback'
            $s.Interval = [TimeSpan]::FromMilliseconds(200)
            $s.Start()
            return
        }

        if ($seq.step -eq 'afterSidePanelFallback') {
            $t = Find-ContextMeterTarget -Hwnd $seq.hwnd -IncludeSamePidPopups $false -RequireTabOrRightPane $true
            if ($t) {
                [void](Invoke-UiaElement -El $t -HoverOnly $false)
            }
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

function Open-PluginSettingsPage {
    param([IntPtr]$TargetHwnd)
    if ($TargetHwnd -eq [IntPtr]::Zero -or -not [CmWin32]::IsWindow($TargetHwnd)) { return }
    [void][CmWin32]::SetForegroundWindow($TargetHwnd)
    if ($state.openTimer -ne $null) {
        $state.openTimer.Stop()
        $state.openTimer = $null
    }
    $state.openSeq = @{ step = 'findPlugins'; hwnd = $TargetHwnd; retries = 0 }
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
            $el = Find-AnyUiaByNames -Hwnd $seq.hwnd -Names @('Plugins', 'Customizations', 'Extensions')
            if (-not $el) {
                $el = Find-AnyUiaByNames -Hwnd $seq.hwnd -Names @('^(Plugins|Customizations|Extensions)(\b|\s|$)') -PartialMatch
            }
            if (Click-UiaCenter -El $el) {
                $seq.step = 'clickInstalled'
                $seq.retries = 0
                $s.Interval = [TimeSpan]::FromMilliseconds(260)
                $s.Start()
                return
            }
            Write-UiaDiag -Hwnd $seq.hwnd
            $state.openTimer = $null
            return
        }
        if ($seq.step -eq 'clickInstalled') {
            $inst = Find-AnyUiaByNames -Hwnd $seq.hwnd -Names @('Installed')
            if (Click-UiaCenter -El $inst) {
                $seq.step = 'findPluginCard'
                $seq.retries = 0
                $s.Interval = [TimeSpan]::FromMilliseconds(300)
                $s.Start()
                return
            }
            if ($seq.retries -lt 3) {
                $seq.retries += 1
                $s.Interval = [TimeSpan]::FromMilliseconds(220)
                $s.Start()
                return
            }
            $seq.step = 'findPluginCard'
            $seq.retries = 0
        }
        if ($seq.step -eq 'findPluginCard') {
            $card = Find-AnyUiaByNames -Hwnd $seq.hwnd -Names @('Context & Token Meter', 'context-meter') -PartialMatch
            if (Click-UiaCenter -El $card) {
                $state.openTimer = $null
                return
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
        $r = $rootEl.Current.BoundingRectangle
        if ($r.IsEmpty -or $r.Width -le 0 -or $r.Height -le 0) { return $null }
        $bounds = @{ Left = [double]$r.Left; Top = [double]$r.Top; Width = [double]$r.Width; Height = [double]$r.Height; Right = [double]$r.Left + [double]$r.Width }
        $topStripLimitPx = $bounds.Top + (74.0 / $ScaleX)
        $btnMaxTopPx = $bounds.Top + (56.0 / $ScaleX)
        $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
        $queue = New-Object System.Collections.Queue
        $queue.Enqueue([PSCustomObject]@{ El = $rootEl; Depth = 0 })
        $buttons = New-Object System.Collections.ArrayList
        $visited = 0

        while ($queue.Count -gt 0 -and $visited -lt 220) {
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
                if ($node.Depth -lt 12) {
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
            $src = [System.Windows.PresentationSource]::FromVisual($capsuleWin)
            $scaleX = if ($src -and $src.CompositionTarget) { $src.CompositionTarget.TransformFromDevice.M11 } else { 1.0 }
            $scaleY = if ($src -and $src.CompositionTarget) { $src.CompositionTarget.TransformFromDevice.M22 } else { 1.0 }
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

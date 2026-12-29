# What a person would do on the screen, for window.mjs. Prints one line of JSON.
param([string]$Do, [string]$Title = "", [string]$Text = "", [string]$Button = "")
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Windows.Forms, System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class Native {
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern void mouse_event(int what, int x, int y, int amount, IntPtr more);
    [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, int what, IntPtr more);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageW(IntPtr window, int message, IntPtr more, IntPtr rest);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr window, out int process);
    [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr window, int message, IntPtr more, IntPtr rest);
    [StructLayout(LayoutKind.Sequential)] public struct Pointer {
        public uint kind, id, frame, flags; public IntPtr device, window; public int x, y, hx, hy, rawX, rawY, rawHx, rawHy;
        public uint time, history; public int data; public uint keys; public ulong count; public int button;
    }
    [StructLayout(LayoutKind.Sequential)] public struct Touch {
        public Pointer pointer; public uint flags, mask; public int left, top, right, bottom, rawLeft, rawTop, rawRight, rawBottom; public uint orientation, pressure;
    }
    [DllImport("user32.dll", SetLastError = true)] static extern bool InitializeTouchInjection(uint count, uint show);
    [DllImport("user32.dll", SetLastError = true)] static extern bool InjectTouchInput(uint count, [In] Touch[] touches);
    [StructLayout(LayoutKind.Sequential)] public struct Area { public int width, height; }
    [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPictures { [PreserveSig] int GetImage(Area size, int flags, out IntPtr bitmap); }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void SHCreateItemFromParsingName(string path, IntPtr context, ref Guid kind, [MarshalAs(UnmanagedType.Interface)] out IPictures item);
    /// <summary>The icon that a folder shows for a file, as a bitmap.</summary>
    public static IntPtr Icon(string path, int size) {
        var kind = typeof(IPictures).GUID; IPictures item; IntPtr bitmap;
        SHCreateItemFromParsingName(path, IntPtr.Zero, ref kind, out item);
        Marshal.ThrowExceptionForHR(item.GetImage(new Area { width = size, height = size }, 4, out bitmap));
        return bitmap;
    }
    static int Send(uint flags, int x, int y) {
        var t = new Touch(); t.pointer.kind = 2; t.pointer.flags = flags; t.pointer.x = x; t.pointer.y = y;
        t.mask = 7; t.orientation = 90; t.pressure = 32000; t.left = x - 2; t.right = x + 2; t.top = y - 2; t.bottom = y + 2;
        return InjectTouchInput(1, new[] { t }) ? 0 : Marshal.GetLastWin32Error();
    }
    /// <summary>A finger that goes down at the first place, slides through the others and is lifted. Gives Windows' number of the fault, or 0.</summary>
    public static int Finger(int[] places) {
        if (!InitializeTouchInjection(1, 3)) return Marshal.GetLastWin32Error();
        int fault = Send(0x10006, places[0], places[1]);
        for (int i = 2; i < places.Length && fault == 0; i += 2) for (int k = 1; k <= 20 && fault == 0; k++) {
            System.Threading.Thread.Sleep(10);
            fault = Send(0x20006, places[i - 2] + (places[i] - places[i - 2]) * k / 20, places[i - 1] + (places[i + 1] - places[i - 1]) * k / 20);
        }
        int last = Send(0x40000, places[places.Length - 2], places[places.Length - 1]);
        return fault != 0 ? fault : last;
    }
}
"@
$all = [System.Windows.Automation.Condition]::TrueCondition
$AE = [System.Windows.Automation.AutomationElement]
function Find($from, $property, $value, $kind) {
    $wanted = New-Object System.Windows.Automation.PropertyCondition($property, $value)
    if ($kind) { $wanted = New-Object System.Windows.Automation.AndCondition($wanted, (New-Object System.Windows.Automation.PropertyCondition($AE::ClassNameProperty, $kind))) }
    $from.FindFirst("Descendants", $wanted)
}

function Get-Windows { $AE::RootElement.FindAll("Children", $all) | Where-Object { -not $_.Current.IsOffscreen } }

function Wait-Dialog {
    for ($i = 0; $i -lt 60; $i++) {
        foreach ($p in Get-Process Barbershop, msedgewebview2, powershell -ErrorAction SilentlyContinue | Where-Object Id -ne $PID) {
            foreach ($w in $AE::RootElement.FindAll("Children", (New-Object System.Windows.Automation.PropertyCondition($AE::ProcessIdProperty, $p.Id)))) {
                if ($w.Current.ClassName -eq "#32770") { return $w }
                $d = Find $w $AE::ClassNameProperty "#32770"
                if ($d) { return $d }
            }
        }
        Start-Sleep -Milliseconds 250
    }
    throw "No dialog appeared."
}

switch ($Do) {
    "windows" {  # every visible window, to see that no black one is among them
        ConvertTo-Json -Compress @(Get-Windows | ForEach-Object { @{ title = $_.Current.Name; kind = $_.Current.ClassName; program = (Get-Process -Id $_.Current.ProcessId -ErrorAction SilentlyContinue).ProcessName } })
    }
    "dialog" {
        $d = Wait-Dialog
        $words = @($d.FindAll("Descendants", $all) | Where-Object { $_.Current.ClassName -eq "Static" } | ForEach-Object { $_.Current.Name }) -join " "
        $title = $d.Current.Name
        Start-Sleep -Milliseconds 700  # its parts load one after the other
        if ($Text) {
            $name = Find $d $AE::AutomationIdProperty "1001" "Edit"  # when saving
            if (-not $name) { $name = Find $d $AE::AutomationIdProperty "1148" "Edit" }  # when opening
            $box = [IntPtr]$name.Current.NativeWindowHandle
            [Native]::SendMessageW($box, 0x00B1, [IntPtr]::Zero, [IntPtr]-1) | Out-Null  # chooses all of the suggested name
            foreach ($letter in $Text.ToCharArray()) { [Native]::SendMessageW($box, 0x0102, [IntPtr][int]$letter, [IntPtr]::Zero) | Out-Null }  # types over it
            $typed = try { $name.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value } catch { "unknown" }
        }
        # WM_COMMAND, as when the button is pressed: 1 is OK or Save, 2 is Cancel.
        [Native]::PostMessageW($d.Current.NativeWindowHandle, 0x0111, [IntPtr][int]$Button, [IntPtr]::Zero) | Out-Null
        ConvertTo-Json -Compress @{ title = $title; words = $words; typed = $typed }
    }
    "allow" {  # presses the button that lets the app change a file
        $seen = @()
        for ($i = 0; $i -lt 40; $i++) {
            $seen = @()
            foreach ($b in $AE::RootElement.FindAll("Descendants", (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)))) {
                $name = $b.Current.Name
                $seen += $name
                if ($name -match "^(Allow|Save changes|Edit file|Edit files|Allow this time|Yes)") {
                    $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
                    ConvertTo-Json -Compress @{ pressed = $name }
                    exit
                }
            }
            Start-Sleep -Milliseconds 500
        }
        throw "No button allows it. There are: $($seen -join ', ')"
    }
    "front" {
        $id = 0
        [Native]::GetWindowThreadProcessId([Native]::GetForegroundWindow(), [ref]$id) | Out-Null
        ConvertTo-Json -Compress @{ program = (Get-Process -Id $id -ErrorAction SilentlyContinue).ProcessName }
    }
    "wheel" {  # turns the wheel up with Ctrl held down. -Text is the place on the screen, such as "400 300"
        $x, $y = $Text.Split(" ") | ForEach-Object { [int]$_ }
        [Native]::SetCursorPos($x, $y) | Out-Null
        [Native]::mouse_event(0x0001, 1, 1, 0, [IntPtr]::Zero)  # a small move, so that the window knows where the mouse is
        Start-Sleep -Milliseconds 500
        [Native]::keybd_event(0x11, 0x1D, 0, [IntPtr]::Zero)
        Start-Sleep -Milliseconds 100
        for ($i = 0; $i -lt 3; $i++) { [Native]::mouse_event(0x0800, 0, 0, 120, [IntPtr]::Zero); Start-Sleep -Milliseconds 200 }
        [Native]::keybd_event(0x11, 0x1D, 2, [IntPtr]::Zero)
        $at = $AE::FromPoint((New-Object System.Windows.Point($x, $y))).Current
        ConvertTo-Json -Compress @{ x = $x; y = $y; over = $at.Name; kind = $at.ClassName; program = (Get-Process -Id $at.ProcessId -ErrorAction SilentlyContinue).ProcessName }
    }
    "finger" {  # -Text is the places on the screen that a finger slides through, such as "400 300 500 350"
        ConvertTo-Json -Compress @{ fault = [Native]::Finger([int[]]$Text.Split(" ")) }
    }
    "icon" {  # how much of a file's icon has the dark red of the app's own, from 0 to 1
        $icon = [System.Drawing.Image]::FromHbitmap([Native]::Icon($Text, 48))
        $red = 0
        for ($x = 0; $x -lt 48; $x++) { for ($y = 0; $y -lt 48; $y++) { $c = $icon.GetPixel($x, $y); if ($c.R -gt 70 -and $c.R -lt 150 -and $c.G -lt 60 -and $c.B -lt 80) { $red++ } } }
        ConvertTo-Json -Compress @{ red = [math]::Round($red / 48 / 48, 2) }
    }
    "open" {  # as if double-clicked in a folder
        Invoke-Item -LiteralPath $Text
        '{}'
    }
    "close" {
        (Get-Process Barbershop).CloseMainWindow() | Out-Null
        '{}'
    }
    "installer" {  # goes through its pages with the button that is Next, Install and Finish in turn. The last one starts the app, unless -Button is "stay"
        $setup = Get-Process -Id ([int]$Text)
        $finish = $null
        for ($i = 0; $i -lt 90 -and -not $setup.HasExited; $i++) {
            $setup.Refresh()
            if (-not $finish -and $setup.MainWindowHandle -ne 0) {
                $run = Find $AE::RootElement $AE::NameProperty "Start Quartet Theory" "Button"
                if ($run) {
                    if ($Button -eq "stay") { [Native]::SendMessageW($run.Current.NativeWindowHandle, 0x00F1, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null }  # takes the check mark away
                    $finish = Get-Date
                }
            }
            if ($setup.MainWindowHandle -ne 0) {
                # While it installs, the button is off. A press then could reach the last page before its check mark was looked at.
                $next = Find ($AE::FromHandle($setup.MainWindowHandle)) $AE::AutomationIdProperty "1" "Button"
                if ($next -and $next.Current.IsEnabled -and ($finish -or $next.Current.Name -notmatch "Finish")) { [Native]::PostMessageW($setup.MainWindowHandle, 0x0111, [IntPtr]1, [IntPtr]::Zero) | Out-Null }
            }
            Start-Sleep -Seconds 1
        }
        ConvertTo-Json -Compress @{ ended = $setup.HasExited; seconds = $i; afterFinish = if ($finish) { [math]::Round(((Get-Date) - $finish).TotalSeconds, 1) } }
    }
    "picture" {
        $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        $image = New-Object System.Drawing.Bitmap $b.Width, $b.Height
        $g = [System.Drawing.Graphics]::FromImage($image)
        $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
        $image.Save($Text, [System.Drawing.Imaging.ImageFormat]::Jpeg)
        '{}'
    }
}

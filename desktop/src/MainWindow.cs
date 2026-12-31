using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Barbershop;

/// <summary>The app's window. It shows the same pages as the ZIP version, through the WebView2 part of Windows.</summary>
class MainWindow : Form
{
    const int AnyProgram = -1;
    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int process);
    static readonly string Place = Path.Combine(Server.Data, "desktop-window.txt");
    readonly WebView2 view = new() { Dock = DockStyle.Fill };
    readonly Server server = new();
    readonly JavaScriptSerializer json = new();
    string? waiting;  // a file to open once the page is ready
    bool ready, busy, leaving, done;
    DateTime asked;

    public MainWindow(string? file)
    {
        waiting = file;
        Text = Program.Name;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = Color.White;
        AutoScaleMode = AutoScaleMode.Dpi;
        PutBack();
        Controls.Add(view);
        server.Stopped += () => Later(ServerStopped);
        Shown += async (_, _) => await Begin();
        FormClosing += AskFirst;
    }

    // ---- Starting

    async Task Begin()
    {
        try
        {
            if (!await HasWebView()) { done = true; Close(); return; }
            await view.EnsureCoreWebView2Async(await CoreWebView2Environment.CreateAsync(null, Path.Combine(Server.Data, "desktop")));
        }
        catch (Exception e)
        {
            MessageBox.Show(this, $"The window could not be opened. Restarting the computer usually helps.\n\n{e.Message}", Program.Name, MessageBoxButtons.OK, MessageBoxIcon.Error);
            done = true;
            Close();
            return;
        }
        var web = view.CoreWebView2;
        web.Settings.AreDefaultScriptDialogsEnabled = false;
        web.Settings.AreBrowserAcceleratorKeysEnabled = false;  // reload, print and find belong to a browser
        web.Settings.IsStatusBarEnabled = false;
        web.Settings.IsPasswordAutosaveEnabled = false;
        web.Settings.IsGeneralAutofillEnabled = false;
        web.ScriptDialogOpening += Ask;
        web.DownloadStarting += Save;
        web.NewWindowRequested += (_, e) => { e.Handled = true; OpenOutside(e.Uri); };
        web.NavigationStarting += (_, e) => { if (!IsOurs(e.Uri)) { e.Cancel = true; OpenOutside(e.Uri); } };
        web.NavigationCompleted += Arrived;
        web.WebMessageReceived += Hear;
        web.ProcessFailed += Failed;
        // The page asks serve.py to open a folder or a song in another program. Without this, that program would open behind this window.
        web.AddWebResourceRequestedFilter("http://127.0.0.1:*/api/vocals/open/*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.Document);
        web.WebResourceRequested += (_, _) => AllowSetForegroundWindow(AnyProgram);
        ShowStarting();
    }

    void ShowStarting()
    {
        ready = false;
        // A file beside the program, not a part of it: so it can change without a new Barbershop.exe, see desktop/README.md.
        string page;
        try { page = File.ReadAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, @"app\starting.html")); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            MessageBox.Show(this, $"A part of the app is missing. A virus scanner may have removed it. Install the app again.\n\n{e.Message}", Program.Name, MessageBoxButtons.OK, MessageBoxIcon.Error);
            done = true;
            Close();
            return;
        }
        view.CoreWebView2.NavigateToString(page);
    }

    async Task StartServer()
    {
        if (busy) return;
        busy = true;
        try
        {
            Tell("Starting…");
            await server.Prepare((words) => MessageBox.Show(this, words, Program.Name, MessageBoxButtons.OKCancel, MessageBoxIcon.Warning) == DialogResult.OK);
            Tell("Starting…");
            await server.Start((words) => Tell(words));
            if (!leaving && !done) view.CoreWebView2.Navigate(server.Address!.ToString());
        }
        catch (StartProblem e) { Tell(e.Message, e.Details, true); }
        catch (Exception e) { Tell("The app could not start. Try again. If it keeps happening, copy the text below and send it on.", e.ToString(), true); }
        finally { busy = false; }
    }

    /// <summary>The page stays, because it may hold changes that are not saved.</summary>
    void ServerStopped()
    {
        if (done || !ready) return;
        MessageBox.Show(this, "The part of the app that reads PDFs has stopped. This also happens when another copy of the app takes over.\n\nThe open song still works. Save it, then close this window and start the app again.",
            Program.Name, MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }

    void Tell(string words, string details = "", bool failed = false)
    {
        if (!done && !IsDisposed) Post(new { type = "starting", words, details, failed });
    }

    /// <summary>For news from other threads, which may come when the window is already gone.</summary>
    void Later(Action work)
    {
        try { BeginInvoke(work); }
        catch (InvalidOperationException) { }
    }

    void Post(object message) => view.CoreWebView2.PostWebMessageAsJson(json.Serialize(message));

    /// <summary>Windows 11 has WebView2. A few Windows 10 PCs lack it, and Microsoft's own installer then adds it.</summary>
    async Task<bool> HasWebView()
    {
        if (Installed()) return true;
        var question = "Quartet Theory needs a part of Windows that is missing here: Microsoft Edge WebView2. Download it from Microsoft and install it now?";
        if (MessageBox.Show(this, question, Program.Name, MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK) return false;
        UseWaitCursor = true;
        var file = Path.Combine(Path.GetTempPath(), $"WebView2Setup-{Guid.NewGuid():N}.exe");
        try
        {
            using (var web = new HttpClient()) File.WriteAllBytes(file, await web.GetByteArrayAsync("https://go.microsoft.com/fwlink/p/?LinkId=2124703"));
            using var setup = Process.Start(new ProcessStartInfo(file, "/silent /install") { UseShellExecute = false });
            await Task.Run(() => setup.WaitForExit());
        }
        finally { UseWaitCursor = false; try { File.Delete(file); } catch (IOException) { } }
        return Installed() ? true : throw new InvalidOperationException("Microsoft Edge WebView2 could not be installed.");

        static bool Installed()
        {
            try { return !string.IsNullOrEmpty(CoreWebView2Environment.GetAvailableBrowserVersionString()); }
            catch (WebView2RuntimeNotFoundException) { return false; }
        }
    }

    // ---- What the page asks for

    void Hear(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        var type = (json.DeserializeObject(e.WebMessageAsJson) as Dictionary<string, object>)?["type"] as string;
        if (type is "starting" or "again") _ = StartServer();
        else if (type == "ready" && e.Source.StartsWith(server.Address?.ToString() ?? "-"))
        {
            ready = true;
            OpenWaiting();
        }
    }

    public void ComeForward(string? file)
    {
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
        if (file == null) return;
        waiting = file;
        OpenWaiting();
    }

    void OpenWaiting()
    {
        if (!ready || waiting == null) return;
        var file = view.CoreWebView2.Environment.CreateWebFileSystemFileHandle(waiting, CoreWebView2FileSystemHandlePermission.ReadOnly);
        waiting = null;
        view.CoreWebView2.PostWebMessageAsJson("{\"type\":\"open\"}", new List<object> { file });
    }

    /// <summary>Every file the page saves goes through the usual window for choosing a folder and a name.</summary>
    void Save(object? sender, CoreWebView2DownloadStartingEventArgs e)
    {
        var turn = e.GetDeferral();
        e.Handled = true;  // no browser list of downloads
        BeginInvoke(new Action(() =>
        {
            using (turn)
            {
                var ending = Path.GetExtension(e.ResultFilePath);
                using var choose = new SaveFileDialog
                {
                    FileName = Path.GetFileName(e.ResultFilePath), DefaultExt = ending.TrimStart('.'), AddExtension = true,
                    Filter = $"{Kind(ending)} (*{ending})|*{ending}|All files (*.*)|*.*",
                };
                if (choose.ShowDialog(this) != DialogResult.OK)
                {
                    e.Cancel = true;
                    Post(new { type = "saved", state = "cancelled" });
                    return;
                }
                e.ResultFilePath = choose.FileName;
                var work = e.DownloadOperation;
                work.StateChanged += (_, _) =>
                {
                    if (work.State != CoreWebView2DownloadState.InProgress) Post(new { type = "saved", state = work.State == CoreWebView2DownloadState.Completed ? "done" : "failed" });
                };
            }
        }));
    }

    static string Kind(string ending) => ending.ToLowerInvariant() switch
    {
        ".barbershop" => "Quartet Theory project", ".pdf" => "PDF", ".mid" => "MIDI", ".musicxml" => "MusicXML", ".zip" => "ZIP file", ".mp3" => "MP3", _ => "File",
    };

    void Ask(object? sender, CoreWebView2ScriptDialogOpeningEventArgs e)
    {
        var leave = e.Kind == CoreWebView2ScriptDialogKind.Beforeunload;
        var turn = e.GetDeferral();
        BeginInvoke(new Action(() =>
        {
            using (turn)
            {
                if (e.Kind == CoreWebView2ScriptDialogKind.Alert) MessageBox.Show(this, e.Message, Program.Name);
                else if (MessageBox.Show(this, leave ? "This song has changes that are not saved. Close without saving them?" : e.Message, Program.Name,
                    MessageBoxButtons.OKCancel, MessageBoxIcon.Warning, leave ? MessageBoxDefaultButton.Button2 : MessageBoxDefaultButton.Button1) == DialogResult.OK) e.Accept();
                else if (leave) leaving = false;  // WebView2 does not report that the page stayed
            }
        }));
    }

    bool IsOurs(string address) => address == "about:blank" || address.StartsWith("data:text/html") || server.Address != null && address.StartsWith(server.Address.ToString());

    static void OpenOutside(string address)
    {
        if (address.StartsWith("https://") || address.StartsWith("http://")) Process.Start(new ProcessStartInfo(address) { UseShellExecute = true })?.Dispose();
    }

    void Failed(object? sender, CoreWebView2ProcessFailedEventArgs e)
    {
        if (done || e.ProcessFailedKind is not (CoreWebView2ProcessFailedKind.RenderProcessExited or CoreWebView2ProcessFailedKind.BrowserProcessExited)) return;
        ready = false;
        BeginInvoke(new Action(() =>
        {
            MessageBox.Show(this, "The app stopped working and has to start again. Changes that were not saved are lost.", Program.Name, MessageBoxButtons.OK, MessageBoxIcon.Error);
            done = true;
            _ = End();
        }));
    }

    // ---- Closing

    /// <summary>Leaving the page first lets it ask about changes that are not saved.</summary>
    void AskFirst(object? sender, FormClosingEventArgs e)
    {
        if (done && server.Address == null) return;
        if (e.CloseReason == CloseReason.WindowsShutDown) return;  // the program behind the page sees this window go, and ends too
        e.Cancel = true;
        if (done) return;
        if (!ready || leaving && DateTime.UtcNow - asked > TimeSpan.FromSeconds(5)) { done = true; _ = End(); return; }  // nothing to lose yet, or the page does not answer
        if (leaving) return;
        leaving = true;
        asked = DateTime.UtcNow;
        view.CoreWebView2.Navigate("about:blank");
    }

    void Arrived(object? sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        if (!leaving) return;
        leaving = false;
        if (!e.IsSuccess) return;  // the person chose to stay
        done = true;
        _ = End();
    }

    async Task End()
    {
        Remember();
        Hide();
        await server.Stop();
        Application.Exit();
    }

    // ---- Where the window was

    void Remember()
    {
        var at = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        try { File.WriteAllText(Place, $"{at.X} {at.Y} {at.Width} {at.Height} {(WindowState == FormWindowState.Maximized ? 1 : 0)}"); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    /// <summary>All sizes here are real pixels, of which a screen at 200 % has four where one at 100 % has one.</summary>
    protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); SetSmallest(DeviceDpi); }
    protected override void OnDpiChanged(DpiChangedEventArgs e) { SetSmallest(e.DeviceDpiNew); base.OnDpiChanged(e); }
    void SetSmallest(int dpi) => MinimumSize = new Size(480 * dpi / 96, 400 * dpi / 96);

    void PutBack()
    {
        var screen = Screen.PrimaryScreen.WorkingArea;
        StartPosition = FormStartPosition.Manual;
        var size = new Size(screen.Width * 19 / 20, screen.Height * 19 / 20);
        Bounds = new Rectangle(screen.X + (screen.Width - size.Width) / 2, screen.Y + (screen.Height - size.Height) / 2, size.Width, size.Height);
        try
        {
            var n = Array.ConvertAll(File.ReadAllText(Place).Split(' '), int.Parse);
            var at = new Rectangle(n[0], n[1], n[2], n[3]);
            // The usual size up to version 0.30, which was far too small on a dense screen. Nobody chose it.
            var old = new Size(Math.Min(1440, screen.Width * 9 / 10), Math.Min(960, screen.Height * 9 / 10));
            if (at == new Rectangle(screen.X + (screen.Width - old.Width) / 2, screen.Y + (screen.Height - old.Height) / 2, old.Width, old.Height)) at = Bounds;
            var title = new Rectangle(at.X, at.Y, at.Width, 40);
            // Only where its title can still be reached, because a second screen may be gone.
            if (Array.Exists(Screen.AllScreens, (s) => Rectangle.Intersect(s.WorkingArea, title) is { Width: > 100, Height: > 20 })) Bounds = at;
            if (n[4] == 1) WindowState = FormWindowState.Maximized;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or FormatException or OverflowException or IndexOutOfRangeException) { }
    }
}

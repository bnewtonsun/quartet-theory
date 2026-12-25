using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;

namespace Barbershop;

/// <summary>Something went wrong that the person can read about. <see cref="Details"/> is for whoever helps them.</summary>
class StartProblem : Exception
{
    public readonly string Details;
    public StartProblem(string words, string details = "") : base(words) { Details = details; }
}

/// <summary>The app's own program (app/serve.py), which runs without a window of its own in the Python that comes with the app.</summary>
class Server
{
    // Settings such as the Claude key belong to the address, so it stays the same from one start to the next.
    // The first is also the ZIP version's, because two copies at once would mix up the songs sent to Synthesizer V.
    static readonly int[] Ports = { 8765, 8791, 8792, 8793 };
    const string Scanner = "A virus scanner may be checking the app, which can take several minutes the first time. If it asks, allow the app.";
    static readonly HttpClient Web = new(new HttpClientHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(5) };
    static readonly string Program = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    /// <summary>Where the settings and the songs being read are. A Store app has a folder of its own, which Windows removes together with it.</summary>
    public static readonly string Data = StorePackage() is { } package ? Path.Combine(Local, "Packages", package, "LocalCache", "Data") : Path.Combine(Local, "BarbershopReader");
    static readonly string Python = Path.Combine(Program, @"python\python.exe");
    static readonly string Log = Path.Combine(Data, "desktop-log.txt");

    Process? process;
    TextWriter? log;
    /// <summary>The program ended although nobody asked it to.</summary>
    public event Action? Stopped;
    public Uri? Address { get; private set; }

    /// <summary>Makes sure that no other copy of the app runs. <paramref name="mayClose"/> asks the person before one is closed.</summary>
    public async Task Prepare(Func<string, bool> mayClose)
    {
        if (IsFree(Ports[0])) return;
        var home = new Uri($"http://127.0.0.1:{Ports[0]}/");
        if (await Ask(new Uri(home, "api/reader")) is not { } about || !about.Contains("barbershop reader")) return;  // another program; Start takes another port
        if (!mayClose("Another copy of the app is still running.\n\nIf you have unsaved work or a PDF being read in it, finish and save that first.\n\nClose it and start this one?"))
            throw new StartProblem("Another copy of the app is still open. Finish and close it, then choose Try again.");
        try { using var _ = await Web.PostAsync(new Uri(home, "api/app/stop"), null); }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException) { }
        for (var i = 0; i < 40 && !IsFree(Ports[0]); i++) await Task.Delay(250);
        if (!IsFree(Ports[0])) throw new StartProblem("The other copy of the app could not be closed. Close its window, then choose Try again. Restarting the computer also helps.");
    }

    static async Task<string?> Ask(Uri address)
    {
        try { return await Web.GetStringAsync(address); }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException) { return null; }
    }

    public async Task Start(Action<string> tell)
    {
        var told = false;
        var port = Array.Find(Ports, IsFree);
        if (port == 0) throw new StartProblem("The app could not start, because other programs use all the connections it needs. Restarting the computer usually helps.");
        if (!File.Exists(Python)) throw Missing();
        var process = Hidden(Python, $"-X utf8 -u \"{Path.Combine(Program, @"app\serve.py")}\" --pages \"{Path.Combine(Program, @"app\dist")}\" --port {port} --tied");
        try { process.Start(); }
        catch (System.ComponentModel.Win32Exception e) { throw File.Exists(Python) ? new StartProblem("The app could not start one of its parts. A virus scanner may have blocked it: look at its recent messages, then try again.", $"{Python}\n{e.Message}") : Missing(); }
        this.process = process;
        var log = OpenLog();
        process.OutputDataReceived += (_, e) => Note(log, e.Data);
        process.ErrorDataReceived += (_, e) => Note(log, e.Data);
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();
        var address = new Uri($"http://127.0.0.1:{port}/");
        for (var began = Stopwatch.StartNew(); began.Elapsed < TimeSpan.FromMinutes(10); await Task.Delay(150))
        {
            if (!told && began.Elapsed > TimeSpan.FromSeconds(20))
            {
                told = true;
                tell("Still starting. " + Scanner);
            }
            if (process.HasExited) break;
            try
            {
                using var answer = await Web.GetAsync(new Uri(address, "api/app"));
                if (answer.IsSuccessStatusCode) { Watch(process); Address = address; return; }
            }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException) { }
        }
        await Stop();
        throw new StartProblem("The app could not start. Try again. If it keeps happening, copy the text below and send it on.", ReadLog());
    }

    static StartProblem Missing() => new("A part of the app is missing. A virus scanner has probably removed it: look at its recent messages or its quarantine first. Then install the app again.", Python);

    /// <summary>A new log for every start. The app also works without one, for example while another program reads the old one.</summary>
    TextWriter OpenLog()
    {
        log?.Dispose();
        try
        {
            Directory.CreateDirectory(Data);
            log = TextWriter.Synchronized(new StreamWriter(Log, false, new UTF8Encoding(false)) { AutoFlush = true });
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { log = TextWriter.Null; }
        return log;
    }

    static void Note(TextWriter log, string? line)
    {
        if (line == null) return;
        try { log.WriteLine(line); }
        catch (Exception e) when (e is ObjectDisposedException or IOException) { }  // the last words of a start that is over
    }

    void Watch(Process running)
    {
        running.EnableRaisingEvents = true;
        running.Exited += (_, _) => { if (process == running) Stopped?.Invoke(); };
    }

    /// <summary>Lets the program end by itself, which also ends a PDF that is being read.</summary>
    public async Task Stop()
    {
        if (process is not { } running) return;
        process = null;
        try
        {
            running.StandardInput.Close();
            if (!await Task.Run(() => running.WaitForExit(8000))) running.Kill();
        }
        catch (Exception e) when (e is InvalidOperationException or IOException or System.ComponentModel.Win32Exception) { }  // it has ended already
        Address = null;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern int GetCurrentPackageFamilyName(ref int length, StringBuilder name);

    /// <summary>The name that the Store gave the app, or null when it was installed in another way.</summary>
    static string? StorePackage()
    {
        var length = 256;
        var name = new StringBuilder(length);
        return GetCurrentPackageFamilyName(ref length, name) == 0 ? name.ToString() : null;
    }

    static string ReadLog()
    {
        try
        {
            using var file = new StreamReader(new FileStream(Log, FileMode.Open, FileAccess.Read, FileShare.ReadWrite));
            var words = file.ReadToEnd();
            return words.Length > 6000 ? words.Substring(words.Length - 6000) : words;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return ""; }
    }

    static bool IsFree(int port)
    {
        var listener = new TcpListener(IPAddress.Loopback, port) { ExclusiveAddressUse = true };
        try { listener.Start(); return true; }
        catch (SocketException) { return false; }
        finally { listener.Stop(); }
    }

    /// <summary>A program with an invisible console, which the programs it starts share. None of them can flash a black window.</summary>
    static Process Hidden(string program, string arguments)
    {
        var start = new ProcessStartInfo(program, arguments)
        {
            UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Program,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
            EnvironmentVariables = { ["BARBERSHOP_DATA"] = Data, ["PYTHONNOUSERSITE"] = "1" },
        };
        // Settings for another Python on this PC would make ours load the wrong files.
        foreach (var other in new[] { "PYTHONHOME", "PYTHONPATH", "PYTHONSTARTUP" }) start.EnvironmentVariables.Remove(other);
        return new Process { StartInfo = start };
    }
}

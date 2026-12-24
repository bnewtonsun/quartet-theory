using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;

namespace Barbershop;

/// <summary>Something went wrong that the person can read about. <see cref="Details"/> is for whoever helps them.</summary>
class StartProblem : Exception
{
    public readonly string Details;
    public StartProblem(string words, string details = "") : base(words) { Details = details; }
}

/// <summary>The app's own program (app/serve.py) and what it needs, all without a window of their own.</summary>
class Server
{
    // Settings such as the Claude key belong to the address, so it stays the same from one start to the next.
    // The first is also the ZIP version's, because two copies at once would mix up the songs sent to Synthesizer V.
    static readonly int[] Ports = { 8765, 8791, 8792, 8793 };
    const string Scanner = "A virus scanner may be checking the app, which can take several minutes the first time. If it asks, allow the app.";
    const int OtherCopyStays = 3;  // from start.ps1
    static readonly HttpClient Web = new(new HttpClientHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(5) };
    static readonly string Program = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    /// <summary>Where the downloaded parts and the settings are. A Store app has a folder of its own, which Windows removes together with it.</summary>
    public static readonly string Data = StorePackage() is { } package ? Path.Combine(Local, "Packages", package, "LocalCache", "Data") : Path.Combine(Local, "BarbershopReader");
    static readonly string Python = Path.Combine(Data, @"tools\env\Scripts\python.exe");
    static readonly string Log = Path.Combine(Data, "desktop-log.txt");

    Process? process, setup;
    /// <summary>The program ended although nobody asked it to.</summary>
    public event Action? Stopped;
    public Uri? Address { get; private set; }

    /// <summary>Installs or updates the music reading parts when that is needed.</summary>
    public async Task Prepare(Action<string> tell)
    {
        // Almost every start: there is nothing to install and no other copy to close, so no script has to run.
        if (IsFree(Ports[0]) && await Task.Run(IsInstalled)) return;
        var said = new List<string>();
        var script = Path.Combine(Program, @"reader\windows\start.ps1");
        var powershell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
        using var setup = this.setup = Hidden(powershell, $"-NoProfile -ExecutionPolicy Bypass -File \"{script}\" -SetupOnly");
        setup.StartInfo.EnvironmentVariables.Remove("PSModulePath");  // a newer PowerShell's folders, if the app was started from there, break this one
        void Hear(string? line)
        {
            if (string.IsNullOrWhiteSpace(line)) return;
            lock (said) said.Add(line!);
            tell(line!);
        }
        setup.OutputDataReceived += (_, e) => Hear(e.Data);
        setup.ErrorDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) lock (said) said.Add(e.Data); };
        setup.Start();
        setup.StandardInput.Close();
        setup.BeginOutputReadLine();
        setup.BeginErrorReadLine();
        var ended = Task.Run(() => setup.WaitForExit());
        // Installing a new part takes minutes on most PCs, so only a very long wait is worth a word.
        if (await Task.WhenAny(ended, Task.Delay(TimeSpan.FromMinutes(3))) != ended) tell("Still working. " + Scanner);
        await ended;
        this.setup = null;
        if (setup.ExitCode == 0) return;
        if (setup.ExitCode == OtherCopyStays) throw new StartProblem("Another copy of the app is still open. Finish and close it, then choose Try again.");
        lock (said) throw new StartProblem("The app could not be set up. Check the internet connection, then try again. If it keeps happening, copy the text below and send it on.", string.Join("\n", said));
    }

    /// <summary>Whether start.ps1 finished installing exactly what this version needs. It notes the hash of its list at the end.</summary>
    static bool IsInstalled()
    {
        var done = Path.Combine(Data, @"tools\installed.txt");
        if (!File.Exists(done) || !File.Exists(Python)) return false;
        using var list = File.OpenRead(Path.Combine(Program, @"reader\windows\requirements.lock"));
        using var sha = SHA256.Create();
        return File.ReadAllText(done).Trim().Equals(BitConverter.ToString(sha.ComputeHash(list)).Replace("-", ""), StringComparison.OrdinalIgnoreCase);
    }

    public async Task Start(Action<string> tell)
    {
        var told = false;
        var port = Array.Find(Ports, IsFree);
        if (port == 0) throw new StartProblem("The app could not start, because other programs use all the connections it needs. Restarting the computer usually helps.");
        process = Hidden(Python, $"-X utf8 -u \"{Path.Combine(Program, @"app\serve.py")}\" --pages \"{Path.Combine(Program, @"app\dist")}\" --port {port} --tied");
        Directory.CreateDirectory(Data);
        var log = TextWriter.Synchronized(new StreamWriter(Log, false, new UTF8Encoding(false)) { AutoFlush = true });
        process.OutputDataReceived += (_, e) => { if (e.Data != null) log.WriteLine(e.Data); };
        process.ErrorDataReceived += (_, e) => { if (e.Data != null) log.WriteLine(e.Data); };
        process.Start();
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
            if (process.HasExited) { log.Dispose(); break; }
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

    void Watch(Process running)
    {
        running.EnableRaisingEvents = true;
        running.Exited += (_, _) => { if (process == running) Stopped?.Invoke(); };
    }

    /// <summary>Lets the program end by itself, which also ends a PDF that is being read.</summary>
    public async Task Stop()
    {
        if (setup is { } half)  // with the installer it started; the next start does the rest
        {
            using var end = Hidden(Path.Combine(Environment.SystemDirectory, "taskkill.exe"), $"/PID {half.Id} /T /F");
            end.Start();
            await Task.Run(() => end.WaitForExit(8000));
        }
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
        catch (IOException) { return ""; }
    }

    static bool IsFree(int port)
    {
        var listener = new TcpListener(IPAddress.Loopback, port) { ExclusiveAddressUse = true };
        try { listener.Start(); return true; }
        catch (SocketException) { return false; }
        finally { listener.Stop(); }
    }

    /// <summary>A program with an invisible console, which the programs it starts share. None of them can flash a black window.</summary>
    static Process Hidden(string program, string arguments) => new()
    {
        StartInfo = new ProcessStartInfo(program, arguments)
        {
            UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Program,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
            EnvironmentVariables = { ["BARBERSHOP_DATA"] = Data },  // for start.ps1 and serve.py
        },
    };
}

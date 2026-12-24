using System;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace Barbershop;

/// <summary>Starts the app once. Starting it again brings its window to the front and hands over the file to open.</summary>
static class Program
{
    public const string Name = "Quartet Workshop";
    const string Only = "BarbershopChords";  // desktop/installer.nsi looks for the same name to see whether the app is running

    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int process);

    [STAThread]
    static void Main(string[] arguments)
    {
        var file = arguments.Length > 0 && File.Exists(arguments[0]) ? Path.GetFullPath(arguments[0]) : null;
        using var only = new Mutex(true, Only, out var first);
        if (!first) { HandOver(file); return; }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using var window = new MainWindow(file);
        new Thread(() => Listen(window)) { IsBackground = true }.Start();
        Application.Run(window);
    }

    static string PipeName => Only + System.Diagnostics.Process.GetCurrentProcess().SessionId;

    static void HandOver(string? file)
    {
        try
        {
            AllowSetForegroundWindow(-1);
            using var pipe = new NamedPipeClientStream(".", PipeName, PipeDirection.Out);
            pipe.Connect(5000);
            using var words = new StreamWriter(pipe);
            words.WriteLine(file ?? "");
        }
        catch (Exception e) when (e is IOException or TimeoutException or UnauthorizedAccessException)
        {
            MessageBox.Show("Quartet Workshop is still closing. Try again in a moment.", Name);
        }
    }

    static void Listen(MainWindow window)
    {
        while (true)
        {
            try
            {
                using var pipe = new NamedPipeServerStream(PipeName, PipeDirection.In);
                pipe.WaitForConnection();
                using var words = new StreamReader(pipe);
                var file = words.ReadLine();
                window.BeginInvoke(new Action(() => window.ComeForward(string.IsNullOrEmpty(file) ? null : file)));
            }
            catch (IOException) { Thread.Sleep(200); }
            catch (InvalidOperationException) { return; }  // the window is gone
        }
    }
}

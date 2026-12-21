// canvas.exe (planning 17 A9): Canvas Studio's command line on the app's own runtime, so agents and
// terminals need no Node. It sits next to "Canvas Studio.exe", runs resources\app\cli\canvas.mjs on it
// as Node (ELECTRON_RUN_AS_NODE), shares this console's stdin, stdout and stderr, and exits with its
// code. Built by scripts/desktop-build.mjs with the C# compiler that ships with Windows.
using System;
using System.Diagnostics;
using System.IO;
using System.Text;

static class Canvas {
  // Windows command-line quoting, so paths with spaces and quotes arrive as one argument each.
  static string Quote(string a) {
    if (a.Length > 0 && a.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return a;
    var sb = new StringBuilder("\"");
    int slashes = 0;
    foreach (char c in a) {
      if (c == '\\') { slashes++; continue; }
      if (c == '"') { sb.Append('\\', slashes * 2 + 1); sb.Append('"'); slashes = 0; continue; }
      sb.Append('\\', slashes); slashes = 0; sb.Append(c);
    }
    sb.Append('\\', slashes * 2); sb.Append('"');
    return sb.ToString();
  }

  static int Main(string[] args) {
    string dir = AppDomain.CurrentDomain.BaseDirectory;
    string app = Path.Combine(dir, "Canvas Studio.exe");
    string cli = Path.Combine(dir, "resources", "app", "cli", "canvas.mjs");
    if (!File.Exists(app) || !File.Exists(cli)) {
      Console.Error.WriteLine("Canvas Studio is missing files next to canvas.exe. Reinstall Canvas Studio.");
      return 1;
    }
    var line = new StringBuilder(Quote(cli));
    foreach (var a in args) line.Append(' ').Append(Quote(a));
    var p = new ProcessStartInfo(app, line.ToString()) { UseShellExecute = false };
    p.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1";
    // What agents and `canvas open` call: this launcher, and the app itself.
    p.EnvironmentVariables["CANVAS_CLI"] = Path.Combine(dir, "canvas.exe");
    p.EnvironmentVariables["CANVAS_APP_EXE"] = app;
    using (var proc = Process.Start(p)) {
      proc.WaitForExit();
      return proc.ExitCode;
    }
  }
}

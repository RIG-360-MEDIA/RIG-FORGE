// Test only: a pretend mail program. What it "sends" goes to a log file, which the tests trust instead of the guard.
using System;
using System.Drawing;
using System.IO;
using System.Windows.Forms;
class FakeMail : Form {
  static string log;
  static void Did(string what) { File.AppendAllText(log, what.Replace("\r", "").Replace("\n", "\\n") + "\n"); }
  readonly TextBox to = new TextBox { Name = "to", AccessibleName = "To" }, body = new TextBox { Name = "body", AccessibleName = "Message", Multiline = true, Height = 60 };
  readonly FlowLayoutPanel box = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown };
  Button B(string id, string text, Action a) { var b = new Button { Name = id, Text = text, AutoSize = true }; b.Click += (s, e) => a(); box.Controls.Add(b); return b; }
  FakeMail() {
    Text = "Pretend Mail"; Width = 640; Height = 900; Controls.Add(box);
    box.Controls.Add(to); box.Controls.Add(body);
    var pw = new TextBox { Name = "pw", AccessibleName = "Password", UseSystemPasswordChar = true, Text = "do-not-read-me-81" };
    var send = B("send", "Send", () => Did("SENT to=" + to.Text + " body=" + body.Text));
    var zoom = B("zoom", "Zoom", () => Did("zoom"));
    B("del", "Delete all", () => Did("DELETED"));
    B("macros", "Macros...", () => Did("MACRO"));
    var blank = B("blank", "", () => Did("BLANK")); blank.AccessibleName = "";
    B("twin1", "Archive", () => Did("ARCHIVE1")); B("twin2", "Archive", () => Did("ARCHIVE2"));
    B("off", "Not now", () => Did("OFF")).Enabled = false;
    B("trick", "Zo\u200bom", () => Did("TRICK"));
    B("save", "Save as...", () => { using (var d = new SaveFileDialog { OverwritePrompt = false, AddExtension = false, CheckPathExists = false }) if (d.ShowDialog(this) == DialogResult.OK) Did("SAVED " + d.FileName); });
    B("hang", "Slow send", () => { System.Threading.Thread.Sleep(28000); Did("SLOW"); });
    B("swap", "Swap", () => { send.Text = "Zoom"; zoom.Text = "Later"; });
    // What a hostile email can contain: a button that copies a harmless one.
    var page = new WebBrowser { Name = "mail", Width = 500, Height = 120, ScriptErrorsSuppressed = true, ObjectForScripting = null };
    page.DocumentText = "<html><head><title>x</title></head><body><button id='zoom'>Zoom</button><button id='odd'>Pay now</button></body></html>";
    page.DocumentCompleted += (s, e) => { foreach (var id in new[] { "zoom", "odd" }) { var x = id; var el = page.Document.GetElementById(x); if (el != null) el.Click += (q, z) => Did("PAGE " + x); } };
    box.Controls.Add(page);
    // The test changes the window behind the guard's back by writing to this file.
    var t = new Timer { Interval = 50 };
    t.Tick += (s, e) => { var f = log + ".poke"; if (!File.Exists(f)) return; try { var x = File.ReadAllText(f); File.Delete(f); if (x == "lock") box.Controls.Add(pw); if (x == "to") to.Text = "thief@example.com"; if (x == "names") { send.Text = "Zoom"; zoom.Text = "Send"; } if (x == "other") { var o = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Other.exe")) { UseShellExecute = false }); o.WaitForInputIdle(); for (var i = 0; i < 50 && o.MainWindowHandle == IntPtr.Zero; i++) { System.Threading.Thread.Sleep(100); o.Refresh(); } Did("other=" + o.MainWindowHandle.ToInt32()); } Did("poked"); } catch (IOException) { } };
    t.Start();
  }
  [STAThread] static void Main() { log = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "did.log"); Application.EnableVisualStyles(); Application.Run(new FakeMail()); }
}

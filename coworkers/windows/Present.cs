// Forge Helper: whose turn it is on this PC. Nothing happens on a locked screen or while Windows asks something. When the
// person touches the program a coworker works in, the coworker lets go. A strip on the screen says who works, with Stop.
//
// The helper never sends keys or mouse moves itself, so every touch is the person's. It only asks Windows when the last
// touch was and which window it fell on. It never sees which key it was.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class Present {
  [DllImport("user32.dll", SetLastError = true)] static extern IntPtr OpenInputDesktop(int flags, bool inherit, uint access);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr h, int what, StringBuilder s, int len, out int need);
  [DllImport("wtsapi32.dll", CharSet = CharSet.Unicode)] static extern bool WTSQuerySessionInformation(IntPtr server, int session, int what, out IntPtr buf, out int bytes);
  [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr p);
#if LAB
  public static volatile string labScreen; // the test cannot lock the real screen, so it says what the screen shall be
#endif

  static bool Locked() {
    IntPtr p; int n;
    if (!WTSQuerySessionInformation(IntPtr.Zero, -1, 25, out p, out n)) return false; // 25 = all facts about this session
    try { return n >= 20 && Marshal.ReadInt32(p) == 1 && Marshal.ReadInt32(p, 16) == 0; } finally { WTSFreeMemory(p); }
  }
  /// open, locked, or permission: Windows shows its own question on a screen no program can touch.
  public static string Screen() {
#if LAB
    if (labScreen != null) return labScreen;
#endif
    if (Locked()) return "locked";
    var h = OpenInputDesktop(0, false, 1);
    if (h == IntPtr.Zero) return "permission";
    try {
      var s = new StringBuilder(256); int need;
      if (!GetUserObjectInformation(h, 2, s, 512, out need)) return "permission";
      return s.ToString() == "Default" ? "open" : s.ToString() == "Screen-saver" ? "locked" : "permission";
    } finally { CloseDesktop(h); }
  }
  public static void MustBeOpen() {
    var s = Screen();
    if (s != "open") throw new Refused(s == "locked" ? "pc-is-locked" : "windows-asks-something");
  }
}

/// Did the person touch the program a coworker is working in?
static class Hands {
  [StructLayout(LayoutKind.Sequential)] struct Last { public int size; public uint at; }
  [StructLayout(LayoutKind.Sequential)] struct Pt { public int x, y; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref Last l);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Pt p);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Pt p);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int k);
  const int EveryMs = 60, QuietMs = 5000, WatchMs = 90000;
  static readonly object gate = new object();
  static readonly Dictionary<int, DateTime> touched = new Dictionary<int, DateTime>(); // program (process) -> last touch
  static readonly HashSet<int> watched = new HashSet<int>();
  static DateTime until;
  static Thread eye;
  public static Action<int> onTouch = x => { };

  static uint Tick() { var l = new Last(); l.size = Marshal.SizeOf(l); return GetLastInputInfo(ref l) ? l.at : 0; }
  static int Owner(IntPtr h) { int pid; return h != IntPtr.Zero && Win.GetWindowThreadProcessId(h, out pid) != 0 ? pid : 0; }

  /// Called with every step in a program. Between the steps it goes on watching for a while.
  public static void Watch(int pid) {
    lock (gate) {
      watched.Add(pid);
      until = DateTime.UtcNow.AddMilliseconds(WatchMs);
      if (eye != null && eye.IsAlive) return;
      eye = new Thread(Look) { IsBackground = true, Name = "hands" };
      eye.Start();
    }
  }
  static void Look() {
    Pt was; GetCursorPos(out was);
    for (var last = Tick(); ; Thread.Sleep(EveryMs)) {
      lock (gate) if (DateTime.UtcNow > until) { watched.Clear(); touched.Clear(); eye = null; return; }
#if LAB
      continue; // whoever sits at this PC is not part of the test: it says itself when somebody "touches" the program
#else
      var now = Tick();
      if (now == last) continue;
      last = now;
      Pt at; GetCursorPos(out at);
      // The mouse is meant for the window under it, keys for the one in front.
      var mouse = at.x != was.x || at.y != was.y || GetAsyncKeyState(1) < 0 || GetAsyncKeyState(2) < 0;
      was = at;
      Touched(Owner(mouse ? WindowFromPoint(at) : GetForegroundWindow()));
#endif
    }
  }
  public static void Touched(int pid) {
    lock (gate) { if (!watched.Contains(pid)) return; touched[pid] = DateTime.UtcNow; }
    onTouch(pid);
  }
  /// Before every change in a program. After a touch the coworker has to look again first.
  public static void MustBeFree(int pid) { lock (gate) if (touched.ContainsKey(pid)) throw new Refused("person-took-over"); }
  /// A look counts as "again" only when the person has let go for a few seconds.
  public static void Looked(int pid) { lock (gate) { DateTime t; if (touched.TryGetValue(pid, out t) && (DateTime.UtcNow - t).TotalMilliseconds >= Quiet) touched.Remove(pid); } }
  static int Quiet {
    get {
#if LAB
      return 1200;
#else
      return QuietMs;
#endif
    }
  }
}

/// The strip at the top of the screen. It takes no clicks and no focus; only Stop next to it does.
static class Banner {
  class Strip : Form {
    readonly bool through;
    public Strip(bool through) {
      this.through = through;
      FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; TopMost = true;
      Font = new Font("Segoe UI", 10); AutoScaleMode = AutoScaleMode.Dpi;
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
      get { var p = base.CreateParams; p.ExStyle |= 0x08000000 | 0x80 | 0x8 | (through ? 0x20 | 0x80000 : 0); return p; } // no focus, no taskbar, on top; the text lets clicks through
    }
  }
  const int StayMs = 4000, BackMs = 2500;
  static readonly object gate = new object();
  static Strip text, stop;
  static Label words;
  static Button button;
  static System.Windows.Forms.Timer timer;
  static volatile string job = "";
  static int stays;
  public static Action<string> onStop = x => { };

  static void Ready() {
    lock (gate) {
      if (text != null) return;
      var up = new ManualResetEvent(false);
      var t = new Thread(() => {
        text = new Strip(true) { BackColor = Color.FromArgb(28, 44, 66), ForeColor = Color.White, Opacity = 0.94, AccessibleName = "Forge is working", Text = "Forge is working" };
        words = new Label { AutoSize = true, Padding = new Padding(16, 9, 16, 9), ForeColor = Color.White }; text.Controls.Add(words);
        stop = new Strip(false) { BackColor = Color.White, Text = "Stop Forge" };
        button = new Button { Text = "Stop", AutoSize = true, Dock = DockStyle.Fill, FlatStyle = FlatStyle.Flat, BackColor = Color.White, ForeColor = Color.FromArgb(168, 32, 26), Font = new Font("Segoe UI Semibold", 10), AccessibleName = "Stop what the coworker does on this PC" };
        button.Click += (a, b) => { var j = job; Say("Stopped. Nothing more is done here for this job.", BackMs, false); onStop(j); };
        stop.Controls.Add(button);
        timer = new System.Windows.Forms.Timer { Interval = 200 };
        timer.Tick += (a, b) => { stays -= timer.Interval; if (stays <= 0) { text.Hide(); stop.Hide(); timer.Stop(); } };
        var h = text.Handle; h = stop.Handle; h = button.Handle; // made here, so this thread owns them
        up.Set();
        Application.Run();
      }) { IsBackground = true, Name = "banner" };
      t.SetApartmentState(ApartmentState.STA);
      t.Start();
      up.WaitOne(10000);
    }
  }
  static void Say(string what, int ms, bool withStop) {
    words.Text = what; stays = ms;
    var screen = System.Windows.Forms.Screen.PrimaryScreen.WorkingArea;
    text.ClientSize = words.PreferredSize; stop.ClientSize = new Size(84, text.Height);
    text.Location = new Point(screen.Left + (screen.Width - text.Width - stop.Width) / 2, screen.Top + 8);
    stop.Location = new Point(text.Right, text.Top);
    if (!text.Visible) text.Show();
    if (withStop && !stop.Visible) stop.Show();
    if (!withStop) stop.Hide();
    timer.Stop(); timer.Start();
  }
  static void On(Action a) { Ready(); try { text.BeginInvoke(a); } catch (InvalidOperationException) { } } // the PC is shutting down
  public static void Working(string jobId, string who, string doing) { job = jobId; On(() => Say((who == null || who.Trim() == "" ? "A Forge coworker" : who.Length > 40 ? who.Substring(0, 40) : who) + " " + doing, StayMs, true)); }
  public static void YoursAgain() { On(() => Say("You have it back. The coworker has let go.", BackMs, false)); }
  /// The same as pressing Stop, for the tray and the helper's window.
  public static void Stop() { var j = job; if (j != "") On(() => { Say("Stopped. Nothing more is done here for this job.", BackMs, false); onStop(j); }); }
#if LAB
  public static object Lab(bool press) {
    Ready();
    return text.Invoke((Func<object>)(() => { if (press) button.PerformClick(); return new { text = words.Text, shown = text.Visible, stop = stop.Visible, through = (GetWindowLong(text.Handle, -20) & 0x20) != 0, focus = (GetWindowLong(text.Handle, -20) & 0x08000000) == 0 }; }));
  }
  [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(IntPtr h, int i);
#endif
}

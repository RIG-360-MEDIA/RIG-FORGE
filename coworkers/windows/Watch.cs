// Learning by watching, for one program the person ticked. They start it in the helper's own window and end it there.
// Windows tells us which control was pressed or filled; what was typed is never asked for. No keys and no screen are
// recorded. Nothing leaves this PC until they press Finish. It stops by itself after half an hour.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using UIA;

class Step { public string how; public string what; public string where; }

class Watch : IUIAutomationEventHandler, IUIAutomationPropertyChangedEventHandler {
  const int Invoked = 20009, Selected = 20012, TextChanged = 20015, Toggled = 30086, Value = 30045, Focus = 30008, MaxSteps = 300, LongestMs = 30 * 60000;
  static readonly string[] Boxes = { "edit", "document", "combobox", "spinner" };
  /// The one list of names of secret fields, also for what a coworker may read in a window.
  public static readonly Regex Secret = new Regex(@"\b(otp|cvv|cvc|m?pin(?!\s*code)|pass\s?code|pass\s?word|card (no|number)|aadhaar)\b", RegexOptions.IgnoreCase);
  [StructLayout(LayoutKind.Sequential)] struct Last { public int size; public uint time; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref Last l);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern bool GetPhysicalCursorPos(out tagPOINT p);
  const int LeftButton = 1, RightButton = 2, SwappedButtons = 23;
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int what);

  readonly CUIAutomation8 uia = new CUIAutomation8();
  readonly IUIAutomationCacheRequest facts;
  readonly Config cfg; readonly string id;
  readonly List<Step> steps = new List<Step>();
  readonly HashSet<IntPtr> windows = new HashSet<IntPtr>();
  readonly ManualResetEvent stop = new ManualResetEvent(false);
  readonly Thread thread;
  public readonly string place;
  public Action onStep = () => { };

  public Watch(Config c, string id, string name) {
    new Guard(c); // the same checks as for a coworker: only a ticked, tested program
    if (!c.programs.Any(p => p.id == id)) throw new Refused("program-not-allowed");
    cfg = c; this.id = id; place = name;
    facts = uia.CreateCacheRequest();
    foreach (var f in Fact.All) if (f != Fact.Value) facts.AddProperty(f); // the words in a box are not even fetched
    facts.AddProperty(Focus);
    steps.Add(new Step { how = "open", what = "", where = name });
    thread = new Thread(Loop) { IsBackground = true };
    thread.SetApartmentState(ApartmentState.MTA);
    thread.Start();
  }
  public int Count { get { lock (steps) return steps.Count; } }
  public Step[] End() { stop.Set(); thread.Join(10000); lock (steps) return steps.ToArray(); }

  bool Mine(IntPtr h) {
    int pid;
    if (Win.GetWindowThreadProcessId(h, out pid) == 0) return false;
    var path = Win.PathOf(pid);
    var p = cfg.programs.First(x => x.id == id);
    return path != null && string.Equals(System.IO.Path.GetFullPath(p.path), path, StringComparison.OrdinalIgnoreCase) && !Win.Elevated(pid);
  }
  void Loop() {
    var until = DateTime.UtcNow.AddMilliseconds(LongestMs);
    do {
      foreach (var h in Win.Tops()) if (!windows.Contains(h) && Mine(h)) {
        windows.Add(h);
        try {
          var e = uia.ElementFromHandle(h);
          foreach (var ev in new[] { Invoked, Selected, TextChanged }) uia.AddAutomationEventHandler(ev, e, TreeScope.TreeScope_Subtree, facts, this);
          uia.AddPropertyChangedEventHandler(e, TreeScope.TreeScope_Subtree, facts, this, new[] { Toggled, Value });
        } catch (COMException) { } // closed again already
      }
      Presses(400);
    } while (!stop.WaitOne(0) && DateTime.UtcNow < until);
    try { uia.RemoveAllEventHandlers(); } catch (COMException) { }
  }

  bool down;
  /// Many programs do not tell Windows about a press, so the thing under the mouse is looked up when its button goes down.
  void Presses(int ms) {
    var key = GetSystemMetrics(SwappedButtons) != 0 ? RightButton : LeftButton;
    for (var end = Environment.TickCount + ms; Environment.TickCount - end < 0 && !stop.WaitOne(20);) {
      var state = GetAsyncKeyState(key); var now = (state & 0x8000) != 0;
      if ((now || (state & 1) != 0) && !down) { tagPOINT p; if (GetPhysicalCursorPos(out p)) PressAt(p.x, p.y); }
      down = now;
    }
  }
  /// Only inside the one program: what lies elsewhere is not even read.
  public void PressAt(int x, int y) {
    try {
      var e = uia.ElementFromPointBuildCache(new tagPOINT { x = x, y = y }, facts);
      var path = Win.PathOf((int)e.GetCachedPropertyValue(Fact.Process));
      if (path == null || !string.Equals(System.IO.Path.GetFullPath(cfg.programs.First(p => p.id == id).path), path, StringComparison.OrdinalIgnoreCase)) return;
      for (var n = 0; e != null && n < 4; n++) {
        var type = (int)e.GetCachedPropertyValue(Fact.Type) - 50000;
        if (type >= 0 && type < Item.Roles.Length && Boxes.Contains(Item.Roles[type])) return; // a click into a box is not a step; filling it is
        if (new[] { Fact.CanInvoke, Fact.CanSelect, Fact.CanExpand }.Any(f => true.Equals(e.GetCachedPropertyValue(f)))) { Add(e, Invoked); return; }
        if (true.Equals(e.GetCachedPropertyValue(Fact.CanToggle))) return; // told as ticked or unticked
        e = uia.ControlViewWalker.GetParentElementBuildCache(e, facts);
      }
    } catch (COMException) { } catch (InvalidCastException) { } catch (ArgumentException) { }
  }

  /// A program also changes things by itself. Only what follows a key or click of the person counts.
  static bool ByPerson() {
#if LAB
    return true;
#else
    var l = new Last { size = Marshal.SizeOf(typeof(Last)) };
    return GetLastInputInfo(ref l) && unchecked((uint)Environment.TickCount - l.time) < 1500;
#endif
  }
  static bool Focused(IUIAutomationElement e) {
#if LAB
    return true; // nothing has the keyboard on the hidden desktop of a test
#else
    return true.Equals(e.GetCachedPropertyValue(Focus));
#endif
  }
  void Add(IUIAutomationElement e, int what) {
    if (stop.WaitOne(0) || !ByPerson()) return;
    try {
      var type = (int)e.GetCachedPropertyValue(Fact.Type) - 50000;
      var role = type >= 0 && type < Item.Roles.Length ? Item.Roles[type] : "control";
      var name = (e.GetCachedPropertyValue(Fact.Name) as string ?? "").Trim();
      var box = Boxes.Contains(role);
      if (true.Equals(e.GetCachedPropertyValue(Fact.Password)) || Secret.IsMatch(name + " " + e.GetCachedPropertyValue(Fact.Id))) return;
      string how;
      if (what == Toggled) how = (e.GetCurrentPropertyValue(Toggled) as int? ?? 0) == 1 ? "tick" : "untick";
      else if (what == Value || what == TextChanged) { if (!box || !Focused(e)) return; how = "fill"; if (role == "document" || name == "") name = "the " + (role == "document" ? "document" : "box"); }
      else how = what == Selected ? "choose" : "press";
      if (name == "") return;
      lock (steps) {
        var last = steps[steps.Count - 1];
        // One press can be told twice, and every letter typed is one more change of the same box.
        if (steps.Count >= MaxSteps || (last.what == name && ((how == "fill" && last.how == "fill") || (how != "fill" && last.how != "fill" && (DateTime.UtcNow - lastAt).TotalMilliseconds < 600)))) { lastAt = DateTime.UtcNow; return; }
        steps.Add(new Step { how = how, what = name.Length > 160 ? name.Substring(0, 160) : name, where = role });
        lastAt = DateTime.UtcNow;
      }
      onStep();
    } catch (COMException) { } catch (InvalidCastException) { } catch (ArgumentException) { } // gone before it could be read
  }
  DateTime lastAt;
  void IUIAutomationEventHandler.HandleAutomationEvent(IUIAutomationElement e, int ev) { Add(e, ev); }
  void IUIAutomationPropertyChangedEventHandler.HandlePropertyChangedEvent(IUIAutomationElement e, int property, object value) { Add(e, property); }
}

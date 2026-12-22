// The Windows guard (T06, guard 7). It reads and works programs on the allowed list, and nothing else.
//
// Rules that keep it safe:
//  * It never fakes keys or mouse moves, so nothing can land in the wrong window. It works one named control at a time.
//  * A control is free only when the program's own tested list says so, and never when it sits inside a document or page,
//    because that content is written by strangers. Everything else needs a yes, or the person presses it.
//  * A yes covers the exact window as it was shown: every field is read again just before the press.
//  * No browsers, terminals, settings, remote tools, password managers or programs run as administrator, whatever the list says.
//
// Speaks JSON lines: one request in, one answer out. Built with the compiler that is part of Windows (C# 5).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;

class Refused : Exception { public Refused(string why) : base(why) { } }

class Program_ { public string id; public string path; public string level; public string[] free; public string[] never; }
class Config { public Program_[] programs; public string[] folders; }

static class Never {
  // By file name and by the name built into the file, so a renamed copy is still caught.
  static readonly HashSet<string> Names = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
    "chrome","msedge","firefox","brave","opera","vivaldi","iexplore","cmd","powershell","powershell_ise","pwsh","windowsterminal","wt","conhost","openconsole","bash","wsl","mintty","python","pythonw","node","wscript","cscript","mshta",
    "explorer","control","systemsettings","mmc","regedit","reg","taskmgr","rundll32","regsvr32","msiexec","installutil","msbuild","csc","schtasks","taskschd","iexpress","odbcad32","perfmon","eventvwr","gpedit","secpol","certmgr","credwiz",
    "mstsc","anydesk","teamviewer","rustdesk","vncviewer","msra","quickassist","putty","winscp","1password","bitwarden","keepass","keepassxc","lastpass","dashlane","credentialuibroker","consent","logonui","lsass","code","devenv","forgehelper","guard","osk","magnify","narrator"
  };
  public static bool Is(string path) {
    if (Names.Contains(Path.GetFileNameWithoutExtension(path))) return true;
    try {
      var v = FileVersionInfo.GetVersionInfo(path);
      foreach (var n in new[] { v.OriginalFilename, v.InternalName }) {
        if (string.IsNullOrEmpty(n)) continue;
        var b = Regex.Replace(n.Trim(), @"(\.exe)?(\.mui)?$", "", RegexOptions.IgnoreCase);
        if (Names.Contains(b)) return true;
      }
    } catch (FileNotFoundException) { return true; }
    return false;
  }
}

static class Win {
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder name, ref int size);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr h, int access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int cls, out int info, int len, out int ret);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out int pid);

  public static string PathOf(int pid) {
    var h = OpenProcess(0x1000, false, pid);
    if (h == IntPtr.Zero) return null;
    try { var s = new StringBuilder(1024); var n = s.Capacity; return QueryFullProcessImageName(h, 0, s, ref n) ? s.ToString() : null; }
    finally { CloseHandle(h); }
  }
  /// True when it runs as administrator, or when that cannot be found out.
  public static bool Elevated(int pid) {
    var h = OpenProcess(0x1000, false, pid);
    if (h == IntPtr.Zero) return true;
    IntPtr t;
    try {
      if (!OpenProcessToken(h, 8, out t)) return true;
      try { int e, r; return !GetTokenInformation(t, 20, out e, 4, out r) || e != 0; } finally { CloseHandle(t); }
    } finally { CloseHandle(h); }
  }
}

static class Folders {
  /// The full path if it is a plain file inside an approved folder; otherwise a refusal.
  public static string Check(string raw, string[] allowed) {
    if (string.IsNullOrEmpty(raw) || raw.Length > 240 || raw.Any(c => char.IsControl(c) || "\"<>|?*".IndexOf(c) >= 0)) throw new Refused("bad-file-name");
    if (!Regex.IsMatch(raw, @"^[A-Za-z]:\\") || raw.IndexOf(':', 2) >= 0) throw new Refused("bad-file-name"); // no network paths, no hidden streams
    if (raw.Split('\\').Any(p => p != p.TrimEnd('.', ' ') || p.Contains("~"))) throw new Refused("bad-file-name"); // dots, spaces and short names hide the real one
    var full = Path.GetFullPath(raw);
    if (!allowed.Any(a => full.StartsWith(Path.GetFullPath(a).TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase))) throw new Refused("folder-not-approved");
    if (Regex.IsMatch(full, @"\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|msi|scr|pif|lnk|url|reg|dll|cpl|jar|py|docm|dotm|xlsm|xltm|xlam|pptm|ppam)$", RegexOptions.IgnoreCase)) throw new Refused("file-can-run");
    for (var d = full; d != null; d = Path.GetDirectoryName(d)) {
      if ((File.Exists(d) || Directory.Exists(d)) && (File.GetAttributes(d) & FileAttributes.ReparsePoint) != 0) throw new Refused("folder-not-approved"); // a link to somewhere else
    }
    return full;
  }
}

class Item {
  public AutomationElement el; public string key, name, role, id, value; public bool content, password, enabled, fileBox;
}

class Guard {
  const int MaxItems = 600, MaxDepth = 40, MaxText = 20000, PressMs = 10000;
  static readonly Regex Runs = new Regex(@"macro|visual basic|developer|command (line|prompt)|\bscripts?\b|\badd-?ins?\b|\brun\b(?! spell)|object|\bdde\b|hyperlink", RegexOptions.IgnoreCase);
  readonly Config cfg;
  public Guard(Config c) {
    cfg = c;
    foreach (var p in c.programs) {
      if (p.level != "full" && p.level != "person") throw new Refused("bad-level");
      if (Never.Is(p.path)) throw new Refused("never-allowed: " + p.id);
      if (!AdminOnly(p.path)) throw new Refused("not-installed-for-everyone: " + p.id);
    }
  }
  /// Only an administrator can change files here, so the program at this path is the one that was tested.
  static bool AdminOnly(string path) {
#if LAB
    return true;
#else
    var roots = new[] { Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), Environment.GetFolderPath(Environment.SpecialFolder.System) };
    var full = Path.GetFullPath(path);
    return roots.Any(r => !string.IsNullOrEmpty(r) && full.StartsWith(r.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase));
#endif
  }

  Program_ Allowed(int pid) {
    var path = Win.PathOf(pid);
    if (path == null) throw new Refused("program-not-allowed");
    var p = cfg.programs.FirstOrDefault(x => string.Equals(Path.GetFullPath(x.path), path, StringComparison.OrdinalIgnoreCase));
    if (p == null || Never.Is(path)) throw new Refused("program-not-allowed");
    if (Win.Elevated(pid)) throw new Refused("runs-as-administrator");
    return p;
  }

  public object Start(string id, string file) {
    var p = cfg.programs.FirstOrDefault(x => x.id == id);
    if (p == null) throw new Refused("program-not-allowed");
    var args = "";
    if (file != null) { var f = Folders.Check(file, cfg.folders); if (!File.Exists(f)) throw new Refused("no-such-file"); args = "\"" + f + "\""; }
    var proc = Process.Start(new ProcessStartInfo(p.path, args) { UseShellExecute = false, WorkingDirectory = cfg.folders[0] });
    return new { started = proc.Id };
  }

  public object Windows() {
    var list = new List<object>();
    foreach (AutomationElement w in AutomationElement.RootElement.FindAll(TreeScope.Children, Condition.TrueCondition)) {
      try { var p = Allowed(w.Current.ProcessId); list.Add(new { window = w.Current.NativeWindowHandle, program = p.id, title = Clip(w.Current.Name) }); }
      catch (Refused) { } // not on the list: its title is not told either
      catch (ElementNotAvailableException) { }
    }
    return new { windows = list };
  }

  static string Clip(string s) { return s == null ? "" : s.Length > MaxText ? s.Substring(0, MaxText) : s; }
  static string Role(AutomationElement e) { return e.Current.ControlType.ProgrammaticName.Replace("ControlType.", "").ToLowerInvariant(); }

  AutomationElement Open(int handle, out Program_ p) {
    int pid;
    if (!Win.IsWindow(new IntPtr(handle)) || Win.GetWindowThreadProcessId(new IntPtr(handle), out pid) == 0) throw new Refused("window-gone");
    p = Allowed(pid);
    return AutomationElement.FromHandle(new IntPtr(handle));
  }

  /// Every control in the window. Complete or refused: a yes must never cover a part nobody saw.
  List<Item> Read(AutomationElement root, Program_ p) {
    var items = new List<Item>();
    var pid = root.Current.ProcessId;
    Action<AutomationElement, int, bool, bool> walk = null;
    walk = (e, depth, content, box) => {
      if (depth > MaxDepth || items.Count >= MaxItems) throw new Refused("window-too-big");
      if (e.Current.ProcessId != pid && Win.PathOf(e.Current.ProcessId) != Win.PathOf(pid)) throw new Refused("mixed-window"); // another program drawn inside this one
      var i = new Item { el = e, role = Role(e), name = Clip(e.Current.Name), id = e.Current.AutomationId ?? "", enabled = e.Current.IsEnabled, password = e.Current.IsPassword, content = content };
      box = box || (e.Current.ClassName == "#32770" && IsFileBox(e));
      i.fileBox = box;
      object v;
      if (i.password) i.value = null;
      else if (e.TryGetCurrentPattern(ValuePattern.Pattern, out v)) i.value = Whole(((ValuePattern)v).Current.Value);
      else if (e.TryGetCurrentPattern(TextPattern.Pattern, out v)) i.value = Whole(((TextPattern)v).DocumentRange.GetText(MaxText + 1));
      if (e.TryGetCurrentPattern(TogglePattern.Pattern, out v)) i.value = ((TogglePattern)v).Current.ToggleState.ToString();
      i.key = items.Count.ToString();
      items.Add(i);
      var inside = content || i.role == "document";
      for (var c = TreeWalker.ControlViewWalker.GetFirstChild(e); c != null; c = TreeWalker.ControlViewWalker.GetNextSibling(c)) walk(c, depth + 1, inside, box);
    };
    walk(root, 0, false, false);
    return items;
  }
  static string Whole(string s) { if (s != null && s.Length > MaxText) throw new Refused("window-too-big"); return s; }
  static bool IsFileBox(AutomationElement dialog) {
    foreach (var id in new[] { "1148", "1001", "FileNameControlHost" }) if (dialog.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.AutomationIdProperty, id)) != null) return true;
    return false;
  }

  /// One fingerprint for the whole window: titles, controls and what is in them.
  static string Print(AutomationElement w, List<Item> items) {
    var sb = new StringBuilder(new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Serialize(items.Select(i => new object[] { i.role, i.name, i.id, i.password ? "hidden" : i.value, i.enabled, i.content }).ToArray()));
    sb.Append('\n').Append(w.Current.NativeWindowHandle).Append('\n').Append(w.Current.ProcessId);
    using (var h = SHA256.Create()) return BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(sb.ToString()))).Replace("-", "").ToLowerInvariant();
  }

  static readonly HashSet<string> Presses = new HashSet<string> { "button", "splitbutton", "menuitem", "checkbox", "radiobutton", "listitem", "tabitem", "hyperlink", "treeitem", "dataitem", "combobox", "menu", "menubar" };

  /// free, yes (needs a yes), person (the person presses it), never, or null when it is not something to press.
  string Kind(Item i, List<Item> all, Program_ p) {
    if (!Presses.Contains(i.role) || !CanPress(i.el)) return null;
    if (i.name.Trim() == "" || i.name.Any(c => char.IsControl(c) || char.GetUnicodeCategory(c) == System.Globalization.UnicodeCategory.Format)) return "person"; // nobody can say what it is
    if (Runs.IsMatch(i.name) || (p.never ?? new string[0]).Contains(i.name)) return "never";
    if (p.level == "person") return "person";
    var same = all.Count(o => o.role == i.role && o.name == i.name && CanPress(o.el));
    if (i.content) return same > 1 ? "person" : "yes";
    if (same > 1) return "person"; // two controls look the same to the person who says yes
    return (p.free ?? new string[0]).Contains(i.role + ":" + i.id + ":" + i.name) ? "free" : "yes";
  }
  static bool CanPress(AutomationElement e) {
    object x;
    return e.TryGetCurrentPattern(InvokePattern.Pattern, out x) || e.TryGetCurrentPattern(TogglePattern.Pattern, out x) || e.TryGetCurrentPattern(SelectionItemPattern.Pattern, out x) || e.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out x);
  }

  public object Look(int handle) {
    Program_ p;
    var w = Open(handle, out p);
    var items = Read(w, p);
    return new {
      program = p.id, title = items[0].name, seen = Print(w, items),
      items = items.Select(i => new { key = i.key, role = i.role, name = i.name, id = i.id, value = i.password ? "(hidden)" : i.value, enabled = i.enabled, press = Kind(i, items, p), fileBox = i.fileBox, content = i.content }).ToArray()
    };
  }

  Item Find(int handle, string key, string seen, out AutomationElement w, out List<Item> items, out Program_ p) {
    w = Open(handle, out p);
    items = Read(w, p);
    if (Print(w, items) != seen) throw new Refused("window-changed");
    var i = items.FirstOrDefault(x => x.key == key);
    if (i == null) throw new Refused("no-such-control");
    if (!i.enabled) throw new Refused("control-is-off");
    return i;
  }

  public object Type(int handle, string key, string seen, string text) {
    AutomationElement w; List<Item> items; Program_ p; object v;
    var i = Find(handle, key, seen, out w, out items, out p);
    if (i.password) throw new Refused("password-field");
    if (i.content && i.role != "document" && i.role != "edit") throw new Refused("not-a-text-field");
    if ((i.role != "edit" && i.role != "document" && i.role != "combobox") || !i.el.TryGetCurrentPattern(ValuePattern.Pattern, out v) || ((ValuePattern)v).Current.IsReadOnly) throw new Refused("not-a-text-field");
    if (text == null || text.Length > MaxText || text.Any(c => char.IsControl(c) && c != '\n' && c != '\r' && c != '\t')) throw new Refused("bad-text");
    if (i.fileBox) text = Folders.Check(text, cfg.folders);
    else if (Regex.IsMatch(text, @"^\s*[=+@\-]") && p.id.StartsWith("excel")) throw new Refused("formula"); // a formula can fetch from the web or start programs
    Timed(() => ((ValuePattern)v).SetValue(text));
    if (Norm(((ValuePattern)v).Current.Value) != Norm(text)) throw new Refused("not-typed-as-asked");
    return new { typed = true };
  }
  static string Norm(string s) { return (s ?? "").Replace("\r\n", "\n").Replace('\r', '\n').TrimEnd('\n'); }

  public object Press(int handle, string key, string seen, bool approved) {
    AutomationElement w; List<Item> items; Program_ p;
    var i = Find(handle, key, seen, out w, out items, out p);
    var kind = Kind(i, items, p);
    if (kind == null) throw new Refused("not-something-to-press");
    if (kind == "never" || kind == "person") throw new Refused(kind == "never" ? "never-pressed" : "person-presses-it");
    if (kind == "yes" && !approved) throw new Refused("needs-a-yes");
    if (i.fileBox && kind != "free") foreach (var f in items.Where(x => x.fileBox && x.role == "edit" && (x.id == "1148" || x.id == "1001"))) Folders.Check((f.value ?? "").Trim('"'), cfg.folders);
    object x_;
    if (i.el.TryGetCurrentPattern(InvokePattern.Pattern, out x_)) Timed(() => ((InvokePattern)x_).Invoke());
    else if (i.el.TryGetCurrentPattern(TogglePattern.Pattern, out x_)) Timed(() => ((TogglePattern)x_).Toggle());
    else if (i.el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out x_)) Timed(() => ((SelectionItemPattern)x_).Select());
    else Timed(() => { var e = (ExpandCollapsePattern)i.el.GetCurrentPattern(ExpandCollapsePattern.Pattern); if (e.Current.ExpandCollapseState == ExpandCollapseState.Expanded) e.Collapse(); else e.Expand(); });
    return new { pressed = i.name };
  }

  /// A program that hangs must not hang the helper. The answer is then "unsure", never "done".
  static void Timed(Action a) {
    Exception bad = null;
    var t = new Thread(() => { try { a(); } catch (Exception e) { bad = e; } }) { IsBackground = true };
    t.SetApartmentState(ApartmentState.MTA);
    t.Start();
    if (!t.Join(PressMs)) throw new TimeoutException();
    if (bad != null) throw new InvalidOperationException("control", bad);
  }

  [MTAThread]
  static int Main(string[] argv) {
    Console.InputEncoding = Console.OutputEncoding = new UTF8Encoding(false);
    var json = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
    Guard g;
    try { g = new Guard(json.Deserialize<Config>(File.ReadAllText(argv[0]))); }
    catch (Exception e) { Console.WriteLine(json.Serialize(new { ok = false, why = e is Refused ? e.Message : "bad-settings" })); return 2; }
    Console.WriteLine(json.Serialize(new { ok = true, ready = true }));
    string line;
    while ((line = Console.ReadLine()) != null) {
      object answer;
      try {
        var r = json.Deserialize<Dictionary<string, object>>(line);
        Func<string, string> s = k => r.ContainsKey(k) ? r[k] as string : null;
        Func<int> win = () => { object o; if (!r.TryGetValue("window", out o) || !(o is int)) throw new Refused("bad-request"); return (int)o; };
        switch (s("do")) {
          case "start": answer = g.Start(s("program"), s("file")); break;
          case "windows": answer = g.Windows(); break;
          case "look": answer = g.Look(win()); break;
          case "type": answer = g.Type(win(), s("key"), s("seen"), s("text")); break;
          case "press": answer = g.Press(win(), s("key"), s("seen"), r.ContainsKey("approved") && true.Equals(r["approved"])); break;
          default: throw new Refused("bad-request");
        }
        answer = new { ok = true, result = answer };
      }
      catch (Refused e) { answer = new { ok = false, why = e.Message }; }
      catch (TimeoutException) { answer = new { ok = false, why = "unsure" }; }
      catch (InvalidOperationException e) { answer = new { ok = false, why = "unsure", kind = (e.InnerException ?? e).GetType().Name }; }
      catch (Exception e) { answer = new { ok = false, why = "window-gone", kind = e.GetType().Name }; }
      Console.WriteLine(json.Serialize(answer));
    }
    return 0;
  }
}

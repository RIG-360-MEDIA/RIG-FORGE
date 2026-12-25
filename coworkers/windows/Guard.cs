// The Windows guard (T06, guard 7). It reads and works programs on the allowed list, and nothing else.
//
// Rules that keep it safe:
//  * It never fakes keys or mouse moves, so nothing can land in the wrong window. It works one named control at a time.
//    (That is why it uses Windows' newer library: the older one fakes keys inside its "press". Tests run on a hidden
//    desktop, where faked keys fail, so a slip back would show.)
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
using UIA;

class Refused : Exception { public Refused(string why) : base(why) { } }

/// `drawn`: an admin allowed presses at a place in its picture, because it draws its own screen (Picture.cs).
class Program_ { public string id; public string path; public string level; public string[] free; public string[] never; public bool drawn; }
/// `home`: the helper's own folder, for the copies of files that are written over.
class Config { public Program_[] programs; public string[] folders; public string home; }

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

  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr SendMessageTimeout(IntPtr h, int msg, IntPtr w, string l, int flags, int ms, out IntPtr res);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(IntPtr h, int i);
  /// Many-line boxes of older programs have no "set value". Windows can put text into that one box directly: still no keys.
  public static bool IsPlainBox(IntPtr h) {
    var c = new StringBuilder(256);
    return h != IntPtr.Zero && GetClassName(h, c, 256) > 0 && Regex.IsMatch(c.ToString(), @"(^|\.)(Rich)?Edit(\d*W?|\.|$)", RegexOptions.IgnoreCase) && (GetWindowLong(h, -16) & 0x800) == 0; // not read-only
  }
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, int msg, IntPtr w, IntPtr l);
  /// A standard button gets Windows' own "you were clicked" message, to it alone, without waiting: a press may open a
  /// box that stays open for minutes. False when it is not a standard button.
  public static bool Click(IntPtr h) {
    var c = new StringBuilder(256);
    if (h == IntPtr.Zero || GetClassName(h, c, 256) == 0 || !Regex.IsMatch(c.ToString(), @"^Button$|^WindowsForms10\.BUTTON\.", RegexOptions.IgnoreCase)) return false;
    return PostMessage(h, 0x00F5, IntPtr.Zero, IntPtr.Zero);
  }
  public static void SetText(IntPtr h, string text) {
    IntPtr r;
    if (SendMessageTimeout(h, 0x000C, IntPtr.Zero, text, 2, 5000, out r) == IntPtr.Zero) throw new TimeoutException();
  }

  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public static List<IntPtr> Tops() { var l = new List<IntPtr>(); EnumWindows((h, x) => { if (IsWindowVisible(h)) l.Add(h); return true; }, IntPtr.Zero); return l; }
  public static string Title(IntPtr h) { var s = new StringBuilder(500); GetWindowText(h, s, 500); return s.ToString(); }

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
  // Files with keys and passwords stay closed, also in a ticked folder. The same four rules stand in lib/coworkers/key-files.ts:
  // each name in a path, the ending of a file, its name, and where a browser keeps a profile. A test holds the two together.
  static readonly Regex Every = new Regex(@"^(\..*|appdata|id_(rsa|dsa|ecdsa|ed25519)(_sk)?([^a-z0-9].*)?)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
  static readonly Regex Ending = new Regex(@"\.(pem|key|pfx|p12|p8|pkcs12|kdbx?|ppk|jks|keystore|ovpn|psafe3|env)([._ -]?(bak|old|orig|save|copy|backup|txt|tmp|[0-9]+))*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
  static readonly Regex Named = new Regex(@"^(login data( for account)?(-journal)?|logins\.json|key[34]\.db|(cookies|signons|formhistory)\.sqlite|client_secret.*\.json|service[_-]?account.*\.json|(.*[_-])?(credentials?|secrets?|accesskeys|rootkey)\.(json|ya?ml|xml|ini|txt|csv|toml|cfg|conf|properties|db)|(passwords?|.*[ _-]passwords|\u092A\u093E\u0938\u0935\u0930\u094D\u0921)\.(txt|csv|tsv|xlsx?|docx?|json|md|rtf|ods|odt))$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
  static readonly Regex Place = new Regex(@"\\(user data\\(default|guest profile|system profile|profile [0-9]+)|firefox\\profiles)(\\|$)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
  /// For a folder add "\\x": its last name is no file name then.
  public static bool Closed(string full) {
    var names = full.Split('\\'); var last = names[names.Length - 1];
    return names.Any(n => Every.IsMatch(n)) || Ending.IsMatch(last) || Named.IsMatch(last) || Place.IsMatch(full);
  }
  static string End(string d) { return d.TrimEnd('\\') + "\\"; }
  static bool In(string d, string outer) { return End(d).StartsWith(End(outer), StringComparison.OrdinalIgnoreCase); }
  /// Why this folder cannot be ticked, in words for the person. Null when it can. Asked again at every use.
  public static string Why(string dir, string home) {
    if (string.IsNullOrEmpty(dir)) return "Choose a folder on this PC.";
    if (string.Equals(End(dir), End(Path.GetPathRoot(dir) ?? ""), StringComparison.OrdinalIgnoreCase)) return "A whole disk is too much. Choose a folder in it.";
    var own = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
    if (own != "" && In(own, dir)) return "Your whole home folder is too much. Choose a folder in it, such as Documents.";
    var kept = new[] { Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), home };
    if (kept.Any(k => !string.IsNullOrEmpty(k) && (In(dir, k) || In(k, dir)))) return "Programs keep their own files and passwords there. Choose another folder.";
    try { Check(End(dir) + "x", new[] { dir }); return null; }
    catch (Refused) { return "This folder is hidden, is a link to another place, or holds keys and passwords. Choose another one."; }
  }

  /// The full path if it is a plain file inside an approved folder; otherwise a refusal.
  public static string Check(string raw, string[] allowed) {
    if (string.IsNullOrEmpty(raw) || raw.Length > 240 || raw.Any(c => char.IsControl(c) || "\"<>|?*".IndexOf(c) >= 0)) throw new Refused("bad-file-name");
    if (!Regex.IsMatch(raw, @"^[A-Za-z]:\\") || raw.IndexOf(':', 2) >= 0) throw new Refused("bad-file-name"); // no network paths, no hidden streams
    if (raw.Split('\\').Any(p => p != p.TrimEnd('.', ' ') || p.Contains("~"))) throw new Refused("bad-file-name"); // dots, spaces and short names hide the real one
    var full = Path.GetFullPath(raw);
    if (!allowed.Any(a => full.StartsWith(Path.GetFullPath(a).TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase))) throw new Refused("folder-not-approved");
    if (Regex.IsMatch(full, @"\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|msi|scr|pif|lnk|url|reg|dll|cpl|jar|py|docm|dotm|xlsm|xltm|xlam|pptm|ppam)$", RegexOptions.IgnoreCase)) throw new Refused("file-can-run");
    if (Closed(full)) throw new Refused("kept-closed");
    for (var d = full; d != null; d = Path.GetDirectoryName(d)) {
      if (!File.Exists(d) && !Directory.Exists(d)) continue;
      var a = File.GetAttributes(d);
      if ((a & FileAttributes.ReparsePoint) != 0) throw new Refused("folder-not-approved"); // a link to somewhere else
      if (Path.GetDirectoryName(d) != null && (a & (FileAttributes.Hidden | FileAttributes.System)) != 0) throw new Refused("kept-closed"); // Windows marks every whole disk as hidden
    }
    return full;
  }
}

/// Numbers Windows gives to the facts we ask about a control.
static class Fact {
  public const int Process = 30002, Type = 30003, Name = 30005, Enabled = 30010, Id = 30011, Class = 30012, Password = 30019, Window = 30020, Framework = 30024,
    CanExpand = 30028, CanInvoke = 30031, CanSelect = 30036, HasText = 30040, CanToggle = 30041, HasValue = 30043, Value = 30045, ReadOnly = 30046, Expanded = 30070, Toggled = 30086;
  public static readonly int[] All = { Process, Type, Name, Enabled, Id, Class, Password, Window, Framework, CanExpand, CanInvoke, CanSelect, HasText, CanToggle, HasValue, Value, ReadOnly, Expanded, Toggled };
}
static class Do { public const int Invoke = 10000, Value = 10002, Expand = 10005, Select = 10010, Text = 10014, Toggle = 10015; }

class Item {
  public static readonly string[] Roles = { "button", "calendar", "checkbox", "combobox", "edit", "hyperlink", "image", "listitem", "list", "menu", "menubar", "menuitem", "progressbar", "radiobutton", "scrollbar", "slider", "spinner", "statusbar", "tab", "tabitem", "text", "toolbar", "tooltip", "tree", "treeitem", "custom", "group", "thumb", "datagrid", "dataitem", "document", "splitbutton", "window", "pane", "header", "headeritem", "table", "titlebar", "separator", "semanticzoom", "appbar" };
  public readonly IUIAutomationElement el;
  public readonly string role, name, id, cls, framework;
  public readonly int process, handle;
  public readonly bool password, enabled, invoke, toggle, select, expand, hasValue, hasText, readOnly;
  public string key, value; public bool content, fileBox;
  public Item(IUIAutomationElement e) {
    el = e;
    var t = Num(Fact.Type) - 50000;
    role = t >= 0 && t < Roles.Length ? Roles[t] : "unknown";
    name = Str(Fact.Name); id = Str(Fact.Id); cls = Str(Fact.Class); framework = Str(Fact.Framework);
    process = Num(Fact.Process); handle = Num(Fact.Window);
    password = Yes(Fact.Password); enabled = Yes(Fact.Enabled);
    invoke = Yes(Fact.CanInvoke); toggle = Yes(Fact.CanToggle); select = Yes(Fact.CanSelect); expand = Yes(Fact.CanExpand);
    hasValue = Yes(Fact.HasValue); hasText = Yes(Fact.HasText); readOnly = Yes(Fact.ReadOnly);
    if (password) value = null;
    else if (hasValue) value = Str(Fact.Value);
    else if (hasText) value = TextOf(e);
    if (toggle) value = "ticked=" + Num(Fact.Toggled);
    else if (expand && !hasValue) value = "open=" + Num(Fact.Expanded);
  }
  /// A password, or a field for a code, a PIN or a card number. A whole document is not one field, whatever its name.
  public bool secret { get { return password || Guard.Holds.Contains(role) && role != "document" && Watch.Secret.IsMatch(name + " " + id); } }
  public bool canPress { get { return invoke || toggle || select || expand; } }
  object Get(int f) { return el.GetCachedPropertyValue(f); }
  string Str(int f) { return Get(f) as string ?? ""; }
  int Num(int f) { var v = Get(f); return v is int ? (int)v : -1; }
  bool Yes(int f) { return true.Equals(Get(f)); }
  public static string TextOf(IUIAutomationElement e) {
    var t = e.GetCurrentPattern(Do.Text) as IUIAutomationTextPattern;
    return t == null ? "" : t.DocumentRange.GetText(Guard.MaxText + 1) ?? "";
  }
}

class Guard {
  public const int MaxText = 20000;
  const int MaxItems = 1500, MaxDepth = 60, PressMs = 10000;
  readonly CUIAutomation8 uia = new CUIAutomation8();
  readonly IUIAutomationCacheRequest facts;
  static readonly Regex Runs = new Regex(@"macro|visual basic|developer|command (line|prompt)|\bscripts?\b|\badd-?ins?\b|\brun\b(?! spell)|object|\bdde\b|hyperlink", RegexOptions.IgnoreCase);
  readonly Config cfg;
  public Guard(Config c) {
    cfg = c;
    uia.ConnectionTimeout = 5000; uia.TransactionTimeout = 8000; // a stuck program must not hold the helper
    facts = uia.CreateCacheRequest();
    facts.TreeScope = TreeScope.TreeScope_Subtree;
    facts.TreeFilter = uia.ControlViewCondition;
    foreach (var f in Fact.All) facts.AddProperty(f);
    foreach (var p in c.programs) {
      if (p.level != "full" && p.level != "person") throw new Refused("bad-level");
      if (Never.Is(p.path)) throw new Refused("never-allowed: " + p.id);
      if (!AdminOnly(p.path)) throw new Refused("not-installed-for-everyone: " + p.id);
    }
  }
  /// Only an administrator can change files here, so the program at this path is the one that was tested.
  public static bool AdminOnly(string path) {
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
    if (p == null || Never.Is(p.path)) throw new Refused("program-not-allowed"); // read again: the file may have been swapped
    var args = "";
    if (file != null) { var f = Folders.Check(file, cfg.folders); if (!File.Exists(f)) throw new Refused("no-such-file"); args = "\"" + f + "\""; if (cfg.home != null) Copies.Opened(cfg.home, id, f); }
    var proc = Process.Start(new ProcessStartInfo(p.path, args) { UseShellExecute = false, WorkingDirectory = cfg.folders[0] });
    Hands.Watch(proc.Id);
    return new { started = proc.Id };
  }

  public object Windows() { return new { windows = OpenWindows() }; }
  List<object> OpenWindows() {
    var list = new List<object>();
    foreach (var h in Win.Tops()) {
      int pid;
      if (Win.GetWindowThreadProcessId(h, out pid) == 0) continue;
      try { list.Add(new { program = Allowed(pid).id, window = h.ToInt32(), title = Win.Title(h) }); }
      catch (Refused) { } // not on the list: its title is not told either
    }
    return list;
  }

  IntPtr Open(int handle, out Program_ p) {
    int pid;
    var h = new IntPtr(handle);
    if (!Win.IsWindow(h) || Win.GetWindowThreadProcessId(h, out pid) == 0) throw new Refused("window-gone");
    p = Allowed(pid);
    return h;
  }

  /// A web page or message drawn inside the program: whoever wrote it chose its buttons and their names.
  static readonly Regex Page = new Regex(@"InternetExplorer|Internet Explorer|Chrome|Edge|WebView|Gecko|Mozilla|WebKit|^HTML", RegexOptions.IgnoreCase);

  /// Every control in the window, read in one go. Complete or refused: a yes must never cover a part nobody saw.
  List<Item> Read(IntPtr h) {
    var items = new List<Item>();
    var root = uia.ElementFromHandleBuildCache(h, facts);
    string path = null;
    Action<IUIAutomationElement, int, bool, bool> walk = null;
    walk = (e, depth, content, box) => {
      if (depth > MaxDepth || items.Count >= MaxItems) throw new Refused("window-too-big");
      var i = new Item(e);
      if (path == null) path = Win.PathOf(i.process);
      else if (i.process != items[0].process && Win.PathOf(i.process) != path) throw new Refused("mixed-window"); // another program drawn inside this one
      if ((i.value ?? "").Length > MaxText || i.name.Length > MaxText) throw new Refused("window-too-big");
      var page = Page.IsMatch(i.framework) || Page.IsMatch(i.cls);
      i.content = content || page;
      i.fileBox = box = box || (i.cls == "#32770" && Has(e, "1148", "1001", "FileNameControlHost"));
      i.key = items.Count.ToString();
      items.Add(i);
      var kids = e.GetCachedChildren();
      for (var n = 0; kids != null && n < kids.Length; n++) walk(kids.GetElement(n), depth + 1, i.content || i.role == "document", box);
    };
    walk(root, 0, false, false);
    return items;
  }
  static bool Has(IUIAutomationElement e, params string[] ids) {
    var kids = e.GetCachedChildren();
    for (var n = 0; kids != null && n < kids.Length; n++) { var k = kids.GetElement(n); if (ids.Contains(k.GetCachedPropertyValue(Fact.Id) as string) || Has(k, ids)) return true; }
    return false;
  }

  /// One fingerprint for the whole window: titles, controls and what is in them.
  static string Print(IntPtr w, List<Item> items) {
    var sb = new StringBuilder(new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Serialize(items.Select(i => new object[] { i.role, i.name, i.id, i.password ? "hidden" : i.value, i.enabled, i.content }).ToArray()));
    sb.Append('\n').Append(w.ToInt64()).Append('\n').Append(items[0].process);
    using (var h = SHA256.Create()) return BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(sb.ToString()))).Replace("-", "").ToLowerInvariant();
  }

  static readonly HashSet<string> Presses = new HashSet<string> { "button", "splitbutton", "menuitem", "checkbox", "radiobutton", "listitem", "tabitem", "hyperlink", "treeitem", "dataitem", "combobox", "menu", "menubar" };

  /// free, yes (needs a yes), person (the person presses it), never, or null when it is not something to press.
  string Kind(Item i, List<Item> all, Program_ p) {
    if (!Presses.Contains(i.role) || !i.canPress) return null;
    if (i.name.Trim() == "" || i.name.Any(c => char.IsControl(c) || char.GetUnicodeCategory(c) == System.Globalization.UnicodeCategory.Format)) return "person"; // nobody can say what it is
    if (Runs.IsMatch(i.name) || (p.never ?? new string[0]).Contains(i.name)) return "never";
    if (p.level == "person") return "person";
    var same = all.Count(o => o.role == i.role && o.name == i.name && o.canPress);
    var tested = i.role + ":" + i.id + ":" + i.name;
    if (!i.content && (p.free ?? new string[0]).Contains(tested) && all.Count(o => !o.content && o.role + ":" + o.id + ":" + o.name == tested) == 1) return "free";
    return same > 1 ? "person" : "yes"; // two that look the same: the person who says yes could not tell which
  }
  public static readonly HashSet<string> Holds = new HashSet<string> { "edit", "document", "combobox", "spinner" };
  /// Everything filled in, by the name on the screen. A yes covers exactly this.
  static Dictionary<string, string> Filled(List<Item> items) {
    var f = new Dictionary<string, string>();
    foreach (var i in items) {
      var text = i.password ? null : !Holds.Contains(i.role) ? null : i.secret && !string.IsNullOrEmpty(i.value) ? "(hidden)" : i.value;
      if (string.IsNullOrEmpty(text)) continue;
      var name = i.name.Trim() == "" ? "(no name)" : i.name.Trim();
      var label = name;
      for (var n = 2; f.ContainsKey(label); n++) label = name + " (" + n + ")";
      f[label] = Norm(text);
    }
    return f;
  }

  /// One command from Forge. `effect` is true only for a press the person said yes to, just now, on a card.
  public object Carry(string what, Dictionary<string, object> a, bool effect) {
    Func<string, string> s = k => { object o; return a.TryGetValue(k, out o) ? o as string : null; };
    Func<int> win = () => { object o; if (!a.TryGetValue("window", out o) || !(o is int)) throw new Refused("bad-request"); return (int)o; };
    if (what != "apps.press" && what != "apps.pressat" && effect) throw new Refused("bad-request");
    Func<string, int> num = k => { object o; if (!a.TryGetValue(k, out o) || !(o is int) || (int)o < 0 || (int)o > 1000) throw new Refused("bad-request"); return (int)o; };
    switch (what) {
      case "apps.list": return new { programs = cfg.programs.Select(p => p.id).ToArray(), windows = OpenWindows() };
      case "apps.open": return Start(s("program"), s("file"));
      case "apps.look": return Look(win());
      case "apps.type": Named(win(), s("key"), s("seen"), s("field")); return Type(win(), s("key"), s("seen"), s("text"));
      case "apps.click": Named(win(), s("key"), s("seen"), s("control")); return Press(win(), s("key"), s("seen"), false);
      case "apps.press":
        if (!effect) throw new Refused("needs-a-yes");
        Named(win(), s("key"), s("seen"), s("control"));
        OnCard(win(), s("program"), s("title"), a.ContainsKey("filled") ? a["filled"] as Dictionary<string, object> : null);
        KeepOpenFiles(win());
        return Press(win(), s("key"), s("seen"), true);
      case "apps.picture": return Picture(win());
      case "apps.near": return Near(win(), s("seen"), num("x"), num("y"));
      case "apps.pressat":
        if (!effect) throw new Refused("needs-a-yes");
        KeepOpenFiles(win());
        return PressAt(win(), num("x"), num("y"), s("spot"), s("program"), s("title"));
      default: throw new Refused("not-known-here");
    }
  }
  /// The name the person read must be the name of the very control that is used.
  void Named(int handle, string key, string seen, string name) {
    IntPtr w; List<Item> items; Program_ p;
    if (name == null || Find(handle, key, seen, out w, out items, out p).name != name) throw new Refused("not-on-the-card");
  }
  void OnCard(int handle, string program, string title, Dictionary<string, object> filled) {
    Program_ p;
    var items = Read(Open(handle, out p));
    var now = Filled(items);
    if (p.id != program || items[0].name != title || filled == null || filled.Count != now.Count || now.Any(f => !filled.ContainsKey(f.Key) || Norm(filled[f.Key] as string) != f.Value)) throw new Refused("not-on-the-card");
  }

  /// "Save" in a program writes over the file. The files a coworker opened there are kept first; if that fails, no press.
  void KeepOpenFiles(int handle) {
    Program_ p; int pid, other;
    if (cfg.home == null) return;
    Win.GetWindowThreadProcessId(Open(handle, out p), out pid);
    Copies.BeforePress(cfg.home, p.id, Win.Tops().Where(h => Win.GetWindowThreadProcessId(h, out other) != 0 && other == pid).Select(Win.Title).ToList(), cfg.folders);
  }

  List<Item> Shown(int handle, out IntPtr w, out Program_ p) {
    w = Open(handle, out p);
    var items = Read(w);
    if (PrivateWindow.Is(items[0].name) || PrivateWindow.Is(Win.Title(w)) || items.Any(i => i.password)) throw new Refused("private-window");
    return items;
  }
  /// A picture of this one window. A sign-in, a bank or a window with a password box is never shown.
  object Picture(int handle) {
    IntPtr w; Program_ p;
    var items = Shown(handle, out w, out p);
    using (var b = Shot.Take(w)) return new { program = p.id, title = items[0].name, seen = Print(w, items), data = Convert.ToBase64String(Shot.Jpeg(b)), width = b.Width, height = b.Height, drawn = p.drawn };
  }
  /// The named button at a place of the picture (0 to 1000 each way), or the nearest one close by.
  object Near(int handle, string seen, int x, int y) {
    IntPtr w; Program_ p;
    var items = Shown(handle, out w, out p);
    if (Print(w, items) != seen) throw new Refused("window-changed");
    var r = Shot.Of(w);
    var at = new System.Drawing.Point((r.right - r.left) * x / 1000, (r.bottom - r.top) * y / 1000);
    var i = Closest(items, r.left + at.X, r.top + at.Y);
    if (i != null) return new { key = i.key, name = i.name, role = i.role, press = Kind(i, items, p), spot = (string)null };
    using (var b = Shot.Take(w)) return new { key = (string)null, name = (string)null, role = (string)null, press = p.drawn ? "place" : null, spot = Remember(new Spot { window = handle, x = x, y = y, look = Shot.Look(b, at), at = DateTime.UtcNow }) };
  }
  /// What was seen at a place, kept here under a short name until the press comes. After a restart one has to look again.
  class Spot { public int window; public int x; public int y; public string look; public DateTime at; }
  static readonly Dictionary<string, Spot> spots = new Dictionary<string, Spot>();
  static string Remember(Spot s) {
    lock (spots) {
      foreach (var old in spots.Where(k => k.Value.at < DateTime.UtcNow.AddHours(-24)).Select(k => k.Key).ToList()) spots.Remove(old);
      if (spots.Count >= 200) spots.Remove(spots.OrderBy(k => k.Value.at).First().Key);
      var id = "p" + Guid.NewGuid().ToString("N").Substring(0, 8);
      spots[id] = s;
      return id;
    }
  }
  static Item Closest(List<Item> items, int x, int y) {
    Item best = null; var least = double.MaxValue;
    foreach (var i in items.Where(i => Presses.Contains(i.role) && i.canPress && i.enabled)) {
      var b = i.el.CurrentBoundingRectangle;
      if (b.right <= b.left || b.bottom <= b.top) continue;
      double dx = Math.Max(0, Math.Max(b.left - x, x - b.right)), dy = Math.Max(0, Math.Max(b.top - y, y - b.bottom));
      var far = Math.Sqrt(dx * dx + dy * dy);
      if (far > 24) continue;
      var score = far * 1e9 + (double)(b.right - b.left) * (b.bottom - b.top); // inside comes first, and the smallest one there
      if (score < least) { least = score; best = i; }
    }
    return best;
  }
  static string lastPlace;
  object PressAt(int handle, int x, int y, string spot, string program, string title) {
    IntPtr w; Program_ p;
    var items = Shown(handle, out w, out p);
    if (!p.drawn || p.level != "full") throw new Refused("not-allowed-in-this-program");
    if (p.id != program || items[0].name != title) throw new Refused("not-on-the-card");
    Hands.Watch(items[0].process); Hands.MustBeFree(items[0].process);
    var r = Shot.Of(w);
    var at = new System.Drawing.Point((r.right - r.left) * x / 1000, (r.bottom - r.top) * y / 1000);
    if (Closest(items, r.left + at.X, r.top + at.Y) != null) throw new Refused("a-named-button-is-there");
    Spot was;
    lock (spots) if (!spots.TryGetValue(spot, out was)) throw new Refused("window-changed");
    if (was.window != handle || was.x != x || was.y != y) throw new Refused("not-on-the-card");
    using (var b = Shot.Take(w)) {
      if (!Shot.Same(Shot.Look(b, at), was.look)) throw new Refused("window-changed");
      var place = handle + " " + x + " " + y + " " + Shot.Look(b, null);
      if (lastPlace != null && lastPlace.Substring(0, lastPlace.LastIndexOf(' ')) == place.Substring(0, place.LastIndexOf(' ')) && Shot.Same(lastPlace.Substring(lastPlace.LastIndexOf(' ') + 1), place.Substring(place.LastIndexOf(' ') + 1))) throw new Refused("same-press-same-screen");
      lastPlace = place;
    }
    var pid = items[0].process; int other;
    Hands.MustBeFree(pid);
    Shot.PressAt(w, r.left + at.X, r.top + at.Y, h => Win.GetWindowThreadProcessId(h, out other) != 0 && other == pid);
    return new { pressed = "a place in the picture" };
  }

  public object Look(int handle) {
    Program_ p;
    IntPtr w;
    var items = Shown(handle, out w, out p); // a sign-in is not read either
    Hands.Watch(items[0].process); Hands.Looked(items[0].process);
    return new {
      program = p.id, title = items[0].name, seen = Print(w, items), filled = Filled(items),
      items = items.Select(i => new { key = i.key, role = i.role, name = i.name, id = i.id, value = i.secret ? "(hidden)" : i.value, enabled = i.enabled, press = Kind(i, items, p), fileBox = i.fileBox, content = i.content }).ToArray()
    };
  }

  Item Find(int handle, string key, string seen, out IntPtr w, out List<Item> items, out Program_ p) {
    w = Open(handle, out p);
    items = Read(w);
    Hands.Watch(items[0].process); Hands.MustBeFree(items[0].process);
    if (Print(w, items) != seen) throw new Refused("window-changed");
    var i = items.FirstOrDefault(x => x.key == key);
    if (i == null) throw new Refused("no-such-control");
    if (!i.enabled) throw new Refused("control-is-off");
    return i;
  }

  public object Type(int handle, string key, string seen, string text) {
    IntPtr w; List<Item> items; Program_ p;
    var i = Find(handle, key, seen, out w, out items, out p);
    if (i.password) throw new Refused("password-field");
    if (i.content && i.role != "document" && i.role != "edit") throw new Refused("not-a-text-field");
    if ((i.role != "edit" && i.role != "document" && i.role != "combobox") ) throw new Refused("not-a-text-field");
    var box = new IntPtr(i.handle);
    if (i.hasValue ? i.readOnly : !Win.IsPlainBox(box)) throw new Refused("not-a-text-field");
    if (text == null || text.Length > MaxText || text.Any(c => char.IsControl(c) && c != '\n' && c != '\r' && c != '\t')) throw new Refused("bad-text");
    if (i.fileBox) text = Folders.Check(text, cfg.folders);
    else if (Regex.IsMatch(text, @"^\s*[=+@\-]") && p.id.StartsWith("excel")) throw new Refused("formula"); // a formula can fetch from the web or start programs
    Hands.MustBeFree(items[0].process); // looking takes a moment, and the person may have come in between
    if (i.hasValue) Timed(() => ((IUIAutomationValuePattern)i.el.GetCurrentPattern(Do.Value)).SetValue(text));
    else Win.SetText(box, Norm(text).Replace("\n", "\r\n"));
    var got = i.hasValue ? i.el.GetCurrentPropertyValue(Fact.Value) as string : Item.TextOf(i.el);
    if (Norm(got) != Norm(text)) throw new Refused("not-typed-as-asked");
    return new { typed = true };
  }
  static string Norm(string s) { return (s ?? "").Replace("\r\n", "\n").Replace('\r', '\n').TrimEnd('\n'); }

  public object Press(int handle, string key, string seen, bool approved) {
    IntPtr w; List<Item> items; Program_ p;
    var i = Find(handle, key, seen, out w, out items, out p);
    var kind = Kind(i, items, p);
    if (kind == null) throw new Refused("not-something-to-press");
    if (kind == "never" || kind == "person") throw new Refused(kind == "never" ? "never-pressed" : "person-presses-it");
    if (kind == "yes" && !approved) throw new Refused("needs-a-yes");
    if (i.fileBox && kind != "free") foreach (var f in items.Where(x => x.fileBox && x.role == "edit" && (x.id == "1148" || x.id == "1001"))) Folders.Check((f.value ?? "").Trim('"'), cfg.folders);
    Hands.MustBeFree(items[0].process);
    if (i.role == "button" && Win.Click(new IntPtr(i.handle))) { }
    else if (i.invoke) Timed(() => ((IUIAutomationInvokePattern)i.el.GetCurrentPattern(Do.Invoke)).Invoke());
    else if (i.toggle) Timed(() => ((IUIAutomationTogglePattern)i.el.GetCurrentPattern(Do.Toggle)).Toggle());
    else if (i.select) Timed(() => ((IUIAutomationSelectionItemPattern)i.el.GetCurrentPattern(Do.Select)).Select());
    else Timed(() => { var e = (IUIAutomationExpandCollapsePattern)i.el.GetCurrentPattern(Do.Expand); if (e.CurrentExpandCollapseState == ExpandCollapseState.ExpandCollapseState_Expanded) e.Collapse(); else e.Expand(); });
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
      catch (InvalidOperationException e) { answer = new { ok = false, why = "unsure", kind = (e.InnerException ?? e).GetType().Name  }; }
      catch (COMException) { answer = new { ok = false, why = "not-answering" }; } // closed, or busy: look again later
      catch (Exception e) { answer = new { ok = false, why = "failed", kind = e.GetType().Name }; }
      Console.WriteLine(json.Serialize(answer));
    }
    return 0;
  }
}

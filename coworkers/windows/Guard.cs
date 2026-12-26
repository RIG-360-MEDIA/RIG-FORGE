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

  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr SendMessageTimeout(IntPtr h, int msg, IntPtr w, IntPtr l, int flags, int ms, out IntPtr res);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr SendMessageTimeout(IntPtr h, int msg, IntPtr w, StringBuilder l, int flags, int ms, out IntPtr res);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  /// Windows then tells places and sizes as they are on the screen, also when the screen is set to show things larger.
  public static void RealSizes() {
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch (EntryPointNotFoundException) { }
    SetProcessDPIAware();
  }
  /// Off while a box of its own stands in front of it: a person could not press anything in it either.
  public static bool IsOn(IntPtr h) { return IsWindowEnabled(h); }
  static bool IsClass(IntPtr h, string like) { var c = new StringBuilder(256); return h != IntPtr.Zero && GetClassName(h, c, 256) > 0 && Regex.IsMatch(c.ToString(), like, RegexOptions.IgnoreCase); }
  static int Tell(IntPtr h, int msg, int w, IntPtr l) { IntPtr r; if (SendMessageTimeout(h, msg, new IntPtr(w), l, 2, 5000, out r) == IntPtr.Zero) throw new TimeoutException(); return r.ToInt32(); }
  /// The whole text of a plain box: the usual question gives only its first 4,096 letters. Null when it is no plain box.
  public static string WholeText(IntPtr h, int most) {
    if (!IsClass(h, @"(^|\.)(Rich)?Edit(\d*W?|\.|$)")) return null;
    var n = Tell(h, 0x000E, 0, IntPtr.Zero);
    if (n > most) throw new Refused("window-too-big");
    var s = new StringBuilder(n + 2); IntPtr r;
    if (SendMessageTimeout(h, 0x000D, new IntPtr(n + 1), s, 2, 5000, out r) == IntPtr.Zero && n > 0) throw new TimeoutException();
    return s.ToString();
  }

  public static bool IsPlainCombo(IntPtr h) { return IsClass(h, @"^ComboBox$|^WindowsForms10\.COMBOBOX\.") && ((GetWindowLong(h, -16) & 0x30) == 0 || (GetWindowLong(h, -16) & 0x200) != 0); }
  /// What a plain dropdown offers, without opening it.
  public static string[] Options(IntPtr h, int most) {
    var all = new List<string>();
    for (int n = Tell(h, 0x0146, 0, IntPtr.Zero), i = 0; i < n && i < most; i++) {
      var long_ = Tell(h, 0x0149, i, IntPtr.Zero);
      if (long_ < 0 || long_ > 500) { all.Add(""); continue; }
      var s = new StringBuilder(long_ + 2); IntPtr r;
      if (SendMessageTimeout(h, 0x0148, new IntPtr(i), s, 2, 5000, out r) == IntPtr.Zero && long_ > 0) throw new TimeoutException();
      all.Add(s.ToString());
    }
    return all.ToArray();
  }
  /// Chooses in a plain dropdown and tells the program so, as Windows does when a person picks. False: that choice is not there.
  public static bool Choose(IntPtr h, string text) {
    IntPtr at;
    if (SendMessageTimeout(h, 0x0158, new IntPtr(-1), text, 2, 5000, out at) == IntPtr.Zero && Marshal.GetLastWin32Error() != 0) throw new TimeoutException();
    if (at.ToInt32() < 0) return false;
    Tell(h, 0x014E, at.ToInt32(), IntPtr.Zero);
    Say(h, 9); Say(h, 1);
    return true;
  }
  /// Own words in a dropdown that takes them. False when it only takes what it offers.
  public static bool TypeInCombo(IntPtr h, string text) {
    if ((GetWindowLong(h, -16) & 3) == 3) return false;
    SetText(h, text);
    Say(h, 6); Say(h, 5);
    return true;
  }
  static void Say(IntPtr h, int what) { IntPtr r; SendMessageTimeout(GetParent(h), 0x0111, new IntPtr((GetDlgCtrlID(h) & 0xffff) | (what << 16)), h, 2, 5000, out r); }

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
    CanExpand = 30028, CanInvoke = 30031, CanSelect = 30036, HasText = 30040, CanToggle = 30041, HasValue = 30043, Value = 30045, ReadOnly = 30046, Expanded = 30070, Toggled = 30086, Help = 30013, CanScroll = 30034, ScrollsDown = 30058, Selected = 30079;
  public static readonly int[] All = { Process, Type, Name, Enabled, Id, Class, Password, Window, Framework, CanExpand, CanInvoke, CanSelect, HasText, CanToggle, HasValue, Value, ReadOnly, Expanded, Toggled, Help, CanScroll, ScrollsDown, Selected };
}
static class Do { public const int Invoke = 10000, Value = 10002, Expand = 10005, Scroll = 10004, Select = 10010, Text = 10014, Toggle = 10015; }

class Item {
  public static readonly string[] Roles = { "button", "calendar", "checkbox", "combobox", "edit", "hyperlink", "image", "listitem", "list", "menu", "menubar", "menuitem", "progressbar", "radiobutton", "scrollbar", "slider", "spinner", "statusbar", "tab", "tabitem", "text", "toolbar", "tooltip", "tree", "treeitem", "custom", "group", "thumb", "datagrid", "dataitem", "document", "splitbutton", "window", "pane", "header", "headeritem", "table", "titlebar", "separator", "semanticzoom", "appbar" };
  public readonly IUIAutomationElement el;
  public readonly string role, name, id, cls, framework, tip;
  public readonly int process, handle;
  public readonly bool password, enabled, invoke, toggle, select, expand, hasValue, hasText, readOnly, scrolls, chosen;
  /// `whole`: a mark of all of a long text, of which only the beginning is in `value`. `far`: a row too far down to list. `rows`: how many it has.
  public string key, value, whole; public bool content, fileBox, far; public int rows; public Item combo;
  public Item(IUIAutomationElement e) {
    el = e;
    var t = Num(Fact.Type) - 50000;
    role = t >= 0 && t < Roles.Length ? Roles[t] : "unknown";
    name = Str(Fact.Name); id = Str(Fact.Id); cls = Str(Fact.Class); framework = Str(Fact.Framework);
    process = Num(Fact.Process); handle = Num(Fact.Window);
    password = Yes(Fact.Password); enabled = Yes(Fact.Enabled);
    invoke = Yes(Fact.CanInvoke); toggle = Yes(Fact.CanToggle); select = Yes(Fact.CanSelect); expand = Yes(Fact.CanExpand);
    hasValue = Yes(Fact.HasValue); hasText = Yes(Fact.HasText); readOnly = Yes(Fact.ReadOnly);
    scrolls = Yes(Fact.CanScroll) && Yes(Fact.ScrollsDown); chosen = select && Yes(Fact.Selected); tip = name.Trim() == "" ? Str(Fact.Help) : "";
    if (password) value = null;
    else if (hasValue) { value = Str(Fact.Value); if (value.Length >= Guard.CutAt) value = Whole(e); }
    else if (hasText) value = TextOf(e);
    if (value != null && value.Length > Guard.MaxText) { whole = Guard.Mark(value); value = value.Substring(0, Guard.MaxText - 100) + "… (" + (value.Length - Guard.MaxText + 100) + " more letters in the window)"; }
    if (toggle) value = "ticked=" + Num(Fact.Toggled);
    else if (expand && !hasValue) value = "open=" + Num(Fact.Expanded);
  }
  /// A password, or a field for a code, a PIN or a card number. A whole document is not one field, whatever its name.
  public bool secret { get { return password || (cell || Guard.Holds.Contains(role)) && role != "document" && Watch.Secret.IsMatch(name + " " + id); } }
  /// The same field after the rest of the window has moved on: same names, same place in the program, same content.
  public string Self { get { return string.Join("\n", role, name, id, cls, framework, content, fileBox, Guard.Mark(value ?? ""), whole); } }
  /// It can be filled in: a cell of a table too.
  public bool cell { get { return (role == "dataitem" || role == "custom") && hasValue && !readOnly; } }
  /// A value that comes back cut off is asked for again, whole.
  public string Whole(IUIAutomationElement e) {
    var box = Win.WholeText(new IntPtr(handle), Guard.MostText);
    if (box != null) return box;
    if (hasText) return TextOf(e);
    var now = e.GetCurrentPropertyValue(Fact.Value) as string ?? "";
    if (now.Length == 4095 || now.Length == 4096) throw new Refused("window-too-big"); // cut off, and no way to the rest
    return now;
  }
  public bool canPress { get { return invoke || toggle || select || expand; } }
  object Get(int f) { return el.GetCachedPropertyValue(f); }
  string Str(int f) { return Get(f) as string ?? ""; }
  int Num(int f) { var v = Get(f); return v is int ? (int)v : -1; }
  bool Yes(int f) { return true.Equals(Get(f)); }
  public static string TextOf(IUIAutomationElement e) {
    var t = e.GetCurrentPattern(Do.Text) as IUIAutomationTextPattern;
    var s = t == null ? "" : t.DocumentRange.GetText(Guard.MostText + 1) ?? "";
    if (s.Length > Guard.MostText) throw new Refused("window-too-big");
    return s;
  }
}

class Guard {
  public const int MaxText = 20000, MostText = 2000000, CutAt = 4000;
  const int MaxItems = 12000, MaxShown = 1500, MaxRows = 150, MaxCells = 60, MaxDepth = 60, PressMs = 10000;
  /// True from the moment something was pressed or typed. Before that, a failure means that nothing happened.
  public bool acted;
  public static string Mark(string s) { using (var h = SHA256.Create()) return BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(s))).Replace("-", ""); }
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
      try { list.Add(new { program = Allowed(pid).id, window = h.ToInt32(), title = Win.Title(h), behind = !Win.IsOn(h) }); }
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
    Action<IUIAutomationElement, int, bool, bool, Item, Item> walk = null;
    walk = (e, depth, content, box, above, combo) => {
      if (depth > MaxDepth || items.Count >= MaxItems) throw new Refused("window-too-big");
      var i = new Item(e);
      if (path == null) path = Win.PathOf(i.process);
      else if (i.process != items[0].process && Win.PathOf(i.process) != path) throw new Refused("mixed-window"); // another program drawn inside this one
      if (i.name.Length > MaxText) throw new Refused("window-too-big");
      var page = Page.IsMatch(i.framework) || Page.IsMatch(i.cls);
      i.content = content || page;
      i.fileBox = box = box || (i.cls == "#32770" && Has(e, "1148", "1001", "FileNameControlHost"));
      i.key = items.Count.ToString();
      i.combo = combo;
      // Of a long list only the first rows are told, and every chosen one. All of it is in the fingerprint.
      if (Rows.Contains(i.role) && above != null) i.far = ++above.rows > MaxRows && !i.chosen;
      if (above != null && above.far) i.far = true;
      items.Add(i);
      var kids = e.GetCachedChildren();
      for (var n = 0; kids != null && n < kids.Length; n++) walk(kids.GetElement(n), depth + 1, i.content || i.role == "document", box, Lists.Contains(i.role) || Rows.Contains(i.role) || above == null ? i : above, i.role == "combobox" ? i : combo);
    };
    walk(root, 0, false, false, null, null);
    if (items.Count(i => !i.far) > MaxShown) throw new Refused("window-too-big");
    return items;
  }
  static readonly HashSet<string> Rows = new HashSet<string> { "listitem", "dataitem", "treeitem" }, Lists = new HashSet<string> { "list", "datagrid", "tree", "table" };
  static bool Has(IUIAutomationElement e, params string[] ids) {
    var kids = e.GetCachedChildren();
    for (var n = 0; kids != null && n < kids.Length; n++) { var k = kids.GetElement(n); if (ids.Contains(k.GetCachedPropertyValue(Fact.Id) as string) || Has(k, ids)) return true; }
    return false;
  }

  /// One fingerprint for the whole window: titles, controls and what is in them.
  static string Print(IntPtr w, List<Item> items) {
    var sb = new StringBuilder(new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Serialize(items.Select(i => new object[] { i.role, i.name, i.id, i.chosen, i.whole, i.password ? "hidden" : i.value, i.enabled, i.content }).ToArray()));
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
    if (SavesElsewhere(i, all, p)) return "person";
    var same = all.Count(o => o.role == i.role && o.name == i.name && o.canPress);
    var tested = i.role + ":" + i.id + ":" + i.name;
    if (!i.content && (p.free ?? new string[0]).Contains(tested) && all.Count(o => !o.content && o.role + ":" + o.id + ":" + o.name == tested) == 1) return "free";
    // Ticks, choices, tabs and opening a dropdown fill in a form, as typing does. What was ticked is on the card of the press that sends it.
    if (!i.content && same == 1 && (i.toggle || i.select || i.role == "combobox") && FillsIn.Contains(i.role)) return "free";
    return same > 1 ? "person" : "yes"; // two that look the same: the person who says yes could not tell which
  }
  static readonly HashSet<string> FillsIn = new HashSet<string> { "checkbox", "radiobutton", "tabitem", "combobox" };
  /// Office's own save page shows no folder that could be checked, so the person presses Save there.
  static bool SavesElsewhere(Item i, List<Item> all, Program_ p) {
    return !i.fileBox && (p.id == "word" || p.id == "excel" || p.id == "powerpoint") && Regex.IsMatch(i.name.Trim(), "^save$", RegexOptions.IgnoreCase) && all.Any(o => o.role == "edit" && !o.fileBox && Regex.IsMatch(o.name, "file ?name", RegexOptions.IgnoreCase));
  }
  public static readonly HashSet<string> Holds = new HashSet<string> { "edit", "document", "combobox", "spinner" };
  /// Everything filled in, by the name on the screen. A yes covers exactly this.
  static Dictionary<string, string> Filled(List<Item> items) {
    var f = new Dictionary<string, string>();
    var cells = items.Count(i => i.cell && !string.IsNullOrEmpty(i.value));
    if (cells > MaxCells) f["Cells filled in"] = cells.ToString();
    foreach (var i in items) {
      var text = i.combo != null && i.role == "listitem" ? null : i.cell && !i.secret && !i.password && !string.IsNullOrEmpty(i.value) ? (cells > MaxCells ? null : i.value) : Ticked(i) ?? (i.password ? null : !Holds.Contains(i.role) && !i.cell ? null : i.secret && !string.IsNullOrEmpty(i.value) ? "(hidden)" : i.value);
      if (string.IsNullOrEmpty(text)) continue;
      var name = i.name.Trim() == "" ? "(no name)" : i.name.Trim();
      var label = name;
      for (var n = 2; f.ContainsKey(label); n++) label = name + " (" + n + ")";
      f[label] = Norm(text);
    }
    return f;
  }

  static string Ticked(Item i) {
    if (i.toggle && i.role == "checkbox") return i.value == "ticked=1" ? "ticked" : i.value == "ticked=0" ? "not ticked" : "partly ticked";
    return i.chosen && (i.role == "radiobutton" || Rows.Contains(i.role)) ? "chosen" : null;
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
      case "apps.type": Named(win(), s("key"), s("seen"), s("field"), true); return Type(win(), s("key"), s("seen"), s("text"));
      case "apps.click": Named(win(), s("key"), s("seen"), s("control")); return Press(win(), s("key"), s("seen"), false);
      case "apps.write": Named(win(), s("key"), s("seen"), s("field"), true); return Write(win(), s("key"), s("seen"), s("find"), s("text"));
      case "apps.scroll": Named(win(), s("key"), s("seen"), s("control"), true); return Scroll(win(), s("key"), s("seen"), s("to"));
      case "apps.press":
        if (!effect) throw new Refused("needs-a-yes");
        Named(win(), s("key"), s("seen"), s("control"));
        OnCard(win(), s("program"), s("title"), a.ContainsKey("filled") ? a["filled"] as Dictionary<string, object> : null);
        KeepOpenFiles(win());
        return Press(win(), s("key"), s("seen"), true);
      case "apps.picture": return Picture(win());
      case "apps.near": return Near(win(), s("seen"), num("x"), num("y"));
      case "apps.find": return FindWords(win(), s("seen"), s("text"));
      case "apps.pressat":
        if (!effect) throw new Refused("needs-a-yes");
        KeepOpenFiles(win());
        return PressAt(win(), num("x"), num("y"), s("spot"), s("program"), s("title"));
      default: throw new Refused("not-known-here");
    }
  }
  /// The name the person read must be the name of the very control that is used.
  void Named(int handle, string key, string seen, string name, bool moved = false) {
    IntPtr w; List<Item> items; Program_ p;
    if (name == null || Find(handle, key, seen, out w, out items, out p, moved).name != name) throw new Refused("not-on-the-card");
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
    using (var b = Shot.Take(w)) return new { key = (string)null, name = (string)null, role = (string)null, press = p.drawn ? "place" : null, spot = Remember(new Spot { window = handle, x = x, y = y, look = Shot.Look(b, at), all = Shot.Blocks(b), at = DateTime.UtcNow }) };
  }
  /// Where these very words stand in the picture. `able` is false on a PC whose Windows cannot read text.
  object FindWords(int handle, string seen, string text) {
    IntPtr w; Program_ p;
    var items = Shown(handle, out w, out p);
    if (Print(w, items) != seen) throw new Refused("window-changed");
    if (text == null || text.Length > 200) throw new Refused("bad-request");
    using (var b = Shot.Take(w)) { var found = Words.Find(b, text); return new { able = found != null, places = (found ?? new List<Words.Found>()).Select(f => new { x = f.x, y = f.y }).ToArray() }; }
  }
  /// What was seen at a place, kept here under a short name until the press comes. After a restart one has to look again.
  class Spot { public int window; public int x; public int y; public string look; public Shot.Grid all; public DateTime at; }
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
    var before = Shot.Take(w);
    try {
      var b = before;
      if (!Shot.Same(Shot.Look(b, at), was.look) || Shot.SomethingCame(was.all, Shot.Blocks(b))) throw new Refused("window-changed");
      var place = handle + " " + x + " " + y + " " + Shot.Look(b, null);
      if (lastPlace != null && lastPlace.Substring(0, lastPlace.LastIndexOf(' ')) == place.Substring(0, place.LastIndexOf(' ')) && Shot.Same(lastPlace.Substring(lastPlace.LastIndexOf(' ') + 1), place.Substring(place.LastIndexOf(' ') + 1))) throw new Refused("same-press-same-screen");
      lastPlace = place;
      var pid = items[0].process; int other;
      Hands.MustBeFree(pid);
      Shot.PressAt(w, r.left + at.X, r.top + at.Y, h => Win.GetWindowThreadProcessId(h, out other) != 0 && other == pid);
      return After(handle, before, at);
    } finally { before.Dispose(); }
  }
  /// What a press at a place did. The press itself is over, so nothing here may fail it: when it cannot be seen, that is said.
  object After(int handle, System.Drawing.Bitmap before, System.Drawing.Point at) {
    const string done = "a place in the picture";
    System.Drawing.Bitmap now = null;
    try {
      var near = Shot.Look(before, at); var whole = Shot.Look(before, null);
      // Until something changed, at most three seconds, and then until it stands still.
      string last = null;
      for (var n = 0; n < 12; n++) {
        Thread.Sleep(250);
        IntPtr w; Program_ p;
        Shown(handle, out w, out p); // a sign-in or a bank that came up is not looked at
        if (now != null) now.Dispose();
        now = Shot.Take(w);
        var look = Shot.Look(now, null);
        var moved = now.Size != before.Size || !Shot.Same(look, whole) || !Shot.Same(Shot.Look(now, at), near);
        if (moved && last != null && Shot.Same(look, last)) return new { pressed = done, changed = "yes", data = Convert.ToBase64String(Shot.Jpeg(before, now, at)) };
        last = moved ? look : null;
      }
      return new { pressed = done, changed = last == null ? "no" : "still-changing", data = Convert.ToBase64String(Shot.Jpeg(before, now, at)) };
    }
    catch (Refused e) { return new { pressed = done, changed = e.Message == "window-gone" ? "window-closed" : "not-seen", data = (string)null }; }
    catch (COMException) { return new { pressed = done, changed = "not-seen", data = (string)null }; }
    finally { if (now != null) now.Dispose(); }
  }

  /// A window that is busy for a moment is looked at once more: a look changes nothing.
  public object Look(int handle) {
    try { return LookOnce(handle); }
    catch (COMException) { Thread.Sleep(900); return LookOnce(handle); }
  }
  object LookOnce(int handle) {
    Program_ p;
    IntPtr w;
    var items = Shown(handle, out w, out p); // a sign-in is not read either
    Hands.Watch(items[0].process); Hands.Looked(items[0].process);
    var seen = Print(w, items);
    RememberLook(seen, items);
    return new {
      program = p.id, title = items[0].name, seen = seen, filled = Filled(items), behind = !Win.IsOn(w),
      items = items.Where(i => !i.far).Select(i => new { key = i.key, role = i.role, name = i.name, id = i.id, value = i.secret ? "(hidden)" : i.value, enabled = i.enabled, press = Kind(i, items, p), fileBox = i.fileBox, content = i.content,
        chosen = i.chosen, cell = i.cell, scrolls = i.scrolls, tip = i.tip.Length > 200 ? i.tip.Substring(0, 200) : i.tip, more = i.rows > MaxRows ? i.rows - MaxRows : 0, options = i.role == "combobox" && Win.IsPlainCombo(new IntPtr(i.handle)) ? Win.Options(new IntPtr(i.handle), 60) : null }).ToArray()
    };
  }
  /// What each field was at a look, kept here for a while. A clock in the window must not stop somebody from filling in a field.
  static readonly List<KeyValuePair<string, string[]>> looks = new List<KeyValuePair<string, string[]>>();
  static void RememberLook(string seen, List<Item> items) {
    lock (looks) { looks.RemoveAll(l => l.Key == seen); looks.Add(new KeyValuePair<string, string[]>(seen, items.Select(i => Mark(i.Self)).ToArray())); if (looks.Count > 20) looks.RemoveAt(0); }
  }
  /// The very field that was looked at, when only other things in the window changed. Null when it is not certain.
  static Item SameField(string seen, string key, List<Item> items) {
    int n; string[] was;
    lock (looks) was = looks.Where(l => l.Key == seen).Select(l => l.Value).FirstOrDefault();
    if (was == null || !int.TryParse(key, out n) || n < 0 || n >= was.Length || was.Count(x => x == was[n]) != 1) return null;
    var now = items.Where(i => Mark(i.Self) == was[n]).ToList();
    return now.Count == 1 && Mark(items[0].Self) == was[0] ? now[0] : null;
  }

  Item Find(int handle, string key, string seen, out IntPtr w, out List<Item> items, out Program_ p, bool moved = false) {
    w = Open(handle, out p);
    if (!Win.IsOn(w)) throw new Refused("dialog-in-front");
    items = Read(w);
    Hands.Watch(items[0].process); Hands.MustBeFree(items[0].process);
    Item i = null;
    if (Print(w, items) != seen && (!moved || (i = SameField(seen, key, items)) == null)) throw new Refused("window-changed");
    i = i ?? items.FirstOrDefault(x => x.key == key);
    if (i == null) throw new Refused("no-such-control");
    if (!i.enabled) throw new Refused("control-is-off");
    return i;
  }

  public object Type(int handle, string key, string seen, string text) {
    IntPtr w; List<Item> items; Program_ p;
    var i = Find(handle, key, seen, out w, out items, out p, true);
    if (i.password) throw new Refused("password-field");
    if (i.content && i.role != "document" && i.role != "edit") throw new Refused("not-a-text-field");
    if (i.role != "edit" && i.role != "document" && i.role != "combobox" && !(i.cell && !i.content)) throw new Refused("not-a-text-field");
    var box = new IntPtr(i.handle);
    if (i.role != "combobox" && (i.hasValue ? i.readOnly : !Win.IsPlainBox(box))) throw new Refused("not-a-text-field");
    if (text == null || text.Length > MaxText || text.Any(c => char.IsControl(c) && c != '\n' && c != '\r' && c != '\t')) throw new Refused("bad-text");
    if (i.fileBox) text = Folders.Check(text, cfg.folders);
    else if (Regex.IsMatch(text, @"^\s*[=+@\-]") && !Regex.IsMatch(text, @"^\s*[+-]?\d[\d,. ]*%?\s*$") && p.id.StartsWith("excel")) throw new Refused("formula"); // a formula can fetch from the web or start programs
    Hands.MustBeFree(items[0].process); // looking takes a moment, and the person may have come in between
    if (p.id == "excel" && !i.fileBox && i.name.Trim() == "Formula Bar") throw new Refused("not-a-text-field"); // the cell itself is typed in
    if (p.id == "excel" && i.cell) {
      // Excel shows what is put in from outside, but its own book does not have it. Its own door writes it, and says what stands there.
      string stands = null;
      Timed(() => { stands = Letter.Cell(w, i.name.Trim(), text, () => { acted = true; }); });
      return new { typed = true, now = Norm(stands) == Norm(text) ? null : i.secret ? "(hidden)" : stands };
    }
    var before = Now(i);
    acted = true;
    if (i.role == "combobox") ChooseIn(i, text);
    else if (i.hasValue) Timed(() => ((IUIAutomationValuePattern)i.el.GetCurrentPattern(Do.Value)).SetValue(text));
    else Win.SetText(box, Norm(text).Replace("\n", "\r\n"));
    var got = Now(i);
    if (Norm(got) == Norm(text)) return new { typed = true, now = (string)null };
    if (got == before || string.IsNullOrEmpty(got)) throw new Refused("not-typed-as-asked");
    // "12000" became "12,000": the program writes it its own way. What stands there now is told, and is what a card shows later.
    return new { typed = true, now = i.secret ? "(hidden)" : got.Length > 500 ? got.Substring(0, 500) + "…" : got };
  }
  /// What the field holds at this moment, whole.
  static string Now(Item i) {
    if (!i.hasValue) return i.role == "combobox" ? ChosenIn(i) ?? "" : Item.TextOf(i.el);
    var v = i.el.GetCurrentPropertyValue(Fact.Value) as string ?? "";
    return v.Length >= CutAt ? i.Whole(i.el) : v;
  }
  /// A dropdown: what it offers is chosen, and the program is told. Own words only where it takes them.
  void ChooseIn(Item i, string text) {
    var h = new IntPtr(i.handle);
    if (Win.IsPlainCombo(h)) { if (!Win.Choose(h, text) && !Win.TypeInCombo(h, text)) throw new Refused("not-in-the-list"); return; }
    if (i.hasValue && !i.readOnly) { Timed(() => ((IUIAutomationValuePattern)i.el.GetCurrentPattern(Do.Value)).SetValue(text)); return; }
    if (!i.expand) throw new Refused("not-a-text-field");
    var found = false;
    Timed(() => {
      var e = (IUIAutomationExpandCollapsePattern)i.el.GetCurrentPattern(Do.Expand);
      e.Expand();
      try {
        IUIAutomationElement one = null;
        for (var n = 0; n < 20 && one == null; n++) { one = i.el.FindFirst(TreeScope.TreeScope_Descendants, uia.CreateAndCondition(uia.CreatePropertyCondition(Fact.Name, text), uia.CreatePropertyCondition(Fact.CanSelect, true))); if (one == null) Thread.Sleep(50); }
        if (one != null) { ((IUIAutomationSelectionItemPattern)one.GetCurrentPattern(Do.Select)).Select(); found = true; }
      } finally { e.Collapse(); }
    });
    if (!found) throw new Refused("not-in-the-list");
  }
  /// The chosen entry of a dropdown that has no text of its own.
  static string ChosenIn(Item i) {
    var s = i.el.GetCurrentPattern(10001) as IUIAutomationSelectionPattern;
    var all = s == null ? null : s.GetCurrentSelection();
    return all == null || all.Length == 0 ? null : all.GetElement(0).CurrentName;
  }

  /// Changes one place of an open letter, or adds at its end. Everything else in it stays, with its looks. `find` stands in it exactly once.
  object Write(int handle, string key, string seen, string find, string text) {
    IntPtr w; List<Item> items; Program_ p;
    var i = Find(handle, key, seen, out w, out items, out p, true);
    if (p.id != "word" || i.role != "document") throw new Refused("not-an-open-letter");
    if (string.IsNullOrEmpty(text) && find == null || text == null || text.Length > MaxText || text.Any(c => char.IsControl(c) && c != '\n' && c != '\r' && c != '\t')) throw new Refused("bad-text");
    Hands.MustBeFree(items[0].process);
    Timed(() => Letter.Change(w, find == null ? null : Norm(find), Norm(text), () => { acted = true; }));
    return new { written = true };
  }

  /// Moves a long list or page, without a mouse. What was out of sight can then be looked at.
  object Scroll(int handle, string key, string seen, string to) {
    IntPtr w; List<Item> items; Program_ p;
    var i = Find(handle, key, seen, out w, out items, out p, true);
    if (!i.scrolls) throw new Refused("cannot-scroll");
    if (to != "down" && to != "up" && to != "top" && to != "end") throw new Refused("bad-request");
    Hands.MustBeFree(items[0].process);
    acted = true;
    var s = (IUIAutomationScrollPattern)i.el.GetCurrentPattern(Do.Scroll);
    Timed(() => {
      if (to == "top" || to == "end") s.SetScrollPercent(-1, to == "top" ? 0 : 100);
      else s.Scroll(ScrollAmount.ScrollAmount_NoAmount, to == "down" ? ScrollAmount.ScrollAmount_LargeIncrement : ScrollAmount.ScrollAmount_LargeDecrement);
    });
    return new { at = (int)Math.Round(s.CurrentVerticalScrollPercent) };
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
    if (OfficeSave(i, p)) { Timed(() => Letter.Save(w, p.id, () => { acted = true; })); return new { pressed = i.name, now = "saved" }; }
    acted = true;
    if (i.combo != null && i.role == "listitem" && Win.IsPlainCombo(new IntPtr(i.combo.handle))) { if (!Win.Choose(new IntPtr(i.combo.handle), i.name)) throw new Refused("not-in-the-list"); return new { pressed = i.name, now = Now(i.combo) == i.name ? "chosen" : "not chosen" }; }
    if (i.role == "button" && Win.Click(new IntPtr(i.handle))) { }
    else if (i.invoke && !(FillsIn.Contains(i.role) && (i.toggle || i.select))) Timed(() => ((IUIAutomationInvokePattern)i.el.GetCurrentPattern(Do.Invoke)).Invoke());
    else if (i.toggle) Timed(() => ((IUIAutomationTogglePattern)i.el.GetCurrentPattern(Do.Toggle)).Toggle());
    else if (i.select) Timed(() => ((IUIAutomationSelectionItemPattern)i.el.GetCurrentPattern(Do.Select)).Select());
    // A branch of a tree is chosen and opened: only choosing it would show nothing of what is in it.
    if (i.expand && (i.role == "treeitem" || !i.invoke && !i.toggle && !i.select)) Timed(() => { var e = (IUIAutomationExpandCollapsePattern)i.el.GetCurrentPattern(Do.Expand); if (e.CurrentExpandCollapseState == ExpandCollapseState.ExpandCollapseState_LeafNode) return; if (e.CurrentExpandCollapseState == ExpandCollapseState.ExpandCollapseState_Expanded) e.Collapse(); else e.Expand(); });
    return new { pressed = i.name, now = After(i) };
  }

  /// Word and Excel say "pressed" and then sometimes do nothing. Their own door for saving tells whether it was done.
  static bool OfficeSave(Item i, Program_ p) { return (p.id == "word" || p.id == "excel") && i.role == "button" && !i.fileBox && Regex.IsMatch(i.name.Trim(), "^save$", RegexOptions.IgnoreCase); }

  /// How a tick or a choice stands after the press. Null for what does not stay pressed, and when the window is gone already.
  static string After(Item i) {
    try {
      if (i.toggle) { var on = i.el.GetCurrentPropertyValue(Fact.Toggled); return on is int ? (int)on == 1 ? "ticked" : (int)on == 0 ? "not ticked" : "partly ticked" : null; }
      return i.select && (FillsIn.Contains(i.role) || Rows.Contains(i.role)) ? true.Equals(i.el.GetCurrentPropertyValue(Fact.Selected)) ? "chosen" : "not chosen" : null;
    } catch (COMException) { return null; }
  }

  /// A program that hangs must not hang the helper. The answer is then "unsure", never "done".
  static void Timed(Action a) {
    Exception bad = null;
    var t = new Thread(() => { try { a(); } catch (Exception e) { bad = e; } }) { IsBackground = true };
    t.SetApartmentState(ApartmentState.MTA);
    t.Start();
    if (!t.Join(PressMs)) throw new TimeoutException();
    if (bad is Refused) throw bad;
    if (bad != null) throw new InvalidOperationException("control", bad);
  }

  [MTAThread]
  static int Main(string[] argv) {
    Win.RealSizes();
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
          case "write": answer = g.Write(win(), s("key"), s("seen"), s("find"), s("text")); break;
          case "scroll": answer = g.Scroll(win(), s("key"), s("seen"), s("to")); break;
          case "press": answer = g.Press(win(), s("key"), s("seen"), r.ContainsKey("approved") && true.Equals(r["approved"])); break;
          default: throw new Refused("bad-request");
        }
        answer = new { ok = true, result = answer };
      }
      catch (Refused e) { answer = new { ok = false, why = e.Message }; }
      catch (TimeoutException) { answer = new { ok = false, why = "unsure" }; }
      catch (InvalidOperationException e) { answer = new { ok = false, why = "unsure", kind = (e.InnerException ?? e).GetType().Name  }; }
      catch (COMException e) { answer = new { ok = false, why = "not-answering", kind = e.ErrorCode.ToString("x") + " " + e.StackTrace }; } // closed, or busy: look again later
      catch (Exception e) { answer = new { ok = false, why = "failed", kind = e.GetType().Name }; }
      Console.WriteLine(json.Serialize(answer));
    }
    return 0;
  }
}

// Forge Helper: files in the folders the person ticked, and nowhere else. Looking and reading change nothing. A new file
// never replaces one that is there; only `pc.replace` writes over a file, and then the old one is kept (Copies.cs). Moving,
// copying, writing over and the bin work on exactly the version the person saw on the card.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

static class PcFiles {
  const int Part = 512 * 1024, MaxFile = 20 * 1024 * 1024, MaxList = 500, MaxFound = 100, MaxLooked = 50000, MaxMany = 100, MaxHeld = 60 * 1024 * 1024;
  static readonly Regex Kinds = new Regex(@"\.(pdf|docx|xlsx|pptx|txt|csv|md|json|xml|png|jpg)$", RegexOptions.IgnoreCase);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Op { public IntPtr wnd; public int func; public string from; public string to; public ushort flags; public bool aborted; public IntPtr map; public string title; }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHFileOperation(ref Op op);

  static string S(Dictionary<string, object> a, string k) { object o; var s = a.TryGetValue(k, out o) ? o as string : null; if (s == null) throw new Refused("bad-request"); return s; }
  static int N(Dictionary<string, object> a, string k) { object o; if (!a.TryGetValue(k, out o) || !(o is int) || (int)o < 0) throw new Refused("bad-request"); return (int)o; }
  static string Seen(FileInfo f) { return Copies.Seen(f); }
  public static bool Plain(FileAttributes a) { return (a & (FileAttributes.ReparsePoint | FileAttributes.Hidden | FileAttributes.System)) == 0; }
  /// May it be shown in a list? Hidden ones, links and files with keys may not.
  public static bool Shown(FileSystemInfo x) { return Plain(x.Attributes) && !Folders.Closed(x is DirectoryInfo ? x.FullName + @"\x" : x.FullName); }
  static object Entry(FileInfo f) { return new { path = f.FullName, bytes = f.Length, changed = f.LastWriteTimeUtc.ToString("yyyy-MM-ddTHH:mm:ssZ"), seen = Seen(f) }; }

  static FileInfo There(string raw, string[] folders) {
    var f = new FileInfo(Folders.Check(raw, folders));
    if (!f.Exists) throw new Refused("no-such-file");
    return f;
  }
  static FileInfo Same(Dictionary<string, object> a, string key, string[] folders) {
    var f = There(S(a, key), folders);
    if (Seen(f) != S(a, "seen")) throw new Refused("file-changed");
    return f;
  }
  /// A folder that is ticked, or lies inside a ticked one.
  public static string Folder(string raw, string[] folders) {
    var full = Path.GetDirectoryName(Folders.Check(raw.TrimEnd('\\') + @"\x", folders));
    if (!Directory.Exists(full)) throw new Refused("no-such-folder");
    return full;
  }
  static string Free(string raw, string[] folders) {
    var to = Folders.Check(raw, folders);
    if (!Directory.Exists(Path.GetDirectoryName(to))) throw new Refused("no-such-folder");
    if (File.Exists(to) || Directory.Exists(to)) throw new Refused("name-is-taken");
    return to;
  }

  static readonly HashSet<string> Changes = new HashSet<string> { "pc.save", "pc.replace", "pc.copy", "pc.move", "pc.bin", "pc.folder", "pc.back" };
  /// Many files at once can take long: these go on after the first answer, and tell how far they are.
  public static bool MayTakeLong(string what) { return what == "pc.copy" || what == "pc.move" || what == "pc.bin" || what == "pc.back"; }

  public static object Carry(string what, Dictionary<string, object> a, bool effect, string[] folders, string home, HowFar far) {
    if (effect != Changes.Contains(what)) throw new Refused(effect ? "bad-request" : "needs-a-yes");
    var held = Path.Combine(home, "parts");
    switch (what) {
      case "pc.list": return List(a, folders);
      case "pc.search": return Search(S(a, "words"), folders);
      case "pc.inside": { object d; a.TryGetValue("folder", out d); return Inside.Search(S(a, "words"), d as string, folders); }
      case "pc.read": return Read(a, folders);
      case "pc.part": return Hold(a, held);
      case "pc.save": return Save(a, folders, held);
      case "pc.replace": return Replace(a, folders, held, home);
      case "pc.kept": { object o; return Copies.List(home, a.TryGetValue("path", out o) ? o as string : null, folders); }
      case "pc.now": return Now(a, folders, home);
      case "pc.copy": return Many(a, far, x => { var f = Same(x, "from", folders); File.Copy(f.FullName, Free(Kept(f, S(x, "to")), folders), false); });
      case "pc.move": return Many(a, far, x => Move(Same(x, "from", folders), S(x, "to"), folders));
      case "pc.bin": return Many(a, far, x => Bin(Same(x, "path", folders), home));
      case "pc.back": return Many(a, far, x => Back(x, folders, home));
      case "pc.folder": { var d = Free(S(a, "path"), folders); Directory.CreateDirectory(d); return new { made = d }; }
      default: throw new Refused("not-known-here");
    }
  }

  static object List(Dictionary<string, object> a, string[] folders) {
    object o;
    if (!a.TryGetValue("folder", out o) || o == null) return new { folders = folders.Where(Directory.Exists).ToArray(), files = new object[0], more = false };
    var d = new DirectoryInfo(Folder((string)o, folders));
    var subs = d.EnumerateDirectories().Where(x => Shown(x)).Select(x => x.FullName).OrderBy(x => x).Take(MaxList + 1).ToArray();
    var files = d.EnumerateFiles().Where(x => Shown(x)).OrderBy(x => x.Name).Take(MaxList + 1).ToArray();
    return new { folders = subs.Take(MaxList).ToArray(), files = files.Take(MaxList).Select(Entry).ToArray(), more = subs.Length > MaxList || files.Length > MaxList };
  }

  static object Search(string words, string[] folders) {
    var want = words.ToLowerInvariant().Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
    if (want.Length == 0) throw new Refused("bad-request");
    var found = new List<object>();
    var open = new Queue<string>(folders.Where(x => Directory.Exists(x) && (File.GetAttributes(x) & FileAttributes.ReparsePoint) == 0));
    var gone = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    var looked = 0;
    while (open.Count > 0 && found.Count < MaxFound && looked < MaxLooked) {
      var d = new DirectoryInfo(open.Dequeue());
      if (!gone.Add(d.FullName)) continue;
      FileSystemInfo[] all;
      try { all = d.GetFileSystemInfos(); } catch (UnauthorizedAccessException) { continue; } catch (IOException) { continue; }
      foreach (var x in all.OrderBy(x => x.Name)) {
        looked++;
        if (!Shown(x)) continue;
        var f = x as FileInfo;
        if (f == null) open.Enqueue(x.FullName);
        else if (found.Count < MaxFound && want.All(w => f.Name.ToLowerInvariant().Contains(w))) found.Add(Entry(f));
      }
    }
    return new { files = found.ToArray(), more = open.Count > 0 };
  }

  static object Read(Dictionary<string, object> a, string[] folders) {
    var f = There(S(a, "path"), folders);
    var part = N(a, "part");
    if (f.Length > MaxFile) throw new Refused("file-too-big");
    var seen = Seen(f);
    if (part > 0 && seen != S(a, "seen")) throw new Refused("file-changed");
    using (var s = new FileStream(f.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) {
      var b = new byte[Part];
      s.Seek((long)part * Part, SeekOrigin.Begin);
      int n = 0, r;
      while (n < Part && (r = s.Read(b, n, Part - n)) > 0) n += r;
      return new { data = Convert.ToBase64String(b, 0, n), bytes = f.Length, seen = seen, last = (long)(part + 1) * Part >= f.Length };
    }
  }

  /// Parts of a file to be saved wait in the helper's own folder. Nothing of the person's is touched.
  static object Hold(Dictionary<string, object> a, string held) {
    var id = S(a, "id"); var part = N(a, "part");
    if (!Regex.IsMatch(id, "^[0-9a-f-]{36}$") || part * (long)Part > MaxFile) throw new Refused("bad-request");
    var b = Convert.FromBase64String(S(a, "data"));
    if (b.Length > Part) throw new Refused("bad-request");
    Directory.CreateDirectory(held);
    foreach (var old in new DirectoryInfo(held).GetFiles().Where(x => x.LastWriteTimeUtc < DateTime.UtcNow.AddHours(-1))) old.Delete();
    if (new DirectoryInfo(held).GetFiles().Sum(x => x.Length) > MaxHeld) throw new Refused("too-many-files");
    using (var s = new FileStream(Path.Combine(held, id), FileMode.OpenOrCreate, FileAccess.Write)) { s.Seek((long)part * Part, SeekOrigin.Begin); s.Write(b, 0, b.Length); }
    return new { kept = b.Length };
  }

  /// The parts put together, checked, and taken off the PC again whatever the answer is.
  static T Whole<T>(Dictionary<string, object> a, string held, Func<byte[], T> use) {
    var id = S(a, "id");
    if (!Regex.IsMatch(id, "^[0-9a-f-]{36}$")) throw new Refused("bad-request");
    var part = Path.Combine(held, id);
    if (!File.Exists(part)) throw new Refused("no-such-file");
    try {
      if (!Kinds.IsMatch(S(a, "path"))) throw new Refused("file-can-run");
      var bytes = File.ReadAllBytes(part);
      string hash;
      using (var h = SHA256.Create()) hash = BitConverter.ToString(h.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
      if (hash != S(a, "sha256")) throw new Refused("file-changed");
      return use(bytes);
    } finally { File.Delete(part); }
  }

  static object Save(Dictionary<string, object> a, string[] folders, string held) {
    return Whole<object>(a, held, bytes => {
      var to = Free(S(a, "path"), folders);
      // Fails if a file with this name turned up meanwhile. A file that is only half written is taken away again.
      using (var s = new FileStream(to, FileMode.CreateNew, FileAccess.Write)) {
        try { s.Write(bytes, 0, bytes.Length); s.Flush(true); } catch { s.Dispose(); File.Delete(to); throw new Refused("disk-full"); }
      }
      return new { saved = to, bytes = bytes.Length, seen = Seen(new FileInfo(to)) };
    });
  }

  /// Writes over exactly the version on the card, after a copy of it was kept.
  static object Replace(Dictionary<string, object> a, string[] folders, string held, string home) {
    return Whole<object>(a, held, bytes => {
      var f = Same(a, "path", folders);
      Copy_ old = null;
      Copies.Over(f, S(a, "seen"), s => s.Write(bytes, 0, bytes.Length), () => { old = Copies.Keep(home, f, "before it was written over"); });
      return new { replaced = f.FullName, bytes = bytes.Length, seen = Seen(new FileInfo(f.FullName)), copy = old.id, keptUntil = Copies.Until(old) };
    });
  }

  static void Move(FileInfo f, string to, string[] folders) { f.MoveTo(Free(Kept(f, to), folders)); }
  /// One step backwards. Each works only on the very file it was made for.
  static void Back(Dictionary<string, object> x, string[] folders, string home) {
    switch (S(x, "how")) {
      case "old-version": Copies.Back(home, S(x, "copy"), S(x, "path"), S(x, "seen"), folders); break;
      case "move": Move(Same(x, "path", folders), S(x, "to"), folders); break;
      case "bin": Bin(Same(x, "path", folders), home); break;
      case "folder": {
        // Only an empty one, and never one of the folders the person ticked. Windows itself refuses when something is in it.
        var d = Folder(S(x, "path"), folders);
        if (folders.Any(k => string.Equals(k.TrimEnd('\\'), d.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))) throw new Refused("not-allowed-here");
        if (Directory.EnumerateFileSystemEntries(d).Any()) throw new Refused("folder-not-empty");
        Directory.Delete(d, false);
        break;
      }
      default: throw new Refused("bad-request");
    }
  }

  /// How these files stand now, and which of these copies are still there. Changes nothing.
  static object Now(Dictionary<string, object> a, string[] folders, string home) {
    Func<string, int, string[]> list = (k, most) => { object o; var l = a.TryGetValue(k, out o) ? o as System.Collections.IEnumerable : null; var all = l == null ? new string[0] : l.Cast<object>().Select(x => x as string).ToArray(); if (all.Length > most || all.Any(x => x == null)) throw new Refused("bad-request"); return all; };
    var files = list("paths", 300).Select(p => {
      var f = new FileInfo(Folders.Check(p, folders));
      if (!f.Exists) return new { path = p, seen = Directory.Exists(f.FullName) ? "folder" : "", bytes = 0L, sha256 = "" };
      return new { path = p, seen = Seen(f), bytes = f.Length, sha256 = true.Equals(a.ContainsKey("sums") ? a["sums"] : null) && f.Length <= MaxFile ? Copies.Sha(f.FullName) : "" };
    }).ToArray();
    return new { files = files, copies = Copies.Known(home, list("copies", 300)) };
  }

  /// A file keeps its kind: a new name cannot turn a letter into a program.
  static string Kept(FileInfo f, string to) { if (!string.Equals(Path.GetExtension(to), f.Extension, StringComparison.OrdinalIgnoreCase)) throw new Refused("another-kind-of-file"); return to; }

  /// Each one is tried; the answer says for each whether it was done.
  static object Many(Dictionary<string, object> a, HowFar far, Action<Dictionary<string, object>> one) {
    object o; System.Collections.IEnumerable list = a.TryGetValue("files", out o) ? o as System.Collections.IEnumerable : null;
    var all = list == null ? new Dictionary<string, object>[0] : list.Cast<object>().Select(x => x as Dictionary<string, object>).ToArray();
    if (all.Length == 0 || all.Length > MaxMany || all.Any(x => x == null)) throw new Refused("bad-request");
    var done = 0; string first = null; var not = new List<object>();
    Action<int, string> no = (n, why) => { first = first ?? why; not.Add(new { number = n, why = why }); };
    for (var i = 0; i < all.Length; i++) {
      far.At(i, all.Length);
      if (far.stop) { no(i + 1, "stopped-by-person"); continue; }
      try { one(all[i]); done++; }
      catch (Refused e) { no(i + 1, e.Message); }
      catch (IOException) { no(i + 1, "file-in-use"); }
      catch (UnauthorizedAccessException) { no(i + 1, "not-allowed-by-windows"); }
    }
    far.At(all.Length, all.Length);
    if (done == 0) throw new Refused(first);
    return new { done = done, notDone = not.ToArray() };
  }
  static void Bin(FileInfo f, string home) {
#if LAB
    // Tests have a bin of their own: the real one belongs to whoever sits at this PC.
    var lab = Path.Combine(home, "bin"); Directory.CreateDirectory(lab); f.MoveTo(Path.Combine(lab, f.Name));
#else
    // Only a disk in this PC has a bin. If Windows would delete it for good instead, it asks the person on their screen.
    if (new DriveInfo(Path.GetPathRoot(f.FullName)).DriveType != DriveType.Fixed) throw new Refused("no-bin-there");
    var op = new Op { func = 3, from = f.FullName + "\0\0", flags = 0x40 | 0x10 | 0x4 | 0x400 | 0x4000 };
    if (SHFileOperation(ref op) != 0 || op.aborted) throw new Refused("could-not-bin");
    f.Refresh();
    if (f.Exists) throw new Refused("could-not-bin");
#endif
  }
}

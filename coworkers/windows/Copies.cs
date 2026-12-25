// Forge Helper: the old version of a file, kept before a coworker writes over it. Each copy lies in the helper's own folder
// with a small note next to it, so "put the old one back" also works after a restart. Copies end after 30 days, and the
// oldest go first when all of them together are too big.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Threading;
using System.Web.Script.Serialization;

class Copy_ { public string id; public string path; public long bytes; public string sha; public long at; public long changed; public string why; }
class Opened_ { public string program; public string path; public long at; }

static class Copies {
  const long MaxOne = 200L * 1024 * 1024;
  static readonly TimeSpan Days = TimeSpan.FromDays(30), OpenedFor = TimeSpan.FromDays(7);
  static readonly object gate = new object();
  static long Most {
    get {
#if LAB
      var m = Environment.GetEnvironmentVariable("FORGE_LAB_COPIES"); if (m != null) return long.Parse(m);
#endif
      return 2L * 1024 * 1024 * 1024;
    }
  }
  static JavaScriptSerializer Json() { return new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024 }; }
  static string Dir(string home) { return Path.Combine(home, "copies"); }
  static string Bin(string home, string id) { return Path.Combine(Dir(home), id + ".old"); }
  static string Note(string home, string id) { return Path.Combine(Dir(home), id + ".json"); }
  static bool Good(string id) { return id != null && id.Length == 32 && id.All(c => (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')); }

  public static string Sha(string file) {
    using (var s = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) using (var h = SHA256.Create())
      return BitConverter.ToString(h.ComputeHash(s)).Replace("-", "").ToLowerInvariant();
  }
  /// What a file looks like from outside. The same value stands on the yes card.
  public static string Seen(FileInfo f) { return f.Length + "-" + f.LastWriteTimeUtc.Ticks; }
  public static string SeenOf(Copy_ c) { return c.bytes + "-" + c.changed; }
  public static string Said(long ticks) { return new DateTime(ticks, DateTimeKind.Utc).ToLocalTime().ToString("yyyy-MM-dd HH:mm"); }
  public static string Until(Copy_ c) { return Said(c.at + Days.Ticks); }

  /// Written next to its place and moved in, so a power cut never leaves half a note.
  static void Write(string file, object what) {
    var tmp = file + ".new";
    using (var s = new FileStream(tmp, FileMode.Create)) { var b = new System.Text.UTF8Encoding(false).GetBytes(Json().Serialize(what)); s.Write(b, 0, b.Length); s.Flush(true); }
    if (File.Exists(file)) File.Replace(tmp, file, null); else File.Move(tmp, file);
  }
  static List<Copy_> All(string home) {
    var all = new List<Copy_>();
    if (!Directory.Exists(Dir(home))) return all;
    foreach (var n in new DirectoryInfo(Dir(home)).GetFiles("*.json").Where(x => Good(Path.GetFileNameWithoutExtension(x.Name)))) {
      try { var c = Json().Deserialize<Copy_>(File.ReadAllText(n.FullName)); if (c != null && c.id + ".json" == n.Name && c.path != null && File.Exists(Bin(home, c.id))) all.Add(c); }
      catch (ArgumentException) { } catch (InvalidOperationException) { } // a note nobody can read is no copy; the clean-up takes it away
    }
    return all.OrderByDescending(x => x.at).ToList();
  }
  static void Drop(string home, string id) { File.Delete(Note(home, id)); File.Delete(Bin(home, id)); }

  /// Takes away what is too old, what is left over from a crash, and the oldest ones when there is no room for `need`.
  public static void Clean(string home, long need) {
    lock (gate) {
      if (!Directory.Exists(Dir(home))) return;
      var now = DateTime.UtcNow;
      var all = All(home);
      foreach (var c in all.Where(x => now.Ticks - x.at > Days.Ticks)) Drop(home, c.id);
      all = all.Where(x => now.Ticks - x.at <= Days.Ticks).ToList();
      var known = new HashSet<string>(all.Select(x => x.id));
      foreach (var f in new DirectoryInfo(Dir(home)).GetFiles().Where(x => x.Name != "opened.json" && !known.Contains(Path.GetFileNameWithoutExtension(x.Name)) && x.LastWriteTimeUtc < now.AddHours(-1))) f.Delete();
      for (var sum = all.Sum(x => x.bytes) + need; sum > Most && all.Count > 0; all.RemoveAt(all.Count - 1)) { var last = all[all.Count - 1]; sum -= last.bytes; Drop(home, last.id); }
    }
  }
  /// All of them, when the person asks for it in the helper's window.
  public static void Empty(string home) { lock (gate) { foreach (var c in All(home)) Drop(home, c.id); Clean(home, 0); } }
  public static string Sum(string home) { var all = All(home); return all.Count == 0 ? "None are kept now." : all.Count + " kept now, " + Math.Max(1, all.Sum(x => x.bytes) / (1024 * 1024)) + " MB."; }

  /// Keeps this file as it is now. When that cannot be done, the caller must not write over it.
  public static Copy_ Keep(string home, FileInfo f, string why) {
    lock (gate) {
      try {
        f.Refresh();
        if (f.Length > MaxOne || f.Length > Most) throw new Refused("too-big-to-keep-a-copy");
        Directory.CreateDirectory(Dir(home));
        var sha = Sha(f.FullName);
        // The same content was kept already: one copy is enough, and its 30 days begin again.
        var had = All(home).FirstOrDefault(x => string.Equals(x.path, f.FullName, StringComparison.OrdinalIgnoreCase) && x.sha == sha && x.changed == f.LastWriteTimeUtc.Ticks);
        if (had != null) { had.at = DateTime.UtcNow.Ticks; Write(Note(home, had.id), had); return had; }
        Clean(home, f.Length);
        var c = new Copy_ { id = Guid.NewGuid().ToString("N"), path = f.FullName, bytes = f.Length, sha = sha, at = DateTime.UtcNow.Ticks, changed = f.LastWriteTimeUtc.Ticks, why = why };
        try {
          using (var from = new FileStream(f.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
          using (var to = new FileStream(Bin(home, c.id), FileMode.CreateNew, FileAccess.Write)) { from.CopyTo(to); to.Flush(true); }
          f.Refresh();
          if (Seen(f) != SeenOf(c) || Sha(Bin(home, c.id)) != sha) throw new Refused("file-changed");
          Write(Note(home, c.id), c);
        } catch { File.Delete(Bin(home, c.id)); throw; }
        return c;
      }
      catch (IOException) { throw new Refused("no-copy-possible"); }
      catch (UnauthorizedAccessException) { throw new Refused("no-copy-possible"); }
    }
  }

  /// Puts new content in the place of a file in one step: there is never half a file, and never none.
  public static void Over(FileInfo f, string seen, Action<Stream> fill, Action keepOld) {
    var tmp = Path.Combine(f.DirectoryName, "~forge-" + Guid.NewGuid().ToString("N") + ".tmp");
    try {
      try { using (var s = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write)) { fill(s); s.Flush(true); } }
      catch (IOException) { throw new Refused("disk-full"); }
      if ((f.Attributes & FileAttributes.ReadOnly) != 0) throw new Refused("not-allowed-by-windows");
      keepOld();
      f.Refresh();
      if (!f.Exists || Seen(f) != seen) throw new Refused("file-changed"); // somebody saved it in the meantime
      for (var n = 0; ; n++) {
        try { File.Replace(tmp, f.FullName, null, true); return; }
        catch (IOException) {
          // Open in a program, or a virus checker looks at it. As long as the new one still waits, nothing was changed.
          if (!File.Exists(tmp) || !File.Exists(f.FullName)) throw;
          if (n == 10) throw new Refused("file-in-use");
        }
        Thread.Sleep(100);
      }
    } finally { if (File.Exists(tmp)) File.Delete(tmp); }
  }

  /// The old one goes back. What stands there now is kept first, so this can be taken back as well.
  public static void Back(string home, string id, string path, string seen, string[] folders) {
    if (!Good(id)) throw new Refused("bad-request");
    var full = Folders.Check(path, folders);
    var c = All(home).FirstOrDefault(x => x.id == id);
    if (c == null || DateTime.UtcNow.Ticks - c.at > Days.Ticks) throw new Refused("old-version-is-gone");
    if (!string.Equals(c.path, full, StringComparison.OrdinalIgnoreCase)) throw new Refused("not-on-the-card");
    if (Sha(Bin(home, c.id)) != c.sha) throw new Refused("old-version-is-damaged");
    var f = new FileInfo(full);
    Action<Stream> fill = s => { using (var from = File.OpenRead(Bin(home, c.id))) from.CopyTo(s); };
    if (f.Exists) {
      if (Seen(f) != seen) throw new Refused("file-changed");
      Over(f, seen, fill, () => Keep(home, f, "before the old one was put back"));
    } else {
      if (seen != "") throw new Refused("no-such-file");
      if (!Directory.Exists(f.DirectoryName)) throw new Refused("no-such-folder");
      if (Directory.Exists(full)) throw new Refused("name-is-taken");
      try { using (var s = new FileStream(full, FileMode.CreateNew, FileAccess.Write)) { try { fill(s); s.Flush(true); } catch { s.Dispose(); File.Delete(full); throw new Refused("disk-full"); } } }
      catch (IOException) { throw new Refused("name-is-taken"); }
    }
    File.SetLastWriteTimeUtc(full, new DateTime(c.changed, DateTimeKind.Utc)); // the same file as before, also in its date
  }

  static object Tell(Copy_ c) { return new { copy = c.id, path = c.path, bytes = c.bytes, kept = Said(c.at), until = Until(c), why = c.why, seen = SeenOf(c) }; }
  static bool Ticked(string path, string[] folders) { try { Folders.Check(path, folders); return true; } catch (Refused) { return false; } }
  /// The kept versions of one file, or the newest of all. Of folders that are no longer ticked, nothing is told.
  public static object List(string home, string path, string[] folders) {
    var want = path == null ? null : Folders.Check(path, folders);
    var all = All(home).Where(x => want == null ? Ticked(x.path, folders) : string.Equals(x.path, want, StringComparison.OrdinalIgnoreCase)).ToList();
    return new { copies = all.Take(50).Select(Tell).ToArray(), more = all.Count > 50 };
  }
  public static object[] Known(string home, IEnumerable<string> ids) { var want = new HashSet<string>(ids); return All(home).Where(x => want.Contains(x.id)).Select(Tell).ToArray(); }

  /// A file a coworker opened in a program. "Save" pressed there writes over it, so it is kept before that press.
  public static void Opened(string home, string program, string path) {
    lock (gate) {
      Directory.CreateDirectory(Dir(home));
      var all = OpenedNow(home).Where(x => !string.Equals(x.path, path, StringComparison.OrdinalIgnoreCase)).Concat(new[] { new Opened_ { program = program, path = path, at = DateTime.UtcNow.Ticks } });
      Write(Path.Combine(Dir(home), "opened.json"), all.Reverse().Take(50).Reverse().ToArray());
    }
  }
  static List<Opened_> OpenedNow(string home) {
    var f = Path.Combine(Dir(home), "opened.json");
    if (!File.Exists(f)) return new List<Opened_>();
    return (Json().Deserialize<List<Opened_>>(File.ReadAllText(f)) ?? new List<Opened_>()).Where(x => DateTime.UtcNow.Ticks - x.at < OpenedFor.Ticks).ToList();
  }
  /// `titles`: the titles of the program's windows. The name of the file stands there.
  public static void BeforePress(string home, string program, IList<string> titles, string[] folders) {
    foreach (var o in OpenedNow(home).Where(x => x.program == program && titles.Any(t => t.IndexOf(Path.GetFileNameWithoutExtension(x.path), StringComparison.OrdinalIgnoreCase) >= 0) && Ticked(x.path, folders))) {
      var f = new FileInfo(o.path);
      if (f.Exists) Keep(home, f, "before a press in " + program);
    }
  }
}

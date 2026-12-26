// Forge Helper: joins this PC to Forge, so coworkers can work the programs the person ticked. The rules about programs
// are in Guard.cs. This part keeps the link: the PC's key is made here and Windows does not give it out again. A command
// runs only when Forge's worker signed it, for this PC, in time, and only once: its number is saved before it starts.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

class Refused401 : Exception { }
class LinkInfo { public string origin; public string computerId; public string commandKey; public string name; public string keyName; }
/// A program an admin of the firm added in Forge. The person ticks it here; `Signed.cs` checks who made it.
class FirmProgram { public string id; public string name; public string path; public string signer; public bool drawn; }
class Settings {
  public LinkInfo link; public long counter; public List<string> done = new List<string>();
  public List<string> programs = new List<string>(); public List<string> folders = new List<string>();
  public List<FirmProgram> offered = new List<FirmProgram>(), ticked = new List<FirmProgram>(); // the firm's own programs: said by Forge, and agreed to here
  public List<string> stopped = new List<string>(); // jobs the person stopped here
  public Program_[] lab; // read by the test version only
}

/// Programs people can tick. Only tested ones; the path is fixed here, so settings cannot point a name at something else.
static class Catalog {
  static string Pf(string p) { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), p); }
  public static readonly string[] None = new string[0];
  public static readonly Tuple<string, Program_>[] All = {
    Tuple.Create("Word", new Program_ { id = "word", path = Pf(@"Microsoft Office\root\Office16\WINWORD.EXE"), level = "full", free = None, never = None }),
    Tuple.Create("Excel", new Program_ { id = "excel", path = Pf(@"Microsoft Office\root\Office16\EXCEL.EXE"), level = "full", free = None, never = None }),
    Tuple.Create("PowerPoint", new Program_ { id = "powerpoint", path = Pf(@"Microsoft Office\root\Office16\POWERPNT.EXE"), level = "full", free = None, never = None }),
  };
}

/// The firm's own programs. Three things must fit: the person ticked it here, the command holds it signed by Forge's worker,
/// and the file on this PC is signed by whom the admin named.
static class Firm {
  public static bool Same(FirmProgram a, FirmProgram b) { return a.id == b.id && a.path == b.path && a.signer == b.signer && a.drawn == b.drawn; }
  static string Word(Dictionary<string, object> d, string key) { object v; return d.TryGetValue(key, out v) ? v as string : null; }
  public static FirmProgram[] From(object list) {
    var all = list as System.Collections.IEnumerable;
    if (all == null || list is string) return new FirmProgram[0];
    return all.Cast<object>().Select(x => x as Dictionary<string, object>).Where(x => x != null).Select(x => {
      object drawn;
      return new FirmProgram { id = Word(x, "id"), name = Word(x, "name"), path = Word(x, "path"), signer = Word(x, "signer"), drawn = x.TryGetValue("drawn", out drawn) && true.Equals(drawn) };
    }).Where(x => !string.IsNullOrEmpty(x.id) && !string.IsNullOrEmpty(x.name) && !string.IsNullOrEmpty(x.path) && !string.IsNullOrEmpty(x.signer) && !Catalog.All.Any(c => c.Item2.id == x.id)).Take(30).ToArray();
  }
  /// Why it cannot be used on this PC, for the window here. Null when it can.
  public static string Wrong(FirmProgram p) {
    if (!File.Exists(p.path)) return "not on this PC";
    if (Never.Is(p.path) || !Guard.AdminOnly(p.path)) return "never allowed";
    var by = Signed.By(p.path);
    return by == null ? "no valid signature" : by != p.signer ? "signed by someone else" : null;
  }
}

class Link {
  const int Remember = 500, LongestMs = 80000;
  /// 2: files can be written over with the old one kept, work can take long, a locked screen is told, pictures of a window.
  /// 4: programs of the firm's own list.
  const int Version = 6;
  static readonly string[] ForgeHosts = { }; // filled in for each installation; empty = any https address the person types
  static readonly byte[] SpkiHead = { 0x30,0x59,0x30,0x13,0x06,0x07,0x2a,0x86,0x48,0xce,0x3d,0x02,0x01,0x06,0x08,0x2a,0x86,0x48,0xce,0x3d,0x03,0x01,0x07,0x03,0x42,0x00,0x04 };
  readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
  readonly string file;
  readonly object gate = new object();
  public readonly string home;
  readonly LongWork work;
  public Settings s;
  public volatile bool paused;
  public Action<string> onStatus = x => { };
  public Action onOffer = () => { };

  public Link(string dir) {
    Directory.CreateDirectory(dir);
    file = Path.Combine(dir, "settings.json");
    s = File.Exists(file) ? json.Deserialize<Settings>(File.ReadAllText(file)) : new Settings();
    home = dir; work = new LongWork(dir);
    Banner.onStop = StopJob;
    Hands.onTouch = x => Banner.YoursAgain();
    try { Copies.Clean(dir, 0); } catch (IOException) { } catch (UnauthorizedAccessException) { } // the next start tries again
  }
  /// Nothing more is done here for this job, also after a restart.
  void StopJob(string job) {
    if (job == "") return;
    lock (gate) { if (!s.stopped.Contains(job)) s.stopped = s.stopped.Concat(new[] { job }).Reverse().Take(100).Reverse().ToList(); Save(); }
    work.Stop(job);
    onStatus("Stopped by you");
  }

  /// Written next to the old file and swapped in, so a power cut cannot leave half a file.
  [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, SetLastError = true)]
  static extern bool MoveFileEx(string from, string to, int how);

  public void Save() {
    lock (gate) {
      var tmp = file + ".new";
      using (var f = new FileStream(tmp, FileMode.Create)) { var b = Encoding.UTF8.GetBytes(json.Serialize(s)); f.Write(b, 0, b.Length); f.Flush(true); }
      // One step: there is never a moment without a file, or what already ran could be forgotten. 1 = replace, 8 = wait for the disk.
      // A virus checker may hold the file for a moment, so it tries for a second.
      for (var n = 0; !MoveFileEx(tmp, file, 1 | 8); n++) { if (n == 20) throw new IOException("The settings could not be saved."); Thread.Sleep(50); }
    }
  }

  static string AddressOf(string text) {
    var u = new Uri(text.Contains("://") ? text.Trim() : "https://" + text.Trim());
    if (u.Scheme != "https" && !(u.Scheme == "http" && u.Host == "localhost")) throw new Exception("This is not a safe address.");
    if (ForgeHosts.Length > 0 && !ForgeHosts.Contains(u.Host)) throw new Exception("This is not your Forge address.");
    return u.GetLeftPart(UriPartial.Authority);
  }

  Dictionary<string, object> Post(string origin, string path, string body, IDictionary<string, string> heads) {
    var r = (HttpWebRequest)WebRequest.Create(origin + "/api/coworkers/link/" + path);
    r.Method = "POST"; r.ContentType = "application/json"; r.AllowAutoRedirect = false; r.UseDefaultCredentials = false; r.Timeout = r.ReadWriteTimeout = 60000; r.KeepAlive = false;
    if (heads != null) foreach (var h in heads) r.Headers[h.Key] = h.Value;
    var bytes = Encoding.UTF8.GetBytes(body);
    try {
      using (var o = r.GetRequestStream()) o.Write(bytes, 0, bytes.Length);
      using (var a = (HttpWebResponse)r.GetResponse()) {
        if (a.StatusCode != HttpStatusCode.OK) throw new Exception("Forge answered " + (int)a.StatusCode);
        using (var rd = new StreamReader(a.GetResponseStream(), Encoding.UTF8)) return (Dictionary<string, object>)json.Deserialize<Dictionary<string, object>>(rd.ReadToEnd())["data"];
      }
    } catch (WebException e) {
      var a = e.Response as HttpWebResponse;
      if (a != null) using (a) { if (a.StatusCode == HttpStatusCode.Unauthorized) throw new Refused401(); throw new Exception("Forge answered " + (int)a.StatusCode); }
      throw;
    }
  }

  static ECDsaCng Import(string spki) {
    var b = Convert.FromBase64String(spki);
    if (b.Length != SpkiHead.Length + 64 || !b.Take(SpkiHead.Length).SequenceEqual(SpkiHead)) throw new Exception("Forge's key is not readable.");
    var blob = new byte[] { 0x45, 0x43, 0x53, 0x31, 32, 0, 0, 0 }.Concat(b.Skip(SpkiHead.Length)).ToArray();
    return new ECDsaCng(CngKey.Import(blob, CngKeyBlobFormat.EccPublicBlob)) { HashAlgorithm = CngAlgorithm.Sha256 };
  }

  public void Connect(string address, string code, string name) {
    var origin = AddressOf(address);
    var keyName = "Forge Helper " + Guid.NewGuid().ToString("N");
    var key = CngKey.Create(CngAlgorithm.ECDsaP256, keyName, new CngKeyCreationParameters { ExportPolicy = CngExportPolicies.None });
    try {
      var pub = Convert.ToBase64String(SpkiHead.Concat(key.Export(CngKeyBlobFormat.EccPublicBlob).Skip(8)).ToArray());
      Dictionary<string, object> got;
      try { got = Post(origin, "pair", json.Serialize(new { code = code, kind = "windows", name = name, publicKey = pub }), null); }
      catch (Refused401) { throw new Exception("That code did not work. Get a new one in Forge."); }
      Import((string)got["commandKey"]).Dispose(); // checked now, so a wrong answer never replaces a working link
      Forget("");
      s.link = new LinkInfo { origin = origin, computerId = (string)got["computerId"], commandKey = (string)got["commandKey"], name = name, keyName = keyName };
      s.done = new List<string>(); s.counter = 0;
      Save();
    } catch { key.Delete(); throw; }
    key.Dispose();
  }
  /// Why this PC is not connected any more, and how far work was that was going on. For the window.
  public string left = "";
  /// Without a link nobody can stop what goes on here, so it ends now. The link goes first: a command that is just beginning looks for it.
  public void Forget(string why) {
    var was = s.link;
    s.link = null;
    Thread.MemoryBarrier();
    left = why + work.StopAll();
    try { if (was != null && CngKey.Exists(was.keyName)) CngKey.Open(was.keyName).Delete(); } finally { Save(); }
  }

  /// Learning by watching: started and ended by the person here. Kept until Forge has it, so a lost connection loses nothing.
  public Watch watch; Step[] shown; string shownPlace;
  public void Show_(string id, string name) { if (watch != null) throw new Refused("already-watching"); shown = null; watch = new Watch(Rules(), id, name); }
  public string Finish(bool keep) {
    if (watch != null) { shown = watch.End(); shownPlace = watch.place; watch = null; }
    if (!keep || shown == null || shown.Length < 2) { var none = keep; shown = null; return none ? "Nothing was noted, so nothing was sent." : "Thrown away."; }
    var body = new { place = shownPlace, steps = shown };
    Dictionary<string, object> got;
    // The other link may have used a later number at the same moment; a second try gets a newer one.
    try { got = Ask(s.link, "shown", body); } catch (Refused401) { got = Ask(s.link, "shown", body); }
    if (!true.Equals(got["kept"])) return "You have 20 of these in Forge already. Delete some there, then press Finish again.";
    shown = null;
    return "Sent. Read it in Forge, under Skills, before a coworker sees it.";
  }
  public bool Waiting { get { return watch != null || shown != null; } }

  static long Now() { return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds; }

  Dictionary<string, object> Ask(LinkInfo l, string path, object body) {
    lock (gate) { s.counter = Math.Max(s.counter + 1, Now()); Save(); }
    var n = s.counter.ToString();
    var text = json.Serialize(body);
    string hash;
    using (var h = SHA256.Create()) hash = BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(text))).Replace("-", "").ToLowerInvariant();
    string signature;
    using (var k = CngKey.Open(l.keyName)) using (var e = new ECDsaCng(k) { HashAlgorithm = CngAlgorithm.Sha256 })
      signature = Convert.ToBase64String(e.SignData(Encoding.UTF8.GetBytes("forge-link.v1\n" + l.computerId + "\n" + n + "\n" + path + "\n" + hash)));
    return Post(l.origin, path, text, new Dictionary<string, string> { { "x-forge-computer", l.computerId }, { "x-forge-counter", n }, { "x-forge-signature", signature } });
  }

  /// The command, or null when it must not run.
  Dictionary<string, object> Check(LinkInfo l, Dictionary<string, object> command, long now) {
    var body = command["body"] as string; var sig = command["signature"] as string;
    if (body == null || sig == null) return null;
    using (var k = Import(l.commandKey)) if (!k.VerifyData(Encoding.UTF8.GetBytes(body), Convert.FromBase64String(sig))) return null;
    var c = json.Deserialize<Dictionary<string, object>>(body);
    if (!1.Equals(c["v"]) || (string)c["computerId"] != l.computerId || !(Convert.ToInt64(c["expiresAt"]) > now)) return null;
    var id = (string)c["id"];
    lock (gate) {
      if (s.done.Contains(id)) return null;
      s.done = s.done.Concat(new[] { id }).Reverse().Take(Remember).Reverse().ToList();
      Save();
    }
    return c;
  }

  /// `allowed`: what the worker signed into this command. Without a command: what Forge said last, only for what is shown here.
  public Config Rules(FirmProgram[] allowed = null) {
    Program_[] p;
#if LAB
    p = s.lab ?? new Program_[0];
#else
    p = Catalog.All.Select(x => x.Item2).Where(x => s.programs.Contains(x.id) && File.Exists(x.path)).ToArray();
#endif
    var list = allowed ?? s.offered.ToArray();
    var firm = s.ticked.Where(x => list.Any(y => Firm.Same(x, y)) && Firm.Wrong(x) == null);
    p = p.Concat(firm.Select(x => new Program_ { id = x.id, path = x.path, level = "full", free = Catalog.None, never = Catalog.None, drawn = x.drawn })).ToArray();
    return new Config { programs = p, folders = s.folders.Where(x => Folders.Why(x, home) == null).ToArray(), home = home };
  }

  /// What Forge offers. Kept, so the window shows it also without a connection. A program that changed has to be ticked anew.
  void Offer(Dictionary<string, object> said) {
    object list;
    if (!said.TryGetValue("programs", out list)) return;
    var now = Firm.From(list);
    if (now.Length == s.offered.Count && now.All(x => s.offered.Any(y => Firm.Same(x, y) && x.name == y.name))) return;
    lock (gate) { s.offered = now.ToList(); s.ticked = s.ticked.Where(x => now.Any(y => Firm.Same(x, y))).ToList(); Save(); }
    onOffer();
  }
  public void Tick(string id, bool on) {
    lock (gate) {
      var p = s.offered.FirstOrDefault(x => x.id == id);
      var more = on && p != null && Firm.Wrong(p) == null ? new[] { p } : new FirmProgram[0];
      s.ticked = s.ticked.Where(x => x.id != id).Concat(more).ToList();
      Save();
    }
  }

  /// For the strip on the screen.
  static string Doing(string what) {
    switch (what) {
      case "apps.open": return "is opening a program";
      case "apps.look": case "apps.picture": case "apps.near": case "apps.find": return "is looking at a program window";
      case "apps.type": case "apps.write": case "apps.scroll": case "apps.click": case "apps.press": case "apps.pressat": return "is working in a program";
      default: return "is working on your files";
    }
  }

  object Perform(LinkInfo l, Dictionary<string, object> c, string session) {
    var effect = true.Equals(c["hasEffect"]);
    var id = (string)c["id"]; var what = (string)c["what"]; var job = c["jobId"] as string ?? "";
    object by; c.TryGetValue("by", out by);
    var far = new HowFar { job = job };
    object result = null; string status = null, why = null;
    Guard hands = null;
    var t = new Thread(() => {
      try {
        if (paused) throw new Refused("paused-by-person");
        if (s.link != l) throw new Refused("stopped-by-person");
        if (s.stopped.Contains(job)) throw new Refused("stopped-by-person");
        Present.MustBeOpen();
        if (effect && work.Busy) throw new Refused("still-busy-with-the-last-one");
        if (effect || (what.StartsWith("apps.") && what != "apps.list")) Banner.Working(job, by as string, Doing(what));
        var a = c["args"] as Dictionary<string, object> ?? new Dictionary<string, object>();
        object allowed; c.TryGetValue("programs", out allowed);
        var rules = Rules(Firm.From(allowed));
        result = what.StartsWith("pc.") ? PcFiles.Carry(what, a, effect, rules.folders, home, far) : (hands = new Guard(rules)).Carry(what, a, effect); status = "done"; // made afresh, so a tick taken away counts at once
      }
      catch (Refused e) { status = "failed"; why = e.Message; }
      catch (Exception e) { status = effect && (what.StartsWith("pc.") || hands != null && hands.acted) ? "unsure" : "failed"; why = e is TimeoutException ? "took-too-long" : "not-answering"; }
    }) { IsBackground = true };
    t.SetApartmentState(ApartmentState.MTA);
    var slow = effect && PcFiles.MayTakeLong(what);
    if (slow) work.first = far;
    t.Start();
    if (!t.Join(slow ? work.soonMs : LongestMs)) {
      if (!slow) return new { session = session, commandId = id, status = effect ? "unsure" : "failed", result = (object)new { why = "took-too-long" } };
      var first = work.Begin(id, job, what, far, () => { t.Join(); return Tuple.Create(status, why == null ? result : new { why = why }); });
      work.first = null; // it is in the list now
      return new { session = session, commandId = id, status = "going", result = first };
    }
    work.first = null;
    return new { session = session, commandId = id, status = status, result = why == null ? result : new { why = why } };
  }

  /// Keeps the one live link until it is ended here or in Forge.
  public void Run() {
    var pause = 1000;
    for (LinkInfo l; (l = s.link) != null;) {
      try {
        var hi = Ask(l, "hello", new { version = Version, programs = Rules().programs.Select(x => x.id).ToArray(), folders = Rules().folders.Select(x => Path.GetFileName(x.TrimEnd('\\'))).Take(20).ToArray() });
        var session = (string)hi["session"];
        Offer(hi);
        onStatus("Connected");
        while (s.link == l) {
          var got = Ask(l, "next", new { session = session, state = paused ? "paused" : Present.Screen() });
          pause = 1000;
          Offer(got);
          work.Tell((id, status, result) => { object stop; return !(Ask(l, "result", new { session = session, commandId = id, status = status, result = result }).TryGetValue("stop", out stop) && true.Equals(stop)) || status != "going"; });
          var cmd = got["command"] as Dictionary<string, object>;
          if (cmd == null) continue;
          var c = Check(l, cmd, Convert.ToInt64(got["now"]));
          if (c == null) continue;
          onStatus("Working");
          var done = Perform(l, c, session);
          Ask(l, "result", done);
          onStatus("Connected");
        }
      } catch (Exception e) {
        if (s.link != l) continue;
        if (e is Refused401) {
          // A second "no" to a plain hello means this PC was removed, not just that an older link ended.
          var known = Known(l);
          if (known == false) { Forget("This PC was removed in Forge."); onStatus("Removed in Forge"); return; }
          // Refused, and no answer to the second question: long work goes on only when Forge says that this PC is still connected.
          if (known == null) work.StopAll();
        }
        onStatus("Forge cannot be reached. Trying again.");
        Thread.Sleep(pause);
        pause = Math.Min(pause * 2, 60000);
      }
    }
    onStatus("Not connected");
  }
  /// null: no answer.
  bool? Known(LinkInfo l) { try { Ask(l, "hello", new { }); return true; } catch (Refused401) { return false; } catch { return null; } }
}

/// The small window: connect, tick programs and folders, pause.
class Screen_ : Form {
  readonly Link link;
  readonly Label status = new Label { AutoSize = true };
  readonly FlowLayoutPanel page = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true, Padding = new Padding(24) };
  readonly NotifyIcon tray = new NotifyIcon { Icon = SystemIcons.Application, Text = "Forge Helper", Visible = true };
  bool quitting;
  public Screen_(Link l) {
    link = l;
    Text = "Forge Helper"; ClientSize = new Size(440, 620); StartPosition = FormStartPosition.CenterScreen; BackColor = Color.White;
    Font = new Font("Segoe UI", 10); AutoScaleMode = AutoScaleMode.Dpi; Controls.Add(page);
    var menu = new ContextMenuStrip();
    menu.Items.Add("Open", null, (a, b) => { Show(); Activate(); });
    menu.Items.Add("Stop what the coworker does here", null, (a, b) => Banner.Stop());
    menu.Items.Add("Quit", null, (a, b) => { quitting = true; Close(); });
    tray.ContextMenuStrip = menu;
    tray.DoubleClick += (a, b) => { Show(); Activate(); };
    link.onStatus = x => { if (IsHandleCreated) BeginInvoke((Action)(() => { var was = link.s.link == null; status.Text = x; if (was && page.Tag as string != "off") Fill(); })); };
    link.onOffer = () => { if (IsHandleCreated && !link.Waiting) BeginInvoke((Action)Fill); };
    Fill();
    if (link.s.link != null) Go();
  }
  protected override void OnFormClosing(FormClosingEventArgs e) {
    if (!quitting && e.CloseReason == CloseReason.UserClosing && link.s.link != null) { e.Cancel = true; Hide(); return; }
    tray.Dispose(); base.OnFormClosing(e);
  }
  void Go() { new Thread(link.Run) { IsBackground = true }.Start(); }
  T Put<T>(T c, int gap = 10) where T : Control { c.Margin = new Padding(0, 0, 0, gap); page.Controls.Add(c); return c; }
  Label Say(string t, bool big = false, int gap = 10) { return Put(new Label { Text = t, AutoSize = true, MaximumSize = new Size(380, 0), Font = big ? new Font("Segoe UI Semibold", 12) : Font }, gap); }
  Button Press_(string t, Action a) { var b = Put(new Button { Text = t, AutoSize = true, Padding = new Padding(10, 4, 10, 4), FlatStyle = FlatStyle.System }); b.Click += (x, y) => a(); return b; }

  void Fill() {
    page.SuspendLayout();
    page.Controls.Clear();
    if (link.s.link == null) Join(); else Joined();
    page.ResumeLayout();
  }
  void Join() {
    page.Tag = "off";
    if (link.left != "") Say(link.left);
    Say("Connect this PC to Forge", true);
    Say("In Forge, open Coworkers, choose \"Your computers\" and get a code.");
    Say("Forge address", false, 2);
    var address = Put(new TextBox { Width = 380, AccessibleName = "Forge address" });
    Say("Code", false, 2);
    var code = Put(new TextBox { Width = 380, AccessibleName = "Code", CharacterCasing = CharacterCasing.Upper });
    var wrong = new Label { AutoSize = true, MaximumSize = new Size(380, 0), ForeColor = Color.Firebrick };
    Press_("Connect", () => {
      try { link.Connect(address.Text, code.Text, Environment.MachineName); wrong.Text = ""; Fill(); Go(); }
      catch (Exception e) { wrong.Text = e.Message; }
    });
    Put(wrong);
  }
  void Joined() {
    page.Tag = "on";
    Say("This PC is connected", true, 2);
    Put(status, 18);
    Say("Programs coworkers may use", true, 4);
    Say("Nothing is sent, saved over or deleted without your yes.");
    foreach (var c in Catalog.All) {
      var id = c.Item2.id; var there = File.Exists(c.Item2.path);
      var box = Put(new CheckBox { Text = there ? c.Item1 : c.Item1 + " (not on this PC)", AutoSize = true, Enabled = there, Checked = there && link.s.programs.Contains(id) }, 4);
      box.CheckedChanged += (a, b) => { link.s.programs = box.Checked ? link.s.programs.Concat(new[] { id }).Distinct().ToList() : link.s.programs.Where(x => x != id).ToList(); link.Save(); if (!link.Waiting) BeginInvoke((Action)Fill); };
    }
    foreach (var x in link.s.offered) {
      var it = x; var wrong = Firm.Wrong(it);
      var box = Put(new CheckBox { Text = wrong == null ? it.name : it.name + " (" + wrong + ")", AutoSize = true, Enabled = wrong == null, Checked = wrong == null && link.s.ticked.Any(y => Firm.Same(y, it)) }, 4);
      box.CheckedChanged += (a, b) => link.Tick(it.id, box.Checked);
    }
    Say("Show a coworker how", true, 4).Margin = new Padding(0, 16, 0, 4);
    if (link.Waiting) {
      var n = Say("");
      Action count = () => { n.Text = link.watch == null ? "Not sent yet." : "Watching " + link.watch.place + ". Steps noted: " + link.watch.Count; };
      count();
      if (link.watch != null) link.watch.onStep = () => { if (IsHandleCreated) BeginInvoke(count); };
      Action<bool> end = keep => { string x; try { x = link.Finish(keep); } catch (Exception) { x = "Forge cannot be reached. Nothing is lost: press Finish again."; } Fill(); MessageBox.Show(this, x, "Forge Helper"); };
      Press_("Finish", () => end(true));
      Press_("Throw away", () => end(false));
    } else {
      Say("It notes what you press and which boxes you fill in that one program, never what you type.");
      foreach (var c in Catalog.All.Where(x => link.s.programs.Contains(x.Item2.id) && File.Exists(x.Item2.path))) {
        var it = c;
        Press_("Show how in " + it.Item1, () => { try { link.Show_(it.Item2.id, it.Item1); } catch (Refused e) { MessageBox.Show(this, e.Message, "Forge Helper"); } Fill(); });
      }
    }
    Say("Folders they may look in and save to", true, 4).Margin = new Padding(0, 16, 0, 4);
    foreach (var f in link.s.folders.ToArray()) { var dir = f; var why = Folders.Why(dir, link.home); Say(why == null ? dir : dir + "\n" + why, false, 2); Press_("Remove", () => { link.s.folders = link.s.folders.Where(x => x != dir).ToList(); link.Save(); Fill(); }); }
    Press_("Add a folder", () => {
      using (var d = new FolderBrowserDialog()) if (d.ShowDialog(this) == DialogResult.OK) { var no = Folders.Why(d.SelectedPath, link.home); if (no != null) { MessageBox.Show(this, no, "Forge Helper"); return; } link.s.folders = link.s.folders.Concat(new[] { d.SelectedPath }).Distinct().ToList(); link.Save(); Fill(); }
    });
    Say("Old versions", true, 4).Margin = new Padding(0, 16, 0, 4);
    Say("Before a coworker writes over a file, the old one is kept here for 30 days. " + Copies.Sum(link.home));
    Press_("Delete the old versions", () => { if (MessageBox.Show(this, "Delete all old versions that are kept here? They cannot be put back after that.", "Forge Helper", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) == DialogResult.Yes) { Copies.Empty(link.home); Fill(); } });
    Button p = null;
    p = Press_(link.paused ? "Go on" : "Pause everything", () => { link.paused = !link.paused; p.Text = link.paused ? "Go on" : "Pause everything"; });
    Press_("Disconnect", () => { link.Forget("This PC is no longer connected."); Fill(); });
  }
}

static class Start {
  [STAThread]
  static int Main(string[] argv) {
    Win.RealSizes(); // before the first window
    ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)12288;
#if LAB
    // The test drives the link without the window: the first line connects, the end of input quits.
    var lab = new Link(argv[0]);
    var j = new JavaScriptSerializer();
    lab.onStatus = x => { Console.WriteLine(j.Serialize(new { status = x })); };
    var worker = new Thread(lab.Run) { IsBackground = true };
    if (lab.s.link != null) worker.Start();
    for (string line; (line = Console.ReadLine()) != null;) {
      var r = j.Deserialize<Dictionary<string, string>>(line);
      try {
        if (r["do"] == "connect") { lab.Connect(r["address"], r["code"], r["name"]); worker.Start(); }
        if (r["do"] == "tick") lab.Tick(r["program"], r["on"] == "yes");
        if (r["do"] == "pause") lab.paused = true;
        if (r["do"] == "go") lab.paused = false;
        if (r["do"] == "screen") Present.labScreen = r["is"];
        if (r["do"] == "touch") { int pid; Win.GetWindowThreadProcessId(new IntPtr(int.Parse(r["window"])), out pid); Hands.Touched(pid); }
        if (r["do"] == "banner" || r["do"] == "stop") Console.WriteLine(j.Serialize(new { banner = Banner.Lab(r["do"] == "stop") }));
        if (r["do"] == "watch") lab.Show_(r["program"], "Mail");
        if (r["do"] == "point") { var h = new IntPtr(int.Parse(r["window"])); var e = new UIA.CUIAutomation8().ElementFromHandle(h).FindFirst(UIA.TreeScope.TreeScope_Subtree, new UIA.CUIAutomation8().CreatePropertyCondition(Fact.Name, r["name"])); var b = e.CurrentBoundingRectangle; lab.watch.PressAt((b.left + b.right) / 2, (b.top + b.bottom) / 2); }
        if (r["do"] == "finish" || r["do"] == "drop") Console.WriteLine(j.Serialize(new { said = lab.Finish(r["do"] == "finish") }));
        if (r["do"] == "forget") { lab.Forget("This PC is no longer connected."); Console.WriteLine(j.Serialize(new { said = lab.left })); }
        Console.WriteLine(j.Serialize(new { ok = true }));
      } catch (Exception e) { Console.WriteLine(j.Serialize(new { ok = false, why = e.Message })); }
    }
    return 0;
#else
    bool first;
    using (new Mutex(true, @"Local\ForgeHelper", out first)) {
      if (!first) return 0;
      Application.EnableVisualStyles();
      Application.Run(new Screen_(new Link(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Forge Helper"))));
    }
    return 0;
#endif
  }
}

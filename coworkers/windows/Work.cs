// Forge Helper: work that takes longer than one answer, such as copying a hundred drawings. The first answer says "still
// going"; after that Forge hears every half minute how far it is, and the end is told again and again until Forge has
// heard it. What was going on is written down, so after a restart Forge hears that it was cut off, and how far it was.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Web.Script.Serialization;

/// How far a piece of work is. The person can stop it between two files.
class HowFar { public string job; public volatile int done; public volatile int of; public volatile bool stop; public Action onStep = () => { }; public void At(int n, int all) {
    done = n; of = all; onStep();
#if LAB
    var slow = Environment.GetEnvironmentVariable("FORGE_LAB_SLOW"); if (slow != null && of > 5) Thread.Sleep(int.Parse(slow)); // so that a test has long work
#endif
  }
}

class Long_ { public string id; public string job; public string what; public int done; public int of; public string status; public object result; }

class LongWork {
  readonly string dir;
  readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024 };
  readonly object gate = new object();
  readonly Dictionary<string, HowFar> live = new Dictionary<string, HowFar>();
  readonly Dictionary<string, DateTime> told = new Dictionary<string, DateTime>();
  /// The change in its first seconds. It may become long, but is not in the list yet.
  public volatile HowFar first;
  public readonly int soonMs, everyMs;
  public LongWork(string home) {
    dir = Path.Combine(home, "work");
    soonMs = 25000; everyMs = 30000;
#if LAB
    if (Environment.GetEnvironmentVariable("FORGE_LAB_SOON") != null) { soonMs = int.Parse(Environment.GetEnvironmentVariable("FORGE_LAB_SOON")); everyMs = 300; }
#endif
  }
  string At(string id) { return Path.Combine(dir, id + ".json"); }
  void Write(Long_ w) {
    Directory.CreateDirectory(dir);
    var tmp = At(w.id) + ".new"; File.WriteAllText(tmp, json.Serialize(w));
    if (File.Exists(At(w.id))) File.Replace(tmp, At(w.id), null); else File.Move(tmp, At(w.id));
  }
  /// Only one at a time: a second change would move files under the first one's hands.
  public bool Busy { get { lock (gate) return live.Count > 0; } }

  /// Goes on in the background. `end` waits for the work and gives its last answer.
  public object Begin(string id, string job, string what, HowFar far, Func<Tuple<string, object>> end) {
    var w = new Long_ { id = id, job = job, what = what, done = far.done, of = far.of };
    lock (gate) { live[id] = far; told[id] = DateTime.UtcNow; Write(w); }
    new Thread(() => {
      var e = end();
      lock (gate) { w.status = e.Item1; w.result = e.Item2; w.done = far.done; w.of = far.of; Write(w); live.Remove(id); }
    }) { IsBackground = true }.Start();
    return new { done = far.done, of = far.of };
  }
  HowFar[] All() { return live.Values.Concat(new[] { first }).Where(x => x != null).Distinct().ToArray(); }
  public void Stop(string job) { lock (gate) foreach (var f in All()) if (f.job == job) f.stop = true; }
  /// Everything ends after the file in hand. Says how far it was; empty when nothing was going on.
  public string StopAll() {
    lock (gate) {
      var all = All();
      foreach (var f in all) f.stop = true;
      return string.Join("", all.Where(x => x.done < x.of).Select(x => " The work on files that was going on ends after the file in hand. So far: " + x.done + " of " + x.of + "."));
    }
  }
  Long_ Read(string f) { try { return json.Deserialize<Long_>(File.ReadAllText(f)); } catch (ArgumentException) { return null; } catch (InvalidOperationException) { return null; } catch (IOException) { return null; } }

  /// Called whenever the link is there. `say` gives false when Forge no longer wants the work.
  public void Tell(Func<string, string, object, bool> say) {
    string[] all;
    lock (gate) all = Directory.Exists(dir) ? Directory.GetFiles(dir, "*.json") : new string[0];
    foreach (var f in all) {
      Long_ w; HowFar far; bool due;
      lock (gate) {
        w = Read(f);
        if (w == null) { File.Delete(f); continue; }
        live.TryGetValue(w.id, out far);
        DateTime t; due = !told.TryGetValue(w.id, out t) || (DateTime.UtcNow - t).TotalMilliseconds >= everyMs;
      }
      if (far != null) {
        if (!due) continue;
        w.done = far.done; w.of = far.of;
        lock (gate) { if (!live.ContainsKey(w.id)) continue; Write(w); told[w.id] = DateTime.UtcNow; } // it may have ended just now
        if (!say(w.id, "going", new { done = w.done, of = w.of })) far.stop = true; // the job was stopped in Forge
        continue;
      }
      // Not running and no last answer: the helper was closed in the middle.
      if (say(w.id, w.status ?? "unsure", w.status == null ? (object)new { why = "helper-was-restarted", done = w.done, of = w.of } : w.result)) lock (gate) { File.Delete(f); told.Remove(w.id); }
    }
  }
}

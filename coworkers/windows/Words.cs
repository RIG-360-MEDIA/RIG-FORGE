// Forge Helper: where words stand in the picture of a window, read by the text reader that is part of Windows 10 and 11.
// Nothing leaves the PC and no model is asked. The idea is that of Agent-S (simular-ai, gui_agents/s3/agents/grounding.py,
// efb1977: a table of the words of a screen with their places). There a model picks the word; here the words themselves do.
// Only for places: it often leaves out amounts such as "4,71,500.00", so what it reads is never handed on as text.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using Windows.Foundation;
using Windows.Media.Ocr;
using Windows.Security.Cryptography;
using Windows.Graphics.Imaging;

static class Words {
  public class Found { public int x, y; }
  class Word { public string text; public RectangleF at; }
  const int Most = 12, WaitMs = 15000;

  /// Every place where these words stand, as the middle of them, 0 to 1000 each way. Null: this PC cannot read text.
  public static List<Found> Find(Bitmap b, string text) {
    var want = Plain(text);
    if (want.Length < 2) return new List<Found>();
    var lines = Read(b);
    if (lines == null) return null;
    var exact = new List<Found>(); var close = new List<Found>();
    foreach (var line in lines) for (var i = 0; i < line.Count; i++) {
      var run = ""; var at = line[i].at;
      for (var j = i; j < line.Count && run.Length <= want.Length; j++) {
        run += Plain(line[j].text); at = RectangleF.Union(at, line[j].at);
        var f = new Found { x = (int)Math.Round((at.X + at.Width / 2) * 1000 / b.Width), y = (int)Math.Round((at.Y + at.Height / 2) * 1000 / b.Height) };
        if (run == want) { exact.Add(f); break; }
        if (want.Length >= 6 && Math.Abs(run.Length - want.Length) <= want.Length / 6 && Apart(run, want) <= want.Length / 6) close.Add(f);
      }
    }
    return Once(exact.Count > 0 ? exact : close).Take(Most).ToList();
  }
  /// Letters and figures only, and those that look alike as one: the reader takes O for 0 and l for 1 now and then.
  static string Plain(string t) {
    return new string((t ?? "").Normalize(System.Text.NormalizationForm.FormKC).ToLowerInvariant().Where(char.IsLetterOrDigit).Select(c => c == 'o' ? '0' : c == 'l' || c == 'i' ? '1' : c).ToArray());
  }
  static int Apart(string a, string b) {
    var row = Enumerable.Range(0, b.Length + 1).ToArray();
    for (var i = 1; i <= a.Length; i++) { var corner = row[0]; row[0] = i; for (var j = 1; j <= b.Length; j++) { var up = row[j]; row[j] = Math.Min(Math.Min(row[j], row[j - 1]) + 1, corner + (a[i - 1] == b[j - 1] ? 0 : 1)); corner = up; } }
    return row[b.Length];
  }
  static IEnumerable<Found> Once(List<Found> all) { var kept = new List<Found>(); foreach (var f in all) if (!kept.Any(k => Math.Abs(k.x - f.x) <= 8 && Math.Abs(k.y - f.y) <= 8)) kept.Add(f); return kept; }

  static List<List<Word>> Read(Bitmap b) {
    OcrEngine reader;
    try { reader = OcrEngine.TryCreateFromUserProfileLanguages() ?? OcrEngine.AvailableRecognizerLanguages.Select(l => OcrEngine.TryCreateFromLanguage(l)).FirstOrDefault(e => e != null); }
    catch (Exception e) { if (e is TypeLoadException || e is COMException || e is System.IO.FileNotFoundException) return null; throw; }
    if (reader == null) return null;
    // Small print is read much better at double size.
    var side = Math.Max(b.Width, b.Height);
    var k = side <= 2200 ? 2.0 : Math.Min(1.0, (double)OcrEngine.MaxImageDimension / side);
    using (var s = new Bitmap((int)(b.Width * k), (int)(b.Height * k), PixelFormat.Format32bppRgb)) {
      using (var g = Graphics.FromImage(s)) { g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.DrawImage(b, 0, 0, s.Width, s.Height); }
      var d = s.LockBits(new Rectangle(0, 0, s.Width, s.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
      byte[] raw;
      try { raw = new byte[d.Stride * s.Height]; Marshal.Copy(d.Scan0, raw, 0, raw.Length); } finally { s.UnlockBits(d); }
      using (var soft = SoftwareBitmap.CreateCopyFromBuffer(CryptographicBuffer.CreateFromByteArray(raw), BitmapPixelFormat.Bgra8, s.Width, s.Height, BitmapAlphaMode.Ignore)) {
        var work = reader.RecognizeAsync(soft);
        for (var until = DateTime.UtcNow.AddMilliseconds(WaitMs); work.Status == AsyncStatus.Started; Thread.Sleep(5)) if (DateTime.UtcNow > until) { work.Cancel(); return null; }
        if (work.Status != AsyncStatus.Completed) return null;
        return work.GetResults().Lines.Select(l => l.Words.Select(w => new Word { text = w.Text, at = new RectangleF((float)(w.BoundingRect.X / k), (float)(w.BoundingRect.Y / k), (float)(w.BoundingRect.Width / k), (float)(w.BoundingRect.Height / k)) }).ToList()).ToList();
      }
    }
  }
}

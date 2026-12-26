// Forge Helper: programs that draw their own screen (drawing areas, old tender programs) have no named buttons there.
// A picture of that one window can be looked at. A place in the picture is first brought to the nearest named button, and
// then the usual rules count. Only where there is none may a press go to the place itself: in a program an admin allowed
// for this, with a yes to that very picture, and never twice on a screen that did not change.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

/// Windows that are nobody's business, whatever program they are in.
static class PrivateWindow {
  static readonly Regex Title = new Regex(@"\b(sign[- ]?in|log[- ]?in|sign[- ]?on|password|passcode|pass ?phrase|otp|one[- ]time|2fa|two[- ]factor|authenticat\w*|net ?banking|bank|upi|wallet|credit card|debit card|incognito|inprivate|private browsing|keepass\w*|bitwarden|1password|lastpass|dashlane|vault)\b|साइन ?इन|लॉग ?इन|पासवर्ड|बैंक|ओटीपी", RegexOptions.IgnoreCase);
  public static bool Is(string title) { return Title.IsMatch(title ?? ""); }
}

static class Shot {
  [StructLayout(LayoutKind.Sequential)] public struct Box { public int left, top, right, bottom; }
  [StructLayout(LayoutKind.Sequential)] struct Pt { public int x, y; }
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, int flags);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Box r);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr ChildWindowFromPointEx(IntPtr h, Pt p, int flags);
  [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref Pt p);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, int msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr GetWindowDpiAwarenessContext(IntPtr h);
  [DllImport("user32.dll")] static extern int GetAwarenessFromDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern int GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, int flags);
  [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int kind, out int x, out int y);
  const int Side = 1400, MostBytes = 500 * 1024;

  public static Box Of(IntPtr h) { Box r; if (IsIconic(h)) throw new Refused("window-is-minimised"); if (!GetWindowRect(h, out r) || r.right - r.left < 20 || r.bottom - r.top < 20) throw new Refused("window-gone"); return r; }
  /// Only this window, also when another one covers it.
  public static Bitmap Take(IntPtr h) {
    var r = Of(h);
    var b = new Bitmap(r.right - r.left, r.bottom - r.top, PixelFormat.Format24bppRgb);
    foreach (var flags in new[] { 2, 0 }) { // 2 = also what the graphics card draws; some windows know only the old way
      using (var g = Graphics.FromImage(b)) { g.Clear(Color.Black); var dc = g.GetHdc(); bool ok; try { ok = PrintWindow(h, dc, flags); } finally { g.ReleaseHdc(dc); } if (ok && !Empty(b)) return AsShown(h, b); }
    }
    b.Dispose();
    throw new Refused("no-picture-of-this-window");
  }
  /// Older programs know nothing of a screen set to 125 or 150 percent: Windows enlarges them on the screen, but their picture
  /// comes out in their own small size, with black beside it. A place in it would then be another place on the screen.
  static Bitmap AsShown(IntPtr h, Bitmap b) {
    int x, y;
    double k = 1;
    try {
      if (GetAwarenessFromDpiAwarenessContext(GetWindowDpiAwarenessContext(h)) == 2) return b;
      if (GetDpiForMonitor(MonitorFromWindow(h, 2), 0, out x, out y) != 0 || x <= 0) return b;
      k = (double)GetDpiForWindow(h) / x;
    } catch (EntryPointNotFoundException) { return b; } catch (DllNotFoundException) { return b; }
    if (k <= 0 || Math.Abs(k - 1) < 0.02) return b;
    // Drawn larger than the window: only a part of it is in the picture, so places cannot be trusted.
    if (k > 1) { b.Dispose(); throw new Refused("no-picture-of-this-window"); }
    int w = (int)Math.Round(b.Width * k), t = (int)Math.Round(b.Height * k);
    // Only when really nothing was drawn outside its own size.
    for (var j = 0; j < b.Height; j += 7) for (var i = 0; i < b.Width; i += 7) if ((i > w + 2 || j > t + 2) && (b.GetPixel(i, j).ToArgb() & 0xffffff) != 0) return b;
    var s = Sized(b, b.Width, b.Height, new Rectangle(0, 0, w, t));
    b.Dispose();
    return s;
  }
  static bool Empty(Bitmap b) { var first = b.GetPixel(0, 0); for (var y = 0; y < b.Height; y += Math.Max(1, b.Height / 40)) for (var x = 0; x < b.Width; x += Math.Max(1, b.Width / 40)) if (b.GetPixel(x, y) != first) return false; return true; }
  static Bitmap Sized(Bitmap b, int w, int h, Rectangle from) { var s = new Bitmap(w, h, PixelFormat.Format24bppRgb); using (var g = Graphics.FromImage(s)) { g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.DrawImage(b, new Rectangle(0, 0, w, h), from, GraphicsUnit.Pixel); } return s; }
  public static byte[] Jpeg(Bitmap b) {
    var k = Math.Min(1.0, (double)Side / Math.Max(b.Width, b.Height));
    using (var s = Sized(b, (int)(b.Width * k), (int)(b.Height * k), new Rectangle(0, 0, b.Width, b.Height))) {
      var jpeg = ImageCodecInfo.GetImageEncoders().First(x => x.MimeType == "image/jpeg");
      foreach (var q in new[] { 90L, 75L, 55L, 35L }) using (var m = new MemoryStream()) using (var p = new EncoderParameters(1)) { p.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, q); s.Save(m, jpeg, p); if (m.Length <= MostBytes) return m.ToArray(); }
    }
    throw new Refused("picture-too-big");
  }
  /// One sheet: before with a red ring where it was pressed, after with a red box, and that box from close up.
  /// Taken over from Agent-S (simular-ai, gui_agents/s3/bbon/behavior_narrator.py, efb1977): mark_action and get_zoomed_image.
  /// There three pictures go to the model; ours sees one at a time.
  public static byte[] Jpeg(Bitmap before, Bitmap after, Point at) {
    const int zoom = 300, bar = 34, half = 1000;
    var k = Math.Min(1.0, (double)half / Math.Max(Math.Max(before.Width, before.Height), Math.Max(after.Width, after.Height)));
    int bw = (int)(before.Width * k), bh = (int)(before.Height * k), aw = (int)(after.Width * k), ah = (int)(after.Height * k);
    var cut = new Rectangle(0, 0, Math.Min(zoom, after.Width), Math.Min(zoom, after.Height));
    cut.X = Math.Max(0, Math.Min(after.Width - cut.Width, at.X - cut.Width / 2));
    cut.Y = Math.Max(0, Math.Min(after.Height - cut.Height, at.Y - cut.Height / 2));
    int zw = cut.Width * 2, zh = cut.Height * 2, tall = Math.Max(bh, ah);
    using (var s = new Bitmap(Math.Max(bw + aw + 12, zw), tall + zh + bar * 2, PixelFormat.Format24bppRgb))
    using (var g = Graphics.FromImage(s))
    using (var font = new Font("Segoe UI", 15, FontStyle.Bold, GraphicsUnit.Pixel))
    using (var pen = new Pen(Color.Red, 3)) {
      g.Clear(Color.White);
      g.InterpolationMode = InterpolationMode.HighQualityBicubic;
      g.DrawString("BEFORE (red ring: pressed here)", font, Brushes.Black, 4, 8);
      g.DrawString("AFTER", font, Brushes.Black, bw + 16, 8);
      g.DrawImage(before, new Rectangle(0, bar, bw, bh));
      g.DrawImage(after, new Rectangle(bw + 12, bar, aw, ah));
      g.DrawEllipse(pen, (int)(at.X * k) - 11, bar + (int)(at.Y * k) - 11, 22, 22);
      g.DrawRectangle(pen, bw + 12 + (int)(cut.X * k), bar + (int)(cut.Y * k), (int)(cut.Width * k), (int)(cut.Height * k));
      g.DrawString("AFTER, the red box from close up", font, Brushes.Black, 4, bar + tall + 8);
      g.DrawImage(after, new Rectangle(0, tall + bar * 2, zw, zh), cut, GraphicsUnit.Pixel);
      return Jpeg(s);
    }
  }
  /// How the screen looks around one place, or everywhere: 16 by 16 shades of grey.
  public static string Look(Bitmap b, Point? at) {
    var side = Math.Max(24, Math.Min(b.Width, b.Height) / 10);
    var from = at == null ? new Rectangle(0, 0, b.Width, b.Height) : Rectangle.Intersect(new Rectangle(at.Value.X - side, at.Value.Y - side, side * 2, side * 2), new Rectangle(0, 0, b.Width, b.Height));
    if (from.Width < 4 || from.Height < 4) throw new Refused("outside-the-window");
    using (var s = Sized(b, 16, 16, from)) return string.Concat(Enumerable.Range(0, 256).Select(i => { var c = s.GetPixel(i % 16, i / 16); return ((c.R * 3 + c.G * 6 + c.B) / 10).ToString("x2"); }));
  }
  // Taken over from openSkydive (bridge/openskydive_bridge/region_guard.py, c793ee7): the window in blocks of 32 points,
  // each by its mean shade. A clock or a figure that moves on is no reason to stop; a box or another page is.
  const int Block = 32;
  const double Differs = 26, OutsideShare = 0.10, OutsideSpan = 0.25;
  public class Grid { public int columns, rows; public double[] means; }
  public static Grid Blocks(Bitmap b) {
    int c = Math.Max(1, b.Width / Block), r = Math.Max(1, b.Height / Block);
    var g = new Grid { columns = c, rows = r, means = new double[c * r] };
    var all = b.LockBits(new Rectangle(0, 0, b.Width, b.Height), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
    try {
      int w = Math.Min(b.Width, c * Block), t = Math.Min(b.Height, r * Block);
      var line = new byte[w * 3];
      for (var y = 0; y < t; y++) {
        Marshal.Copy(new IntPtr(all.Scan0.ToInt64() + (long)y * all.Stride), line, 0, line.Length);
        for (var x = 0; x < w; x++) g.means[(y / Block) * c + x / Block] += (line[x * 3 + 2] * 0.299 + line[x * 3 + 1] * 0.587 + line[x * 3] * 0.114) / (Block * Block);
      }
    } finally { b.UnlockBits(all); }
    return g;
  }
  /// Has something wide, tall or large come into the window since then? What lies near the place itself has its own, closer look.
  public static bool SomethingCame(Grid was, Grid now) {
    if (was.columns != now.columns || was.rows != now.rows) return true;
    var moved = new HashSet<int>(Enumerable.Range(0, now.means.Length).Where(i => Math.Abs(was.means[i] - now.means[i]) > Differs));
    if (moved.Count > OutsideShare * now.means.Length) return true;
    while (moved.Count > 0) {
      var todo = new Stack<int>(); var first = moved.First(); moved.Remove(first); todo.Push(first);
      int left = now.columns, right = 0, top = now.rows, bottom = 0;
      while (todo.Count > 0) {
        var i = todo.Pop(); int x = i % now.columns, y = i / now.columns;
        left = Math.Min(left, x); right = Math.Max(right, x); top = Math.Min(top, y); bottom = Math.Max(bottom, y);
        foreach (var n in new[] { x > 0 ? i - 1 : -1, x < now.columns - 1 ? i + 1 : -1, i - now.columns, i + now.columns }) if (moved.Remove(n)) todo.Push(n);
      }
      if (right - left + 1 > Math.Max(2, OutsideSpan * now.columns) || bottom - top + 1 > Math.Max(2, OutsideSpan * now.rows)) return true;
    }
    return false;
  }
  /// A blinking cursor changes a little; another drawing changes much.
  public static bool Same(string a, string b) {
    if (a == null || b == null || a.Length != 512 || b.Length != 512) return false;
    Func<string, int, int> v = (t, i) => { int n; return int.TryParse(t.Substring(i * 2, 2), System.Globalization.NumberStyles.HexNumber, null, out n) ? n : 999; };
    var apart = Enumerable.Range(0, 256).Select(i => Math.Abs(v(a, i) - v(b, i))).ToArray();
    return apart.Average() <= 4 && apart.Count(x => x > 60) <= 6;
  }
  /// Windows' own "you were pressed here" for that one part of that one window. The mouse of the person does not move.
  public static void PressAt(IntPtr top, int x, int y, Func<IntPtr, bool> mine) {
    var h = top;
    for (var n = 0; n < 30; n++) {
      var p = new Pt { x = x, y = y }; ScreenToClient(h, ref p);
      var child = ChildWindowFromPointEx(h, p, 7); // not hidden, not switched off, not see-through
      if (child == IntPtr.Zero || child == h) break;
      h = child;
    }
    if (!mine(h)) throw new Refused("mixed-window");
    var at = new Pt { x = x, y = y }; ScreenToClient(h, ref at);
    var l = new IntPtr((at.y << 16) | (at.x & 0xffff));
    if (!PostMessage(h, 0x200, IntPtr.Zero, l) || !PostMessage(h, 0x201, new IntPtr(1), l) || !PostMessage(h, 0x202, IntPtr.Zero, l)) throw new Refused("window-gone");
  }
}

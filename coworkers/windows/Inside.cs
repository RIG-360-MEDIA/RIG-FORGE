// Forge Helper: words inside the files of the ticked folders. The files stay on the PC. What leaves it is the name of a
// file in which all the words stand, the places, and at most three short parts. No program is opened, nothing is changed,
// and a file that lies only in the cloud is not fetched for this.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;

static class Inside {
  const int MaxFile = 20 * 1024 * 1024, MaxFound = 50, MaxRead = 5000, MaxLooked = 50000, MaxParts = 3, PartLong = 160, PlaceLong = 80, MaxWords = 12, MaxEntries = 20000, MaxMs = 20000;
  /// A small packed file can hold gigabytes. More than this is not unpacked.
  const long MaxChars = 30 * 1000 * 1000;
  static readonly Regex Plain = new Regex(@"\.(txt|csv|md|json|xml)$", RegexOptions.IgnoreCase), Office = new Regex(@"\.(docx|xlsx|pptx)$", RegexOptions.IgnoreCase), Older = new Regex(@"\.(doc|xls|ppt|rtf|odt|ods|odp)$", RegexOptions.IgnoreCase);
  /// Reading one of these would fetch it from the cloud first.
  const FileAttributes Away = FileAttributes.Offline | (FileAttributes)0x40000 | (FileAttributes)0x400000;

  class Part { public int hits; public int at; public string place; public string text; }

  /// One file: which of the words were seen, and the best places. Take says false when nothing more has to be read.
  class Look {
    readonly string[] want; readonly bool[] seen; readonly Stopwatch clock; int count; List<Part> best = new List<Part>();
    public bool late;
    public Look(string[] want, Stopwatch clock) { this.want = want; this.clock = clock; seen = new bool[want.Length]; }
    public bool All { get { return seen.All(x => x); } }
    public object[] Parts { get { return best.OrderBy(x => x.at).Select(x => (object)new { place = x.place, text = x.text }).ToArray(); } }
    public bool Take(string place, string raw) {
      if (clock.ElapsedMilliseconds > MaxMs) { late = true; return false; }
      var text = Tidy(raw); var low = Low(text);
      int hits = 0, first = -1;
      for (var i = 0; i < want.Length; i++) {
        var at = low.IndexOf(want[i], StringComparison.Ordinal);
        if (at < 0) continue;
        seen[i] = true; hits++;
        if (first < 0 || at < first) first = at;
      }
      count++;
      if (hits == 0) return true;
      best.Add(new Part { hits = hits, at = count, place = place.Length > PlaceLong ? place.Substring(0, PlaceLong) : place, text = Short(text, first) });
      best = best.OrderByDescending(x => x.hits).ThenBy(x => x.at).Take(MaxParts).ToList();
      return !(best.Count == MaxParts && best.All(x => x.hits == want.Length));
    }
  }

  static string Tidy(string raw) {
    string s;
    try { s = raw.Normalize(NormalizationForm.FormC); } catch (ArgumentException) { s = raw; } // half a sign in it
    return Regex.Replace(s, @"\s+", " ").Trim();
  }
  /// Small letters, and Hindi figures like ours. As long as before, so a place in it is a place in the text.
  static string Low(string s) {
    var b = new StringBuilder(s.ToLowerInvariant());
    for (var i = 0; i < b.Length; i++) if (b[i] >= '\u0966' && b[i] <= '\u096F') b[i] = (char)('0' + (b[i] - '\u0966'));
    return b.ToString();
  }
  static string Short(string text, int hit) {
    var from = Math.Max(0, hit - 40);
    if (from > 0) { var space = text.IndexOf(' ', from); if (space >= 0 && space < hit) from = space + 1; }
    if (from > 0 && char.IsLowSurrogate(text[from])) from++;
    var n = Math.Min(PartLong - 2, text.Length - from);
    if (from + n < text.Length && char.IsHighSurrogate(text[from + n - 1])) n--;
    return (from > 0 ? "\u2026" : "") + text.Substring(from, n).Trim() + (from + n < text.Length ? "\u2026" : "");
  }

  /// "lake house" in quotation marks stays together; other words may stand anywhere in the file.
  static string[] Wanted(string words) {
    var all = Regex.Matches(words, "\"([^\"]+)\"|[^\\s\"]+").Cast<Match>().Select(m => Low(Tidy(m.Groups[1].Success ? m.Groups[1].Value : m.Value))).Where(x => x != "").Distinct().ToArray();
    if (all.Length == 0 || all.Length > MaxWords) throw new Refused("bad-request");
    return all;
  }

  public static object Search(string words, string folder, string[] folders) {
    var want = Wanted(words);
    var clock = Stopwatch.StartNew();
    var open = new Queue<string>(folder != null ? new[] { PcFiles.Folder(folder, folders) } : folders.Where(x => Directory.Exists(x) && (File.GetAttributes(x) & FileAttributes.ReparsePoint) == 0));
    var gone = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    var found = new List<object>();
    int looked = 0, read = 0, pdf = 0, older = 0, away = 0, big = 0, broken = 0;
    var more = false;
    while (open.Count > 0 && !more) {
      var d = new DirectoryInfo(open.Dequeue());
      if (!gone.Add(d.FullName)) continue;
      FileSystemInfo[] all;
      try { all = d.GetFileSystemInfos(); } catch (UnauthorizedAccessException) { continue; } catch (IOException) { continue; }
      foreach (var x in all.OrderByDescending(x => x.LastWriteTimeUtc).ThenBy(x => x.Name)) {
        if (found.Count >= MaxFound || read >= MaxRead || ++looked > MaxLooked || clock.ElapsedMilliseconds > MaxMs) { more = true; break; }
        if (!PcFiles.Plain(x.Attributes)) continue;
        var f = x as FileInfo;
        if (f == null) { open.Enqueue(x.FullName); continue; }
        if (f.Name.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase)) { pdf++; continue; }
        if (Older.IsMatch(f.Name)) { older++; continue; }
        if (!Plain.IsMatch(f.Name) && !Office.IsMatch(f.Name)) continue;
        if ((f.Attributes & Away) != 0) { away++; continue; }
        if (f.Length > MaxFile) { big++; continue; }
        read++;
        var look = new Look(want, clock);
        try { Words(f, look); }
        catch (Exception) { broken++; continue; } // locked with a password, open in a program that shares nothing, or not what its name says
        if (look.late) { more = true; break; }
        if (look.All) found.Add(new { path = f.FullName, bytes = f.Length, changed = f.LastWriteTimeUtc.ToString("yyyy-MM-ddTHH:mm:ssZ"), seen = Copies.Seen(f), parts = look.Parts });
      }
    }
    return new { files = found.ToArray(), more = more, notRead = new { pdf = pdf, older = older, away = away, big = big, broken = broken } };
  }

  static void Words(FileInfo f, Look look) {
    byte[] b;
    using (var s = new FileStream(f.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) {
      if (s.Length > MaxFile) throw new InvalidDataException();
      b = new byte[(int)s.Length];
      int n = 0, r;
      while (n < b.Length && (r = s.Read(b, n, b.Length - n)) > 0) n += r;
    }
    if (Plain.IsMatch(f.Name)) { Lines(b, look); return; }
    using (var z = new ZipArchive(new MemoryStream(b, false), ZipArchiveMode.Read)) {
      if (z.Entries.Count > MaxEntries) throw new InvalidDataException();
      switch (f.Extension.ToLowerInvariant()) {
        case ".docx": Word(z, look); break;
        case ".xlsx": Sheets(z, look); break;
        default: Slides(z, look); break;
      }
    }
  }

  static void Lines(byte[] b, Look look) {
    string text;
    if (b.Length > 1 && b[0] == 0xFF && b[1] == 0xFE) text = Encoding.Unicode.GetString(b, 2, b.Length - 2);
    else if (b.Length > 1 && b[0] == 0xFE && b[1] == 0xFF) text = Encoding.BigEndianUnicode.GetString(b, 2, b.Length - 2);
    else {
      if (Array.IndexOf(b, (byte)0) >= 0) throw new InvalidDataException(); // no text
      try { text = new UTF8Encoding(false, true).GetString(b); } catch (DecoderFallbackException) { text = Encoding.Default.GetString(b); }
      text = text.TrimStart('\uFEFF');
    }
    var lines = new StringReader(text); string line; var no = 0;
    while ((line = lines.ReadLine()) != null) if (!look.Take("line " + (++no), line)) return;
  }

  /// Never follows what a document points to, and stops when it unpacks to too much.
  static XmlReader Open(ZipArchive z, string name) {
    var e = z.GetEntry(name);
    return e == null ? null : XmlReader.Create(e.Open(), new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = MaxChars, CloseInput = true, CheckCharacters = false });
  }
  static string Named(XmlReader r, string name) { for (var i = 0; i < r.AttributeCount; i++) { r.MoveToAttribute(i); if (r.LocalName == name) { var v = r.Value; r.MoveToElement(); return v; } } r.MoveToElement(); return null; }
  /// Which file stands behind each number a book or a talk uses for its sheets and slides.
  static Dictionary<string, string> Behind(ZipArchive z, string name, string at) {
    var to = new Dictionary<string, string>();
    using (var r = Open(z, name)) while (r != null && r.Read()) if (r.NodeType == XmlNodeType.Element && r.LocalName == "Relationship") {
      var target = Named(r, "Target") ?? "";
      to[Named(r, "Id") ?? ""] = target.StartsWith("/") ? target.Substring(1) : at + target;
    }
    return to;
  }

  /// Each paragraph as one text. Says false when it was enough.
  static bool Paragraphs(XmlReader r, Func<int, string, bool> take) {
    if (r == null) return true;
    using (r) {
      var b = new StringBuilder(); var inside = false; var no = 0;
      while (r.Read()) {
        if (r.NodeType == XmlNodeType.Element) {
          if (r.LocalName == "p") { if (b.Length > 0 && !take(no, b.ToString())) return false; b.Clear(); no++; }
          else if (r.LocalName == "t") inside = !r.IsEmptyElement;
          else if (r.LocalName == "tab" || r.LocalName == "br") b.Append(' ');
        }
        else if (r.NodeType == XmlNodeType.EndElement) {
          if (r.LocalName == "t") inside = false;
          else if (r.LocalName == "p") { if (b.Length > 0 && !take(no, b.ToString())) return false; b.Clear(); }
        }
        else if (inside && (r.NodeType == XmlNodeType.Text || r.NodeType == XmlNodeType.CDATA || r.NodeType == XmlNodeType.Whitespace || r.NodeType == XmlNodeType.SignificantWhitespace)) b.Append(r.Value);
      }
    }
    return true;
  }

  static void Word(ZipArchive z, Look look) {
    if (z.GetEntry("word/document.xml") == null) throw new InvalidDataException();
    if (!Paragraphs(Open(z, "word/document.xml"), (no, t) => look.Take("paragraph " + no, t))) return;
    foreach (var e in z.Entries.Select(x => x.FullName).Where(x => Regex.IsMatch(x, @"^word/(header|footer)\d*\.xml$|^word/(footnotes|endnotes)\.xml$")).OrderBy(x => x).ToArray()) {
      var place = e.Contains("header") ? "top of the page" : e.Contains("footer") ? "bottom of the page" : "footnote";
      if (!Paragraphs(Open(z, e), (no, t) => look.Take(place, t))) return;
    }
  }

  static void Slides(ZipArchive z, Look look) {
    var files = Behind(z, "ppt/_rels/presentation.xml.rels", "ppt/");
    var order = new List<string>();
    using (var r = Open(z, "ppt/presentation.xml")) {
      if (r == null) throw new InvalidDataException();
      while (r.Read()) if (r.NodeType == XmlNodeType.Element && r.LocalName == "sldId") order.Add(ById(r));
    }
    for (var i = 0; i < order.Count; i++) {
      string file; var place = "slide " + (i + 1);
      if (files.TryGetValue(order[i] ?? "", out file) && !Paragraphs(Open(z, file), (no, t) => look.Take(place, t))) return;
    }
  }
  /// The `r:id` of a sheet or a slide. A slide also has an `id` of its own.
  static string ById(XmlReader r) { for (var i = 0; i < r.AttributeCount; i++) { r.MoveToAttribute(i); if (r.LocalName == "id" && r.Prefix != "") { var v = r.Value; r.MoveToElement(); return v; } } r.MoveToElement(); return null; }

  static void Sheets(ZipArchive z, Look look) {
    var files = Behind(z, "xl/_rels/workbook.xml.rels", "xl/");
    var sheets = new List<KeyValuePair<string, string>>();
    using (var r = Open(z, "xl/workbook.xml")) {
      if (r == null) throw new InvalidDataException();
      while (r.Read()) if (r.NodeType == XmlNodeType.Element && r.LocalName == "sheet") sheets.Add(new KeyValuePair<string, string>(Named(r, "name") ?? "", ById(r)));
    }
    var shared = Shared(z);
    foreach (var s in sheets) { string file; if (files.TryGetValue(s.Value ?? "", out file) && !Rows(z, file, s.Key, shared, look)) return; }
  }
  /// The words of a book, which its cells only point to.
  static List<string> Shared(ZipArchive z) {
    var all = new List<string>();
    using (var r = Open(z, "xl/sharedStrings.xml")) {
      var b = new StringBuilder(); bool inside = false, sound = false;
      while (r != null && r.Read()) {
        if (r.NodeType == XmlNodeType.Element) {
          if (r.LocalName == "si") { b.Clear(); if (r.IsEmptyElement) all.Add(""); }
          else if (r.LocalName == "rPh") sound = !r.IsEmptyElement;
          else if (r.LocalName == "t") inside = !r.IsEmptyElement && !sound;
        }
        else if (r.NodeType == XmlNodeType.EndElement) { if (r.LocalName == "si") all.Add(b.ToString()); else if (r.LocalName == "rPh") sound = false; else if (r.LocalName == "t") inside = false; }
        else if (inside && r.HasValue) b.Append(r.Value);
      }
    }
    return all;
  }
  /// A row is one text, so a part shows what stands beside the word.
  static bool Rows(ZipArchive z, string file, string sheet, List<string> shared, Look look) {
    using (var r = Open(z, file)) {
      var row = new StringBuilder(); var cell = new StringBuilder(); string kind = null, no = ""; var inside = false;
      while (r != null && r.Read()) {
        if (r.NodeType == XmlNodeType.Element) {
          if (r.LocalName == "row") { row.Clear(); no = Named(r, "r") ?? ""; }
          else if (r.LocalName == "c") { cell.Clear(); kind = Named(r, "t"); }
          else if (r.LocalName == "v" || r.LocalName == "t") inside = !r.IsEmptyElement;
        }
        else if (r.NodeType == XmlNodeType.EndElement) {
          if (r.LocalName == "v" || r.LocalName == "t") inside = false;
          else if (r.LocalName == "c") {
            int at; var text = kind != "s" ? cell.ToString() : int.TryParse(cell.ToString(), out at) && at >= 0 && at < shared.Count ? shared[at] : "";
            // One word can be pointed to by a million cells.
            if (text != "" && row.Length < 100000) row.Append(row.Length > 0 ? " | " : "").Append(text);
          }
          else if (r.LocalName == "row" && row.Length > 0 && !look.Take(sheet + ", row " + no, row.ToString())) return false;
        }
        else if (inside && r.HasValue) cell.Append(r.Value);
      }
    }
    return true;
  }
}

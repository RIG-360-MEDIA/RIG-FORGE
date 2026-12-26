/// Text in a letter that is open in Word, through the door Word itself has for this: no keys, no mouse, no clipboard.
/// Writing touches only the text, and Word can undo it. Saving is a press with its own yes.
using System;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;

static class Letter {
  [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr h, uint what, ref Guid iid, [MarshalAs(UnmanagedType.IDispatch)] out object o);
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, Each f, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);

  static object Get(object o, string name, params object[] a) { return o.GetType().InvokeMember(name, BindingFlags.GetProperty, null, o, a); }
  static object Call(object o, string name, params object[] a) { return o.GetType().InvokeMember(name, BindingFlags.InvokeMethod, null, o, a); }
  static void Set(object o, string name, object v) { o.GetType().InvokeMember(name, BindingFlags.SetProperty, null, o, new[] { v }); }

  /// The letter or the book in this very window, never another one that happens to be in front.
  static object In(IntPtr window, bool book = false) {
    var page = IntPtr.Zero;
    EnumChildWindows(window, (h, l) => { var c = new StringBuilder(64); GetClassName(h, c, 64); if (c.ToString() != (book ? "EXCEL7" : "_WwG")) return true; page = h; return false; }, IntPtr.Zero);
    var iid = new Guid("00020400-0000-0000-C000-000000000046");
    object w;
    if (page == IntPtr.Zero || AccessibleObjectFromWindow(page, 0xFFFFFFF0, ref iid, out w) != 0 || w == null) throw new Refused("not-an-open-letter");
    return Get(w, book ? "Parent" : "Document");
  }

  /// One cell of the sheet that shows, as if a person typed it. Gives back how it stands there then.
  public static string Cell(IntPtr window, string at, string text, Action begins) {
    if (!System.Text.RegularExpressions.Regex.IsMatch(at, "^[A-Z]{1,3}[0-9]{1,7}$")) throw new Refused("not-a-text-field");
    try {
      var book = In(window, true);
      if (true.Equals(Get(book, "ReadOnly"))) throw new Refused("letter-is-locked");
      var sheet = Get(book, "ActiveSheet");
      var cell = Get(sheet, "Range", at);
      if (true.Equals(Get(sheet, "ProtectContents")) && !false.Equals(Get(cell, "Locked"))) throw new Refused("letter-is-locked");
      if (true.Equals(Get(cell, "HasFormula"))) throw new Refused("formula-there");
      begins();
      Set(cell, "FormulaLocal", text);
      return Get(cell, "Text") as string ?? "";
    } catch (TargetInvocationException e) { throw e.InnerException is COMException ? e.InnerException : e; }
  }

  /// Saves the file where it is. One that was never saved has no place yet: the person picks that.
  public static void Save(IntPtr window, string program, Action begins) {
    try {
      var file = In(window, program == "excel");
      if (((string)Get(file, "Path") ?? "") == "") throw new Refused("never-saved");
      if (true.Equals(Get(file, "ReadOnly"))) throw new Refused("letter-is-locked");
      begins();
      Call(file, "Save");
      if (!true.Equals(Get(file, "Saved"))) throw new Refused("not-saved");
    } catch (TargetInvocationException e) { throw e.InnerException is COMException ? e.InnerException : e; }
  }
  static int Times(string text, string what) { var n = 0; for (var at = text.IndexOf(what, StringComparison.Ordinal); at >= 0; at = text.IndexOf(what, at + what.Length, StringComparison.Ordinal)) n++; return n; }

  public static void Change(IntPtr window, string find, string text, Action begins) {
    try {
      var letter = In(window);
      if (true.Equals(Get(letter, "ReadOnly")) || Convert.ToInt32(Get(letter, "ProtectionType")) != -1) throw new Refused("letter-is-locked");
      var all = Get(letter, "Content");
      var now = ((string)Get(all, "Text") ?? "").Replace('\r', '\n');
      var put = text.Replace('\n', '\r');
      if (find == null) {
        begins();
        Call(all, "InsertAfter", now.Trim('\n') == "" ? put : "\r" + put);
      } else {
        if (find == "" || find.Length > 200) throw new Refused("bad-text");
        var n = Times(now, find);
        if (n != 1) throw new Refused(n == 0 ? "words-not-found" : "words-found-more-than-once");
        var how = Get(all, "Find");
        Call(how, "ClearFormatting");
        // Text, case, whole word, wildcards, sounds like, all forms, forward, wrap (none).
        if (!true.Equals(Call(how, "Execute", find.Replace("^", "^^").Replace("\n", "^p"), true, false, false, false, false, true, 0)) || ((string)Get(all, "Text") ?? "").Replace('\r', '\n') != find) throw new Refused("words-not-found");
        begins();
        Set(all, "Text", put);
      }
    } catch (TargetInvocationException e) { throw e.InnerException is COMException ? e.InnerException : e; }
  }
}

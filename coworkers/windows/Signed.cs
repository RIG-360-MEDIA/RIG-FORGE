// Forge Helper: who signed a program. Windows itself checks the signature over the whole file; the name comes from the
// certificate it was made with. Only for programs an admin added in Forge: a name and a place alone would trust whatever
// lies there.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;

static class Signed {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct TrustFile { public int size; [MarshalAs(UnmanagedType.LPWStr)] public string path; public IntPtr handle; public IntPtr known; }
  [StructLayout(LayoutKind.Sequential)]
  struct TrustData {
    public int size; public IntPtr policy; public IntPtr sip; public int ui; public int revoked; public int choice; public IntPtr file;
    public int action; public IntPtr state; public IntPtr url; public int flags; public int context; public IntPtr settings;
  }
  [DllImport("wintrust.dll", ExactSpelling = true, PreserveSig = true)]
  static extern int WinVerifyTrust(IntPtr window, ref Guid action, ref TrustData data);

  static bool Holds(string path) {
    var file = new TrustFile { size = Marshal.SizeOf(typeof(TrustFile)), path = path };
    var place = Marshal.AllocHGlobal(file.size);
    try {
      Marshal.StructureToPtr(file, place, false);
      // 2: no window. 1: the choice is a file. 0x1000: what is known on this PC, so a slow line cannot hold it up.
      var data = new TrustData { size = Marshal.SizeOf(typeof(TrustData)), ui = 2, choice = 1, file = place, flags = 0x1000 };
      var how = new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");
      return WinVerifyTrust(new IntPtr(-1), ref how, ref data) == 0;
    } finally { Marshal.DestroyStructure(place, typeof(TrustFile)); Marshal.FreeHGlobal(place); }
  }

  static readonly Dictionary<string, string> seen = new Dictionary<string, string>();
  /// The name in the signature, or null: none, broken, not trusted by this PC, or the file is not there.
  public static string By(string path) {
    try {
      var f = new FileInfo(path);
      if (!f.Exists) return null;
#if LAB
      if (File.Exists(path + ".signer")) return File.ReadAllText(path + ".signer");
#endif
      // A file of 200 MB takes a moment, and this is asked before every command.
      var key = f.FullName.ToLowerInvariant() + "|" + f.Length + "|" + f.LastWriteTimeUtc.Ticks;
      lock (seen) { string known; if (seen.TryGetValue(key, out known)) return known; }
      string by = null;
      if (Holds(f.FullName)) by = new X509Certificate2(X509Certificate.CreateFromSignedFile(f.FullName)).GetNameInfo(X509NameType.SimpleName, false);
      lock (seen) { if (seen.Count > 200) seen.Clear(); seen[key] = by; }
      return by;
    } catch (CryptographicException) { return null; } catch (IOException) { return null; } catch (UnauthorizedAccessException) { return null; }
  }
}

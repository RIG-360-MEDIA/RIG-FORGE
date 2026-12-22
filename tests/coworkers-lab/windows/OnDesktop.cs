// Test only: runs a program on its own hidden desktop, so nothing shows on or touches the real screen.
using System;
using System.Runtime.InteropServices;
class OnDesktop {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct SI { public int cb; public string r, desktop, title; public int x, y, xs, ys, xc, yc, fill, flags; public short show, r2; public IntPtr r3, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr p, t; public int pid, tid; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktop(string n, IntPtr d, IntPtr m, int f, uint a, IntPtr s);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(string app, string cmd, IntPtr a, IntPtr b, bool inherit, int flags, IntPtr env, string dir, ref SI si, out PI pi);
  [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int n);
  [DllImport("kernel32.dll")] static extern int WaitForSingleObject(IntPtr h, int ms);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr a, string n);
  [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
  [DllImport("kernel32.dll")] static extern bool TerminateJobObject(IntPtr j, uint c);
  [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr j, int kind, byte[] info, int size);
  [DllImport("kernel32.dll")] static extern int ResumeThread(IntPtr t);
  [DllImport("kernel32.dll")] static extern bool SetHandleInformation(IntPtr h, int m, int f);
  static int Main(string[] a) {
    if (CreateDesktop(a[0], IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero) == IntPtr.Zero) return 3;
    var si = new SI { desktop = a[0], flags = 0x100, i = GetStdHandle(-10), o = GetStdHandle(-11), e = GetStdHandle(-12) };
    si.cb = Marshal.SizeOf(si);
    foreach (var h in new[] { si.i, si.o, si.e }) SetHandleInformation(h, 1, 1);
    PI pi;
    if (!CreateProcess(null, "\"" + a[1] + "\" \"" + a[2] + "\"", IntPtr.Zero, IntPtr.Zero, true, 4 | 0x08000000, IntPtr.Zero, null, ref si, out pi)) return 4;
    var job = CreateJobObject(IntPtr.Zero, null); // everything started here is ended together
    var limits = new byte[144];
    limits[17] = 0x20; // "end all of it when the last handle closes", so nothing is left when this is stopped from outside
    SetInformationJobObject(job, 9, limits, limits.Length);
    AssignProcessToJobObject(job, pi.p);
    ResumeThread(pi.t);
    WaitForSingleObject(pi.p, -1);
    TerminateJobObject(job, 0);
    return 0;
  }
}

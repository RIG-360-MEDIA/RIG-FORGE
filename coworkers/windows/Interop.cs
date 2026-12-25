// Build step only: turns the description inside Windows' own UIAutomationCore.dll into something C# can use.
using System;
using System.Reflection;
using System.Reflection.Emit;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
class Interop : ITypeLibImporterNotifySink {
  [DllImport("oleaut32.dll", CharSet = CharSet.Unicode, PreserveSig = false)] static extern void LoadTypeLibEx(string file, int kind, out ITypeLib lib);
  public void ReportEvent(ImporterEventKind k, int c, string m) { }
  public Assembly ResolveRef(object t) { throw new NotSupportedException(); }
  static void Main(string[] a) {
    ITypeLib lib;
    LoadTypeLibEx(Environment.SystemDirectory + @"\UIAutomationCore.dll", 2, out lib);
    Environment.CurrentDirectory = a[0];
    new TypeLibConverter().ConvertTypeLibToAssembly(lib, "UIA.dll", TypeLibImporterFlags.None, new Interop(), null, null, "UIA", null).Save("UIA.dll");
  }
}

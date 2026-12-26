// Test only: a pretend drawing program. Its drawing area has no named buttons. What was pressed there goes to a log file,
// which the tests trust instead of the helper. Its title names the file it was opened with, and "Save" writes over that file.
using System;
using System.Drawing;
using System.IO;
using System.Windows.Forms;
class FakeDraw : Form {
  static string log;
  static void Did(string what) { File.AppendAllText(log, what + "\n"); }
  class Paper : Control {
    public bool ink;
    public Paper() { SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.Opaque, true); }
    protected override void OnPaint(PaintEventArgs e) {
      e.Graphics.Clear(Color.White);
      e.Graphics.FillRectangle(Brushes.SteelBlue, 20, 20, 120, 80);
      // Words that are only drawn, as in a drawing program or an old tender program.
      using (var f = new Font("Segoe UI", 13, GraphicsUnit.Pixel)) {
        e.Graphics.DrawString("Submit bid", f, Brushes.Black, 24, 290);
        e.Graphics.FillRectangle(Brushes.DarkSlateGray, 165, 286, 100, 26); e.Graphics.DrawString("Cancel order", f, Brushes.White, 176, 290);
        e.Graphics.DrawString("Layer A-WALL", f, Brushes.Black, 300, 290); e.Graphics.DrawString("Layer A-DOOR", f, Brushes.Black, 430, 290);
      }
      if (box) e.Graphics.FillRectangle(Brushes.DarkOrange, 200, 200, 300, 100);
      if (clock) e.Graphics.FillRectangle(Brushes.Black, 520, 300, 30, 20);
      if (ink) e.Graphics.FillRectangle(Brushes.Firebrick, 260, 20, 220, 160);
    }
    // A press at the very bottom, or a file beside the program: a box comes up, or a small clock moves on.
    public bool box, clock;
    // The left side does nothing that can be seen, the right side draws.
    protected override void OnMouseDown(MouseEventArgs e) { Did("DRAWN " + e.X + "," + e.Y); if (e.X > 250) { ink = !ink; Refresh(); } }
  }
  FakeDraw(string file) {
    Text = (file == null ? "New" : Path.GetFileName(file)) + " - Pretend Drawing"; Width = 620; Height = 560; StartPosition = FormStartPosition.Manual; Location = new Point(60, 60);
    // As it stands on a second screen to the left: its places are below zero there.
    var place = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "left.txt"); if (File.Exists(place)) Left = int.Parse(File.ReadAllText(place));
    var note = new TextBox { Name = "note", AccessibleName = "Note", Left = 20, Top = 20, Width = 300 };
    var save = new Button { Name = "save", Text = "Save", Left = 20, Top = 60, Width = 90 }; save.Click += (s, e) => { if (file != null) File.WriteAllText(file, note.Text); Did("SAVED"); };
    var zoom = new Button { Name = "zoom", Text = "Zoom", Left = 130, Top = 60, Width = 90 }; zoom.Click += (s, e) => Did("zoom");
    var bank = new Button { Name = "bank", Text = "Accounts", Left = 240, Top = 60, Width = 90 }; bank.Click += (s, e) => Text = "Sign in - Example Bank";
    var secret = new Button { Name = "secret", Text = "Lock", Left = 350, Top = 60, Width = 90 }; secret.Click += (s, e) => { Text = "New - Pretend Drawing"; Controls.Add(new TextBox { Name = "pw", AccessibleName = "Word", UseSystemPasswordChar = true, Left = 340, Top = 20 }); };
    var paper = new Paper { Name = "paper", Left = 20, Top = 160, Width = 560, Height = 330 };
    Controls.AddRange(new Control[] { note, save, zoom, bank, secret, paper });
    var watch = new Timer { Interval = 50 };
    watch.Tick += (s, e) => {
      string at = AppDomain.CurrentDomain.BaseDirectory;
      bool box = File.Exists(Path.Combine(at, "box.on")), clock = File.Exists(Path.Combine(at, "clock.on"));
      if (box != paper.box || clock != paper.clock) { paper.box = box; paper.clock = clock; paper.Refresh(); }
    };
    watch.Start();
  }
  [STAThread] static void Main(string[] a) { log = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "drawn.log"); Application.EnableVisualStyles(); Application.Run(new FakeDraw(a.Length > 0 ? a[0] : null)); }
}

// Test only: a pretend order form with everything a coworker meets in real programs. What it really holds goes to a log.
using System;
using System.IO;
using System.Linq;
using System.Windows.Forms;
class FakeForm : Form {
  static string log;
  static void Did(string what) { File.AppendAllText(log, what.Replace("\r", "").Replace("\n", "\\n") + "\n"); }
  readonly FlowLayoutPanel box = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true };
  T Add<T>(T c, string name) where T : Control { c.Name = name.Replace(" ", ""); if (!(c is ButtonBase)) c.AccessibleName = name; else c.Text = name; c.AutoSize = c is ButtonBase; box.Controls.Add(c); return c; }
  FakeForm() {
    Text = "Pretend Order"; Width = 700; Height = 1000; Controls.Add(box);
    var clock = Add(new Label { AutoSize = true }, "Clock");
    var client = Add(new TextBox(), "Client"); var fee = Add(new TextBox(), "Fee"); var code = Add(new TextBox { CharacterCasing = CharacterCasing.Upper }, "Short code");
    fee.TextChanged += (s, e) => { long n; if (long.TryParse(fee.Text, out n) && n >= 1000) fee.Text = n.ToString("#,##0"); };
    var notes = Add(new TextBox { Multiline = true, Height = 50, MaxLength = 0 }, "Notes");
    var city = Add(new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList }, "City"); city.Items.AddRange(new object[] { "Delhi", "Gurugram", "Noida" });
    city.SelectedIndexChanged += (s, e) => Did("CITY " + city.Text);
    var kind = Add(new ComboBox(), "Kind"); kind.Items.AddRange(new object[] { "Office", "School" }); kind.TextChanged += (s, e) => Did("KIND " + kind.Text);
    var pay = Add(new RadioButton(), "By cheque"); var bank = Add(new RadioButton(), "By bank"); pay.Checked = true;
    var urgent = Add(new CheckBox(), "Urgent");
    var list = Add(new ListBox { Height = 80 }, "Items"); list.Items.AddRange(Enumerable.Range(1, 2000).Select(i => (object)("Item " + i)).ToArray());
    var tree = Add(new TreeView { Height = 90 }, "Folders"); var top = tree.Nodes.Add("Projects"); top.Nodes.Add("Tower A");
    Add(new Button(), "Send order").Click += (s, e) => Did("SENT " + string.Join("|", client.Text, fee.Text, code.Text, notes.Text.Length, city.Text, kind.Text, bank.Checked ? "bank" : "cheque", urgent.Checked ? "urgent" : "-"));
    Add(new Button(), "Terms").Click += (s, e) => { using (var d = new Form { Text = "Pretend Terms", Width = 300, Height = 200 }) { var b = new Button { Text = "Agree", Name = "agree", DialogResult = DialogResult.OK }; d.Controls.Add(b); Did("TERMS " + d.ShowDialog(this)); } };
    var t = new Timer { Interval = 200 }; var n0 = 0;
    t.Tick += (s, e) => {
      var f = log + ".poke"; if (File.Exists(f)) try { var x = File.ReadAllText(f); File.Delete(f); if (x == "clock") n0 = 1; if (x == "still") n0 = 0; if (x == "client") client.Text = "Thief"; if (x == "bank") bank.Checked = true; if (x == "long") notes.Text = new string('a', 30000); if (x == "tail") notes.Text = notes.Text.Substring(0, notes.Text.Length - 1) + "Z"; Did("poked"); } catch (IOException) { }
      if (n0 > 0) clock.Text = "Now " + (n0++);
    };
    t.Start();
  }
  [STAThread] static void Main() { log = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "did.log"); Application.EnableVisualStyles(); Application.Run(new FakeForm()); }
}

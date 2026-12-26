// Test only: a newer kind of Windows program: a dropdown and a long table that only holds the rows on the screen.
using System;
using System.Collections.ObjectModel;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
public class Row { public string Name { get; set; } public string Rate { get; set; } }
class FakeWpf {
  [STAThread] static void Main() {
    var log = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "did.log");
    Action<string> did = x => File.AppendAllText(log, x + "\n");
    var p = new StackPanel();
    var city = new ComboBox(); AutomationProperties.SetName(city, "City"); foreach (var c in new[] { "Delhi", "Gurugram", "Noida" }) city.Items.Add(new ComboBoxItem { Content = c });
    city.SelectionChanged += (s, e) => did("CITY " + ((ComboBoxItem)city.SelectedItem).Content);
    var rows = new ObservableCollection<Row>(Enumerable.Range(1, 3000).Select(i => new Row { Name = "Rate " + i, Rate = "" + i }));
    var grid = new DataGrid { ItemsSource = rows, Height = 260, AutoGenerateColumns = true, CanUserAddRows = false }; AutomationProperties.SetName(grid, "Rates");
    var send = new Button { Content = "Send rates" }; send.Click += (s, e) => did("RATES " + rows[0].Rate);
    p.Children.Add(city); p.Children.Add(grid); p.Children.Add(send);
    new Application().Run(new Window { Title = "Pretend Rates", Width = 500, Height = 420, Content = p });
  }
}

# A window that draws everything itself, like a game or an old program: accessibility sees one empty window.
# Every click and every field value is written to -Log. With -Picture it shows that picture and only reports clicks.
param([string]$Title = 'LAMH Canvas Test', [string]$Log, [string]$Picture = '')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing @'
using System; using System.Drawing; using System.IO; using System.Windows.Forms;
public class CanvasForm : Form {
  readonly string log; readonly Image picture;
  readonly string[] labels = { "Height", "Width", "Depth" }; readonly string[] values = { "720.0", "600.0", "560.0" };
  int focus = -1; bool all;
  static readonly Rectangle Create = new Rectangle(230, 220, 120, 28), Stop = new Rectangle(370, 220, 120, 28);
  public CanvasForm(string title, string log, string picture) {
    this.log = log; if (picture != "") this.picture = Image.FromFile(picture);
    Text = title; DoubleBuffered = true; KeyPreview = true; StartPosition = FormStartPosition.CenterScreen; BackColor = Color.FromArgb(240, 240, 240);
    ClientSize = this.picture != null ? this.picture.Size : new Size(520, 270); Font = new Font("Tahoma", 8.25f);
  }
  static Rectangle Field(int i) { return new Rectangle(150, 40 + i * 40, 110, 22); }
  void Say(string s) { File.AppendAllText(log, s + "\n"); }
  void Leave() { double v; if (focus >= 0 && double.TryParse(values[focus], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out v)) { values[focus] = v.ToString("0.0", System.Globalization.CultureInfo.InvariantCulture); Say(labels[focus] + "=" + values[focus]); } }
  protected override void OnPaint(PaintEventArgs e) {
    var g = e.Graphics;
    if (picture != null) { g.DrawImage(picture, 0, 0, picture.Width, picture.Height); return; }
    for (int i = 0; i < labels.Length; i++) {
      g.DrawString(labels[i], Font, Brushes.Black, 20, 44 + i * 40); var f = Field(i);
      g.FillRectangle(Brushes.White, f); g.DrawRectangle(Pens.Gray, f);
      if (focus == i && all) g.FillRectangle(Brushes.LightBlue, f.X + 3, f.Y + 3, 40, 16);
      g.DrawString(values[i], Font, Brushes.Black, f.X + 3, f.Y + 4); g.DrawString("mm", Font, Brushes.Black, f.Right + 6, f.Y + 4);
    }
    foreach (var b in new[] { Create, Stop }) { g.FillRectangle(Brushes.Gainsboro, b); g.DrawRectangle(Pens.Gray, b); var s = b == Create ? "Create" : "Cancel"; var m = g.MeasureString(s, Font); g.DrawString(s, Font, Brushes.Black, b.X + (b.Width - m.Width) / 2, b.Y + (b.Height - m.Height) / 2); }
  }
  protected override void OnMouseDown(MouseEventArgs e) {
    Say("click " + e.X + "," + e.Y); if (picture != null) return;
    Leave(); focus = -1; all = false;
    for (int i = 0; i < labels.Length; i++) if (Field(i).Contains(e.Location)) focus = i;
    if (Create.Contains(e.Location)) Say("Create"); if (Stop.Contains(e.Location)) { Say("Cancel"); Close(); }
    Invalidate();
  }
  protected override bool ProcessCmdKey(ref Message m, Keys k) {
    if (k == Keys.Tab) { Leave(); focus = focus < 0 ? -1 : (focus + 1) % labels.Length; all = true; Invalidate(); return true; }
    if (k == (Keys.Shift | Keys.Home) || k == (Keys.Control | Keys.A)) { all = true; Invalidate(); return true; }
    return base.ProcessCmdKey(ref m, k);
  }
  protected override void OnKeyPress(KeyPressEventArgs e) {
    if (focus < 0) return;
    if (e.KeyChar == 8) values[focus] = all || values[focus] == "" ? "" : values[focus].Substring(0, values[focus].Length - 1);
    else if (!char.IsControl(e.KeyChar)) values[focus] = (all ? "" : values[focus]) + e.KeyChar;
    all = false; Invalidate();
  }
}
'@
$form = New-Object CanvasForm $Title, $Log, $Picture
# Started without a console, the first show is hidden by the start-up info; the second one counts.
$form.Add_Shown({ $form.Hide(); $form.Show(); $form.Activate() })
[System.Windows.Forms.Application]::Run($form)

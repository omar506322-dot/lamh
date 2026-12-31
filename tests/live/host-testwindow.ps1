# A window that belongs to the live checks: known Arabic text, every kind of control, and a "save?" question on close.
param([string]$Title = 'NEXORA Live Test')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$form = New-Object System.Windows.Forms.Form -Property @{ Text = $Title; Width = 900; Height = 620; StartPosition = 'CenterScreen'; BackColor = 'White' }
function Add-Control($type, $props) { $c = New-Object "System.Windows.Forms.$type" -Property $props; $form.Controls.Add($c); $c }
$big = New-Object System.Drawing.Font('Segoe UI', 20)
$small = New-Object System.Drawing.Font('Segoe UI', 10)
$null = Add-Control Label @{ Text = 'مرحبا بك في نظام التحكم'; Font = $big; Left = 380; Top = 10; Width = 490; Height = 45; RightToLeft = 'Yes' }
$null = Add-Control Label @{ Text = 'Open the file menu'; Font = $big; Left = 20; Top = 10; Width = 350; Height = 45 }
$null = Add-Control Label @{ Text = 'اضغط على زر الحفظ ثم أغلق البرنامج'; Font = $small; Left = 420; Top = 60; Width = 440; Height = 28; RightToLeft = 'Yes' }
$null = Add-Control Label @{ Text = 'فتح برنامج Blender 5.3 الآن'; Font = $small; Left = 420; Top = 92; Width = 440; Height = 28; RightToLeft = 'Yes' }
$text = Add-Control TextBox @{ AccessibleName = 'نص الاختبار'; Multiline = $true; Left = 20; Top = 130; Width = 840; Height = 260; Font = $small; ScrollBars = 'Vertical'; MaxLength = 1000000 }
$password = Add-Control TextBox @{ AccessibleName = 'كلمة المرور'; Left = 20; Top = 410; Width = 250; UseSystemPasswordChar = $true }
$check = Add-Control CheckBox @{ Text = 'تفعيل الخيار'; Left = 300; Top = 410; Width = 200 }
$button = Add-Control Button @{ Text = 'زر الاختبار'; Left = 20; Top = 450; Width = 200; Height = 40 }
$label = Add-Control Label @{ Text = 'لم يضغط'; Left = 240; Top = 460; Width = 300; Height = 28 }
$paint = Add-Control Panel @{ Left = 560; Top = 410; Width = 300; Height = 150; BackColor = 'LightGray' }
$button.Add_Click({ $label.Text = 'تم الضغط'; $paint.BackColor = 'DarkGreen' })
$freeze = Add-Control Button @{ Text = 'تجميد'; Left = 20; Top = 500; Width = 200; Height = 40 }
$freeze.Add_Click({ [System.Threading.Thread]::Sleep(8000) })
$form.Add_FormClosing({
  if ($text.TextLength -gt 0) {
    $answer = [System.Windows.Forms.MessageBox]::Show($form, 'هل تريد حفظ التغييرات؟', 'NEXORA Save', 'YesNoCancel')
    if ($answer -ne 'No') { $_.Cancel = $true }
  }
})
# Started without a console, the first show is hidden by the start-up info; the second one counts.
$form.Add_Shown({ $form.Hide(); $form.Show(); $form.Activate(); $text.Focus() })
[System.Windows.Forms.Application]::Run($form)

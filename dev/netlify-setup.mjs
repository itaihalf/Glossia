import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { parseEnv } from 'node:util'

process.chdir(resolve(import.meta.dirname, '..'))
const toolRoot = join(process.env.LOCALAPPDATA, 'Glossia', 'dev-tools')
if (!existsSync(join(toolRoot, 'node_modules/netlify-cli/bin/run.js'))) {
  throw new Error('Missing Netlify CLI 27.33.0 in ' + toolRoot)
}
const { VITE_SUPABASE_URL: project } = parseEnv(readFileSync('.env.local', 'utf8'))
if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(project)) {
  throw new Error('Check VITE_SUPABASE_URL in .env.local.')
}

// Keys are entered in masked Windows fields. They go straight into the
// child server's environment, never a command argument, log or Vite setting.
const prompt = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
[xml]$layout = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
  Title="Glossia | Local development" Width="498" SizeToContent="Height"
  WindowStartupLocation="CenterScreen" ResizeMode="NoResize" Background="White"
  FontFamily="Segoe UI" FontSize="14" Foreground="#19334B">
  <StackPanel Margin="26,22">
    <TextBlock FontSize="23" FontWeight="SemiBold">Start Glossia locally</TextBlock>
    <TextBlock Margin="0,7,0,18" TextWrapping="Wrap">Your test sessions use the shared Glossia database. Translations and new Bites can use OpenAI credits. Push delivery is off.</TextBlock>
    <TextBlock FontWeight="SemiBold">OpenAI API key</TextBlock>
    <PasswordBox Name="AI" Padding="7" Margin="0,5,0,14"/>
    <TextBlock FontWeight="SemiBold">Supabase secret key (sb_secret_...)</TextBlock>
    <TextBlock Name="Project" FontSize="12" Foreground="#526A80"/>
    <PasswordBox Name="DB" Padding="7" Margin="0,5,0,12"/>
    <TextBlock TextWrapping="Wrap" FontSize="12" Foreground="#526A80">Use dedicated keys. Both keys stay in memory for this session. Close the local server window to stop testing.</TextBlock>
    <TextBlock Name="Error" TextWrapping="Wrap" Foreground="#AC2925" Margin="0,12,0,0"/>
    <StackPanel Orientation="Horizontal" HorizontalAlignment="Right" Margin="0,12,0,0">
      <Button IsCancel="True" Padding="12,6" Margin="0,0,12,0">Cancel</Button>
      <Button Name="Start" IsDefault="True" Background="#1263BF" Foreground="White" Padding="16,6" BorderThickness="0">Start local app</Button>
    </StackPanel>
  </StackPanel>
</Window>
'@
$window = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $layout))
$ai = $window.FindName('AI')
$db = $window.FindName('DB')
$window.FindName('Project').Text = $env:SUPABASE_URL
$window.FindName('Start').Add_Click({
  if ($ai.Password.Trim() -cnotmatch '^sk-[a-zA-Z0-9_-]{20,}$' -or $ai.Password.Trim().StartsWith('sk-admin-')) {
    $window.FindName('Error').Text = 'Enter a regular OpenAI API key starting with sk-.'
  } elseif ($db.Password.Trim() -cnotmatch '^sb_secret_[a-zA-Z0-9_-]{20,}$') {
    $window.FindName('Error').Text = 'Enter a dedicated Supabase secret key, not a publishable key.'
  } else {
    $window.DialogResult = $true
  }
})
$window.Add_ContentRendered({ $ai.Focus() | Out-Null })
if ($env:GLOSSIA_CHECK_FORM -eq '1') { Write-Output 'Form ready'; exit 0 }
if ($window.ShowDialog() -ne $true) { exit 0 }
$env:OPENAI_API_KEY = $ai.Password.Trim()
$env:SUPABASE_SERVICE_ROLE_KEY = $db.Password.Trim()
$ai.Clear()
$db.Clear()
Write-Host 'Starting local Glossia. Keep this window open. Press Ctrl+C to stop.'
& $env:GLOSSIA_NODE dev/netlify-local.mjs
exit $LASTEXITCODE
`
const result = spawnSync('powershell.exe', ['-NoProfile', '-STA', '-Command', prompt], {
  stdio: 'inherit',
  env: { ...process.env, GLOSSIA_NODE: process.execPath, SUPABASE_URL: project, VITE_SUPABASE_URL: project },
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1

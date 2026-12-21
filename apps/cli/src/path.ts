// `canvas path add|remove [dir]` (planning 17 A9): the installer's "Add canvas to PATH" box and the
// uninstaller. Edits the user PATH through the registry API, not NSIS strings, which cut a long PATH
// short. Keeps the value's kind (REG_EXPAND_SZ keeps %USERPROFILE% working) and every other entry.
import { spawnSync } from 'node:child_process'
import { dirname } from 'node:path'

const SCRIPT = `
$ErrorActionPreference = 'Stop'
$k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($env:CANVAS_PATH_KEY)
$names = $k.GetValueNames()
$kind = if ($names -contains 'Path') { $k.GetValueKind('Path') } else { [Microsoft.Win32.RegistryValueKind]::ExpandString }
$now = [string]$k.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
$dir = $env:CANVAS_PATH_DIR.TrimEnd('\\')
$parts = @($now -split ';' | Where-Object { $_ -ne '' })
$same = { param($p) $p.TrimEnd('\\') -ieq $dir }
$has = @($parts | Where-Object { & $same $_ }).Count -gt 0
if ($env:CANVAS_PATH_DO -eq 'add') {
  if ($has) { 'already'; exit }
  $k.SetValue('Path', (($parts + $dir) -join ';'), $kind)
  'added'
} else {
  if (-not $has) { 'absent'; exit }
  $rest = @($parts | Where-Object { -not (& $same $_) })
  if ($rest.Count) { $k.SetValue('Path', ($rest -join ';'), $kind) } else { $k.DeleteValue('Path') }
  'removed'
}
# Open programs (Explorer, new terminals) pick the change up from this broadcast.
if ($env:CANVAS_PATH_KEY -eq 'Environment') {
  [Environment]::SetEnvironmentVariable('CANVAS_STUDIO_PATH_REFRESH', $null, 'User')
}
`

export function editPath(
  action: 'add' | 'remove',
  dir: string,
  key = process.env.CANVAS_PATH_KEY ?? 'Environment',
): 'added' | 'already' | 'removed' | 'absent' {
  if (process.platform !== 'win32') throw new Error('canvas path is for Windows.')
  const r = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, CANVAS_PATH_KEY: key, CANVAS_PATH_DIR: dir, CANVAS_PATH_DO: action },
    },
  )
  const out = r.stdout.trim().split(/\r?\n/)[0]
  if (r.status !== 0 || !['added', 'already', 'removed', 'absent'].includes(out ?? ''))
    throw new Error(`Couldn't change PATH: ${(r.stderr || r.stdout).trim().split(/\r?\n/)[0]}`)
  return out as 'added' | 'already' | 'removed' | 'absent'
}

export function pathCommand(args: string[]): number {
  const [action, given] = args.filter((a) => !a.startsWith('--'))
  if (action !== 'add' && action !== 'remove') {
    process.stderr.write('Usage: canvas path add|remove [dir]\n')
    return 1
  }
  // The installed canvas.exe's own folder (the launcher sets CANVAS_CLI).
  const dir = given ?? (process.env.CANVAS_CLI ? dirname(process.env.CANVAS_CLI) : null)
  if (!dir) {
    process.stderr.write(
      'canvas path works from the installed Canvas Studio, or name the folder.\n',
    )
    return 1
  }
  const words = {
    added: `Added ${dir} to PATH. Open a new terminal to use canvas.`,
    already: `${dir} is already on PATH.`,
    removed: `Took ${dir} off PATH.`,
    absent: `${dir} wasn't on PATH.`,
  }
  try {
    process.stdout.write(`${words[editPath(action, dir)]}\n`)
    return 0
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n`)
    return 1
  }
}

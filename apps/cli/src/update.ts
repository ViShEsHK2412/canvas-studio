// `canvas update [on|off] [--feed <url>|--feed default]` (planning 17 D3): app updates are off until
// turned on here. The installed app reads the setting when it starts, downloads a new version in the
// background and installs it when it quits, into the same folder, so agents stay connected.
import { readUpdateSettings, readUpdateStatus, writeUpdateSettings } from '@canvas/projects'

const say = (s = '') => process.stdout.write(`${s}\n`)

const STATE: Record<string, string> = {
  off: 'not checking',
  checking: 'checking',
  none: 'up to date',
  downloading: 'downloading',
  ready: 'installs when the app quits',
  failed: 'the last check failed',
}

export function updateCommand(args: string[], home?: string): number {
  const word = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--feed')
  const feedAt = args.indexOf('--feed')
  const feed = feedAt >= 0 ? args[feedAt + 1] : undefined
  if (word && word !== 'on' && word !== 'off') {
    process.stderr.write('Usage: canvas update [on|off] [--feed <url>|--feed default]\n')
    return 1
  }
  if (feedAt >= 0 && (!feed || (feed !== 'default' && !/^https?:\/\//.test(feed)))) {
    process.stderr.write('--feed takes an http(s) address, or default\n')
    return 1
  }
  const change: { auto?: boolean; feed?: string } = {}
  if (word) change.auto = word === 'on'
  if (feed) change.feed = feed === 'default' ? '' : feed
  const s = Object.keys(change).length
    ? writeUpdateSettings(change, home)
    : readUpdateSettings(home)

  say(`Updates: ${s.auto ? 'on' : 'off'}`)
  if (s.feed) say(`Feed: ${s.feed}`)
  const st = readUpdateStatus(home)
  if (st) {
    const next = st.available && (st.state === 'downloading' || st.state === 'ready')
    const state = STATE[st.state] ?? st.state
    say(
      next
        ? `Version ${st.available}: ${state} (now ${st.current})`
        : `Version ${st.current}: ${state}`,
    )
    if (st.error) say(`  ${st.error}`)
  }
  if (word === 'on') say('The app checks when it starts and every 6 hours.')
  if (word && word !== 'off') say('Already open? It starts checking after a restart.')
  if (!s.auto && !word) say('canvas update on turns them on.')
  return 0
}

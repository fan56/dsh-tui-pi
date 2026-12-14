#!/usr/bin/env node
// Boot-smoke under a real PTY — the Linux TUI-startup regression guard.
//
// Why a PTY: scripts/smoke-boot.mjs boots piped (no TTY), which proves the
// plugin tree loads but never exercises the alternate-screen/render-effect
// path. On Linux, runTui's synchronous boot calls
// applyWorkspaceAutoActivationAtBoot(); settings.describe() re-emits
// `settings/document-updated`, the theme sink reaches applyTheme while that
// const is still in its temporal dead zone, and cordis 4.2 silently disposes
// the failed render effect — the TUI never reaches its footer. macOS misses
// this race because its first event lands outside the window.
//
// Scratch-profile assembly is reused verbatim from scripts/smoke-boot.mjs
// (build, npm pack, file: dep, bundles, pnpm install, PATH/npm_config hygiene).
// The boot runs inside a private tmux session with stdout/stderr tee'd to a
// log, so both the rendered pane and the raw escape stream can be asserted.
//
// PASS = `Enter: send` appears in the pane within 30s, the TUI is still up
// after a short settle, no alternate-screen EXIT follows the last ENTER, and
// the log has no `render effect failed`. Hosts without tmux SKIP (exit 0).

import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(await readFile(path.join(repoRoot, 'package.json'), 'utf8'))
const ownName = pkg.name // @aiwayds/dsh-tui-pi

// Skip cleanly on hosts without tmux; the check is owned by this script so CI
// needs no conditional step (allow-skip semantics).
const probe = spawnSync('tmux', ['-V'], { encoding: 'utf8' })
if (probe.error !== undefined || probe.status !== 0) {
  const reason = probe.error?.message ?? `tmux -V exited ${probe.status}`
  console.log(`smoke-boot-pty: SKIP — tmux unavailable (${reason.trim()})`)
  process.exit(0)
}

const work = mkdtempSync(path.join(tmpdir(), 'dsh-tui-pi-pty-smoke-'))
const home = path.join(work, 'dsh-home')
const profile = path.join(home, 'profiles', 'smoke')
const logFile = path.join(work, 'boot-pty.log')
const socket = `dsh-tui-pi-pty-${process.pid}`
const session = 'smoke'
mkdirSync(profile, { recursive: true })

let paneText = ''
let logText = ''
let sessionCreated = false

function cleanup() {
  if (sessionCreated) {
    try {
      spawnSync('tmux', ['-L', socket, 'kill-server'], { stdio: 'ignore' })
    } catch {
      // best effort
    }
  }
}

function fail(message, detail = '') {
  console.error(`smoke-boot-pty: FAIL — ${message}`)
  if (paneText) console.error(`--- pane (full) ---\n${paneText}`)
  if (logText) console.error(`--- log tail ---\n${logText.split('\n').slice(-40).join('\n')}`)
  if (detail) console.error(detail)
  console.error(`smoke-boot-pty: scratch kept at ${work}`)
  cleanup()
  process.exit(1)
}

function ok(message) {
  cleanup()
  rmSync(work, { recursive: true, force: true })
  console.log(`smoke-boot-pty: PASS — ${message}`)
}

const tmux = (args, opts = {}) => spawnSync('tmux', ['-L', socket, ...args], { encoding: 'utf8', ...opts })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const shellQuote = (value) => `'${String(value).replace(/'/g, "'\\''")}'`

// Phase 0 — build: the pack must ship the current source, not a stale lib/.
const build = spawnSync('npm', ['run', 'build'], { cwd: repoRoot, encoding: 'utf8' })
if (build.status !== 0 || build.error) fail('tsc build failed', `${build.stdout}\n${build.stderr}`)

const pack = spawnSync('npm', ['pack', '--pack-destination', work], { cwd: repoRoot, encoding: 'utf8' })
if (pack.status !== 0 || pack.error) fail('npm pack failed', `${pack.stdout}\n${pack.stderr}`)
const tarball = path.join(work, pack.stdout.trim().split('\n').at(-1))

writeFileSync(path.join(profile, 'cordis.yml'), '# dsh profile root — empty; the tree is composed from the bundle patches\n[]\n')
writeFileSync(path.join(profile, 'cordis.patch.yml'), '# scratch smoke profile: no extra patch layer\n[]\n')
writeFileSync(path.join(profile, 'pnpm-workspace.yaml'), 'packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n')
writeFileSync(path.join(profile, 'package.json'), JSON.stringify({
  name: 'dsh-profile-smoke-pty',
  private: true,
  dependencies: {
    [ownName]: `file:${tarball}`,
  },
  dsh: {
    profile: {
      bundles: [
        '@deepseek-ai/dsh-base',
        ownName,
      ],
    },
  },
}, null, 2) + '\n')

const install = spawnSync('pnpm', ['install'], { cwd: profile, encoding: 'utf8' })
if (install.status !== 0 || install.error) fail('pnpm install in the scratch profile failed', `${install.stdout}\n${install.stderr}`)

const dshEnv = { ...process.env, DSH_HOME: home, TERM: process.env.TERM ?? 'xterm-256color' }
// Same hygiene as scripts/smoke-boot.mjs: npm_config_* leaks npm's view of
// the world into the CLI, and a dev closure in this repo's node_modules/.bin
// would shadow the global dsh and fail the plugin peer check.
const pathSep = process.platform === 'win32' ? ';' : ':'
dshEnv.PATH = (dshEnv.PATH ?? '')
  .split(pathSep)
  .filter((seg) => seg && seg !== path.join(repoRoot, 'node_modules', '.bin'))
  .join(pathSep)
for (const key of Object.keys(dshEnv)) {
  if (key.startsWith('npm_config_')) delete dshEnv[key]
}
// A fresh private socket: never touch the caller's tmux sessions, and keep
// the pane TERM independent of an enclosing tmux client.
delete dshEnv.TMUX
delete dshEnv.TMUX_PANE

// Phase 1 — boot under a real pty. tmux runs the command via /bin/sh -c; tee
// both streams so the raw escape sequences survive for the alt-screen check.
const command = `cd ${shellQuote(profile)} && dsh --profile smoke 2>&1 | tee ${shellQuote(logFile)}`
const created = tmux(['new-session', '-d', '-s', session, '-x', '200', '-y', '50', command], { env: dshEnv })
if (created.error !== undefined || created.status !== 0) {
  fail('tmux new-session failed', `${created.stdout ?? ''}\n${created.stderr ?? ''}${created.error?.message ?? ''}`)
}
sessionCreated = true

// Phase 2 — poll the pane every 500ms; readiness is the footer hint. Bail out
// early if the session dies or the render-effect error shows up in the log.
const READY = 'Enter: send'
const RENDER_FAILURE = 'render effect failed'
const deadline = Date.now() + 30_000
let ready = false
while (Date.now() < deadline) {
  const capture = tmux(['capture-pane', '-p', '-t', session])
  if (capture.status === 0) paneText = capture.stdout ?? ''
  if (paneText.includes(READY)) {
    ready = true
    break
  }
  try {
    logText = readFileSync(logFile, 'utf8')
  } catch {
    // tee has not flushed its first write yet
  }
  if (logText.includes(RENDER_FAILURE)) break
  const alive = tmux(['has-session', '-t', session])
  if (alive.status !== 0) break
  await sleep(500)
}

if (!ready) fail(`the TUI never showed ${JSON.stringify(READY)} within 30s`)
if (logText.includes(RENDER_FAILURE)) fail('the render effect failed during boot')

// Settle briefly: the original bug could paint once and unload immediately;
// a pane that still shows the footer after 1s is a genuinely live TUI.
await sleep(1000)
const finalCapture = tmux(['capture-pane', '-p', '-t', session])
if (finalCapture.status === 0) paneText = finalCapture.stdout ?? ''
if (!paneText.includes(READY)) fail(`the TUI lost its footer during the settle window (${JSON.stringify(READY)} gone)`)

try {
  logText = readFileSync(logFile, 'utf8')
} catch (err) {
  fail(`cannot read the tee'd boot log: ${err.message}`)
}
if (logText.includes(RENDER_FAILURE)) fail('the render effect failed during boot')

// Phase 3 — raw escape assertions. Enter/exit are defined in
// src/canvas-terminal.ts (\x1b[?1049h / \x1b[?1049l). An EXIT after the last
// ENTER means the TUI left the alternate screen instead of staying up.
const ENTER_ALT = /\x1b\[\?1049h|\x1b\[\?1047h|\x1b\[\?47h/g
const EXIT_ALT = /\x1b\[\?1049l|\x1b\[\?1047l|\x1b\[\?47l/
const enters = [...logText.matchAll(ENTER_ALT)]
if (enters.length === 0) fail('the boot never entered the alternate screen — the PTY path was not exercised')
const afterLastEnter = logText.slice(enters.at(-1).index)
if (EXIT_ALT.test(afterLastEnter)) {
  fail('the TUI emitted an alternate-screen EXIT sequence after entering the alternate screen')
}

ok(`${ownName} reached ${JSON.stringify(READY)} under a real pty, stayed up, kept the alternate screen, and logged no render-effect failure`)

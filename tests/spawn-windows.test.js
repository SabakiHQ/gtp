const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const {spawnSync} = require('child_process')
const {Controller, prepareSpawn} = require('..')

const skip = process.platform !== 'win32' && 'Windows only'

function tempDir(t) {
  let dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gtp-'))
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}))

  return dir
}

// Regression coverage for GHSA-ghv9-86vm-4v8m, on a real cmd.exe. A batch file
// that forwards its arguments with %* makes cmd.exe parse them a second time,
// so with ^ escapes a quote in an argument could run arbitrary commands. Only
// runs on Windows; CI has a Windows job for it.

const payloads = [
  '',
  'with space',
  'say "hi"',
  'C:\\dir\\',
  'a\\"b',
  '100%',
  '%PATH%',
  '%FOO%',
  '!PATH!',
  '^',
  'a&b|c<d>e',
  '(x)',
  '" & type nul > pwned1.txt & "',
  '\\" & type nul > pwned2.txt & \\"',
  '^" & type nul > pwned3.txt & ^"',
  '"^& type nul > pwned4.txt ^&"',
]

test('batch files receive their arguments verbatim', {skip}, (t) => {
  let dir = tempDir(t)
  let echo = path.join(dir, 'echo-args.js')
  // Lets the old ^-escaping expand %FOO% through a variable named `FOO^`.
  let env = {...process.env, FOO: 'leaked', 'FOO^': 'leaked'}

  fs.writeFileSync(
    echo,
    'process.stdout.write(JSON.stringify(process.argv.slice(2)))',
  )

  let batches = []

  for (let folder of [dir, path.join(dir, 'R&D 100% (x) !y!')]) {
    fs.mkdirSync(folder, {recursive: true})

    for (let [name, forward] of [
      ['forward.bat', '%*'],
      ['forward.cmd', '%*'],
      ['quoted.bat', '"%~1"'],
    ]) {
      let file = path.join(folder, name)

      fs.writeFileSync(file, `@node "${echo}" ${forward}\r\n`)
      batches.push(file)
    }
  }

  for (let batch of batches) {
    for (let payload of payloads) {
      let {command, args, options} = prepareSpawn(batch, [payload], {
        cwd: dir,
        env,
      })
      let result = spawnSync(command, args, {...options, encoding: 'utf8'})

      assert.equal(
        result.stdout,
        JSON.stringify([payload]),
        `${path.relative(dir, batch)}: ${JSON.stringify(payload)}`,
      )
    }
  }

  assert.deepEqual(
    fs.readdirSync(dir).filter((file) => file.startsWith('pwned')),
    [],
    'no injected command ran',
  )
})

test('kill() stops the engine behind a batch file', {skip}, async (t) => {
  let dir = tempDir(t)
  let engine = path.join(dir, 'engine.js')
  let batch = path.join(dir, 'engine.bat')

  // Answers every command with its pid, and like an engine that hangs, stays
  // around when its stdin closes.
  fs.writeFileSync(
    engine,
    "process.stdin.on('data', () => process.stdout.write(`= ${process.pid}\\n\\n`)); setInterval(() => {}, 1000)",
  )
  fs.writeFileSync(batch, `@"${process.execPath}" "${engine}" %*\r\n`)

  let controller = new Controller(batch)
  let pid = +(await controller.sendCommand({name: 'pid'})).content

  let running = () => {
    try {
      return process.kill(pid, 0)
    } catch (err) {
      return false
    }
  }

  // The controller only holds the cmd.exe that runs the batch file.
  t.after(() => running() && process.kill(pid))
  assert.notEqual(pid, controller.process.pid)
  assert.ok(running())

  await controller.kill()

  for (let i = 0; i < 50 && running(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }

  assert.ok(!running(), 'the engine should be gone')
})

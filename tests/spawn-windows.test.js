const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const {spawnSync} = require('child_process')
const {prepareSpawn} = require('..')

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

test(
  'batch files receive their arguments verbatim',
  {skip: process.platform !== 'win32' && 'Windows only'},
  (t) => {
    let dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gtp-'))
    t.after(() => fs.rmSync(dir, {recursive: true, force: true}))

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
  },
)

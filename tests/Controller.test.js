const {describe, it, beforeEach, afterEach} = require('node:test')
const assert = require('node:assert/strict')
const {spawn} = require('child_process')
const {join} = require('path')
const {Controller} = require('..')

const windows = process.platform === 'win32'

// prepareSpawn() only rewrites batch files on Windows.
function asWindows(fn) {
  let platform = Object.getOwnPropertyDescriptor(process, 'platform')

  Object.defineProperty(process, 'platform', {...platform, value: 'win32'})

  try {
    return fn()
  } finally {
    Object.defineProperty(process, 'platform', platform)
  }
}

describe('sendCommand', () => {
  let controller

  beforeEach(() => {
    controller = new Controller('node', [
      join(__dirname, 'engines', 'testEngine.cli.js'),
    ])
    controller.start()
  })

  afterEach(async () => {
    await controller.stop()
  })

  it('should be able to send a simple command', async () => {
    let response = await controller.sendCommand({id: 5, name: 'name'})

    assert.deepEqual(response, {
      id: 5,
      content: 'Test Engine',
      error: false,
    })
  })

  it('should be able to handle empty commands gracefully', async () => {
    let response = await controller.sendCommand({name: '   \t'})

    assert.deepEqual(response, {
      id: null,
      content: '',
      error: false,
    })
  })

  it('should be able to handle error responses', async () => {
    let response = await controller.sendCommand({name: 'erring'})

    assert.deepEqual(response, {
      id: null,
      content: 'error!',
      error: true,
    })
  })

  it('should be able to handle unexpected error responses', async () => {
    let response = await controller.sendCommand({name: 'throw'})

    assert.deepEqual(response, {
      id: null,
      content: 'internal error',
      error: true,
    })
  })

  it('should be able to subscribe to lines', async () => {
    let command = {name: 'async', args: []}
    let events = []

    await controller.sendCommand({name: 'async'}, (evt) => events.push(evt))

    assert.deepEqual(events, [
      {
        line: '= look at me!',
        end: false,
        command,
        response: {id: null, content: 'look at me!', error: false},
      },
      {
        line: 'async and no end',
        end: false,
        command,
        response: {
          id: null,
          content: 'look at me!\nasync and no end',
          error: false,
        },
      },
      {
        line: '',
        end: true,
        command,
        response: {
          id: null,
          content: 'look at me!\nasync and no end',
          error: false,
        },
      },
    ])
  })

  it('should be able to handle multiple commands in parallel', async () => {
    let responses = await Promise.all([
      controller.sendCommand({name: 'delay'}),
      controller.sendCommand({name: 'multiline'}),
      controller.sendCommand({name: 'version'}),
    ])

    assert.deepEqual(responses, [
      {
        id: null,
        content: 'ok',
        error: false,
      },
      {
        id: null,
        content: 'multi\nline',
        error: false,
      },
      {
        id: null,
        content: '0.1',
        error: false,
      },
    ])
  })

  it('should emit command-sent event', async () => {
    let counter = 0
    let sent = new Promise((resolve) => {
      controller.once('command-sent', (evt) => {
        evt.subscribe(() => counter++)
        resolve(evt)
      })
    })

    controller.sendCommand({name: 'async'}, () => counter++)

    let evt = await sent
    assert.deepEqual(evt.command, {name: 'async', args: []})

    let response = await evt.getResponse()
    assert.deepEqual(response, {
      id: null,
      content: 'look at me!\nasync and no end',
      error: false,
    })

    assert.equal(counter, 6)
  })

  it('should emit response-receive event', async () => {
    let received = new Promise((resolve) =>
      controller.once('response-received', resolve),
    )

    controller.sendCommand({name: 'async'})

    assert.deepEqual(await received, {
      command: {name: 'async', args: []},
      response: {
        id: null,
        content: 'look at me!\nasync and no end',
        error: false,
      },
    })
  })

  it('should kill engine when it is not responding on stop', async () => {
    let response = assert.rejects(controller.sendCommand({name: 'delay'}))
    assert.ok(controller.busy)

    await controller.kill()
    assert.equal(controller.process, null)

    await response
  })

  it('should ignore engine output lines outside responses', async () => {
    let response1 = await controller.sendCommand({
      name: 'invalid',
      args: ['before'],
    })
    assert.equal(response1.content, 'ok')

    let response2 = await controller.sendCommand({
      name: 'invalid',
      args: ['after'],
    })
    assert.equal(response2.content, 'ok')
  })

  it('should be able to send command after being stopped', async () => {
    let response = await controller.sendCommand({name: 'name'})

    assert.deepEqual(response, {
      id: null,
      content: 'Test Engine',
      error: false,
    })

    await controller.stop()

    response = await controller.sendCommand({name: 'name'})

    assert.deepEqual(response, {
      id: null,
      content: 'Test Engine',
      error: false,
    })
  })
})

describe('spawn failures', () => {
  // Regression coverage for SabakiHQ/Sabaki#1083: a path that can't be spawned
  // used to leave an unhandled 'error' event on the child process, which throws
  // and takes down the caller instead of reporting anything. A failed spawn
  // emits 'error' and 'close' but never 'exit', so it also left the controller
  // permanently wedged with a non-null process.
  let cases = [
    {
      what: 'a path that does not exist',
      path: join(__dirname, 'engines', 'doesNotExist'),
      codes: ['ENOENT'],
    },
    {
      what: 'a path that is a directory',
      path: join(__dirname, 'engines'),
      codes: windows ? ['ENOENT'] : ['EACCES', 'EISDIR'],
    },
    {
      what: 'a file that is not executable',
      path: join(__dirname, 'engines', 'testEngine.js'),
      // spawn() throws this one on Windows (UNKNOWN on Node 18).
      codes: windows ? ['EFTYPE', 'UNKNOWN'] : ['EACCES'],
    },
    // child_process.spawn() throws these instead of emitting 'error'.
    {
      what: 'a path through a file',
      path: join(__filename, 'engine'),
      codes: windows ? ['ENOENT'] : ['ENOTDIR'],
    },
    {
      what: 'an empty path',
      path: '',
      codes: ['ERR_INVALID_ARG_VALUE'],
    },
  ]

  for (let {what, path, codes} of cases) {
    it(`should report ${what} instead of throwing`, async () => {
      let controller = new Controller(path)
      let stopped = new Promise((resolve) =>
        controller.once('stopped', resolve),
      )
      let started = false

      controller.once('started', () => (started = true))
      controller.start()

      let evt = await stopped

      assert.ok(
        codes.includes(evt.error.code),
        `should fail with ${evt.error.code}`,
      )
      assert.equal(evt.code, null)
      assert.equal(evt.signal, null)
      assert.ok(!started, 'should not claim the engine started')
      assert.equal(controller.process, null, 'should release the process')
    })
  }

  it('should emit error when someone is listening', async () => {
    let controller = new Controller(join(__dirname, 'engines', 'doesNotExist'))
    let error = new Promise((resolve) => controller.once('error', resolve))

    controller.start()

    assert.equal((await error).code, 'ENOENT')
  })

  it('should be able to start again after a failed spawn', async () => {
    let controller = new Controller(join(__dirname, 'engines', 'doesNotExist'))
    let stopped = new Promise((resolve) => controller.once('stopped', resolve))

    controller.start()
    await stopped

    controller.path = 'node'
    controller.args = [join(__dirname, 'engines', 'testEngine.cli.js')]

    let response = await controller.sendCommand({name: 'name'})
    assert.equal(response.content, 'Test Engine')

    await controller.stop()
  })

  it('should reject commands when the engine cannot be started', async () => {
    let controller = new Controller('')

    await assert.rejects(controller.sendCommand({name: 'name'}), {
      code: 'ERR_INVALID_ARG_VALUE',
    })
    assert.equal(controller.process, null)

    controller = new Controller('C:\\e\\k.bat', ['a\nb'])

    await assert.rejects(
      asWindows(() => controller.sendCommand({name: 'name'})),
      /line breaks/,
    )
    assert.equal(controller.process, null)
  })

  it('should report the exit code of an engine that quits', async () => {
    let controller = new Controller('node', ['-e', 'process.exit(3)'])
    let stopped = new Promise((resolve) => controller.once('stopped', resolve))

    controller.start()
    let evt = await stopped

    assert.equal(evt.code, 3)
    assert.equal(evt.error, null)
  })

  it('should report arguments cmd.exe would reject', async () => {
    // prepareSpawn() throws for line breaks in a Windows batch file's
    // arguments; that has to come through as a failed start, not a throw.
    let controller = new Controller('C:\\e\\k.bat', ['a\nb'])
    let error = new Promise((resolve) => controller.once('error', resolve))
    let stopped = new Promise((resolve) => controller.once('stopped', resolve))

    assert.doesNotThrow(() => asWindows(() => controller.start()))

    let rejection = await error
    assert.ok(rejection instanceof TypeError)
    assert.match(rejection.message, /line breaks/)

    let evt = await stopped

    assert.equal(evt.error, rejection)
    assert.equal(evt.code, null)
    assert.equal(evt.signal, null)
    assert.equal(controller.process, null, 'should not hold a process')
  })
})

describe('engine process', () => {
  it(
    'should not signal its own process group when killed during a failed spawn',
    {skip: windows && 'POSIX only'},
    async () => {
      // Until its 'error' event, a ChildProcess that failed to spawn has no
      // pid, and kill() on it reaches kill(0, SIGTERM): every process in the
      // caller's group. Runs in a child with a group of its own.
      let script = `
        const {Controller} = require(${JSON.stringify(join(__dirname, '..'))})
        let controller = new Controller('/does/not/exist')

        process.on('SIGTERM', () => console.log('SIGTERM'))
        controller.start()
        controller.kill().then(() => setTimeout(() => console.log('done'), 200))
      `
      let child = spawn(process.execPath, ['-e', script], {
        detached: true,
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      let output = ''

      child.stdout.on('data', (chunk) => (output += chunk))
      await new Promise((resolve) => child.once('close', resolve))

      assert.equal(output, 'done\n')
    },
  )

  it('should kill an engine that answers quit but keeps running', async (t) => {
    let controller = new Controller(process.execPath, [
      '-e',
      `require('readline')
        .createInterface({input: process.stdin})
        .on('line', () => process.stdout.write('= \\n\\n'))
      setInterval(() => {}, 1000)`,
    ])

    t.after(() => controller.kill())
    await controller.sendCommand({name: 'name'})

    let result = await Promise.race([
      controller.stop(200),
      new Promise((resolve) => setTimeout(resolve, 3000, 'pending')),
    ])

    assert.notEqual(result, 'pending')
    assert.equal(controller.process, null)
  })

  it('should work without a stderr pipe', async (t) => {
    let controller = new Controller(
      process.execPath,
      [join(__dirname, 'engines', 'testEngine.cli.js')],
      {stdio: ['pipe', 'pipe', 'ignore']},
    )

    // start() used to throw after spawning, leaving the engine running.
    t.after(() => controller.process != null && controller.process.kill())
    controller.start()

    let response = await controller.sendCommand({name: 'name'})
    assert.equal(response.content, 'Test Engine')

    await controller.stop()
    assert.equal(controller.process, null)
  })

  it('should report a last stderr line without a line break', async () => {
    // Often the one line that says why the engine gave up.
    let controller = new Controller(process.execPath, [
      '-e',
      "process.stderr.write('reading config\\nfatal: no model'); process.exitCode = 1",
    ])
    let lines = []
    let stopped = new Promise((resolve) => controller.once('stopped', resolve))

    controller.on('stderr', ({content}) => lines.push(content))
    controller.start()

    assert.equal((await stopped).code, 1)
    assert.deepEqual(lines, ['reading config', 'fatal: no model'])
  })

  it('should not throw when writing to an engine that has just died', async () => {
    let controller = new Controller(process.execPath, ['-e', 'process.exit(3)'])
    controller.start()

    // The engine is gone, but its exit has not been processed yet. The write
    // then fails asynchronously with EPIPE on stdin, which used to be an
    // unhandled 'error' event.
    let until = Date.now() + 500
    while (Date.now() < until) {}

    await assert.rejects(controller.sendCommand({name: 'name'}), {
      message: 'GTP engine output has stopped',
    })
  })
})

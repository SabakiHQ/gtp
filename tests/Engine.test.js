const {describe, it, beforeEach} = require('node:test')
const assert = require('node:assert/strict')
const {spawnSync} = require('child_process')
const fs = require('fs')
const {dirname, join, resolve} = require('path')
const {PassThrough} = require('stream')
const {Engine, StreamController} = require('..')

let engine, controller

beforeEach(() => {
  let input = new PassThrough()
  let output = new PassThrough()

  engine = new Engine('Test Engine', '0.1')
  engine.start({input, output})
  controller = new StreamController(input, output)
})

describe('commands', () => {
  it('should know its own commands', async () => {
    engine.command('showboard', '')

    let response = await controller.sendCommand({name: 'list_commands'})
    assert.deepEqual(response.content.split('\n'), [
      'protocol_version',
      'name',
      'version',
      'known_command',
      'list_commands',
      'quit',
      'showboard',
    ])

    for (let [name, known] of [
      ['showboard', 'true'],
      ['genmove', 'false'],
    ]) {
      response = await controller.sendCommand({
        name: 'known_command',
        args: [name],
      })
      assert.equal(response.content, known)
    }
  })

  it(
    'should keep answering after an unknown command',
    {timeout: 5000},
    async () => {
      let processed = []

      engine.command('slow', (_, out) => setTimeout(() => out.send('done'), 50))
      engine.on('command-processed', ({command}) =>
        processed.push(command.name),
      )

      let names = ['slow', 'no_such_command', 'name', 'version']
      let responses = await Promise.all(
        names.map((name) => controller.sendCommand({name})),
      )

      assert.deepEqual(
        responses.map((response) => response.content),
        ['done', 'unknown command', 'Test Engine', '0.1'],
      )
      assert.deepEqual(processed, names)
    },
  )

  it(
    'should not take inherited properties for commands',
    {timeout: 5000},
    async () => {
      for (let name of ['toString', 'constructor', 'valueOf', '__proto__']) {
        assert.deepEqual(await controller.sendCommand({name}), {
          id: null,
          content: 'unknown command',
          error: true,
        })

        let response = await controller.sendCommand({
          name: 'known_command',
          args: [name],
        })
        assert.equal(response.content, 'false')
      }

      assert.equal(engine.busy, false)
    },
  )
})

describe('stop', () => {
  it('should emit stopped and flush its output before exiting', () => {
    // On process.stdin/stdout, stop() ends the process.
    let sgf = `(;${'B[aa];W[bb];'.repeat(20000)})`
    let script = `
      const {Engine} = require(${JSON.stringify(join(__dirname, '..'))})
      let engine = new Engine('Test Engine', '0.1')
      let sgf = '(;' + 'B[aa];W[bb];'.repeat(20000) + ')'

      engine.command('printsgf', (_, out) => out.send(sgf))
      engine.on('command-processed', ({command}) => console.error(command.name))
      engine.on('stopped', () => console.error('stopped'))
      engine.start()
    `
    let result = spawnSync(process.execPath, ['-e', script], {
      input: 'printsgf\nquit\n',
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    })

    assert.equal(result.error, undefined)
    assert.equal(result.status, 0)
    assert.equal(result.stdout.length, `= ${sgf}\n\n= \n\n`.length)
    assert.equal(result.stdout, `= ${sgf}\n\n= \n\n`)
    assert.deepEqual(result.stderr.trim().split(/\r?\n/).sort(), [
      'printsgf',
      'quit',
      'stopped',
    ])
  })
})

describe('outside Node', () => {
  // Evaluates the source like a bundle does: require() calls are resolved, but
  // there is no `require` for eval('require') to find, which is how the
  // ponyfills notice.
  function loadBundled(file, cache = {}) {
    if (cache[file] != null) return cache[file].exports

    let module = (cache[file] = {exports: {}})
    let source = fs.readFileSync(file, 'utf8')
    let bundled = (id) =>
      id.startsWith('.')
        ? loadBundled(require.resolve(resolve(dirname(file), id)), cache)
        : require(id)

    new Function(
      'module',
      'exports',
      'bundled',
      source.replace(/\brequire\(/g, 'bundled('),
    )(module, module.exports, bundled)

    return module.exports
  }

  it('should start and stop without the readline module', async () => {
    let {Engine} = loadBundled(require.resolve('../src/main'))
    let engine = new Engine('Browser Engine', '0.1')
    let input = new PassThrough()
    let output = new PassThrough()
    let events = []

    engine.on('started', () => events.push('started'))
    engine.on('stopped', () => events.push('stopped'))
    engine.start({input, output})

    let controller = new StreamController(input, output)
    let response = await controller.sendCommand({name: 'name'})
    assert.equal(response.content, 'Browser Engine')

    engine.stop()
    assert.deepEqual(events, ['started', 'stopped'])

    // No longer listening.
    input.write('name\n')
    await new Promise(setImmediate)
    assert.deepEqual(engine.commands, [])
  })
})

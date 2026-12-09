const {describe, it, beforeEach} = require('node:test')
const assert = require('node:assert/strict')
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

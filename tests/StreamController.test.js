const {describe, it, beforeEach} = require('node:test')
const assert = require('node:assert/strict')
const {PassThrough} = require('stream')
const {Response, StreamController} = require('..')

let input, output, controller

beforeEach(() => {
  input = new PassThrough().resume()
  output = new PassThrough()
  controller = new StreamController(input, output)
})

describe('responses', () => {
  it('should report the response so far with every line', async () => {
    let lines = ['=12 first\t ', '  ', '\tsecond  line ', ' ', 'third', '']
    let events = []
    let response = controller.sendCommand({id: 12, name: 'showboard'}, (evt) =>
      events.push(evt),
    )

    output.write(lines.join('\n') + '\n')

    assert.deepEqual(await response, {
      id: 12,
      content: 'first  \n  \n second  line \n \nthird',
      error: false,
    })
    assert.deepEqual(
      events.map((evt) => evt.line),
      lines,
    )
    assert.deepEqual(
      events.map((evt) => evt.response),
      lines.map((_, i) =>
        Response.fromString(lines.slice(0, i + 1).join('\n')),
      ),
    )
  })
})

describe('a broken connection', () => {
  it('should drop a command that could not be written', async () => {
    let connected = false
    let controller = new StreamController(
      {
        write() {
          if (!connected) throw new Error('not open yet')
          setImmediate(() => output.write('= ok\n\n'))
        },
      },
      output,
    )

    await assert.rejects(controller.sendCommand({name: 'name'}), {
      message: 'GTP engine connection error',
    })
    assert.deepEqual(controller.commands, [])
    assert.equal(controller.busy, false)

    connected = true

    let response = await controller.sendCommand({name: 'name'})
    assert.equal(response.content, 'ok')
  })

  it(
    'should reject commands once the output has closed',
    {timeout: 5000},
    async () => {
      let pending = controller.sendCommand({name: 'name'})

      output.destroy()

      await assert.rejects(pending, {message: 'GTP engine output has stopped'})
      assert.deepEqual(controller.commands, [])
      assert.equal(controller.busy, false)

      await assert.rejects(controller.sendCommand({name: 'name'}), {
        message: 'GTP engine output has stopped',
      })
      assert.deepEqual(controller.commands, [])
    },
  )
})

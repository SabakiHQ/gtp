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

  it('should not parse the whole response again for every line', async (t) => {
    // That made a long analysis stream slower with every line.
    let fromString = t.mock.method(Response, 'fromString')
    let response = controller.sendCommand({name: 'analyze'})

    output.write('= info move D4\n' + 'info move Q16\n'.repeat(1000) + '\n')

    assert.equal((await response).content.split('\n').length, 1001)
    assert.equal(fromString.mock.callCount(), 1)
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

describe('a throwing subscriber', () => {
  // emit() instead of write(), so the exception comes back to the test.
  let failOnce = (shouldThrow) => {
    let failed = false

    return (evt) => {
      if (failed || !shouldThrow(evt)) return

      failed = true
      throw new Error('subscriber failed')
    }
  }

  it('should get each line once', async () => {
    let lines = []
    let fail = failOnce(({line}) => line.startsWith('info'))
    let response = controller.sendCommand({name: 'analyze'}, (evt) => {
      lines.push(evt.line)
      fail(evt)
    })

    assert.throws(() => output.emit('data', '=\ninfo move D4\n'), {
      message: 'subscriber failed',
    })
    output.emit('data', 'info move Q16\n\n')

    assert.deepEqual(lines, ['=', 'info move D4', 'info move Q16', ''])
    assert.equal((await response).content, 'info move D4\ninfo move Q16')
  })

  it('should not hold up the command', {timeout: 5000}, async () => {
    let response = controller.sendCommand(
      {name: 'name'},
      failOnce(({end}) => end),
    )

    assert.throws(() => output.emit('data', '= ok\n\n'), {
      message: 'subscriber failed',
    })

    assert.equal((await response).content, 'ok')
    assert.equal(controller.busy, false)
  })

  it('should not lose the rest of the chunk', {timeout: 5000}, async () => {
    let response = controller.sendCommand(
      {name: 'name'},
      failOnce(({line}) => line === '= ok'),
    )

    assert.throws(() => output.emit('data', '= ok\n\n'), {
      message: 'subscriber failed',
    })

    assert.equal((await response).content, 'ok')
    assert.equal(controller.busy, false)
  })
})

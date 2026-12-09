const {describe, it} = require('node:test')
const assert = require('node:assert/strict')
const {PassThrough} = require('stream')
const {lineSubscribe} = require('../src/helper')

// Lets the stream deliver what was written to it.
const tick = () => new Promise((resolve) => setImmediate(resolve))

describe('lineSubscribe', () => {
  it('should split lines across chunks', async () => {
    let stream = new PassThrough()
    let lines = []

    lineSubscribe(stream, (line) => lines.push(line))

    stream.write('= ok\r\n\r\n= mul')
    stream.write('ti\nline\n')
    stream.write('\n')
    await tick()

    assert.deepEqual(lines, ['= ok', '', '= multi', 'line', ''])
  })

  it('should keep characters split across chunks intact', async () => {
    let stream = new PassThrough()
    let lines = []
    let bytes = Buffer.from('= 囲碁 ünï\n')

    lineSubscribe(stream, (line) => lines.push(line))

    // Every byte on its own cuts each multi-byte character apart.
    for (let byte of bytes) stream.write(Buffer.from([byte]))
    await tick()

    assert.deepEqual(lines, ['= 囲碁 ünï'])
  })

  it('should drop a leading byte order mark', async () => {
    let stream = new PassThrough()
    let lines = []

    lineSubscribe(stream, (line) => lines.push(line))

    stream.write(Buffer.from('\uFEFF= ok\n'))
    await tick()

    assert.deepEqual(lines, ['= ok'])
  })

  it('should accept strings', async () => {
    let stream = new PassThrough({encoding: 'utf8'})
    let lines = []

    lineSubscribe(stream, (line) => lines.push(line))

    stream.write('= 囲碁\n')
    await tick()

    assert.deepEqual(lines, ['= 囲碁'])
  })

  it('should deliver an unterminated last line when the stream ends', async () => {
    let stream = new PassThrough()
    let lines = []

    lineSubscribe(stream, (line) => lines.push(line))

    stream.end('reading config\nfatal: cannot open model file')
    await tick()

    assert.deepEqual(lines, ['reading config', 'fatal: cannot open model file'])
  })

  it('should stop delivering lines once unsubscribed', async () => {
    let stream = new PassThrough()
    let lines = []
    let unsubscribe = lineSubscribe(stream, (line) => lines.push(line))

    stream.write('first\nsec')
    await tick()
    unsubscribe()

    stream.end('ond\nthird')
    await tick()

    assert.deepEqual(lines, ['first'])
  })

  it('should deliver the rest when asked to flush on unsubscribe', async () => {
    let stream = new PassThrough()
    let lines = []
    let unsubscribe = lineSubscribe(stream, (line) => lines.push(line))

    stream.write('first\nsec')
    await tick()
    unsubscribe({flush: true})

    stream.end('ond\nthird')
    await tick()

    assert.deepEqual(lines, ['first', 'sec'])
  })
})

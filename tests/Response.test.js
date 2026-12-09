const {test} = require('node:test')
const assert = require('node:assert/strict')
const {Response} = require('..')

test('should parse a simple response', () => {
  assert.deepEqual(Response.fromString('='), {
    id: null,
    content: '',
    error: false,
  })
})

test('should parse a response with an id', () => {
  assert.deepEqual(Response.fromString('=43 ok'), {
    id: 43,
    content: 'ok',
    error: false,
  })
})

test('should parse multiline response', () => {
  assert.deepEqual(Response.fromString('= ok\nwhatever'), {
    id: null,
    content: 'ok\nwhatever',
    error: false,
  })
})

test('should parse an error', () => {
  assert.deepEqual(Response.fromString('?4 connection lost'), {
    id: 4,
    content: 'connection lost',
    error: true,
  })
})

test('should generate response with id', () => {
  assert.equal(
    Response.toString({id: 54, content: '+--+\n|xo|\n|ox|\n+--+'}),
    '=54 +--+\n|xo|\n|ox|\n+--+',
  )
})

test('should generate error response', () => {
  assert.equal(
    Response.toString({content: 'invalid sgf', error: true}),
    '? invalid sgf',
  )
})

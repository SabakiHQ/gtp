const {test} = require('node:test')
const assert = require('node:assert/strict')
const {Command} = require('..')

test('should parse a simple command', () => {
  assert.deepEqual(Command.fromString('quit'), {
    id: null,
    name: 'quit',
    args: [],
  })
})

test('should parse a command with an id', () => {
  assert.deepEqual(Command.fromString('43 list_commands'), {
    id: 43,
    name: 'list_commands',
    args: [],
  })
})

test('should not parse float as id', () => {
  assert.deepEqual(Command.fromString('43.3 list_commands'), {
    id: null,
    name: '43.3',
    args: ['list_commands'],
  })
})

test('should parse a command with some arguments', () => {
  assert.deepEqual(Command.fromString('play B    d4 "a comment"'), {
    id: null,
    name: 'play',
    args: ['B', 'd4', '"a', 'comment"'],
  })
})

test('should parse a lone id as an empty command', () => {
  let command = Command.fromString('5')

  assert.deepEqual(command, {id: 5, name: '', args: []})
  assert.equal(Command.toString(command), '5')
})

test('should generate command with id and arguments', () => {
  assert.equal(
    Command.toString({id: 54, name: 'genmove', args: ['B', 'white']}),
    '54 genmove B white',
  )
})

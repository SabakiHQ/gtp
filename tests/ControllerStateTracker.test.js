const {describe, it, test, beforeEach, afterEach} = require('node:test')
const assert = require('node:assert/strict')
const {PassThrough} = require('stream')
const createTestEngine = require('./engines/testEngine')
const {ControllerStateTracker} = require('..')

let engine, stateTracker, sent

beforeEach(() => {
  let input = new PassThrough().on('data', (chunk) => (sent += chunk))
  let output = new PassThrough()

  sent = ''
  engine = createTestEngine()
  engine.start({input, output})
  stateTracker = ControllerStateTracker.fromStreamController(input, output)
})

afterEach(() => {
  stateTracker.controller.close()
})

test('knowsCommand', async () => {
  assert.equal(await stateTracker.knowsCommand('sdlfkj'), false)
  assert.equal(await stateTracker.knowsCommand('list_commands'), true)
  assert.equal(await stateTracker.knowsCommand('version'), true)
})

test('knowsCommand without list_commands', async () => {
  engine.command('list_commands', (_, out) => out.err('unknown command'))

  assert.equal(await stateTracker.knowsCommand('undo'), false)

  // sync() asks for undo before taking moves back.
  let history = [
    {name: 'play', args: ['B', 'D4']},
    {name: 'play', args: ['W', 'E4']},
  ]

  await stateTracker.sync({history})
  await stateTracker.sync({history: history.slice(0, 1)})

  assert.deepEqual(stateTracker.state.history, history.slice(0, 1))
})

test('handle parallel syncing sequentially', async () => {
  await Promise.all([
    stateTracker.sync({komi: 8}),
    stateTracker.sync({boardsize: [18, 18], history: []}),
  ])

  assert.deepEqual(stateTracker.state, {
    komi: 8,
    boardsize: [18, 18],
    timeSettings: null,
    history: [],
  })
})

test('failing sync', async () => {
  await assert.rejects(
    stateTracker.sync({
      komi: 8,
      history: [{name: 'play'}],
    }),
  )
})

test('sync komi state', async () => {
  assert.equal(stateTracker.state.komi, null)

  await stateTracker.sync({komi: 8})
  assert.equal(stateTracker.state.komi, 8)

  await stateTracker.controller.sendCommand({name: 'komi', args: ['8.5']})
  assert.equal(stateTracker.state.komi, 8.5)
})

test('sync boardsize state', async () => {
  await stateTracker.controller.sendCommand({name: 'play', args: ['B', 'D4']})

  assert.equal(stateTracker.state.boardsize, null)
  assert.notEqual(stateTracker.state.history, null)

  await stateTracker.sync({boardsize: [13, 13]})

  assert.deepEqual(stateTracker.state.boardsize, [13, 13])
  assert.equal(stateTracker.state.history, null)

  await stateTracker.controller.sendCommand({name: 'boardsize', args: ['21']})

  assert.deepEqual(stateTracker.state.boardsize, [21, 21])
  assert.equal(stateTracker.state.history, null)
})

test('sync rectangular boardsize state', async () => {
  await stateTracker.controller.sendCommand({name: 'play', args: ['B', 'D4']})

  assert.equal(stateTracker.state.boardsize, null)
  assert.notEqual(stateTracker.state.history, null)

  await stateTracker.sync({boardsize: [13, 15]})

  assert.deepEqual(stateTracker.state.boardsize, [13, 15])
  assert.equal(stateTracker.state.history, null)

  await stateTracker.controller.sendCommand({
    name: 'rectangular_boardsize',
    args: ['21', '10'],
  })

  assert.deepEqual(stateTracker.state.boardsize, [21, 10])
  assert.equal(stateTracker.state.history, null)
})

test('sync time settings', async () => {
  assert.equal(stateTracker.state.timeSettings, null)

  let timeSettings = {mainTime: 30, byoyomiTime: 10, byoyomiStones: 20}
  await stateTracker.sync({timeSettings})

  assert.deepEqual(stateTracker.state.timeSettings, timeSettings)

  await stateTracker.controller.sendCommand({
    name: 'time_settings',
    args: ['15', '1', '10'],
  })

  assert.deepEqual(stateTracker.state.timeSettings, {
    mainTime: 15,
    byoyomiTime: 1,
    byoyomiStones: 10,
  })
})

describe('sync history state', () => {
  it('sync playing commands', async () => {
    let commands = [
      {name: 'set_free_handicap', args: ['F4', 'G4', 'H4']},
      {name: 'play', args: ['B', 'D4']},
      {name: 'play', args: ['W', 'E4']},
    ]

    await Promise.all(
      commands.map((command) => stateTracker.controller.sendCommand(command)),
    )
    assert.deepEqual(stateTracker.state.history, commands)

    await stateTracker.controller.sendCommand({name: 'clear_board'})
    assert.deepEqual(stateTracker.state.history, [])

    await stateTracker.sync({history: commands})
    assert.deepEqual(stateTracker.state.history, commands)
  })

  it('sync genmove commands', async () => {
    let history = []

    let response = await stateTracker.controller.sendCommand({
      name: 'fixed_handicap',
      args: ['3'],
    })
    history.push({name: 'set_free_handicap', args: response.content.split(' ')})

    response = await stateTracker.controller.sendCommand({
      name: 'genmove',
      args: ['B'],
    })
    history.push({name: 'play', args: ['B', response.content]})

    response = await stateTracker.controller.sendCommand({
      name: 'genmove',
      args: ['W'],
    })
    history.push({name: 'play', args: ['W', response.content]})

    response = await stateTracker.controller.sendCommand({
      name: 'genmove_analyze',
      args: ['B', 100],
    })
    history.push({
      name: 'play',
      args: ['B', response.content.split('\n').slice(-1)[0].split(' ')[1]],
    })

    assert.deepEqual(stateTracker.state.history, history)
  })

  it('ignores a genmove_analyze that produced no move', async () => {
    let history = [
      {name: 'play', args: ['B', 'Q16']},
      {name: 'play', args: ['W', 'D16']},
    ]

    await stateTracker.sync({history})

    let response = await stateTracker.controller.sendCommand({
      name: 'genmove_analyze',
      args: ['B'],
    })
    await new Promise(setImmediate)

    assert.equal(response.error, true)
    assert.deepEqual(stateTracker.state.history, history)

    // The engine is still where it was, so there is nothing to send.
    sent = ''
    await stateTracker.sync({history})
    assert.equal(sent, '')
  })

  it('push history', async () => {
    let commands = [
      {name: 'set_free_handicap', args: ['F4', 'G4', 'H4']},
      {name: 'play', args: ['B', 'D4']},
      {name: 'play', args: ['W', 'E4']},
    ]

    await stateTracker.sync({history: commands})
    assert.deepEqual(stateTracker.state.history, commands)

    let newCommands = [
      ...commands,
      {name: 'play', args: ['B', 'A4']},
      {name: 'play', args: ['W', 'B4']},
    ]

    await stateTracker.sync({history: newCommands})
    assert.deepEqual(stateTracker.state.history, newCommands)
  })

  it('history changing sync without undo', async () => {
    let commands = [
      {name: 'set_free_handicap', args: ['F4', 'G4', 'H4']},
      {name: 'play', args: ['B', 'D4']},
      {name: 'play', args: ['W', 'E4']},
    ]

    await stateTracker.sync({history: commands})
    assert.deepEqual(stateTracker.state.history, commands)

    let newCommands = [
      ...commands.slice(0, -1),
      {name: 'play', args: ['W', 'B4']},
      {name: 'play', args: ['B', 'A4']},
    ]

    await stateTracker.sync({history: newCommands})
    assert.deepEqual(stateTracker.state.history, newCommands)
  })

  it('history changing sync with failing undo', async () => {
    await stateTracker.controller.sendCommand({
      name: 'enableundo',
      args: ['error'],
    })

    let commands = [
      {name: 'set_free_handicap', args: ['F4', 'G4', 'H4']},
      {name: 'play', args: ['B', 'D4']},
      {name: 'play', args: ['W', 'E4']},
    ]

    await stateTracker.sync({history: commands})
    assert.deepEqual(stateTracker.state.history, commands)

    let newCommands = [
      ...commands.slice(0, -1),
      {name: 'play', args: ['W', 'B4']},
      {name: 'play', args: ['B', 'A4']},
    ]

    await stateTracker.sync({history: newCommands})
    assert.deepEqual(stateTracker.state.history, newCommands)
  })

  it('history changing sync with undo', async () => {
    await stateTracker.controller.sendCommand({name: 'enableundo'})

    let commands = [
      {name: 'set_free_handicap', args: ['F4', 'G4', 'H4']},
      {name: 'play', args: ['B', 'D4']},
      {name: 'play', args: ['W', 'E4']},
    ]

    await stateTracker.sync({history: commands})
    assert.deepEqual(stateTracker.state.history, commands)

    let newCommands = [
      ...commands.slice(0, -1),
      {name: 'play', args: ['W', 'B4']},
      {name: 'play', args: ['B', 'A4']},
    ]

    await stateTracker.sync({history: newCommands})
    assert.deepEqual(stateTracker.state.history, newCommands)
    assert.ok(sent.includes('undo\n'))
  })

  it('history sync after unknown history state', async () => {
    let commands = [
      {name: 'set_free_handicap', args: ['F4', 'G4', 'H4']},
      {name: 'play', args: ['B', 'D4']},
      {name: 'play', args: ['W', 'E4']},
    ]

    await stateTracker.sync({history: commands})
    assert.deepEqual(stateTracker.state.history, commands)

    await stateTracker.controller.sendCommand({name: 'loadsgf'})
    assert.equal(stateTracker.state.history, null)

    await stateTracker.sync({history: commands})
    assert.deepEqual(stateTracker.state.history, commands)
  })
})

test('queueCommand will send command after syncs are done', async () => {
  await stateTracker.controller.sendCommand({name: 'enableundo'})

  let commands = [
    {name: 'set_free_handicap', args: ['F4', 'G4', 'H4']},
    {name: 'play', args: ['B', 'D4']},
    {name: 'play', args: ['W', 'E4']},
  ]

  let sentCommands = []

  stateTracker.controller.on('command-sent', ({command}) => {
    sentCommands.push(command)
  })

  let responses = await Promise.all([
    stateTracker.sync({history: commands}),
    stateTracker.queueCommand({name: 'genmove', args: ['B']}),
    stateTracker.sync({history: commands}),
  ])

  assert.ok(responses[1] != null)
  assert.deepEqual(sentCommands, [
    {name: 'clear_board', args: []},
    {name: 'set_free_handicap', args: ['F4', 'G4', 'H4']},
    {name: 'play', args: ['B', 'D4']},
    {name: 'play', args: ['W', 'E4']},
    {name: 'genmove', args: ['B']},
    {name: 'list_commands', args: []},
    {name: 'undo', args: []},
  ])
})

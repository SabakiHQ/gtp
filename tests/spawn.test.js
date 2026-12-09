const {describe, it} = require('node:test')
const assert = require('node:assert/strict')
const {prepareSpawn} = require('..')

const comspec = process.env.comspec || 'cmd.exe'

describe('prepareSpawn', () => {
  it('leaves non-Windows platforms untouched', () => {
    for (let platform of ['darwin', 'linux']) {
      let command = '/usr/bin/katago'
      let args = ['gtp', '-config', 'my config.cfg']
      let options = {cwd: '/home/user'}
      let result = prepareSpawn(command, args, options, platform)

      // Byte-for-byte identical, and the very same references (no cloning).
      assert.equal(result.command, command, `${platform}: command unchanged`)
      assert.equal(result.args, args, `${platform}: args unchanged (same ref)`)
      assert.equal(
        result.options,
        options,
        `${platform}: options unchanged (same ref)`,
      )

      // Even a .bat path is left alone off Windows.
      let batResult = prepareSpawn('/x/y.bat', ['a b'], options, platform)
      assert.equal(batResult.command, '/x/y.bat', `${platform}: .bat unchanged`)
      assert.deepEqual(
        batResult.args,
        ['a b'],
        `${platform}: .bat args unchanged`,
      )
      assert.ok(
        !batResult.options.windowsVerbatimArguments,
        `${platform}: no windowsVerbatimArguments`,
      )
    }
  })

  it('leaves Windows .exe and extensionless commands untouched', () => {
    let options = {cwd: 'C:\\e'}

    let args = ['--gtp']

    let exe = prepareSpawn('C:\\engines\\katago.exe', args, options, 'win32')
    assert.equal(exe.command, 'C:\\engines\\katago.exe')
    assert.equal(exe.args, args) // same ref preserved
    assert.equal(exe.options, options)
    assert.ok(!exe.options.windowsVerbatimArguments)

    let plain = prepareSpawn('katago', ['--gtp'], {}, 'win32')
    assert.equal(plain.command, 'katago')
    assert.deepEqual(plain.args, ['--gtp'])
  })

  it('wraps Windows .bat through cmd.exe', () => {
    let options = {cwd: 'C:\\e'}
    let result = prepareSpawn(
      'C:\\engines\\katago.bat',
      ['--gtp'],
      options,
      'win32',
    )

    assert.equal(result.command, comspec, 'runs via cmd.exe/comspec')
    assert.deepEqual(result.args, [
      '/d',
      '/e:on',
      '/v:off',
      '/s',
      '/c',
      '""C:\\engines\\katago.bat" "--gtp""',
    ])
    assert.equal(result.options.windowsVerbatimArguments, true)
    assert.equal(result.options.cwd, 'C:\\e', 'preserves cwd')
  })

  it('wraps Windows .cmd through cmd.exe', () => {
    let result = prepareSpawn(
      'C:\\engines\\gnugo.cmd',
      [],
      {cwd: 'C:\\e'},
      'win32',
    )

    assert.equal(result.command, comspec)
    assert.deepEqual(result.args, [
      '/d',
      '/e:on',
      '/v:off',
      '/s',
      '/c',
      '""C:\\engines\\gnugo.cmd""',
    ])
    assert.equal(result.options.windowsVerbatimArguments, true)
    assert.equal(result.options.cwd, 'C:\\e')
  })

  it('matches the extension case-insensitively', () => {
    let result = prepareSpawn('C:\\engines\\Katago.BAT', [], {}, 'win32')

    assert.equal(result.command, comspec)
    assert.equal(result.args[5], '""C:\\engines\\Katago.BAT""')
    assert.equal(result.options.windowsVerbatimArguments, true)
  })

  it('still detects batch files with trailing dots or spaces', () => {
    // Spawned directly, Windows would strip them and run k.bat with unescaped
    // arguments. Through cmd.exe they fail to start instead (checked on
    // Windows 11), which is the safe outcome.
    for (let command of ['C:\\e\\k.bat.', 'C:\\e\\k.bat ', 'C:\\e\\k.cmd. .']) {
      let result = prepareSpawn(command, ['a'], {}, 'win32')

      assert.equal(result.command, comspec, JSON.stringify(command))
      assert.equal(result.args[5], `""${command}" "a""`)
    }
  })

  it('quotes arguments and command paths containing spaces', () => {
    let result = prepareSpawn(
      'C:\\Program Files\\katago\\katago.bat',
      ['--config', 'my config.cfg'],
      {cwd: 'C:\\e'},
      'win32',
    )

    assert.equal(result.command, comspec)
    assert.equal(
      result.args[5],
      '""C:\\Program Files\\katago\\katago.bat" "--config" "my config.cfg""',
    )
  })

  it('doubles embedded double quotes in arguments', () => {
    let result = prepareSpawn('C:\\e\\k.bat', ['say "hi"'], {}, 'win32')

    assert.equal(result.args[5], '""C:\\e\\k.bat" "say ""hi""""')
  })

  it('keeps a quote breakout inside the quotes', () => {
    // GHSA-ghv9-86vm-4v8m: with ^ escapes this ran calc once the batch file
    // forwarded its arguments with %*.
    let result = prepareSpawn('C:\\e\\k.bat', ['" & calc & "'], {}, 'win32')

    assert.equal(result.args[5], '""C:\\e\\k.bat" """ & calc & """"')
  })

  it('uses the same quoting for node_modules/.bin cmd-shims', () => {
    let result = prepareSpawn(
      'C:\\proj\\node_modules\\.bin\\gtp2ogs.cmd',
      ['--foo bar'],
      {},
      'win32',
    )

    assert.equal(
      result.args[5],
      '""C:\\proj\\node_modules\\.bin\\gtp2ogs.cmd" "--foo bar""',
    )
  })

  it('neutralizes %VAR% expansion', () => {
    let result = prepareSpawn(
      'C:\\R&D 100%\\k.bat',
      ['%PATH%', '100%'],
      {},
      'win32',
    )

    assert.equal(
      result.args[5],
      '""C:\\R&D 100%%cd:~,%\\k.bat" "%%cd:~,%PATH%%cd:~,%" "100%%cd:~,%""',
    )
  })

  it('disables delayed expansion so !VAR! stays literal', () => {
    let result = prepareSpawn('C:\\e\\k.bat', ['!PATH!'], {}, 'win32')

    assert.deepEqual(result.args.slice(0, 5), [
      '/d',
      '/e:on',
      '/v:off',
      '/s',
      '/c',
    ])
    assert.equal(result.args[5], '""C:\\e\\k.bat" "!PATH!""')
  })

  it('handles backslashes like the Microsoft C runtime', () => {
    let result = prepareSpawn(
      'C:\\e\\k.bat',
      ['C:\\dir\\', 'a\\"b', 'a\\b'],
      {},
      'win32',
    )

    assert.equal(
      result.args[5],
      '""C:\\e\\k.bat" "C:\\dir\\\\" "a\\\\""b" "a\\b""',
    )
  })

  it('stringifies non-string arguments', () => {
    let result = prepareSpawn('C:\\e\\k.bat', [42], {}, 'win32')

    assert.equal(result.args[5], '""C:\\e\\k.bat" "42""')
  })

  it('rejects line breaks, which cmd.exe cannot escape', () => {
    for (let [command, args] of [
      ['C:\\e\\k.bat', ['a\nb']],
      ['C:\\e\\k.bat', ['a\rb']],
      ['C:\\e\\k\n.bat', []],
    ]) {
      assert.throws(
        () => prepareSpawn(command, args, {}, 'win32'),
        TypeError,
        JSON.stringify([command, args]),
      )
    }

    // Only batch files go through cmd.exe.
    assert.deepEqual(prepareSpawn('C:\\e\\k.exe', ['a\nb'], {}, 'win32').args, [
      'a\nb',
    ])
    assert.deepEqual(prepareSpawn('/e/k.bat', ['a\nb'], {}, 'linux').args, [
      'a\nb',
    ])
  })

  it('normalizes posix separators in the command path', () => {
    let result = prepareSpawn('C:/engines/k.bat', ['a'], {}, 'win32')

    assert.equal(result.args[5], '""C:\\engines\\k.bat" "a""')
  })

  it('does not mutate the caller-supplied args or options', () => {
    let args = ['--gtp', 'a b']
    let options = {cwd: 'C:\\e'}

    prepareSpawn('C:\\e\\k.bat', args, options, 'win32')

    assert.deepEqual(args, ['--gtp', 'a b'], 'args array untouched')
    assert.deepEqual(options, {cwd: 'C:\\e'}, 'options object untouched')
    assert.ok(
      !('windowsVerbatimArguments' in options),
      'no windowsVerbatimArguments leaked onto the original options',
    )
  })

  it('does not double-wrap when the caller opted into a shell', () => {
    let options = {cwd: 'C:\\e', shell: true}
    let result = prepareSpawn('C:\\e\\k.bat', ['--gtp'], options, 'win32')

    assert.equal(result.command, 'C:\\e\\k.bat', 'left to Node shell handling')
    assert.deepEqual(result.args, ['--gtp'])
    assert.equal(result.options, options)
  })
})

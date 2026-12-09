const path = require('path')

// Node refuses to spawn .bat/.cmd files without a shell (CVE-2024-27980), so
// prepareSpawn() runs them through cmd.exe and leaves everything else as is.
//
// The escaping is ported from cross-spawn 7.1.0
// (https://github.com/moxystudio/node-cross-spawn, MIT, Copyright (c) 2018 Made
// With MOXY Lda). A batch file that forwards its arguments with %* makes
// cmd.exe parse them a second time, so arguments are kept literal with double
// quotes rather than ^ escapes, as Rust does since BatBadBut (CVE-2024-24576).

const isBatchRegExp = /\.(?:bat|cmd)$/i
// Spawned directly, `foo.bat.` would run foo.bat with unescaped arguments, since
// Windows strips trailing dots and spaces.
const trailingDotsAndSpacesRegExp = /[. ]+$/
const lineBreakRegExp = /[\r\n]/

function assertNoLineBreaks(arg) {
  // cmd.exe treats line breaks as command separators and can't escape them.
  if (lineBreakRegExp.test(arg)) {
    throw new TypeError(
      'The command and its arguments cannot contain line breaks when executed through cmd.exe',
    )
  }
}

// %VAR% expands even inside quotes or after ^, so interrupt it with an empty
// substring of %cd% (needs /e:on).
function escapePercent(arg) {
  return arg.replace(/%/g, '%%cd:~,%')
}

// Quotes an argument for the Microsoft C runtime, where backslashes are only
// special before a double quote. Embedded quotes are doubled, which keeps
// cmd.exe's own quoting balanced.
function quoteArgument(arg) {
  let quoted = '"'
  let backslashes = 0

  for (let char of arg) {
    if (char === '\\') {
      backslashes++
      continue
    }

    if (char === '"') {
      quoted += '\\'.repeat(backslashes * 2) + '""'
    } else {
      quoted += '\\'.repeat(backslashes) + char
    }

    backslashes = 0
  }

  return quoted + '\\'.repeat(backslashes * 2) + '"'
}

function escapeCommand(command) {
  assertNoLineBreaks(command)

  // File names can't contain double quotes.
  return `"${escapePercent(command)}"`
}

function escapeArgument(arg) {
  arg = `${arg}`
  assertNoLineBreaks(arg)

  return escapePercent(quoteArgument(arg))
}

function isBatchFile(command) {
  return isBatchRegExp.test(command.replace(trailingDotsAndSpacesRegExp, ''))
}

// Returns the {command, args, options} to hand to child_process.spawn. Throws a
// TypeError if a batch file's command or arguments contain a line break.
function prepareSpawn(
  command,
  args = [],
  options = {},
  platform = process.platform,
) {
  // With shell: true, Node runs the batch file itself.
  if (platform !== 'win32' || options.shell || !isBatchFile(command)) {
    return {command, args, options}
  }

  // cmd.exe can't find foo/bar.bat. The win32 variant keeps this correct when
  // running off Windows, e.g. in tests.
  let shellCommand = [escapeCommand(path.win32.normalize(command))]
    .concat(args.map(escapeArgument))
    .join(' ')

  return {
    command: process.env.comspec || 'cmd.exe',
    // /e:on for the %cd:~,% trick, /v:off so !VAR! isn't expanded.
    args: ['/d', '/e:on', '/v:off', '/s', '/c', `"${shellCommand}"`],
    options: {...options, windowsVerbatimArguments: true},
  }
}

module.exports = {prepareSpawn, escapeCommand, escapeArgument}

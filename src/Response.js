exports.fromString = function (input) {
  input = input.replace(/\t/g, ' ').trim()
  if (input.length === 0 || !'=?'.includes(input[0]))
    return {id: null, content: '', error: false}

  let error = input[0] !== '='
  let match = input.match(/^.(\d+)(?=\s|$)/)
  let id = match != null ? +match[1] : null

  input = input.slice(match != null ? match[0].length : 1)
  return {id, content: input.trim(), error}
}

exports.toString = function ({id = null, content, error = false}) {
  return `${error ? '?' : '='}${id != null ? id : ''} ${
    content ? content : ''
  }`.trim()
}

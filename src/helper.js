exports.normalizeVertex = (vertex) => vertex.trim().toUpperCase()

exports.lineSubscribe = function (readable, subscriber) {
  let buffer = ''
  // Keeps characters intact that are split across chunks.
  let decoder = new TextDecoder()
  let listener = (data) => {
    let text = ArrayBuffer.isView(data)
      ? decoder.decode(data, {stream: true})
      : `${data}`

    buffer += text.replace(/\r/g, '')

    let newlineIndex = buffer.lastIndexOf('\n')

    if (newlineIndex >= 0) {
      let lines = buffer.slice(0, newlineIndex).split('\n')
      let errors = []

      buffer = buffer.slice(newlineIndex + 1)

      // A subscriber that throws still leaves the other lines to deliver.
      for (let line of lines) {
        try {
          subscriber(line)
        } catch (err) {
          errors.push(err)
        }
      }

      if (errors.length > 0) throw errors[0]
    }
  }

  // Delivers a last line that has no line break.
  let flush = () => {
    let rest = buffer + decoder.decode()

    buffer = ''
    if (rest !== '') subscriber(rest)
  }

  readable.on('data', listener)
  readable.on('end', flush)

  return ({flush: flushRest = false} = {}) => {
    readable.removeListener('data', listener)
    readable.removeListener('end', flush)

    if (flushRest) flush()
  }
}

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

      for (let line of lines) {
        subscriber(line)
      }

      buffer = buffer.slice(newlineIndex + 1)
    }
  }

  readable.on('data', listener)
  return () => readable.removeListener('data', listener)
}

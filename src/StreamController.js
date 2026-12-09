const EventEmitter = require('events')
const {Command, Response} = require('./main')
const {lineSubscribe} = require('./helper')

class StreamController extends EventEmitter {
  constructor(input, output) {
    super()

    this._counter = 0
    this._responseLineEmitter = new EventEmitter()
    this._unlimitedEmitter = new EventEmitter()
    this._unlimitedEmitter.setMaxListeners(Infinity)

    this._outputClosed = false

    this.commands = []
    this.input = input
    this.output = output

    this.output.on('close', (evt) => {
      this._outputClosed = true
      this._unlimitedEmitter.emit('output-close', evt)
    })

    this._unsubscribe = lineSubscribe(output, (line) => {
      if (this.commands.length > 0) {
        let end = line === ''
        let {_internalId} = this.commands[0]

        this._responseLineEmitter.emit(`response-${_internalId}`, {line, end})
      }
    })
  }

  get busy() {
    return this.commands.length > 0
  }

  async sendCommand(command, subscriber = () => {}) {
    if (command.args == null) command = {...command, args: []}

    let promise = new Promise((resolve, reject) => {
      let commandString = Command.toString(command)
      if (commandString.trim() === '') {
        let response = Response.fromString('')

        subscriber({line: '\n', end: true, command, response})
        resolve(response)

        return
      }

      if (this._outputClosed) {
        reject(new Error('GTP engine output has stopped'))
        return
      }

      let _internalId = ++this._counter
      let eventName = `response-${_internalId}`
      let status = null
      // The content so far, and the whitespace after it, which only becomes
      // content once more text follows.
      let content = ''
      let tail = ''

      let append = (text) => {
        let trimmed = text.trimEnd()

        if (trimmed === '') {
          tail += text
        } else {
          content =
            content === '' ? trimmed.trimStart() : content + tail + trimmed
          tail = text.slice(trimmed.length)
        }
      }

      let handleClose = () => {
        cleanUp()
        reject(new Error('GTP engine output has stopped'))
      }

      let cleanUp = () => {
        let index = this.commands.findIndex(
          (x) => x._internalId === _internalId,
        )

        if (index >= 0) this.commands.splice(index, 1)

        this._responseLineEmitter.removeAllListeners(eventName)
        this._unlimitedEmitter.removeListener('output-close', handleClose)
      }

      this._unlimitedEmitter.once('output-close', handleClose)

      this._responseLineEmitter.on(eventName, ({line, end}) => {
        let text = line.replace(/\t/g, ' ')

        if (status == null) {
          if (line.length === 0 || !'=?'.includes(line[0])) {
            // Ignore invalid line
            return
          }

          // Parsed once: the following lines can only add content.
          status = Response.fromString(text)
          append(status.content + text.slice(text.trimEnd().length))
        } else {
          append('\n' + text)
        }

        let response = {id: status.id, content, error: status.error}

        if (end) cleanUp()

        try {
          subscriber({line, end, command, response})
        } finally {
          if (end) {
            resolve(response)
            this.emit('response-received', {
              command,
              response,
            })
          }
        }
      })

      try {
        this.commands.push(Object.assign({_internalId}, command))
        this.input.write(commandString + '\n')
      } catch (err) {
        cleanUp()
        reject(new Error('GTP engine connection error'))
      }
    })

    this.emit('command-sent', {
      command,
      subscribe: (f) => {
        let g = subscriber
        subscriber = (x) => (g(x), f(x))
      },
      getResponse: () => promise,
    })

    return promise
  }

  close() {
    this._unsubscribe()
    this.removeAllListeners()
  }
}

module.exports = StreamController

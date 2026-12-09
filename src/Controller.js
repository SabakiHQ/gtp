const EventEmitter = require('events')
const {join} = require('path')
const {spawn} = require('./ponyfills/child_process')
const {StreamController} = require('./main')
const {lineSubscribe} = require('./helper')
const {prepareSpawn} = require('./spawn')

// Killing cmd.exe alone leaves the engine it started running.
function killProcessTree(child) {
  let kill = () => child.kill()

  try {
    let taskkill = join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'taskkill.exe',
    )

    spawn(taskkill, ['/pid', `${child.pid}`, '/t', '/f'], {
      stdio: 'ignore',
      windowsHide: true,
    })
      .once('error', kill)
      .once('exit', (code) => code !== 0 && kill())
  } catch (err) {
    kill()
  }
}

class Controller extends EventEmitter {
  constructor(path, args = [], spawnOptions = {}) {
    super()

    this.path = path
    this.args = args
    this.spawnOptions = spawnOptions

    this._streamController = null
    this._startError = null
    this._behindShell = false
    this.process = null
  }

  get busy() {
    return this._streamController != null && this._streamController.busy
  }

  get commands() {
    return this._streamController == null ? [] : this._streamController.commands
  }

  start() {
    if (this.process != null) return

    let child

    try {
      let {command, args, options} = prepareSpawn(
        this.path,
        this.args,
        this.spawnOptions,
      )

      // Throws for anything but the few errors Node reports asynchronously.
      child = spawn(command, args, options)

      this._behindShell = command !== this.path || !!options.shell
    } catch (error) {
      this._startError = error

      // Report it like a failed spawn, which is also asynchronous.
      process.nextTick(() => {
        if (this.listenerCount('error') > 0) this.emit('error', error)
        this.emit('stopped', {code: null, signal: null, error})
      })
      return
    }

    this.process = child

    // Writing to an engine that has just died fails asynchronously with EPIPE.
    // The death itself is reported through 'stopped'.
    for (let stream of [child.stdin, child.stdout, child.stderr]) {
      if (stream != null) stream.on('error', () => {})
    }

    // There is no stderr with e.g. stdio: ['pipe', 'pipe', 'inherit'].
    this._unsubscribeStderr =
      child.stderr == null
        ? () => {}
        : lineSubscribe(child.stderr, (line) => {
            this.emit('stderr', {content: line})
          })

    let stopped = ({code = null, signal = null, error = null}) => {
      if (this.process !== child) return

      // The stream may not have ended yet.
      this._unsubscribeStderr({flush: true})
      if (this._streamController != null) this._streamController.close()
      child.stdin.destroy()
      child.stdout.destroy()

      this._streamController = null
      this.process = null

      this.emit('stopped', {code, signal, error})
    }

    // A failed spawn emits 'error' and 'close' but never 'exit', so this is the
    // only chance to release the process and report why it never came up.
    child.once('error', (error) => {
      if (this.listenerCount('error') > 0) this.emit('error', error)
      stopped({error})
    })

    child.once('exit', (code, signal) => stopped({code, signal}))

    this._streamController = new StreamController(child.stdin, child.stdout)
    this._streamController.on('command-sent', (evt) =>
      this.emit('command-sent', evt),
    )
    this._streamController.on('response-received', (evt) =>
      this.emit('response-received', evt),
    )

    child.once('spawn', () => this.emit('started'))
  }

  async stop(timeout = 3000) {
    if (this.process == null) return

    return await new Promise(async (resolve) => {
      // Stays armed after quit is answered, in case the engine doesn't exit.
      let timeoutId = setTimeout(() => this.kill(), timeout)

      this.once('stopped', (evt) => {
        clearTimeout(timeoutId)
        resolve(evt)
      })

      try {
        let response = await this.sendCommand({name: 'quit'})
        if (response.error) throw new Error(response.content)
      } catch (err) {
        this.kill()
      }
    })
  }

  async kill() {
    if (this.process == null) return

    return await new Promise((resolve) => {
      this.once('stopped', resolve)

      // A process that failed to spawn has no pid, and kill() would signal the
      // caller's own process group. Its 'stopped' is already on the way.
      if (this.process.pid == null) return

      if (process.platform === 'win32' && this._behindShell) {
        killProcessTree(this.process)
      } else {
        this.process.kill()
      }
    })
  }

  async sendCommand(command, subscriber = () => {}) {
    if (this.process == null) this.start()
    if (this._streamController == null) throw this._startError

    return await this._streamController.sendCommand(command, subscriber)
  }
}

module.exports = Controller

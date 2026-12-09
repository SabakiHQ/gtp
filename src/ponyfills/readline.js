/* node:coverage disable */

const EventEmitter = require('events')
const {lineSubscribe} = require('../helper')

module.exports = (() => {
  try {
    let customRequire = eval('require')
    let m = customRequire('readline')
    if (m != null) return m
  } catch (err) {}

  return {
    createInterface({input}) {
      let lineReader = new EventEmitter()
      let unsubscribe = lineSubscribe(input, (line) => {
        lineReader.emit('line', line)
      })

      lineReader.close = () => unsubscribe()
      lineReader.prompt = () => {}

      return lineReader
    },
  }
})()

'use strict'

const { targets } = require('../lib/targets')

// Keep compilation and final archive tests on the same target matrix.
const matrix = targets.map(({ runtime, major, dir }) => ({
  runtime,
  major,
  dir,
  node: runtime === 'node' ? major : '24',
}))

if (require.main === module) console.log(JSON.stringify(matrix))
module.exports = matrix

'use strict'

const { targets } = require('../lib/targets')

// The two verification phases use exactly the same groups. Keep independent
// Windows and Linux jobs, but queue only one macOS arm64 runner per phase.
function job(os, label, selected) {
  const majors = (runtime) =>
    selected.filter((t) => t.runtime === runtime).map((t) => t.major)
  return { os, label, nodes: majors('node'), electrons: majors('electron') }
}

const matrix = ['ubuntu-22.04', 'windows-2022'].flatMap((os) =>
  targets.map((target) => job(os, target.dir, [target])),
)
matrix.push(job('macos-15', 'all-abis', targets))

if (require.main === module) console.log(JSON.stringify(matrix))
module.exports = matrix

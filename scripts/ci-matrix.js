'use strict'

const { targets } = require('../lib/targets')

// Build and install the same set of ABIs. macOS arm64 runners are scarce, so
// reuse one Node.js 24 runner for all Electron majors in each phase.
const matrix = []
for (const os of ['ubuntu-22.04', 'windows-2022', 'macos-15']) {
  const grouped = []
  for (const { runtime, major, dir } of targets) {
    if (os === 'macos-15' && runtime === 'electron') {
      grouped.push(major)
      continue
    }
    matrix.push({
      os,
      label: dir,
      node: runtime === 'node' ? major : '24',
      runtime,
      majors: [major],
    })
  }
  if (grouped.length) {
    matrix.push({
      os,
      label: 'electron',
      node: '24',
      runtime: 'electron',
      majors: grouped,
    })
  }
}

if (require.main === module) console.log(JSON.stringify(matrix))
module.exports = matrix

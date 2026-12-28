'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { root, targets, verifyArtifact, buildInfo } = require('../lib/artifact')

const releaseHosts = ['win32-x64', 'linux-x64', 'darwin-arm64']
const here = process.platform + '-' + process.arch

function directories(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).map((entry) => {
    if (!entry.isDirectory())
      throw new Error('Unexpected entry: ' + path.join(dir, entry.name))
    return entry.name
  })
}

function checkBuilds(release, base = path.join(root, 'build')) {
  const missing = new Set()
  for (const host of release ? releaseHosts : [here]) {
    for (const { dir } of release ? Object.values(targets) : [targets.node])
      missing.add(host + '/' + dir)
  }
  const files = []
  if (fs.existsSync(base)) {
    for (const host of directories(base)) {
      if (!releaseHosts.includes(host) && (release || host !== here))
        throw new Error('Unexpected native platform: ' + host)
      const [platform, arch] = host.split('-')
      for (const dir of directories(path.join(base, host))) {
        const runtime = Object.keys(targets).find(
          (key) => targets[key].dir === dir,
        )
        if (!runtime) throw new Error('Unexpected native target: ' + dir)
        const location = path.join(base, host, dir)
        verifyArtifact(location, buildInfo(runtime, platform, arch))
        for (const name of ['manifest.json', 'better_sqlite3.node'])
          files.push('build/' + host + '/' + dir + '/' + name)
        missing.delete(host + '/' + dir)
      }
    }
  }
  if (missing.size)
    throw new Error('Missing builds: ' + [...missing].join(', '))
  return files
}

if (require.main === module) checkBuilds(process.argv.includes('--release'))
module.exports = { checkBuilds, releaseHosts }

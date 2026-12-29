'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { root, verifyArtifact, buildInfo } = require('../lib/artifact')
const { targets, checkRuntime } = require('../lib/targets')

const releaseHosts = ['win32-x64', 'linux-x64', 'darwin-arm64']
const here = process.platform + '-' + process.arch
const filenames = ['manifest.json', 'better_sqlite3.node']

function directories(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).map((entry) => {
    if (!entry.isDirectory())
      throw new Error('Unexpected entry: ' + path.join(dir, entry.name))
    return entry.name
  })
}

function checkBuilds(release, base = path.join(root, 'build')) {
  const missing = new Set()
  const required = release ? targets : [checkRuntime('node')]
  for (const host of release ? releaseHosts : [here]) {
    for (const { dir } of required) missing.add(host + '/' + dir)
  }
  const files = []
  if (fs.existsSync(base)) {
    for (const host of directories(base)) {
      if (!releaseHosts.includes(host) && (release || host !== here))
        throw new Error('Unexpected native platform: ' + host)
      const [platform, arch] = host.split('-')
      for (const dir of directories(path.join(base, host))) {
        const target = targets.find((t) => t.dir === dir)
        if (!target) throw new Error('Unexpected native target: ' + dir)
        const location = path.join(base, host, dir)
        verifyArtifact(location, buildInfo(target, platform, arch))
        for (const name of fs.readdirSync(location)) {
          if (!filenames.includes(name))
            throw new Error('Unexpected native file: ' + name)
        }
        for (const name of filenames)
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

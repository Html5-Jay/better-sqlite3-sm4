'use strict'

// Runs in the release workflow on each target host with Electron installed.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { root } = require('../lib/artifact')
const { name, version } = require('../package.json')
const { testInstall } = require('./test-package')

const archive = path.join(root, 'dist', name + '-' + version + '.tgz')
const hash = createHash('sha512').update(fs.readFileSync(archive)).digest('hex')
assert.equal(hash, process.env.PACKAGE_SHA512, 'Unexpected release archive')
testInstall(archive, true, require('electron'))

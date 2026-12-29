'use strict'

const path = require('node:path')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { root, artifactDir } = require('../lib/artifact')
const { checkRuntime, targetFor } = require('../lib/targets')
const { cache, requiredInputs, verify, verifiedWrapper } = require('./inputs')
const patchWrapper = require('./patch-wrapper')

const [kind, major, executable, ...rest] = process.argv.slice(2)
if (
  rest.length ||
  (kind === 'node' ? major !== undefined : kind !== 'electron' || !executable)
) {
  throw new Error(
    'Usage: node scripts/compile.js node OR node scripts/compile.js electron <major> /path/to/electron',
  )
}
const host = checkRuntime('node')
const target = kind === 'node' ? host : targetFor(kind, major)
const required = requiredInputs(target)
const runtime =
  kind === 'electron' ? path.resolve(executable) : process.execPath
if (!fs.statSync(runtime).isFile())
  throw new Error('Expected a runtime executable')

const nodePrefix = path.dirname(path.dirname(fs.realpathSync(process.execPath)))
const gyp = [
  process.env.npm_config_node_gyp,
  path.join(
    nodePrefix,
    'lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js',
  ),
  path.join(
    path.dirname(process.execPath),
    'node_modules/npm/node_modules/node-gyp/bin/node-gyp.js',
  ),
].find((file) => file && fs.existsSync(file))
if (!gyp)
  throw new Error(
    'Use npm with its bundled node-gyp or set npm_config_node_gyp',
  )

const inputs = Object.fromEntries(
  Object.entries(required).map(([name, input]) => [name, verify(input)]),
)
const upstream = verifiedWrapper()
const work = fs.mkdtempSync(path.join(cache, 'compile-'))
const wrapper = path.join(work, 'wrapper')

function extract(archive) {
  const listing = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' })
  for (const file of listing.trim().split(/\r?\n/)) {
    if (
      path.isAbsolute(file) ||
      file.includes('\\') ||
      file.split('/').includes('..')
    ) {
      throw new Error('Unsafe archive entry')
    }
  }
  execFileSync('tar', ['-xzf', archive, '-C', work], { stdio: 'inherit' })
}

function compile() {
  extract(inputs.gmssl)
  fs.mkdirSync(wrapper)
  for (const name of ['src', 'deps']) {
    fs.cpSync(path.join(upstream, name), path.join(wrapper, name), {
      recursive: true,
    })
  }
  fs.renameSync(path.join(work, 'GmSSL-3.2.0'), path.join(wrapper, 'gmssl'))
  fs.cpSync(path.join(root, 'native'), path.join(wrapper, 'gm-codec'), {
    recursive: true,
  })
  fs.copyFileSync(
    path.join(wrapper, 'gm-codec/binding.gyp'),
    path.join(wrapper, 'binding.gyp'),
  )
  patchWrapper(wrapper)

  const args = [gyp, 'rebuild', '--release', '--arch=' + process.arch]
  if (kind === 'electron') {
    extract(inputs.headers)
    const headers = path.join(work, 'node_headers')
    if (inputs.nodeLib) {
      fs.mkdirSync(path.join(headers, 'Release'), { recursive: true })
      fs.copyFileSync(inputs.nodeLib, path.join(headers, 'Release/node.lib'))
    }
    args.push('--nodedir=' + headers)
  } else if (
    process.platform !== 'win32' &&
    fs.existsSync(path.join(nodePrefix, 'include/node/config.gypi'))
  ) {
    // Official Unix Node distributions include matching headers.
    args.push('--nodedir=' + nodePrefix)
  }
  execFileSync(process.execPath, args, { cwd: wrapper, stdio: 'inherit' })
  const output = path.join(work, 'output')
  fs.mkdirSync(output)
  fs.copyFileSync(
    path.join(wrapper, 'build/Release/better_sqlite3.node'),
    path.join(output, 'better_sqlite3.node'),
  )

  // Have the target runtime verify the profile and ABI before exposing output.
  const env = { ...process.env }
  if (kind === 'electron') env.ELECTRON_RUN_AS_NODE = '1'
  execFileSync(
    runtime,
    [
      path.join(root, 'scripts/verify-build.js'),
      kind,
      target.dir,
      process.platform + '-' + process.arch,
      output,
    ],
    { env, stdio: 'inherit' },
  )
  const dir = artifactDir(target)
  fs.mkdirSync(dir, { recursive: true })
  for (const file of ['better_sqlite3.node', 'manifest.json']) {
    fs.renameSync(path.join(output, file), path.join(dir, file))
  }
  console.log('Verified ' + path.relative(root, dir))
}

try {
  compile()
} finally {
  fs.rmSync(work, { recursive: true, force: true })
}

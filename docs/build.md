# 构建与接入

## 安装预编译驱动

应用只依赖 `better-sqlite3-sm4`。0.2.0 沿用单个 npm 包，扩展了其中的 Node.js 和 Electron 预编译模块。安装不触发编译，不下载 Electron 或 GmSSL。0.1.0 的运行时范围仍为 Node.js 22.x 或 Electron 38.5.0。

加载器在第一次调用 `openDatabase` 时读取实际进程的运行时、大版本和 `process.versions.modules`（原生模块 ABI），再按系统和 CPU 架构选择文件。Electron 按 `process.versions.electron` 判断，不能用它内置的 Node.js 版本选择普通 Node.js 模块。

| 运行时 | 支持的稳定版 | 对应 ABI，按大版本顺序 |
| --- | --- | --- |
| Node.js | 22.x、24.x、26.x | 127、137、147 |
| Electron | 38.x、39.x、40.x、41.x | 139、140、143、145 |
| Electron | 42.x、43.x、44.x、45.x | 146、148、149、150 |

目标平台为 Windows x64、Linux x64（glibc，Ubuntu 22.04 构建）和 macOS arm64。完整的 0.2.0 包包含 33 个原生模块，每个模块都有独立的 `manifest.json`。安装时会下载全部平台的模块，运行时只加载与当前进程匹配的一个。以下为两个目录示例。

```text
build/win32-x64/node-abi-137/better_sqlite3.node
build/win32-x64/electron-abi-139/better_sqlite3.node
```

不接受预发布运行时、未知 ABI 或表外的大版本。旧版兼容性只指驱动适配，新项目应使用[受维护的 Node.js](https://nodejs.org/en/about/previous-releases) 或[受维护的 Electron](https://releases.electronjs.org/schedule)。从 0.1.0 更新驱动不改变数据库文件格式，原库继续使用相同的密钥和数据库 ID。

### Electron 接入

在主进程或受控工作线程中调用驱动。将 `better-sqlite3-sm4` 声明为打包器的外部依赖，保留 CommonJS 的 `require` 和 `__dirname`。不要向渲染进程暴露密钥、任意 SQL 或任意文件路径。

部署时保留 npm 包内的 `index.js`、`package.json`、`lib/`、`scripts/`、`native/`、许可文件以及目标 `build/<平台>-<架构>/<运行时>-abi-<ABI>/` 下配套的二进制和清单。不要改写这些构建输入。使用 electron-builder 时，可将 `node_modules/better-sqlite3-sm4/build/**/*.node` 加入 `asarUnpack`。不需要对本模块再执行 electron-rebuild。

### 查看实际运行环境

在运行驱动的进程里执行以下代码，尤其注意终端中的 Node.js 和 Electron 主进程可能不同。

```js
console.log({
  platform: process.platform,
  arch: process.arch,
  node: process.versions.node,
  electron: process.versions.electron,
  abi: process.versions.modules,
})
```

## 源码验证

在仓库根目录使用 Node.js 22、24 或 26 的稳定版。以下命令只检查 JavaScript、运行时选择、校验清单和上游补丁，不编译原生模块。

```sh
npm ci --ignore-scripts
npm run test:unit
```

[GitHub Actions](../.github/workflows/publish.yml) 根据[目标表](../lib/targets.js)分别编译每个 ABI，执行驱动回归测试，然后合并所有平台的构件并打包一次。安装测试核对同一个压缩包的 SHA-512，在独立目录中离线安装并读写数据库。

- Node.js 使用各大版本首个稳定版的头文件构建。即使 ABI 相同，头文件中的内联代码也可能依赖新版运行时的行为。例如，Node.js 24.24.0 的 [`ObjectWrap` 析构函数](https://github.com/nodejs/node/blob/v24.24.0/src/node_object_wrap.h)会在回收对象时移除清理钩子，这个调用在 [24.0.0](https://github.com/nodejs/node/blob/v24.0.0/src/api/hooks.cc#L138-L144) 上可能导致进程崩溃。安装测试分别在首个稳定版和当前补丁版上加载同一份驱动，主动触发垃圾回收后再读取数据库。
- Electron 默认使用各大版本的首个稳定版头文件，通过 `ELECTRON_RUN_AS_NODE=1` 运行驱动测试。Windows 上的 Electron 42 使用 42.3.0 的官方头文件和链接库，以兼容 MSVC，ABI 仍为 146。
- 在各大版本的首版和[固定的后续版本](../scripts/electron-runtimes.json)上验证安装，并测试 Node.js 与 Electron 交替读写同一数据库。38.x 额外覆盖 38.5.0，42.x 覆盖 42.0.0、42.3.0 和 42.11.18。
- macOS arm64 的 11 个目标在构建和安装验证阶段各共用一个运行器。先依次切换 Node.js 版本，再用 Node.js 24 验证各个 Electron 大版本。任意一个目标失败都会阻止发布。
- 添加新的大版本时，需确认官方 ABI、头文件、Windows 链接库及对应测试运行时的 SHA-256，并通过完整平台矩阵。不要将旧的二进制重命名后复用。

## 从源码编译单个目标

以下命令仅供需要自行构建的开发者参考。源码构建需要 npm 自带的 node-gyp、Python 3、C++20 工具链、`tar` 和 `curl`。Windows x64 需要 Visual Studio 2022 C++ Build Tools 和 Windows SDK，macOS 需要 Xcode 命令行工具，Linux 需要 GCC/G++、make 和支持 `getentropy` 的系统。

### Node.js

使用目标大版本的 Node.js，完成上述依赖安装后再编译。

```sh
npm run fetch
npm run compile:node
npm test
npm run example
npm run test:package
```

`npm run fetch` 根据当前 Node.js 的大版本下载并校验 22.0.0、24.0.0 或 26.0.0 的头文件。Windows x64 还会下载同版本的 `node.lib`。构建时通过 `--nodedir` 指定已校验的文件，无需将本机 Node.js 降级。编译结果写入 `build/<平台>-<架构>/node-abi-<ABI>/`。

### Electron

由普通 Node.js 启动编译脚本。指定 Electron 大版本和受信任的、相同平台与架构的可执行文件，以下示例使用 38.x。

```sh
npm run fetch -- electron 38
npm run compile:electron -- 38 /path/to/Electron
```

Windows 使用 `electron.exe` 的路径，macOS 使用 `Electron.app/Contents/MacOS/Electron`，Linux 使用 `electron`。该程序必须支持 `ELECTRON_RUN_AS_NODE`。脚本会用实际可执行文件校验 ABI、平台、架构和驱动标识，再将二进制与清单写入 `build/<平台>-<架构>/electron-abi-<ABI>/`。不会打包桌面应用。

### 本地安装

在仓库根目录编译当前 Node.js 目标后，可以用 `npm pack` 打出仅包含已编译目标的测试包，在测试项目中执行 `npm install /path/to/better-sqlite3-sm4-0.2.0.tgz`。完整发布包必须通过 `npm run check:release` 以及最终安装验证。

## 构建输入

| 输入 | 版本和来源 |
| --- | --- |
| better-sqlite3-multiple-ciphers | 12.11.1，锁文件固定版本，校验完整的 `src` 和 `deps` |
| SQLite3 Multiple Ciphers / SQLite | 2.3.5 / 3.53.2，由上游依赖提供 |
| GmSSL | [3.2.0 源码归档](https://codeload.github.com/guanzhi/GmSSL/tar.gz/refs/tags/v3.2.0) |
| Node.js 头文件及 Windows x64 链接库 | [按版本锁定 SHA-256](../scripts/node-headers.json)，来自 [Node.js 官方分发站](https://nodejs.org/dist/) |
| Electron 头文件及 Windows x64 链接库 | [按版本锁定 SHA-256](../scripts/electron-headers.json)，来自 Electron 官方分发站 |
| Electron 测试运行时 | [官方发布页](https://github.com/electron/electron/releases)，仅 CI 测试使用 |

[下载脚本](../scripts/fetch.js)会验证缓存和新文件。Windows 链接库按运行时和版本单独缓存，避免不同 ABI 的文件相互覆盖。源码构建只修改临时副本。

## 常见错误

- `Unsupported runtime` 表示实际进程的版本或 ABI 不在支持范围内。对照上表和进程信息。
- `Missing native module` 表示所需平台或 ABI 的文件缺失。检查安装包、打包器配置和 ASAR 解包目录。
- `Native build mismatch` 表示源码、版本、ABI 或二进制摘要与清单不一致。恢复完整的对应版本，保留校验。
- `SHA-256 mismatch` 表示下载内容与锁定的上游文件不一致，检查文件来源和缓存。
- `SQLITE_NOTADB` 可能由密钥、数据库 ID、文件格式或数据页异常引起。保留数据库、WAL 和日志文件，先在备份上排查。

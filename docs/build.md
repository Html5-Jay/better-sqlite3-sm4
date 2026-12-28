# 从源码构建

## 构建环境

在仓库根目录使用 Node.js 22 和 npm。编译脚本使用 npm 随附的 node-gyp，需要 Python 3、C++20 工具链、`tar`、`curl`。以下步骤面向源码开发者。应用使用已发布的预编译包时无需编译工具。

| 目标平台 | 准备工作 |
| --- | --- |
| Windows x64 | 安装 x64 Node.js、Python 3、Visual Studio 2022 Build Tools，勾选「使用 C++ 的桌面开发」和 Windows SDK。在 PowerShell 中运行 |
| macOS | 安装 Xcode Command Line Tools。首次安装可运行 `xcode-select --install` |
| Linux | 使用提供 `getentropy` 的系统，安装 GCC / G++、make 和 Python 3 |

## Node.js

在仓库根目录运行以下命令。使用 nvm 时可先执行 `nvm use` 切换到仓库指定的 Node.js 版本。

```sh
npm ci --ignore-scripts
npm run fetch
npm run compile:node
npm test
npm run example
npm run test:package
```

`npm ci --ignore-scripts` 跳过上游依赖的原生模块安装脚本。`npm run fetch` 下载固定版本的 GmSSL 源码并校验 SHA-256。编译脚本在临时副本中应用补丁。`npm run test:package` 在临时项目中离线安装本地包，验证建库、写入和重开。

脚本按平台、架构和 ABI 选择 `build/<平台>-<架构>/node-abi-<ABI>/`。目录包含 `better_sqlite3.node` 和 `manifest.json`。清单中的 `packageVersion` 记录 npm 包版本，`formatVersion` 记录新建数据库的默认格式号。运行时分别校验两者、文件摘要和原生 profile。升级包时需要重新构建匹配的原生模块，已有数据库仍按各自的[文件格式](format.md)读写。

脚本优先使用 Node.js 安装目录中的头文件。Windows 或本机缺少头文件时，node-gyp 可能需要从 Node.js 官方站点下载对应版本的开发文件。离线构建请提前准备 npm 缓存、Node.js 头文件和平台链接库。

### 本地安装

完成编译后，在仓库根目录执行 `npm pack`，再到应用目录安装生成的 `.tgz` 文件。请把示例路径替换为实际路径和文件名。

```sh
npm install /path/to/better-sqlite3-sm4-0.1.0.tgz
```

本地包只包含已编译的原生模块。如果只执行了 `npm run compile:node`，请在相同平台和架构的 Node.js 22 环境中使用。

## Electron 38.5.0

Electron 和普通 Node.js 使用独立的原生模块。当前适配版本固定为 `38.5.0`，请在目标平台使用对应架构的 Electron 可执行文件，并在普通 Node.js 22 环境下运行下面的命令。传入可信 Electron 的真实可执行文件路径，不能传应用的安装程序或 `.cmd` 启动脚本。

Windows PowerShell 示例，假设本机已有 Electron 38.5.0 可执行文件。

```powershell
$electron = 'C:\path\to\electron.exe'
npm ci --ignore-scripts
npm run fetch -- electron
npm run compile:electron -- "$electron"
```

macOS 或 Linux 的命令相同。macOS 可执行文件一般位于 `Electron.app/Contents/MacOS/Electron`。如需使用仓库锁定的开发依赖，可执行 `node node_modules/electron/install.js` 下载目标 Electron，然后用 `node -p "require('electron')"` 取得路径。编译脚本只构建驱动，在子进程中设置 `ELECTRON_RUN_AS_NODE=1`，由目标运行时加载原生模块并执行自检。验证成功后才安装到 `build/<平台>-<架构>/electron-38.5.0/`。

从 PowerShell 在该运行时执行往返示例。目标 Electron 需要允许 `ELECTRON_RUN_AS_NODE`。

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
try {
  & $electron .\examples\roundtrip.js
} finally {
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
}
```

在主进程或受控工作线程加载本项目。将仓库作为独立模块保留，避免打包器内联 `require` 与 `__dirname`。部署时保留 `index.js`、`lib/`、`package.json`、`native/`、`scripts/`、对应的 `build/` 子目录和许可声明。原生文件请放在 ASAR 外。加载器会复核构建输入摘要，因此源文件需要与编译时逐字节一致。不要向渲染进程开放密钥、任意 SQL 或文件路径参数。

### 使用已安装的 npm 包

应用只需要加载 `require('better-sqlite3-sm4')`。使用打包器时，请将其标记为外部依赖。使用 electron-builder 时，可在现有配置中把 `node_modules/better-sqlite3-sm4/build/**/*.node` 加入 `asarUnpack`。如果部署工具会重写或删除脚本，应保留整个驱动模块，避免摘要校验失败。安装后的包不含开发依赖。如需重新编译，请按对应版本标签检出源码。

## 输入和版本

| 输入 | 固定版本 | 来源 |
| --- | --- | --- |
| better-sqlite3-multiple-ciphers | 12.11.1 | `npm ci` 安装，脚本校验 `src` 和 `deps` 完整内容 |
| SQLite3 Multiple Ciphers / SQLite | 2.3.5 / 3.53.2 | 上述依赖内置 |
| GmSSL | 3.2.0 | [源码归档](https://codeload.github.com/guanzhi/GmSSL/tar.gz/refs/tags/v3.2.0) |
| Electron 头文件 | 38.5.0 | [headers](https://artifacts.electronjs.org/headers/dist/v38.5.0/node-v38.5.0-headers.tar.gz)，仅 Electron 目标需要 |
| Windows x64 链接库 | 38.5.0 | [node.lib](https://artifacts.electronjs.org/headers/dist/v38.5.0/x64/node.lib)，仅 Windows Electron 目标需要 |

下载脚本使用 `curl`，预期文件名、URL 和 SHA-256 集中在 [scripts/inputs.js](../scripts/inputs.js)。可将已验证的 `GmSSL-3.2.0.tar.gz`、`node-v38.5.0-headers.tar.gz` 和 `node.lib` 按目标需要放入 `.cache/`。`fetch` 会复核已有文件。编译脚本在解压前再次检查摘要。

## 排查

- `Missing native module for …` 表示当前运行时缺少对应的原生模块。用 `node -p "[process.platform, process.arch, process.versions.modules]"` 查看 Node.js 的平台、架构和 ABI。
- `Native build mismatch` 表示代码、清单或产物不一致。确认源码来源后，重新为目标运行时编译。更新 Electron、SQLite3MC 或 GmSSL 需要重新核对源码补丁、验证向量和恢复行为。
- `SHA-256 mismatch` 表示下载内容与固定版本不一致。检查缓存文件来源和代理返回内容，保留校验步骤。
- `SQLITE_NOTADB` 可能由密钥或 UUID 不匹配、文件格式不同或页损坏引起。保留主文件和相关日志，核对凭据与备份。

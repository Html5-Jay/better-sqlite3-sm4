# better-sqlite3-sm4

SQLite page encryption with SM4-GCM and HKDF-SM3 for Node.js and Electron.

为 SQLite 数据库提供透明的国密页加密。应用通过 `prepare`、`transaction` 和 `pragma` 读写数据，驱动在 SQLite 写入数据库页、WAL 页帧和回滚日志页镜像时加密，在读取时验证身份和完整性。表、索引和查询依然由 SQLite 管理。

本项目基于 [better-sqlite3-multiple-ciphers](https://github.com/m4heshd/better-sqlite3-multiple-ciphers) 的同步接口，通过 [SQLite3 Multiple Ciphers](https://github.com/utelle/SQLite3MultipleCiphers) 注册页加密模块，密码运算由 [GmSSL](https://github.com/guanzhi/GmSSL) 完成。项目独立维护，与上述上游没有官方隶属关系。

> **实验阶段**
>
> 项目尚未经过独立安全审计或商用密码产品认证。请先用测试数据验证。

## 安装

如果 [npm](https://www.npmjs.com/package/better-sqlite3-sm4) 上已有可用版本，在应用目录执行以下命令。也可以直接[从源码试用](#从源码试用)。

```sh
npm install better-sqlite3-sm4
```

驱动会根据运行时、操作系统和 CPU 架构选择原生模块。下表列出预编译目标，实际支持范围以安装包内容为准。Linux 模块使用 Ubuntu 22.04 构建。

| 运行时 | ABI | 目标平台 |
| --- | --- | --- |
| Node.js 22 | 127 | Windows x64、macOS arm64、Linux x64（glibc） |
| Electron 38.5.0 | 139 | Windows x64、macOS arm64、Linux x64（glibc） |

包内有匹配的模块时，无需安装编译工具或额外下载 GmSSL。其他 ABI、Intel Mac 和 Linux musl 暂无预编译包。缺少匹配模块时，驱动会停止加载。Electron 应用请在主进程或工作线程中使用，详见[构建与接入说明](docs/build.md)。

### 从源码试用

在仓库根目录执行以下命令。使用 nvm 时可先执行 `nvm use`。需要 Node.js 22、npm、Python 3、C/C++ 编译工具、`curl` 和 `tar`。Windows x64 请安装 Visual Studio 2022 的「使用 C++ 的桌面开发」工作负载。其他平台和 Electron 见[构建说明](docs/build.md)。

```sh
npm ci --ignore-scripts
npm run fetch
npm run compile:node
npm test
npm run example
```

[示例](examples/roundtrip.js) 在临时目录建库，写入一行中文，关闭后只读重开，最后清理示例文件。成功时输出 `sm4gcm 你好，SQLite`。要在其他项目中试用，请参见[本地安装](docs/build.md#本地安装)。

## 使用方式

### 建库、写入与重开

安装后，在应用目录将下面的示例保存为 `demo.cjs`，用 `node demo.cjs` 运行。示例结束后会移除它创建的临时目录。

```js
const { openDatabase } = require('better-sqlite3-sm4')
const { randomBytes, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-'))
const file = path.join(dir, 'notes.sqlite')
const key = randomBytes(32)
const databaseId = randomUUID()
let db

try {
  db = openDatabase(file, { key, databaseId, create: true })
  db.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)')
  const insert = db.prepare('INSERT INTO notes (body) VALUES (?)')
  const save = db.transaction(rows => {
    for (const body of rows) insert.run(body)
  })
  save(['第一条笔记', '第二条笔记'])
  db.close()

  db = openDatabase(file, { key, databaseId, readonly: true })
  console.log(db.prepare('SELECT body FROM notes WHERE id = ?').get(2))
} finally {
  key.fill(0)
  db?.close()
  fs.rmSync(dir, { recursive: true, force: true })
}
```

**持久化数据库需要保留同一把密钥和同一个数据库 ID。** 实际应用应在首次创建前，把密钥交给操作系统凭据服务或密钥管理系统保存，并在受信配置中记录数据库 ID 与文件的对应关系。以后从这些位置取回二者，省略 `create` 即可重开。切勿把密钥写入代码、日志或数据库旁的明文文件。丢失密钥后，驱动无法恢复数据。

### `openDatabase(filename, options)`

`filename` 是本地文件路径，父目录需要已存在并由应用控制。仅接受单链接普通文件。默认只打开已有数据库，打开失败时不会自动创建新库或切换算法。

| 参数 | 类型 | 行为 |
| --- | --- | --- |
| `key` | `Buffer` | 必填。32 字节的独立随机密钥或由应用安全派生的数据库密钥，拒绝口令和十六进制字符串 |
| `databaseId` | `string` | 必填。小写 UUID v4，参与每页认证。可用 `randomUUID()` 生成 |
| `create` | `boolean` | 默认 `false`。设为 `true` 时独占新建，主文件或关联日志已存在就报错 |
| `readonly` | `boolean` | 默认 `false`。只读打开已有库，与 `create: true` 互斥 |
| `timeout` | `number` | 等待数据库锁的毫秒数，默认 5000，范围 0 到 2147483647 |

返回同步连接。请用 `try/finally` 关闭连接，耗时查询建议放在工作线程中。

- `db.prepare(sql)` 支持 `run`、`get`、`all`、`iterate`、`bind`、`pluck`、`raw`、`expand`、`columns` 和 `safeIntegers`。
- `db.transaction(fn)` 返回可调用的事务函数，支持嵌套事务及 `deferred`、`immediate`、`exclusive`。回调必须同步完成，抛出异常触发回滚。
- `db.exec(sql)`、`db.pragma(source, options)`、`db.defaultSafeIntegers()` 和 `db.close()` 采用受限接口。连接还提供 `open`、`readonly`、`inTransaction` 和 `formatVersion` 四个只读属性。
- `db.pragma('journal_mode = WAL')` 启用 WAL。只读连接在 WAL 模式下仍可能需要访问或创建 `-shm` 和 `-wal` 文件。备份请先停止写入、完成 checkpoint 并关闭所有连接，避免单独复制正在使用的主文件。

### 兼容性与限制

驱动只支持本项目的[加密文件格式](docs/format.md)，无法直接打开普通 SQLite、SQLCipher 或其他 SM4 实现生成的数据库。

**npm 版本与文件格式独立管理。** 模块导出的 `formatVersion` 表示新建数据库的格式号，当前为 `1`。用 `db.formatVersion` 查看已打开文件的实际格式。早期未编号的 `SM4G` 文件返回 `null`，读写时保留原格式。升级 npm 包不会自动转换数据库。应用可自行使用 SQLite 的 `PRAGMA user_version` 管理表结构版本。

| 项目 | 当前实现 |
| --- | --- |
| 驱动标识 | 模块导出的 `profile` 为 `better-sqlite3-sm4`，`cipher` 为 `sm4gcm` |
| 页保护 | 页大小 4096 字节，SM4-GCM，完整 16 字节认证标签，HKDF-SM3，绑定文件格式、数据库 ID 与页号 |
| 日志与临时数据 | DELETE 或 WAL，同步级别 FULL 或 EXTRA，临时库使用内存 |
| 受限功能 | 不提供内存库、在线换密钥、`ATTACH`、`VACUUM INTO`、加载扩展、自定义函数及明文序列化接口。函数和 PRAGMA 的允许列表见[原生策略](native/gm_sqlite_policy.c) |

打开连接时驱动读取并验证 schema，其他页在实际读取时认证。文件大小、部分头字段及日志元数据仍可见。应用还需处理访问控制、备份、密钥生命周期和历史版本回放风险。详见[安全边界](SECURITY.md)。

## 开发与验证

- [构建与 Electron 接入](docs/build.md)涵盖固定依赖、离线准备、目标运行时和常见错误。
- [文件格式](docs/format.md)记录页布局、密钥派生、认证字段和公开测试向量。
- [集成测试](https://github.com/Html5-Jay/better-sqlite3-sm4/blob/main/test/driver.test.js)在临时目录使用合成数据，覆盖文件重开、错误密钥、事务、页认证、WAL 恢复、回滚日志及原生接口约束。

提交改动前请运行 `npm test`。修改 C/C++、构建脚本或依赖后，先重新编译。报告故障时请附系统架构、运行时版本、错误码和最小合成示例。安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。

## 许可证

项目代码采用 [MIT](LICENSE) 许可证。GmSSL 使用 Apache-2.0，其他组件的许可与再分发说明见[第三方声明](THIRD_PARTY_NOTICES.md)。

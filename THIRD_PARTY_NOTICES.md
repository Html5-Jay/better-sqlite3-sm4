# 第三方声明

本项目采用 [MIT 许可证](LICENSE)，署名 Html5-Jay。第三方组件保留各自的版权与许可声明。Git 仓库保存源码和文档。npm 发布包还包含经过适配的原生模块，使用以下组件。

| 组件 | 用途 | 许可与来源 |
| --- | --- | --- |
| [better-sqlite3-multiple-ciphers 12.11.1](https://www.npmjs.com/package/better-sqlite3-multiple-ciphers/v/12.11.1) | 提供构建阶段使用的 C++ 绑定和 SQLite3MC 源码。运行时由项目内的 JavaScript 适配器直接调用原生绑定。脚本在独立副本中修改初始化、密钥校验、SQL 策略和编译参数 | [MIT](licenses/better-sqlite3-multiple-ciphers.txt)，保留 Mahesh Bandara Wijerathna 和 Joshua Wise 的版权声明 |
| [SQLite3 Multiple Ciphers 2.3.5](https://github.com/utelle/SQLite3MultipleCiphers/tree/v2.3.5) | 上述 npm 包内置的加密扩展，提供页回调、WAL 和回滚日志集成 | [MIT](licenses/SQLite3MultipleCiphers.txt)，Ulrich Telle。另附[合并源码内嵌组件声明](licenses/SQLite3MC-components.txt) |
| [SQLite 3.53.2](https://sqlite.org/copyright.html) | 数据库引擎 | SQLite 核心属于公有领域 |
| [GmSSL 3.2.0](https://github.com/guanzhi/GmSSL/tree/v3.2.0) | 静态链接选定的原始 C 源文件，提供 SM4、SM3、HKDF 和随机数接口 | [Apache-2.0](licenses/GmSSL.txt)，The GmSSL Project |
| [sm-crypto-v2 2.0.0](https://www.npmjs.com/package/sm-crypto-v2/v/2.0.0) | 仅用于测试中生成独立格式向量 | MIT。依赖版本见 [package-lock.json](https://github.com/Html5-Jay/better-sqlite3-sm4/blob/main/package-lock.json) |

Node.js 和 Electron 运行时由应用提供，npm 包未捆绑这两个运行时。

独立分发编译产物时，请随附适用的许可与版权声明，核对上游合并源码 `deps/sqlite3/sqlite3.c` 内嵌组件的许可、实际包含的 npm 依赖和运行时的再分发要求。使用 Electron 分发时还应保留相应版本的 Electron 与 Chromium 第三方声明。

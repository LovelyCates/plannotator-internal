# Windows x64 打包

需要带 Git 索引的本仓检出目录、Node 24、Bun 1.4.4、Windows tar 和已准备的锁定依赖、前端产物和 Bun Windows x64 baseline 运行时。普通安装请使用 Release。本目录提供装包步骤，未随源码提供离线重建所需的全部依赖缓存。

1. 在独立构建环境按 bun.lock 准备依赖和 diagram、guide viewer、review、hook、inbox、surface 构建产物。使用根目录 build:viewer-pin、build:review、build:hook 及 apps/inbox 的 build、build:surface，将 index.html 和 surface.html 放到 apps/hook/dist/inbox.html 与 surface.html。
2. 使用本地 baseline 运行时 native-runtime.exe（本版 SHA256 为 cb1d8e6564e655e49d30cead359750a1cbbd12f42651caa4b62244d7bd93c244）。在仓库根目录执行以下 PowerShell 命令。

```powershell
bun build apps/hook/server/index.ts --compile --no-compile-autoload-dotenv --no-compile-autoload-bunfig --no-compile-autoload-tsconfig --no-compile-autoload-package-json --bytecode --format=esm --target=bun-windows-x64-baseline --define '__CLI_VERSION__=\"0.29.47\"' --define __PLANNOTATOR_RELEASE__=true --define __PLANNOTATOR_LOCAL_RELEASE__=true --compile-executable-path=./native-runtime.exe --outfile native.exe
```

3. 将 apps/hook/dist/index.html 和 apps/review/dist/index.html 复制到独立插件产物目录，分别命名为 plannotator.html 和 review-editor.html。复制 apps/review/dist/diagram-engine 和 apps/opencode-plugin/package.json。在 apps/opencode-plugin 内构建下面三个文件，复制 dist 到同一产物目录。

```powershell
bun build embedded.ts --outfile dist/embedded.js --target bun --external @opencode-ai/plugin --define __PLANNOTATOR_LOCAL_RELEASE__=true
bun build index.ts --outfile dist/index.js --target node --define __PLANNOTATOR_LOCAL_RELEASE__=true
bun build server.ts --outfile dist/server.js --target node --external @opencode/plugin --define __PLANNOTATOR_LOCAL_RELEASE__=true
```

4. 返回根目录，使用新输出路径。示例中插件产物位于同级 plugin-build，输出到同级 package-006。

```powershell
node internal-006/pack.cjs native.exe ../plugin-build ../package-006
```

脚本从 Git 跟踪清单选取资源，创建 V2 根入口、校验文件和 ZIP。使用已验证的 006 EXE 及插件产物重装包，对照 FILES.sha256 逐文件核对。归档时间戳、构建工具和重新编译可能改变哈希。正式交付以 Release 原始 ZIP 为准。

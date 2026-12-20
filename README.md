# Plannotator 内源版 · v0.29.47-internal.006

**Windows x64 预发布**　[下载 ZIP 和校验文件](https://github.com/LovelyCates/plannotator-internal/releases/tag/v0.29.47-internal.006) · [中文使用说明](internal-006/使用说明.md) · [上游 README](README.upstream.md)

此版本关闭 Plannotator 的 ping 和 usage 遥测，使用本地发行目录安装和更新，支持 OpenCode V1/V2 共存。主程序版本仍为 0.29.47。上游文档中的公网安装命令和 npm 插件指向官方版本，请使用本页的发行包。

## 安装与校验

从上方 Release 下载以下两个文件。GitHub 自动生成的 Source code 压缩包只含源码。

| 文件 | 用途 |
|---|---|
| Plannotator-0.29.47-006-OpenCode-Windows-x64.zip | 一键安装包，133,777,807 字节 |
| Plannotator-0.29.47-006-OpenCode-Windows-x64.zip.sha256 | SHA256 校验文件 |

在下载目录打开 PowerShell，核对以下值。**本包未签名**，请通过可信渠道确认摘要。

```powershell
$zip = 'Plannotator-0.29.47-006-OpenCode-Windows-x64.zip'
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne 'bcc3bedef876f847760ffabb3392366452508b91e38bd6e389360c8e85e5ee66') { throw 'SHA256 mismatch' }
```

1. 退出 OpenCode，备份现有配置，检查 PATH 中的启动器可信。
2. 完整解压至较短的本地路径，双击 `Install-Windows.cmd`，按原生安装提示完成。旧版即使版本号相同也要复装。
3. 打开新终端确认 `plannotator --version`。重启 OpenCode，在 Plan 模式要求支持工具调用的模型使用 `submit_plan`。

默认安装至 `%LOCALAPPDATA%\plannotator`。跳过 OpenCode 可在解压目录执行 `powershell.exe -NoProfile -File .\install.ps1 -ReleaseDir . -SkipOpencode`。使用 `-Minimal` 只装主程序。更新时使用可信完整新包；指定 `PLANNOTATOR_RELEASE_DIR` 后可运行 `plannotator update --check`、`plannotator update`。卸载先用 `plannotator uninstall --dry-run` 预览，再执行 `plannotator uninstall`。

## 文件清单与兼容范围

- ZIP 中的 `install.ps1`、启动器、EXE、VERSION、SHA256SUMS、校验侧文件、说明和许可，以及 apps 下的 Skills、命令和本地插件，详见 [145 个文件的 SHA256 清单](internal-006/FILES.sha256)。
- 自动识别 PATH 中 opencode 和 opencode2 的 cmd/exe 启动器。共享配置按原顺序合并兼容的 plugin 和 plugins，保留兼容参数及注释，注释位置可能变化。遇到冲突、禁用规则或不兼容项时停止，需人工核对。备份可能包含敏感设置，请妥善保管。已修改的配置可能在卸载后保留合并格式。
- 实测 Windows x64、OpenCode 1.16.2 和 2.0.32。V2 已用本机模拟模型验证退回、修订、批准及留在 Plan 或切换 Build。真实浏览器操作、付费模型和其他平台未验收。测试中 PATH 注册表操作使用替身。
- 不随包提供 OpenCode 或模型。宿主依赖查询、远程资源、分享和 AI 等仍可能联网。不要同时安装同名 npm 插件。

## 来源与维护

源自 [backnotprop/plannotator v0.29.47](https://github.com/backnotprop/plannotator/releases/tag/v0.29.47)，固定 [49e02528a321598415cc82ee7446d8192a4e50f3](https://github.com/backnotprop/plannotator/tree/49e02528a321598415cc82ee7446d8192a4e50f3)。保留 [MIT](LICENSE-MIT) 与 [Apache-2.0](LICENSE-APACHE) 及原作者声明。本仓为独立快照。

依次整合 001 去遥测、002 回归、003 原生安装替代版、004 OpenCode 本地插件、005 双版本、006 配置合并。交付前的产品树为 `09758215ec724c05b877d1fa179fc1d9d8c30721`。新增内容为本入口、原 README 副本与 [内部打包材料](internal-006/BUILD.md)。[相对上游的文件差异](internal-006/CHANGES.txt)。保留原工作流供查阅，仓库 Actions 已关闭，启用前须审查发布和凭据配置。


Dependabot 和 Renovate 配置以非活动模板保存在 internal-006/automation/，避免自动创建更新分支。

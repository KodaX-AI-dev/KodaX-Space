# F150 — Linux arm64 发布包测试指南

设计：[F150](../features/v0.1.47.md#feature_150-linux-arm64-release-packages-for-glibc-228)。随 0.1.47-rc.5 发布，这是第一个带 Linux arm64 包的版本。

## 前置条件

- 一台 aarch64 Linux 机器或虚拟机，参考目标为 Anolis OS 8（glibc 2.28）；另备一台较新的 arm64 发行版（如 Ubuntu 22.04 / 24.04）做对照。
- 从 [v0.1.47-rc.5 Release](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.47-rc.5) 下载 `KodaX-Space-0.1.47-rc.5-arm64.AppImage`、`KodaX-Space-0.1.47-rc.5-arm64.deb` 和 `latest-linux-arm64.yml`。
- AppImage 需要 `libX11-xcb` 与 `fuse-libs`，以及非特权用户命名空间；缺少后者时以 `--no-sandbox` 启动。Anolis OS 8 没有 `dpkg`，只能用 AppImage。
- 本地没有 arm64 机器时，构建、glibc 审计与成品验收以发布工作流在 `ubuntu-24.04-arm` runner 上的结果为准；本指南的人工场景需要有机器时补做。

## 自动化覆盖

| 范围                                                                          | 位置                                                                                                        |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 原生 arm64 构建、glibc 2.28 重编译、ELF 审计、打包 smoke                      | `release.yml` → Build installer (ubuntu-24.04-arm)                                                          |
| 成品验收：渲染启动、通知、Partner 内置包、SDK 合约、历史恢复、F144 窗口化基线 | `release.yml` → Packaged acceptance (ubuntu-24.04-arm)                                                      |
| 发布资产必须含 arm64 的 AppImage、deb 与 `latest-linux-arm64.yml`             | 仓库根目录 `npm run test:release`（`scripts/test/prepare-release-files.test.mjs`、`ci-workflows.test.mjs`） |
| 飞书 CLI、node-pty 与 KodaX native 目录按 linux-arm64 校验                    | 同上（`scripts/test/smoke-pack-feishu-cli.test.mjs`、`feishu-cli-build-plan.test.mjs`）                     |

## 人工场景

### A. 包完整性

1. Release 资产里有上面三个文件；GitHub 资产页的 SHA-256 与 `sha256sum` 的结果一致。
2. `latest-linux-arm64.yml` 的 `version` 为 `0.1.47-rc.5`，`files` 引用的文件名与下载的一致。
3. `file KodaX-Space-0.1.47-rc.5-arm64.AppImage`（或解包后的 `kodax-space`）显示 `ARM aarch64`。

### B. 安装与启动

1. Anolis OS 8 arm64：`chmod +x` 后运行 AppImage，窗口出现，版本徽标显示 0.1.47-rc.5，Runtime Host 启动并连接。
2. 未安装 `libX11-xcb` / `fuse-libs` 时运行 AppImage：给出明确的挂载或加载错误，装上后可启动。
3. 有 `dpkg` 的 arm64 系统：`sudo dpkg -i KodaX-Space-0.1.47-rc.5-arm64.deb` 后应用菜单出现 KodaX Space；`dpkg -r` 卸载后数据目录保留。
4. 对照：同一个 AppImage 在 Ubuntu 22.04 / 24.04 arm64 上启动。

### C. 运行时原生组件

1. 新建会话并发送一条消息：Host 启动，模型回复（KodaX 的 `linux-arm64` native）。
2. 打开 Artifact 或 Partner 知识索引：SQLite 目录可用，没有 `better-sqlite3` 加载错误。
3. 打开内置终端并执行一条命令：`node-pty` 正常。
4. 设置 → 模型与服务商 保存一个 Key：系统钥匙环可用时写入，不可用时按既有规则回退并说明来源。
5. Wayland 会话中启动：窗口能显示、能输入；有花屏或无法输入时记录 `--disable-gpu` 对照。
6. 设置 → 安全与沙箱 的 doctor 状态与运行命令工具时活动条的沙箱标记一致。

### D. glibc 下限

1. 在 Anolis OS 8 上完成 B、C：任何 `version 'GLIBC_2.29' not found`、`GLIBCXX_3.4.26` 之类的报错都算失败。
2. 解包目录里对 `kodax-space` 与 `app.asar.unpacked` 下的 `.node` 文件执行 `ldd`，没有 “not found”。

### E. 自动更新

- rc.5 是第一个 arm64 版本，没有更早的 arm64 安装可供升级。下一个 arm64 版本发布时验证：rc.5 的 AppImage / deb 安装版在 设置 → 关于 → 软件更新 中能发现新版本并完成更新（electron-updater 读取 `latest-linux-arm64.yml`）。

### F. 性能

- 冷启动时间与同配置的 x64 机器相比没有数倍差距；长会话滚动和终端输出流畅。记录数据，不设硬阈值。

## 失败处理

- AppImage 无法启动且终端提示缺库：安装 `libX11-xcb` 与 `fuse-libs`。
- 启动时报 GLIBC 或 GLIBCXX 版本错误：保留 `ldd` 输出，这是发布阻塞问题。
- 界面可用时导出诊断 ZIP（设置 → 故障排查）；不可用时收集 `~/.kodax` 下的日志，连同 `uname -a`、`ldd --version` 反馈。背景见 [Anolis OS 8 兼容性调研](../research/kodax-space-anolis-8-compatibility.md)。

## 类型覆盖

正向 A、B1、C；边界 D；负向 B2；UI C5；性能 F；安全 A1（下载校验）、B1（以非特权用户运行，不用 root）；兼容性 B3、B4、C4、C5、E。

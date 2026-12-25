# Raylane 日常切换与发布清单

[English](./raylane-adoption-plan.md)

**首个里程碑**是完成第 1～4 节和第 5 节的分支整合、工作目录独立，再转到 Raylane 内继续开发、修复问题和准备发布。历史会话单独迁移，不阻塞切换。在最后一节验收通过前保留旧安装。

空框表示结果仍需确认，部分功能已有实现。勾选时记录版本、环境和实际结果。清单本身不授权导入账号、发布、推送或删除。

## 核对基线 · 2026-12-25

分支处理、测试证据和开发基线见[第一阶段决策记录](./phase-one-decisions.zh-CN.md)。下方个人使用验收单独跟踪各设备的任务。

- [开源协作与发布计划](./open-source-release-architecture.zh-CN.md)记录了已确认的方向、npm 查询结果和换机步骤。当前仍从 `develop` 开分支，单主干切换尚未执行。
- 归档基线为 `develop` 的 `a92b23aa`。`main` 和 `develop` 分别有 1 和 109 个独有提交。先核对远端品牌清理分支 `8493e7b4` 和本地迁移测试 `48ac4519`。
- [x] `feat/raylane-client-ui` 已通过 `78af62f4` 合入，远端分支已删除。
- 之前的 Windows 主机仍保留本地 `feat/raylane-client-ui` 与 `feat/raylane-migration`，后者当时与 `develop` 一致。本次核对的主机没有这两个本地分支，当前仓库有独立的 `.git` 目录。
- 据原主机记录，`E:\Program\Raylane` 已安装 Client `0.1.0-local.34` 和 Server `0.1.0-local.36`，当时本机接口返回 HTTP 200。本次核对的主机没有该安装目录及下述测试报告，账号盘点亦沿用原记录，需回原机复核。

## P0 · 切换日常开发

### 1. 订阅和模型

上次记录显示签名问题已修复，识别到 7 个供应商配置文件和 12 个登录状态文件。导入前先复核以下起点。

- [ ] 在控制中心审批后完成受保护的供应商导入，确认目标 Server 身份保持不变。
- [ ] Codex 当时已认证，验证真实对话和额度。
- [ ] Antigravity 当时已启用，迁移账号和登录状态，确认原个人订阅、模型和额度。
- [ ] Claude (CoByte) 已导入配置，完成认证并启用。
- [ ] Colab 已导入配置，完成认证并启用。
- [ ] FableAI 已导入配置，完成认证并启用。
- [ ] 默认 Claude 当时未认证，核对重复实例后决定是否保留。
- [ ] 逐个核对模型列表、自定义模型与思考强度。
- [ ] 验证额度、用量统计与刷新机制，每个实际使用的供应商至少完成一次真实对话。

### 2. 开发环境

- [ ] 导入项目目录和配置，逐项核对项目与本地工作树的关联。
- [ ] 核对 MCP、Skills、插件、默认模型和协作模板。
- [ ] 核对快捷键、外观、语言和个人偏好。
- [ ] 核对自动化和定时任务，避免两个 Server 重复执行。
- [ ] 新建会话，确认能够读取项目指令和开发上下文。
- [ ] 核实 Git 作者和提交者均使用 `imTingFeng`，不带公司邮箱。

### 3. 真实开发验收

通过[日常开发记录](./raylane-daily-use.md)定位入口。新 Server 和旧安装分别使用独立数据目录。

- [ ] 创建真实项目和开发会话，验证文件读写和终端命令。
- [ ] 查看 Git 差异，在获得相应授权后验证提交与推送。
- [ ] 验证子任务、子会话、并行协作、审批、停止、重试与恢复。
- [ ] 执行中关闭 Client，确认 Server 继续运行，重开 Client 后接回正在执行的任务。
- [ ] 验证电脑重启后的恢复。
- [ ] 在 Raylane 内完成一次完整的实际开发需求并记录结果。

## P1 · 工程迁移收尾

### 4. 改名回归

原记录称首批 6 个改名失败已修复，另发现 6 个。此前超时的 860 个文件已低并发重跑，其中 342 个失败在旧版本同名测试中也能复现。将这些历史失败与确认的改名回归分开记录。

原机报告位于 `%LOCALAPPDATA%\Temp\raylane-recheck-359cc97b\original-95.csv` 和同目录的 `retry-failures.csv`。

- [ ] 修复 5 个 TypeScript / Swift 配对协议固定样本，验证 iOS、桌面端和 Server 互操作。（2026-12-25 Windows，`fix/raylane-rename-regressions`：已同步更新 `packages/surface-bridge/src/remote.test.ts`、`ios/Tests/RaylaneCoreTests/GoldenVectorFixture.swift` 及 APNs `raylane.push.v1` 跨端样本；TS 侧 9 个相关测试文件 82 用例全过，TS/Swift 24 项 Track 0 向量与 APNs 密文字节级一致；待 macOS 实跑 `swift test` 最终勾闭。）
- [x] 修复 GitHub 仓库解析中 1 个用户名大小写规范化断言。（2026-12-25 Windows，`fix/raylane-rename-regressions`：`packages/source-control-github/src/server/gitHubRepositoryResolution.test.ts` 18/18 通过。）
- [ ] 处理 Windows 符号链接权限导致的失败，重跑受影响专项测试并分类登记剩余历史失败。（2026-12-25 Windows，`fix/raylane-rename-regressions`：已为 `DesktopClientSettings.test.ts`（并修复其 Windows `readLink` 路径分隔符断言）、`importer.test.ts`、`ExternalTunnelService.test.ts`、`externalTunnelLauncher.test.ts` 补齐 `symlinksSupported` 保护；前三份专项测试 35/35 全过，`externalTunnelLauncher.test.ts` 中涉及改动的 `Round-3 Finding 2` 单独复跑通过（16.3s），`externalTunnelLauncher.ts` 相对 `develop` 无改动，先前 14 项超时确认为本机慢启动 shell 环境问题而非新增回归；原机 CSV 历史失败分类待回原机补登。）

### 5. 分支和工作目录

**保护 Git 公共目录。** 原机的 `E:\Raylane` 依赖 `E:\CoByte\.git`。在原机用 `git worktree list` 和 `git rev-parse --path-format=absolute --git-common-dir` 复核。只要还有工作树依赖它，就不能删除 `E:\CoByte`。

- [x] 已确认远端 `origin/develop` 的 `a92b23aa` 包含改名修复分支末次提交 `e17be2c4`。平台验证继续按第 4 节跟踪。
- [ ] 确认远端已包含修复分支后再清理。原机的两个本地功能分支删除前分别复查是否有独有提交。
- [ ] 将 `E:\Raylane` 整理为独立主仓库，复核历史、远端、本地改动和工作树依赖。
- [ ] 检查 `E:\CoByte-resume` 和临时工作树，仅清理确认不用且获批的对象，统一后续开发分支和工作树路径。

### 6. 品牌更名收尾

- [ ] 排查运行时旧名、仓库地址、旧 GitHub 用户名、CLI 命令、环境变量和配置目录。
- [ ] 检查 Windows 启动器、快捷方式、卸载信息、安装包名称、图标与版本信息。
- [ ] 检查 GitHub Actions、主分支发布配置、README、开发文档与安装说明。
- [ ] 核实迁移与恢复路径后清理不再需要的兼容逻辑，保留历史提交与设计归档。

## P1 · Client 初版验收

对照[工作区设计](./raylane-workspace-design.zh-CN.md)逐项检查实际 Client，区分尚未实现与已有实现待验收。

### 7. 主界面与交互

- [ ] 核对左侧项目树、会话列表与任务状态。
- [ ] 验证 Git 风格主会话时间线、分支、缩略地图和子会话的展开、折叠与定位。
- [ ] 验证输入框上方的实时任务托盘、子会话独立小窗和右栏固定。
- [ ] 用 `/side` 只读提问并回传主会话，验证主会话和子会话草稿独立。
- [ ] 忙碌时验证消息排队、插队和撤销，异常时验证恢复、重试及切换备用模型。
- [ ] 检查普通确认与高风险审批的分层展示、全局命令面板 `Ctrl+K` 和全页设置。
- [ ] 断线后恢复连接并确认草稿保留。

### 8. 右侧工作区

- [ ] 查看当前任务概览、Git 文件改动和差异。
- [ ] 在获批测试范围中验证暂存、单文件回滚、提交和 PR。
- [ ] 验证多标签终端和后台长时间进程管理。
- [ ] 固定和切换子会话，预览附件、图片和 HTML。

### 9. 模型和额度

- [ ] 检查主模型和协作方式统一入口、模型搜索与思考强度。
- [ ] 验证多供应商额度环、周额度与五小时额度双环、Gemini 多组额度。
- [ ] 验证首个 Token 耗时（TTFT）、总耗时、吞吐和缓存统计。
- [ ] 隐藏及恢复额度，检查刷新失败状态、多账号切换和模型偏好持久化。

## P2 · AI 协作

### 10. 协作策略与自动分工

- [ ] 验证自动协作、指挥官、仅当前模型三种模式以及 L0、L1、L2 分层协作。
- [ ] 根据需求判断是否复用已有负责人，按上下文相关性恢复子会话。
- [ ] 验证并行执行、异步回执、独立复核、返工与结果汇总。
- [ ] 编辑模板中的模型、思考强度与角色，验证保存、复制与应用。
- [ ] 用同规格任务对照真实调用成本和速度，核验多级 AI Review 回传及过期结论处理。

### 11. 长期助手与记忆

- [ ] 支持多个助手，各自具有独立身份、模型偏好、记忆与上下文范围。
- [ ] 关联助手和普通会话，支持助手与项目多对多绑定以及无项目会话。
- [ ] 验证任务接管、续接与移交，压缩后保留目标、决策和任务关系。

### 12. 主动工作

- [ ] 支持定时、事件与条件触发，监控邮件、新消息和仓库更新，提醒进度与阻塞。
- [ ] Server 先轻量检查，无变化保持静默，去重并防止重复执行。
- [ ] 验证失败重试、断线恢复、自动执行权限和费用预算。
- [ ] 验证规则创建、编辑、暂停、恢复和删除。

## P2 · 安装与远程连接

### 13. Windows Client / Server 独立运行

按 [Windows 安装验收清单](../../openspec/changes/windows-component-installation/acceptance.md)区分隔离检查与干净系统实测。

- [ ] 在干净 Windows 环境分别验收仅装 Client、仅装 Server 和组合安装。
- [ ] 独立更新 Client 时 Server 任务不中断，独立更新 Server 时保留配对和数据。
- [ ] 验证开机自启、登录启动、托盘、停止、重启和退出。
- [ ] 验证安装取消、修复和回滚，卸载后重新安装并打开保留的用户数据。

### 14. 远程访问与 WebRTC

- [ ] 实测本机与家中电脑互连，切换 LAN、WebRTC 和 Relay，记录 P2P 直连成功率与延迟。
- [ ] 验证网络中断自动恢复和 Relay 不可用时的降级。
- [ ] 远程访问项目、会话和终端，验证多主机切换。
- [ ] 用 macOS 浏览器连接 Windows Server，验证 iPhone 在 Wi-Fi 和蜂窝网络间切换。

### 15. Bot 与外部渠道

- [ ] 实连 QQ 官方机器人，验证私聊和群聊任务派发、消息端审批与任务回执。
- [ ] 按需联调飞书、钉钉、Telegram 和企业微信。

## P3 · 多平台与正式发布

按[正式迁移与发布清单](./raylane-cutover.md)核对前置条件和回退路径。发布标签、分发和正式发布需分别获得授权。

### 16. iOS App 更名与发布

- [ ] 在 Apple Developer 注册 `eat.didyou.raylane`，配置通知服务、Widget 和分享扩展。
- [ ] 核对 App Groups、Keychain、推送权限并创建 App Store Connect 应用记录。
- [ ] 在 macOS 编译并测试 Swift，生成 Xcode 项目并构建模拟器版本。
- [ ] iPhone 真机验收配对、Face ID、消息流、终端、审批、附件和推送。
- [ ] 验证 Live Activity、Widget 和分享扩展，完成 TestFlight 打包与实际使用测试。

### 17. macOS 客户端

- [ ] 分别构建 Apple Silicon arm64 和 Intel x64 安装包，检查独立架构，完成签名和公证。
- [ ] 验证输入法、剪贴板、休眠唤醒、重连、离线插件安装和自动更新。
- [ ] 验收 Windows 和 macOS 高刷新率交互。

### 18. npm 包与插件

- [ ] 按[注册表查询记录](./open-source-release-architecture.zh-CN.md)核对 `raylane`、`@raylane` 和两个 SDK 的实际权限。公开查询没有确认归属或可注册性。
- [ ] 验证 CLI 和 SDK 包内容、受信任发布配置和来源证明。保持工作区包私有，发布需单独批准。
- [ ] 用正式签名重新生成插件目录，验证在线安装和离线加载。

### 19. GitHub 切换与发布体系

- [ ] 按[分阶段计划](./open-source-release-architecture.zh-CN.md)复核分支、开源治理与 CI。获批后经 PR 切换到受保护的单主干 `main`。
- [ ] 验证 `raylane.didyou.eat` 的安装脚本、下载镜像、私有更新中继和插件目录。
- [ ] 验证 Windows 可选组件安装器，特别是仅装 Client 的远程连接。跟进 SignPath 申请和 Apple 签名、公证。
- [ ] 先验证旧版本升级、通道隔离和产物校验，获批后再分别发布 GitHub Release、npm 包和 TestFlight 构建。

## 最后一步 · 退出 CoByte

- [ ] 确认订阅正常、真实开发验收通过、重要记录已保留、Git 仓库已独立。
- [ ] 获批后关闭旧版自启动并停止旧 CoByte Server。
- [ ] 归档备份旧程序和数据，确认备份可恢复且不再需要回退后，再单独决定是否卸载。

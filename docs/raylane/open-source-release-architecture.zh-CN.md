# Raylane 开源协作与发布计划

[English](./open-source-release-architecture.md) · 2026-12-25 · `imTingFeng/Raylane`

切换获批并完成前，遵守 [AGENTS.md](../../AGENTS.md) 和[现行开发流程](../../.agents/skills/raylane-dev-workflow/SKILL.md)。托管权限、CI 设置、签名和发布单独验收。

## 1. 已确认的方向

[第一阶段决策记录](./phase-one-decisions.zh-CN.md)细化了以下方向，并区分已有检查和待办事项。首次切换与日常 PR 均在评审和维护者确认后压缩合并。

- **协作方式**最终收敛到单主干 `main`。包括维护者在内，日常改动都走短分支、PR、CI 必检、Squash Merge。切换前仍从 `develop` 开分支。
- **正式域名**使用自有域名下的 `raylane.didyou.eat`。部署方式和下载路径尚待落实。
- **Windows** 主推[可选组件安装器](./windows-component-preview.md)。必须能只装 Client 作为连接入口，直接连接已有 Server。同时保留只装 Server 和两端同装。
- **签名**需核实 Apple Developer 权限。Windows 拟使用 [SignPath Foundation](https://signpath.org/)。审批和签名均待验证。
- **npm** 后续需要处理，先分别核实 CLI 包名和组织归属。暂缓实际改造、账号变更和发布。

## 2. 换设备接手

| 2026-12-25 快照                                   | 核对重点                                                                                                                        |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `origin/main` · `45227469`                        | 默认分支，仍是 CoByte。独有 1 个修正 CI 仓库所有者的提交，整合时保留其意图。                                                    |
| `origin/develop` · `a92b23aa`                     | Raylane 集成基线，相对 main 独有 109 个提交。两边已分叉。                                                                       |
| `origin/chore/raylane-brand-cleanup` · `8493e7b4` | 从 `25274c87` 分出，10 个独有补丁涉及 349 个文件。先看品牌清理、Windows 测试、Chromium 隔离及尚未通过的测试记录，避免重复修改。 |
| `chore/test-selective-migration` · `48ac4519`     | 原机独有。2026-12-26 接手机未找到此提交，按 A02 单独恢复验证。                                                                  |
| `origin/chore/archive-release-plan` · `189d2809`  | 从 `a92b23aa` 分出，包含首次归档 `0b5eff19`。按 A01 核对与品牌审计重叠的三个文件。                                              |

先确认工作区干净、`origin` 指向 `imTingFeng/Raylane`，再抓取远端。使用离线包时先按随包说明恢复。

```sh
git status --short --branch
git remote -v
git ls-remote --symref origin HEAD "refs/heads/*"
git fetch origin
git rev-list --left-right --count origin/main...origin/develop
git log --oneline origin/develop..origin/main
git cherry -v origin/develop origin/chore/raylane-brand-cleanup
git branch -a --contains 48ac4519
```

归档时左右计数为 `1 109`，换机后以重新核对的结果为准。只从 GitHub 克隆可能找不到测试提交，先检查交接包。两个待复核分支分开审查。不要把本机运行数据、凭据或已安装程序混入交接包。

## 3. npm 查询记录

2026-12-25 匿名查询 [npm 公共注册表](https://registry.npmjs.org/)，`raylane`、`@raylane/cli`、`@raylane/plugin-sdk`、`@raylane/plugin-ui-renderer` 和 `/-/org/raylane/package` 均返回 HTTP 404。`/-/v1/search?text=raylane&size=5` 返回 0 条。**能否注册、组织归谁、是否有发布权限均未确认。**

- CLI 首选 `raylane`，构建入口为 `scripts/build-npm-launcher.ts`。若受阻，可评估 `@raylane/cli` 或 `raylane-cli`，保留命令名 `raylane`。改名需另行确认。
- 登录后核对 npm 账号、双重验证、组织成员和权限。确有需要且获批后再创建组织。工作区包保持私有。执行 `node scripts/verify-public-sdk-pack.ts` 验证 SDK 待发布包，该命令仅做检查。
- 核对受信任发布绑定的仓库、工作流与环境。CLI 对应 `release.yml` / `production`，SDK 对应 `publish-sdk.yml` / `npm-sdk-publish`。验证来源证明，在干净环境安装 CLI 包并检查版本。首次发布需单独获批。

## 4. 仓库检查与改进建议

以下为建议方案。复核品牌清理分支后，再确认哪些问题仍然存在。

按用途复核[全部 22 个工作流](../../.github/workflows)。停用前先查调用方和替代测试覆盖。

| 分类           | 工作流                                                                                                                                                                                                       | 核对重点                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| PR 验证        | `ci.yml`, `agent-context-budget.yml`, `ios-swiftpm.yml`                                                                                                                                                      | 已有 `Check` 汇总，lint 已运行 i18n 检查。建议补入扩展边界、零遥测和 PR 标题校验，核对路径过滤与跳过条件。 |
| 发布           | `release.yml`, `release-desktop.yml`, `publish-sdk.yml`, `release-ios-native.yml`                                                                                                                            | 将现有直推 `git push origin HEAD:main` 改为 Release PR。验证 Windows 组件构建、签名、校验和与来源证明。    |
| 辅助工具       | `windows-tests.yml`, `thread-transfer-report.yml`, `pr-size.yml`, `issue-labels.yml`, `stale-needs-more-info.yml`, `publish-aur.yml`                                                                         | 保留有用的报告和分类流程，评估哪些 Windows 测试已可稳定用于 PR。                                           |
| 评估合并或退役 | `pr-vouch.yml`, `issue-vouch.yml`, `pr-limits.yml`, `desktop-macos-preview.yml`, `desktop-macos-preview-publish.yml`, `web-preview.yml`, `mobile-ios-shell.yml`, `release-mobile-ios.yml`, `pr-targeted.yml` | 删除前逐项核实上游审核规则、预览使用者、移动端壳工程依赖和定向测试覆盖。                                   |

- 复核继承的贡献规则、`VOUCHED.td`、`TRIAGE_EXEMPTIONS.td`、Issue 与 PR 模板。建议补齐行为准则、CODEOWNERS、Dependabot、发布分类、变更日志和私密漏洞报告入口。核实密钥扫描、推送保护和依赖审查是否可用。
- 在中英文 README、两份安全策略、`TRADEMARK.md`、`docs/operations/03_release.md` 和两个安装脚本里核查旧域名、标识、安全联系地址和 CLI 示例。公开指南移除本机个人信息。旧 `COBYTE_*` 配置名与仓库后台协调迁移，核对 Clerk、Vercel、Discord 和 AUR 步骤用途。
- 当前[发布工作流](../../.github/workflows/release.yml)可手动选择 Preview、Stable、Beta、Internal。标签触发排除了 Beta，当前没有定时触发器。清理前核对旧 nightly 分支逻辑。Beta 和 Internal 会将桌面补丁号加一，再附加通道、日期和运行编号。

## 5. 版本与分发建议

在 `0.x` 阶段采用语义化版本，单独管理本地版本。组件升级、SDK 契约和迁移兼容性稳定后再考虑 `1.0.0`。保留 `databaseMigration` 降级保护。选下一个版本前要测试从已有 `v0.1.0-preview.*` 和 `v0.1.0-plus.*` 升级。先前举例的 `v0.1.0-beta.1` 在语义化版本排序中低于 `v0.1.0-preview.27`，未将它定为升级目标。

| 通道            | 建议目标                                                                               |
| --------------- | -------------------------------------------------------------------------------------- |
| Stable 正式版   | `vX.Y.Z`、GitHub Latest、npm `latest`                                                  |
| Beta 公测版     | `vX.Y.Z-beta.N`、GitHub 预发布、npm `next`，用户主动选择更新                           |
| Internal 内测版 | 通过[内部更新中继](../../infra/internal-release-relay/README.md)分发，与公开更新源隔离 |

建议在 GitHub Releases 保存公开安装包、校验和与构建证明。自有服务器可用 `RAYLANE_RELEASE_BASE_URL` 将同一份已校验产物镜像到 `https://raylane.didyou.eat/releases/`。建议 `/install.sh` 和 `/install.ps1` 同步对应标签的脚本，`/plugins/` 提供签名插件目录，`/updates/` 提供受保护的内测更新，`/` 放下载页和文档。对外公布前先验证 DNS、TLS、校验和与镜像不可用时的回退。

| 平台          | 建议产物与验收                                                                                                                                  |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows x64   | `vp run dist:components:win:x64`。验证三种安装组合、无本地 Server 时的远程配对、增删组件、修复和角色独立升级。后续评估 WinGet、Scoop 和 arm64。 |
| macOS         | arm64 优先，x64 可选，分别签名、公证，独立生成 DMG/ZIP。评估 Homebrew。                                                                         |
| Linux         | 验证 x64/arm64 的 AppImage、deb 和 CLI 压缩包。单独评估 AUR。                                                                                   |
| CLI 与 Server | 测试 npm 启动器、独立压缩包和快捷安装脚本。评估 GHCR 多架构镜像。                                                                               |
| Web 与 Remote | 验证浏览器和 PWA 连接已有 Server 及远程重连，单独评估静态托管。                                                                                 |
| 原生 iOS      | 核实 `eat.didyou.raylane` 与三个扩展。TestFlight 和 App Store 独立于桌面端发布。                                                                |

## 6. 建议执行顺序

第 0 阶段对应 A01–A04，第 1 阶段对应 A05 和拟议的 A08 切换。并行启动 A06 插件审查和 A07 全新环境验证，进入第 2 阶段前两项均须通过。主干切换时机单独确认，保留现有 CoByte 远程连接。

- [ ] **0 · 核对差异。** 重做第 2 节检查，分别审查品牌清理和迁移测试，复现未通过的测试。
- [ ] **1 · 开源治理与 CI。** 拆分小 PR，处理现有发布流程直推，验证必检项后启用保护。获批后通过评审过的 PR 整合分叉历史。同步更新分支规则、开发技能、工作流过滤和扩展边界检查基线。验证主干保护、`Check` 必过、禁直推和强推、Squash Merge。依赖和恢复路径核实前保留 `develop`。
- [ ] **2 · 发布演练。** 核实 npm 权限和包内容，评估用 Release Please 或 Changesets 管理版本与变更日志 PR。先做不发布的构建演练，验证升级路径、签名、校验和、来源证明和 CLI。保留签名要求。打标签、发布 GitHub Release、发布 npm 包和上传 TestFlight 均需明确批准。
- [ ] **3 · 域名和分发。** 测试镜像、快捷脚本、私有中继和签名插件目录。基础产物通过安装测试后再扩展包管理器。
- [ ] **4 · 平台发布。** 跟进 SignPath、Apple 签名配置、TestFlight 和官网文档。验签前不对外承诺已签名。

本机验收与回退另见[接入清单](./raylane-adoption-plan.zh-CN.md)和[切换与恢复指南](./raylane-cutover.md)。

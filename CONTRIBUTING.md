# 贡献指南

感谢你对 page-pet 的兴趣。本文档是本项目的协作约定：分支策略、提交规范、PR 流程与计划工具链。参与贡献即表示同意遵守 [行为准则](CODE_OF_CONDUCT.md)。

> 当前状态：项目处于设计阶段，由维护者主导推进。文档评审通过后进入脚手架阶段，届时本文的工具链部分会随脚手架一并落地。

## 计划工具链（脚手架阶段落地）

| 事项 | 选型 |
| --- | --- |
| 语言 | TypeScript（strict 模式） |
| 运行时/包管理 | Node.js 20+，pnpm |
| 构建 | Vite（library 模式），产出 ESM / CJS / IIFE（一行 script 用）三份构建 |
| 测试 | Vitest（单元）+ Playwright（真实页面注入测试） |
| 代码规范 | ESLint + Prettier |
| 版本与变更 | 语义化版本（SemVer）+ [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 格式的 CHANGELOG.md |

## 分支策略

- `main`：受保护分支，始终保持可发布状态，只接受 PR 合并，不直接推送
- 功能分支：从 `main` 切出，命名 `feat/<简述>`；修复用 `fix/<简述>`；文档用 `docs/<简述>`
- 一个分支只做一件事；分支生命周期尽量短，及时同步 `main`

## 提交规范

遵循 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/)：

```text
<type>(<scope>): <简述>

[可选正文]
```

常用 type：

| type | 用途 |
| --- | --- |
| `feat` | 新功能 |
| `fix` | 缺陷修复 |
| `docs` | 仅文档变更 |
| `refactor` | 重构（不改外部行为） |
| `perf` | 性能优化 |
| `test` | 测试相关 |
| `build` / `ci` | 构建与持续集成 |
| `chore` | 其他杂项 |

示例：`feat(sensing): 自动感知增加导航栏元素分类`

## PR 流程

1. 先开 Issue 描述问题或想法（缺陷用缺陷模板，功能用功能请求模板），对齐方向后再动手
2. 从 `main` 切分支开发，本地通过 lint 与测试
3. 提交 PR，按 PR 模板填写：变更说明、类型、测试方式、检查清单
4. 评审通过且 CI 全绿后合并（Squash 合并，保持主线历史整洁）
5. **文档同步**：功能或接口变更必须在同一个 PR 里更新对应文档（`docs/` 与 CHANGELOG 的 Unreleased 段），文档与代码一起评审、一起合入

## 发版流程

1. 将 CHANGELOG 的 Unreleased 段整理为新版本段落，确定版本号（SemVer：不兼容变更升 MAJOR，新功能升 MINOR，修复升 PATCH）
2. 在 `main` 上打 tag `v<版本号>`，CI 自动构建并发布 npm 包与 CDN 产物
3. 在 GitHub Releases 发布版本说明（内容取自 CHANGELOG）

## 提问与讨论

- 用法与设计讨论：GitHub Discussions（开启后）或 Issue
- 安全问题：不要用公开 Issue，按 [安全政策](SECURITY.md) 私下报告

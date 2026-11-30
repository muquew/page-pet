# 变更日志

本项目的所有重要变更都记录在此文件中。

格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### Added

- 项目文档集：产品定义、技术方案、竞品调研、开发路线图
- 规范文档：仓库目录结构、宠物资产包格式、动作词表、宿主配置与技能定义格式
- 仓库规范文件：README、LICENSE（MIT）、贡献指南、行为准则、安全政策
- GitHub 模板：Issue 模板（缺陷报告、功能请求）与 PR 模板
- 工程脚手架：TypeScript + Vite（ESM/CJS/IIFE 三产物）+ Vitest 冒烟测试 + GitHub Actions CI；运行时入口骨架（init/destroy/on/do，挂载空覆盖层）
- P0 运行时：资产包加载与校验、Canvas 精灵动画渲染、状态机与决策器、重力与运动系统、点击/拖拽/甩飞互动、宿主事件（init/click/sleep/destroy）；内置占位宠物 default-cat
- P1 自动感知：元素扫描与分类、几何表（平台/可爬面）、平台站立与攀爬、元素跟随与点击围观、禁区过滤、data-pet 标记通道；Playwright 端到端回归入仓
- P2 技能与 API：数据驱动技能系统（定义/注册/冷却）、四类粒子特效、元素受击效果（震/光/翻/弹，用后无残留）、说话气泡与 say()、内置技能 sparkle、宿主联动示例（支付成功→庆祝）、API 参考文档
- 项目方向变更：路线图改写为终局蓝图——不再分阶段稀释为缩水版 v1，直奔完整终局形态持续推进；版本号随能力块落地递增（0.x），1.0 只在全部能力块验收通过时授予

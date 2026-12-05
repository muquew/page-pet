# 交接文档

本文档记录 page-pet 项目从立项到当前状态的全部关键事实，供任何接手者（人或 AI）在不依赖历史对话的情况下完整续接。最后更新：2026-12-05。

## 1. 项目是什么

零改造接入的网页宠物引擎：任意成品网站加一行 script（或 npm import），页面里就多一只满视窗活动的宠物。宠物自动感知页面元素（站立、攀爬、围观），对滚动和点击作反应，能释放技能影响附近元素。引擎与宠物形象解耦：形象是独立的资产包（pet pack），技能是数据而非代码。

- 产品定义见 [PRODUCT.md](PRODUCT.md)，技术方案见 [DESIGN.md](DESIGN.md)，资产包规范见 [SPEC.md](SPEC.md)，终局蓝图与验收清单见 [ROADMAP.md](ROADMAP.md)。
- 终局形态决策（2026-11-30，维护者拍板）：不做分阶段稀释的弱化版 v1，直奔完整终局；"1.0" 只在蓝图全部能力块验收通过时授予。该条件已于 2026-11-30 达成，当前版本 **v1.0.0**。

## 2. 仓库与环境

- GitHub（公开）：https://github.com/muquew/page-pet ，账号 muquew，由维护者手动创建（自动化工具无权建仓）。
- 本地工作副本：开发机 `~/workspace/page-pet/`，分支 main，git 身份 Eli <muquew@muse.ai>。
- 工具链：Node ≥ 20、pnpm、TypeScript、Vite（全量 + slim 双构建）、Vitest、Playwright。
- 常用命令（仓库根目录）：

| 用途 | 命令 |
| --- | --- |
| 单元测试 | `pnpm test` |
| 类型检查 | `pnpm typecheck` |
| Lint | `pnpm lint` |
| 构建 | `pnpm build`（含 slim 产物） |
| 端到端 | `pnpm test:e2e`（先 build 再跑 Playwright） |
| 消费端验证 | `pnpm test:consumer`（pack → 安装 → ESM/CJS 加载 → 启动） |
| 宠物包校验 | `pnpm validate-pet` |
| 性能报告 | `pnpm perf` |

- 本地浏览器：Playwright + Chrome for Testing 位于开发机 `~/.cache/ms-playwright/`（chromium-1255）。开发约定：每个能力块交付前必须有真实浏览器截图并经人工目检，仅测试绿不算验收。

## 3. 文档地图

| 文档 | 内容 |
| --- | --- |
| [PRODUCT.md](PRODUCT.md) | 产品定义、成功标准 |
| [DESIGN.md](DESIGN.md) | 技术方案（自动感知为核心，标记为可选通道） |
| [SPEC.md](SPEC.md) | 宠物资产包格式与引擎行为规范（实现以此为准） |
| [API.md](API.md) | 宿主 API 参考（init/destroy/on/do、事件、配置） |
| [ROADMAP.md](ROADMAP.md) | 终局蓝图、逐块验收标准与判定、遗留项汇总 |
| [LANDSCAPE.md](LANDSCAPE.md) | 竞品/同类调研 |
| [DISTRIBUTION.md](DISTRIBUTION.md) | 分发：npm、CDN + SRI、React/Vue 封装、WordPress 插件、托管版 |
| [WORKSHOP.md](WORKSHOP.md) | 宠物工坊：单图成包、校验器、预览器 |
| [PERFORMANCE.md](PERFORMANCE.md) | 性能预算与实测报告 |
| [PRIVACY.md](PRIVACY.md) | 隐私审计（本地统计、零上报） |

## 4. 核心约定（不可破坏）

1. **坏配置静默不启动**：资产包或配置非法时，宠物不出现，宿主页面零影响、零报错。这是引擎的底线规则，任何改动不得破坏。
2. **宠物包格式**：每只宠物一个文件夹，含 `pet.json` + `sprites/<action>.webp`（单行横条精灵图、透明背景、朝右、全身入框）。动作词汇：idle / walk / run / sleep / fall / climb / react / dragged / skill-<name>；idle、walk、fall 必需，其余缺失时回退 idle。
3. **技能是数据**：技能定义（粒子、元素效果、连招）写在配置里，引擎只解释执行；宿主可仅通过 init 配置下发自定义技能，非法定义静默忽略。
4. **渲染器可替换**：精灵图（默认）、矢量、分层骨骼（木偶）、Live2D 适配接缝四条路径并存；Live2D 无宿主提供的 Cubism 运行时即静默回退（见遗留项）。
5. **零上报**：统计只存本地，代码内不得引入任何网络上报（有源码扫描断言守护）。

## 5. 建设历程（2026-11-30，一日建成 v1.0.0）

按能力块顺序交付，每块均通过 lint / typecheck / 测试 + 真实 Chromium 截图目检：

| 版本 | 内容 | 测试基线 |
| --- | --- | --- |
| v0.1.0 | 核心引擎：Loader、Web Component + Shadow DOM、状态机、视窗地板运动、点击/拖拽 | — |
| v0.2.0 | 几何感知：元素扫描、平台站立/沿边/攀爬、禁区、标记通道、失败降级地板模式 | — |
| v0.3.0 | 数据驱动技能（初版）、说话气泡、宿主 API 与事件 | 114 unit + 2 e2e |
| v0.4.0 | 行为满配：性格预设、心情/精力状态量、记忆系统、`getState()` | — |
| v0.5.0 | 技能补全：8 类粒子、7 类元素效果、连招（含 thunder） | 212 unit + 9 e2e |
| v0.6.0 | 多宠物：PetSession/单元架构，上限 5 只，宠物间互动 | 249 unit |
| v0.7.0 | 渲染器扩展：矢量（vector-cat）、9 层骨骼木偶（puppet-cat）、Live2D 适配接缝 | 296 unit + 12 e2e |
| v0.8.0 | 宠物工坊：validate-pet CLI、预览器、单图成包（色度抠图 + 姿势合成）、zip 导出 | 319 unit + 17 e2e |
| v0.9.0 | 宿主补全：可视化配置面板、四套联动模板、本地统计 | 337 unit + 24 e2e |
| v0.10.0 | 分发与底线：slim/full 双产物、React/Vue 封装、WordPress 插件、托管版远程配置、reduced-motion 冷静模式 | 349 unit + 32 e2e |
| v1.0.0 | 收尾清扫 + 终局验收 | **364 unit + 42 e2e，全绿（Chromium）** |

收尾阶段修过的一个真 bug：`pets/default-cat/pet.json` 里的旧版技能定义会静默覆盖内置连招定义，已改为定义式连招并加回归断言。另一个收尾项：同源 iframe 感知（递归深度 ≤ 3，内部元素换算到顶层坐标可站立，跨源静默跳过）。slim 产物 gzip 30,509 B，在 30,720 B 预算内。

## 6. 当前状态（2026-12-05）

- 版本 v1.0.0，功能冻结，无进行中的开发。
- GitHub 与本地一致：最终同步快照提交 `15d3623f`（196 个文本文件），此后仓库无新变更（本文档为其后第一笔）。
- 测试基线：364 unit + 42 e2e，仅在 Chromium 上验证（见第 8 节）。

## 7. 遗留项（如实清单，与 ROADMAP 一致）

1. **跨浏览器矩阵未测完**：仅 Chromium 实测；Firefox/WebKit 见第 8 节的中断记录。
2. **Live2D 仅接缝**：无真实 Cubism 运行时 + 授权模型，未在真模型上跑通；是否算"完成"需维护者表态，现状口径为"支持宿主接入"。
3. **npm 未发布**：包已达可发布验证（consumer 测试通过），无发布凭据，未执行 publish。
4. **WordPress 插件未实测**：zip 已产出，PHP 未在真实 WordPress 中运行（开发机无 php 环境）。
5. **三项数值化验证缺失**：语义分类准确率未在标注语料上统计；SPA/弹窗 300 ms 响应为设计目标、以行为断言代替秒表测量；多宠物 3 只 5 分钟浸泡未跑。
6. **宠物精灵图不在 GitHub**：连接器推送只支持文本文件，二进制素材走项目自身的包分发通道（sha256 校验），不要试图把 webp 塞进 git 推送。

## 8. 跨浏览器测试中断记录（2026-12-05）

当日启动 Firefox/WebKit 冒烟测试，**中途被叫停，未完成**。产物在本地工作副本 `hidden_files/cross-browser-2026-12-05/`（未入仓）：跨浏览器专用配置 `playwright.cross.config.ts`、运行日志、结果 JSON、失败截图。

已得到的部分结论：

- **Firefox：42 条中 39 通过、3 失败**，失败未诊断：
  1. `tap reacts, touch drag moves the pet, hit box stays fully on-screen`（移动触摸）
  2. `stats count interactions and persist on destroy`（本地统计持久化）
  3. `exits 0 for a pack served over HTTP`（工坊校验器，HTTP 托管包）
- **WebKit：未真正运行**。全部失败均为启动期错误 "Host system is missing dependencies to run browsers"——开发机缺 WebKit 的系统依赖，结果 JSON 里的数字无意义。续跑前先执行 `npx playwright install-deps webkit`（或按报错提示安装系统包）。

续跑方法：修好 WebKit 依赖后，用上述目录的配置分别以 `--project firefox` / `--project webkit` 重跑全套 e2e；先诊断 Firefox 的 3 条失败（看 `test-results/` 下对应目录的 error-context.md 与截图），修复按第 9 节流程提交。

## 9. 协作与推送流程（重要，工具限制）

- **本地提交**：每个能力块/修复单独提交，Conventional Commits 风格，粒度为"一块能力"。本地提交不需要任何人确认。
- **推送 GitHub 只能走连接器快照推送**，且每次推送都会触发维护者的确认卡，必须维护者在场时批量进行。快照推送的硬限制：
  - 仅 UTF-8 文本文件；二进制文件传不了（见遗留项 6）；
  - 不能删除远端文件（删文件需在 GitHub 网页手动处理）；
  - 不能传输本地 git 历史，远端呈现为快照提交；
  - `.github/workflows/*` 推不上去，CI 配置（`ci.yml`）只存在于本地。
- 同步台账：开发机 `~/workspace/page-pet.muse-github-snapshot-sync.json`，记录每次快照推送的文件清单，推送前先读它确认增量。

## 10. 接手清单

1. 读 PRODUCT → SPEC → ROADMAP（验收清单与遗留项）→ 本文档。
2. `pnpm install` 后跑 `pnpm test && pnpm typecheck && pnpm test:e2e`，确认基线 364 + 42 全绿（Chromium）。
3. 如需继续跨浏览器工作，从第 8 节的中断点续跑。
4. 任何交付坚持：测试全绿 + 真实浏览器截图目检 + 本地提交；推送等维护者在场批量确认。

# page-pet

> 一行 script，给任意网站加一只会满页活动的宠物。

page-pet 是一个**零改造接入**的网页宠物引擎。宿主网站不需要改动任何原有内容，只要引入一行 script（或安装 npm 包），页面里就会出现一只宠物：它在视窗内自由移动，**自动识别页面元素**并把它们当作平台和障碍，对滚动、点击作出反应，还能释放技能、反作用于页面元素。

宠物形象与引擎解耦：引擎只认标准资产包，换一只宠物只是换一份素材。

## 核心特性（设计目标）

- **零改造接入**：一行 script 或 npm 安装，不改宿主页面任何内容，可随时下线
- **自动感知页面**：运行时自己扫描并理解页面结构，不要求宿主给元素加标记（标记仅为可选增强）
- **全视窗活动**：宠物在整个视窗内走、跑、爬、跳、睡，能站上按钮、标题、图片等真实页面元素
- **滚动与指针互动**：滚动时有惯性反应，可点击、可拖拽，会主动围观用户操作的元素
- **技能系统**：宠物技能带特效，并能让作用范围内的页面元素产生反应（抖动、发光、翻转等）
- **框架无关**：React / Vue / 原生 HTML 页面通吃，样式与逻辑通过 Shadow DOM 与宿主隔离
- **形象可替换**：宠物是标准资产包（manifest + 精灵图集），引擎与形象互不绑定

## 快速接入

一行 script：

```html
<script src="https://cdn.jsdelivr.net/npm/page-pet@0.9.0/dist/page-pet.slim.min.js"></script>
<script>
  PagePet.init({ pet: 'default-cat' });
</script>
```

npm：

```bash
npm install page-pet
```

```js
import { init } from 'page-pet';

init({ pet: 'default-cat' });
```

## 分发

引擎有多种等价接入方式：CDN 一行 script（slim 版 gzip 29.4 KB，带 SRI）、npm 包、React/Vue 组件封装、WordPress 插件、远程配置的托管模式；宠物包（二进制素材）走独立分发通道，不依赖 git 仓库。全部渠道、SRI 哈希与发布校验流程见 [分发](docs/DISTRIBUTION.md)；体积与长任务的实测数据见 [性能报告](docs/PERFORMANCE.md)；零上报的隐私立场见 [隐私审计](docs/PRIVACY.md)。

## 当前状态

🚧 **v0.9.0**：引擎、行为、技能、多宠物、四种渲染器、宠物工坊、配置面板与全部分发渠道均已建成并通过测试（单元 340+ 项、端到端 30+ 条）。开发步骤见 [路线图](docs/ROADMAP.md)。

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [产品定义](docs/PRODUCT.md) | 产品定位、目标用户、功能与非功能需求、成功标准 |
| [技术方案](docs/DESIGN.md) | 总体架构、接入/渲染/资产/行为/互动/技能的设计与选型 |
| [规范](docs/SPEC.md) | 仓库目录结构、宠物资产包格式、动作词表、宿主配置与技能定义 |
| [竞品调研](docs/LANDSCAPE.md) | 现有同类工作（看板娘、Shimeji、VS Code Pets 等）与差异化定位 |
| [开发路线图](docs/ROADMAP.md) | 开发阶段划分、每阶段交付物与验收标准、日常协作流程 |
| [创作者工具](docs/WORKSHOP.md) | 宠物工坊（一张图生成宠物包）、独立校验器与预览器的使用说明 |
| [分发](docs/DISTRIBUTION.md) | npm/CDN（SRI）/React/Vue 封装/WordPress 插件/托管版/宠物包独立通道 |
| [性能报告](docs/PERFORMANCE.md) | 包体积预算与重型页面长任务/帧率实测（`pnpm perf` 生成） |
| [隐私审计](docs/PRIVACY.md) | 引擎存什么、读什么、绝不做什么，与代码逐条对照 |
| [贡献指南](CONTRIBUTING.md) | 分支策略、提交规范、PR 流程、计划工具链 |
| [变更日志](CHANGELOG.md) | 版本变更记录（Keep a Changelog 格式） |
| [安全政策](SECURITY.md) | 漏洞报告方式与安全立场 |
| [行为准则](CODE_OF_CONDUCT.md) | 社区行为规范（Contributor Covenant） |

## 开发步骤（概要）

文档与规范 → 工程脚手架 → P0 运行时骨架（能走、能待机）→ P1 自动感知与元素互动 → P2 技能系统与宿主 API → v1.0 发布 → 持续迭代。详见 [路线图](docs/ROADMAP.md)。

## 许可证

[MIT](LICENSE)

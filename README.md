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

## 快速接入（规划中的 API，尚未发布）

一行 script：

```html
<script src="https://cdn.example.com/page-pet@0.1.0/dist/page-pet.min.js"></script>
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

## 当前状态

📐 **设计阶段**：项目文档集已建立，正在评审中，尚未开始编码。开发步骤见 [路线图](docs/ROADMAP.md)。

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [产品定义](docs/PRODUCT.md) | 产品定位、目标用户、功能与非功能需求、成功标准 |
| [技术方案](docs/DESIGN.md) | 总体架构、接入/渲染/资产/行为/互动/技能的设计与选型 |
| [规范](docs/SPEC.md) | 仓库目录结构、宠物资产包格式、动作词表、宿主配置与技能定义 |
| [竞品调研](docs/LANDSCAPE.md) | 现有同类工作（看板娘、Shimeji、VS Code Pets 等）与差异化定位 |
| [开发路线图](docs/ROADMAP.md) | 开发阶段划分、每阶段交付物与验收标准、日常协作流程 |
| [贡献指南](CONTRIBUTING.md) | 分支策略、提交规范、PR 流程、计划工具链 |
| [变更日志](CHANGELOG.md) | 版本变更记录（Keep a Changelog 格式） |
| [安全政策](SECURITY.md) | 漏洞报告方式与安全立场 |
| [行为准则](CODE_OF_CONDUCT.md) | 社区行为规范（Contributor Covenant） |

## 开发步骤（概要）

文档与规范 → 工程脚手架 → P0 运行时骨架（能走、能待机）→ P1 自动感知与元素互动 → P2 技能系统与宿主 API → v1.0 发布 → 持续迭代。详见 [路线图](docs/ROADMAP.md)。

## 许可证

[MIT](LICENSE)

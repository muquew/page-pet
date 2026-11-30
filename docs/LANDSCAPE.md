# 竞品调研

调研时间：2026-11-30。目的：确认"网页宠物"方向的现有工作、技术与工具，找出本项目的差异化位置。

## 1. 现有工作概览

### 1.1 看板娘类挂件：live2d-widget

- 代表项目：[stevenjoezhang/live2d-widget](https://github.com/stevenjoezhang/live2d-widget)（2018 年至今，博客圈广泛使用）
- 形态：一行 `<script>` 经 CDN 引入，在页面角落（默认左下）渲染一个 Live2D 角色，可换装、对话、点按有台词反应
- 与元素的关系：仅有"悬停某 CSS 选择器时说一句话"的配置表（waifu-tips.json），不感知几何、不与元素发生物理互动
- 局限：角色**固定在角落**，不移动、不攀爬、不释放影响页面的技能

### 1.2 Shimeji 生态：桌面宠物与浏览器扩展

- 桌面端：Shimeji-ee（Windows）等，角色在操作系统桌面与窗口上活动
- 浏览器端：[Shimeji Browser Extension](https://chromewebstore.google.com/detail/shimeji-browser-extension/gohjpllcolmccldfdggmamodembldgpc)（Chrome 商店，百万级用户）及 Lumuji、Desktop Pets 等同类扩展。角色能在网页上走、爬、跳，会与页面元素互动，甚至把元素"扔来扔去"；可拖拽、有惯性
- 局限：**它是访客自行安装的浏览器扩展**，不是站长能嵌入网站的产品——站长无法决定它是否出现、以什么形象出现、行为如何；没有 npm 分发、没有宿主 API、行为以"捣乱娱乐"为导向而非站点设计的一部分

### 1.3 小型 JS 宠物库：web-pet 等

- 代表项目：[onaug6th/web-pet](https://github.com/onaug6th/web-pet)，提供 npm/script 接入与 `WebPet` 类，宠物可拖动、随机移动、显示消息，附带用户行为统计
- 局限：本质是带宠物皮肤的聊天/统计挂件，移动为随机漂移，没有元素平台感知、滚动物理与技能系统；维护活跃度低

### 1.4 沙盒宠物：VS Code Pets

- 代表项目：[tonybaloney/vscode-pets](https://github.com/tonybaloney/vscode-pets)（GitHub 4100+ stars），宠物在编辑器专用面板里追逐、攀爬、接球，多只宠物可交友互动；PnP Community Pets 还能对编辑器事件（保存文件、启动调试）作出表情反应
- 局限：宠物活在**自带地面与墙面的专用面板**里，不是宿主界面的真实元素；形态是 IDE 插件，无法迁移到任意网站

### 1.5 相关技术先例：页面自动理解

- [Alibaba Page Agent](https://github.com/alibaba/page-agent)：纯页面内 JS，自动扫描 DOM、识别可交互元素，将页面压缩为结构化表示（FlatDomTree）供模型操作——证明"运行时在浏览器内自动读懂页面结构"是生产可行的技术路线
- 热力图/会话录屏类工具（Microsoft Clarity 等）常年自动构建页面几何与元素映射，同样验证了自动感知的工程可行性

## 2. 对比表

| 维度 | live2d-widget | Shimeji 扩展 | web-pet | VS Code Pets | **page-pet（本项目）** |
| --- | --- | --- | --- | --- | --- |
| 接入方 | 站长 | **访客** | 站长 | IDE 用户 | **站长** |
| 接入方式 | 一行 script | 装扩展 | npm/script | 装插件 | **一行 script / npm** |
| 宿主改造 | 无 | 无 | 无 | 无 | **无（零改造）** |
| 活动范围 | 固定角落 | 全视窗 | 全视窗漂移 | 专用面板 | **全视窗** |
| 元素感知 | 选择器台词 | 有（娱乐向） | 无 | 面板自有几何 | **自动感知，平台/障碍** |
| 滚动反应 | 无 | 部分 | 无 | 不适用 | **惯性/扒边等设计化反应** |
| 技能影响元素 | 无 | 扔元素（娱乐向） | 无 | 无 | **技能系统，效果可控** |
| 宿主 API | 无 | 无 | 有限 | 无 | **双向 API** |
| 形象替换 | Live2D 模型 | Shimeji 包 | 图片 | 内置宠物 | **标准资产包** |

## 3. 结论：空白点

四类现有工作各缺一块：

- 看板娘证明了"一行 script 的宠物"有真实且持久的需求，但它停在角落
- Shimeji 扩展以百万级用户证明了"满页活动的宠物"有人爱，但它属于访客，站长不可控
- 小型 JS 库占了形态却没有把行为与感知做深
- VS Code Pets 把行为丰富度做到了高水准，但被关在专用面板里

**把这四块拼齐的位置——站长零改造接入、全视窗活动、自动感知真实页面元素、技能与宿主 API——目前没有成熟产品占据。** 这就是 page-pet 的定位。

## 4. 对本项目的启示

- 自动感知是核心竞争力，也是最大技术风险，路线图中安排在 P1 优先验证（见 [路线图](ROADMAP.md)）
- 一行 script 的接入体验是被验证过的分发方式，必须做到与 live2d-widget 同级甚至更简单
- 行为丰富度参考 VS Code Pets 的状态设计，但几何来源换成真实页面
- 避免 Shimeji 扩展"以捣乱为乐"的取向：本项目默认安静、可控、宿主主权优先（见 [产品定义](PRODUCT.md) 第 7 节）

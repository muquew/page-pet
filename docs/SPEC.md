# 规范

本文档定义本项目的结构性约定：仓库目录怎么放、宠物怎么加、文件怎么配、动作怎么命名、宿主配置长什么样、技能怎么定义。所有贡献（代码、素材、文档）以本文为准；与 [技术方案](DESIGN.md) 冲突时，结构性约定以本文为准，原理性说明以技术方案为准。

## 1. 仓库目录结构

```text
page-pet/
├─ src/                  运行时源码（引擎本体）
│  ├─ core/              主循环、状态机、决策器
│  ├─ sensing/           自动感知引擎
│  ├─ render/            Canvas 渲染与特效
│  ├─ skills/            技能系统
│  ├─ assets/            资产包加载与解析
│  └─ index.ts           入口：对外 API（init / destroy / on / do）
├─ pets/                 宠物资产包（只放素材与清单，不放代码）
│  └─ <pet-id>/          一只宠物一个文件夹，结构见第 2 节
├─ examples/             示例页面（可直接打开，用于演示与手工测试）
├─ tests/                测试（目录结构与 src/ 对应）
├─ docs/                 项目文档
└─ .github/              Issue / PR 模板与 CI 配置
```

约定：

- 引擎源码按子系统分目录，一个子系统一个目录，跨子系统只通过各自 `index.ts` 暴露的接口调用
- `pets/` 里永远不放代码，保证"加宠物 = 加文件夹"，不需要改引擎
- 示例页面必须是零构建即可打开的静态页，方便接入方对照

## 2. 宠物资产包规范（如何增加一只宠物）

### 2.1 目录与文件

```text
pets/<pet-id>/
├─ pet.json              必填：资产包清单（唯一配置文件）
├─ sprites/              必填：精灵图目录，每个动作一张图
│  ├─ idle.webp
│  ├─ walk.webp
│  └─ ...
├─ thumbnail.png         必填：预览图（建议 480×480，透明或纯色底）
└─ LICENSE.md            第三方素材必填：素材授权说明；自制素材可选
```

增加一只宠物的完整动作就是：**新建文件夹 → 按 2.3 写一份 pet.json → 按 2.4 放精灵图 → 放预览图**。不改任何代码，引擎启动时按 pet-id 加载。

### 2.2 pet-id 规则

- 只用小写字母、数字、连字符（kebab-case），如 `default-cat`、`pikachu-3d`
- 全局唯一，与文件夹名、pet.json 中的 `id` 字段三者必须一致
- 不使用他人 IP 名称作为官方内置宠物 id（用户自制资产包不受此限，但仓库不收录侵权素材）

### 2.3 pet.json 字段

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | string | 是 | 宠物 id，规则见 2.2 |
| `name` | string | 是 | 显示名 |
| `version` | string | 是 | 资产包版本，语义化版本 |
| `author` | string | 是 | 作者 |
| `description` | string | 否 | 一句话介绍 |
| `frameWidth` / `frameHeight` | number | 是 | 单帧像素尺寸，包内所有动作统一 |
| `anchor` | {x, y} | 是 | 锚点：脚底中心在单帧内的比例坐标（0–1），如 `{ "x": 0.5, "y": 1 }` |
| `defaultScale` | number | 否 | 默认缩放，默认 1 |
| `actions` | object | 是 | 动作定义，见 2.4 |
| `skills` | array | 否 | 该宠物自带技能，格式见第 5 节；不写则只有引擎通用技能 |

### 2.4 动作与精灵图

`actions` 的键是动作名（见第 3 节词表），值字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `sprite` | string | 精灵图相对路径，如 `sprites/walk.webp` |
| `frames` | number | 帧数 |
| `fps` | number | 播放帧率 |
| `loop` | boolean | 是否循环 |
| `interruptible` | boolean | 是否可被高优先级状态打断 |

精灵图约定：

- 单行横排，帧从左到右排列；每帧尺寸与 `frameWidth`/`frameHeight` 一致
- 透明背景，格式 WebP（带 alpha）
- 角色默认**朝右**绘制，朝左由引擎自动镜像，不需要准备两套图
- 每帧内角色必须完整入镜（不裁耳朵、尾巴、脚），四周留少量边距——此条为素材验收项

### 2.5 必备与回退

- 必备动作：`idle`、`walk`、`fall`（缺任何一个，资产包校验不通过）
- 推荐动作：`sleep`、`run`、`react`、`dragged`、`climb`
- 可选动作缺失时的回退：引擎统一回退到 `idle` 表现，不报错、不黑屏
- 资产包校验工具在 P3 阶段提供（见 [路线图](ROADMAP.md)），此前按本文人工核对

## 3. 动作词表（引擎标准动作）

引擎只自动调度下列标准动作；资产包可定义词表外动作，但引擎不会自动调用，只能由宿主 API 或技能引用。

| 动作名 | 含义 | 循环 | 说明 |
| --- | --- | --- | --- |
| `idle` | 待机 | 是 | 默认状态 |
| `walk` | 行走 | 是 | 常规移动 |
| `run` | 奔跑 | 是 | 快速移动、追逐目标时 |
| `sleep` | 睡眠 | 是 | 长时间无决策动作时进入 |
| `fall` | 下落 | 至落地 | 重力下落中 |
| `climb` | 攀爬 | 是 | 沿元素侧边向上时 |
| `react` | 反应 | 否 | 被点击、受惊等一次性反应，播完回 idle |
| `dragged` | 被拖拽 | 是 | 被用户按住拖动时 |
| `skill-<name>` | 技能动作 | 否 | 与技能一一对应，如 `skill-thunder` |

## 4. 宿主配置规范（init 配置对象）

`PagePet.init(config)` 的配置对象字段如下。设计原则：**宠物永远不能因为配置错误弄坏宿主页面**——未知字段忽略并在控制台提醒；类型错误时宠物静默不启动，只在控制台报错，绝不抛异常打断宿主脚本。

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `pet` | string | `'default-cat'` | 宠物 id（见第 2 节） |
| `position` | string \| {x, y} | `'bottom-right'` | 初始位置：预设方位或视窗坐标 |
| `scale` | number | `1` | 宠物缩放 |
| `enabledSkills` | boolean | `true` | 是否允许宠物主动放技能 |
| `skillFrequency` | `'low' \| 'normal' \| 'high'` | `'normal'` | 技能与表演行为的频率档位 |
| `forbiddenZones` | array | `[]` | 禁区：矩形 `{x, y, width, height}` 或元素选择器字符串，宠物不进入、不站立 |
| `mobile` | `'simplified' \| 'off' \| 'full'` | `'simplified'` | 移动端策略 |
| `respectReducedMotion` | boolean | `true` | 是否响应系统的"减少动态效果"偏好 |
| `sounds` | boolean | `false` | 音效（资产包带音效时才有效） |

## 5. 技能定义规范

技能是数据，不是代码：写一份定义即可新增技能，不需要改引擎。定义可放在资产包 `pet.json` 的 `skills` 数组里，也可由宿主在 init 时传入。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 技能 id，kebab-case，如 `thunder` |
| `name` | string | 显示名 |
| `action` | string | 释放时播放的动作名，如 `skill-thunder` |
| `trigger` | object | 触发方式：`{ "type": "random" \| "click" \| "api", "weight": 1 }` |
| `cooldownSec` | number | 冷却秒数 |
| `radius` | number | 作用半径（px，以宠物为圆心） |
| `durationMs` | number | 技能总时长 |
| `particles` | string | 特效类型，引擎内置：`spark`（电火花）、`petal`（花瓣）、`star`（星光）、`bubble`（泡泡） |
| `elementEffect` | object | 命中元素的反应：`{ "type": "shake" \| "glow" \| "flip" \| "bounce", "durationMs": 600 }` |

技能的硬性规则：

- 对元素只能添加临时效果（样式类），结束必须清理干净，不修改元素内容、属性与事件
- 同一元素同一时间只承受一个技能效果，重复命中只刷新时长
- 技能频率受宿主 `skillFrequency` 与冷却双重约束

## 6. 文件与命名规范（简要）

- 源码文件与目录：kebab-case；一个模块一个目录，入口统一为 `index.ts`
- 宠物 id、动作名、技能 id：kebab-case（见第 2、3、5 节）
- 仓库根目录规范文件用大写名（README、LICENSE 等，社区惯例）；`docs/` 内文档用大写英文名
- 代码层面的详细规范（格式、lint、注释）在脚手架阶段随工具链落地，约定见 [贡献指南](../CONTRIBUTING.md)

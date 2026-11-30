# 宿主 API 参考

本文档描述宿主页面与宠物引擎的全部通信接口，以实现为准（阶段 4 / P2 落地）。设计约定见 [技术方案](DESIGN.md) 第 9 节，配置与技能格式的规范源头见 [规范](SPEC.md) 第 4、5 节。

## 快速开始

```html
<script src="https://cdn.example.com/page-pet@0.3.0/page-pet.min.js"></script>
<script>
  PagePet.init({ pet: 'default-cat' });
</script>
```

或 npm：

```js
import { init, do as petDo, say, on, destroy, getState } from 'page-pet';
```

全局对象 `PagePet` 暴露九个方法：`init` / `destroy` / `on` / `do` / `say` / `getState` / `getStats` / `openConfigPanel` / `closeConfigPanel`。

**总原则**：宠物永远不能弄坏宿主页面。所有 API 在宠物未启动、包加载失败等情况下均为静默无操作（仅控制台报错），绝不向宿主代码抛异常。

## init(config)

挂载宠物覆盖层并启动。重复调用无效果（幂等）。配置对象字段：

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `pet` | string | `'default-cat'` | 宠物 id（见 [规范](SPEC.md) 第 2 节） |
| `petUrl` | string | 按脚本位置推导 | 资产包目录 URL（放 `pet.json` 的目录）；自托管资产包时使用 |
| `pets` | array | —（不传即单宠物） | 多宠物：每项一只宠物 `{ pet, petUrl?, personality?, scale? }`，传入时覆盖 `pet`/`petUrl`，至多 5 只，见下文「多宠物」 |
| `position` | string \| {x, y} | `'bottom-right'` | 初始位置：`'bottom-right'` / `'bottom-left'` 预设，或视窗坐标（锚点） |
| `scale` | number | 资产包 `defaultScale` 或 1 | 宠物缩放 |
| `enabledSkills` | boolean | `true` | 是否允许宠物**主动**释放技能（不影响宿主 `do('skill:…')` 调用，但冷却仍生效） |
| `skills` | array | `[]` | 宿主自定义技能定义（[规范](SPEC.md) 第 5 节格式），在内置与资产包定义之后注册、同 id 覆盖；非法条目逐条跳过并在控制台警告，绝不抛错。示例见下文「技能」 |
| `skillFrequency` | `'low' \| 'normal' \| 'high'` | `'normal'` | 主动放技能的频率档位（每次决策的触发概率约为 3% / 6% / 12%） |
| `personality` | string \| object | `'calm'` | 性格：预设名 `'lively' \| 'calm' \| 'curious' \| 'lazy'`，或参数对象 `{ activity, curiosity, sleepiness, bravery }`（各 0–1），见下文「性格、状态量与记忆」 |
| `persistMemory` | boolean | `false` | 把宠物对页面元素的记忆存入 localStorage（键含源与宠物 id），跨会话保留；存储不可用时静默退化为会话内记忆 |
| `persistStats` | boolean | `false` | 把互动统计存入 localStorage（键含源与宠物 id），跨会话保留；见下文「getStats 与本地统计」。统计永不离开访客设备 |
| `configPanel` | boolean | `false` | 宠物启动后自动打开可视化配置面板，见下文「配置面板」。开发期工具，生产页面请勿开启 |
| `live2dCoreUrl` | string | Live2D 官方 CDN | live2d 资产包用的 Cubism Core 脚本地址；宿主不能加载第三方脚本时改为自托管地址。仅在有 live2d 宠物时才加载，见下文「渲染器与 Live2D」 |
| `forbiddenZones` | array | `[]` | 禁区，见下文 |
| `mobile` | `'simplified' \| 'off' \| 'full'` | `'simplified'` | 移动端策略（预留字段，当前版本未按档位分化行为） |
| `respectReducedMotion` | boolean | `true` | 为 true（默认）时响应系统的「减少动态效果」偏好：访客系统开启该偏好时宠物进入静止模式——出现在锚点（默认右下角）并留在原地，不自主走动、不自主放技能、不前往围观点击或视频；`do()`/`say()` 等直接指令与点击、拖拽照常可用。系统偏好中途变化即时生效。设为 false 则忽略系统偏好 |
| `sounds` | boolean | `false` | 音效开关（资产包带音效时才有效） |

### 多宠物 pets

传入 `pets` 数组即进入多宠物模式（规范见 [规范](SPEC.md) 4.3）：

```js
PagePet.init({
  pets: [
    { pet: 'default-cat', personality: 'lively' },
    { pet: 'default-cat', personality: 'lazy', scale: 0.8 },
    // 也可以是另一只宠物包：{ pet: 'other-cat', petUrl: '/packs/other-cat' }
  ],
});
```

- 每只宠物独立行动（各自的心情/精力/记忆/技能冷却），共享一块画布与同一套页面感知；同屏的宠物会彼此互动：追逐打闹、挨着睡觉、围观同伴的技能、重叠时自动错开。
- 条目未写的 `personality`/`scale` 继承顶层字段；`skills`、`skillFrequency`、`forbiddenZones` 等其余顶层字段对全会话共享。
- 非法条目逐条跳过并警告；超过 5 只的部分忽略并警告；某只宠物包加载失败只跳过该只。
- `do` / `say` / `getState` 都可带**目标参数**（宠物下标 `0` 起，或宠物 id 字符串）指定某一只，不带时作用于第一只，见各节说明。

### 禁区 forbiddenZones

数组元素为视窗坐标矩形 `{x, y, width, height}` 或元素选择器字符串（每次查询时按实时文档解析）。禁区内的元素表面对宠物不可见：宠物不会站上禁区内的元素，也不会把禁区内的元素作为落点。矩形以视窗坐标给出，页面滚动后不跟随文档内容移动；需要跟随内容时请用选择器形式。

## do(action, target?)

命令宠物执行一个动作，`PagePet.do(action)`：

| action | 效果 |
| --- | --- |
| `'idle'` / `'walk'` / `'run'` / `'sleep'` / `'fall'` / `'react'` | 强制进入对应行为（walk/run 随机选一个目标点） |
| `'skill:<技能 id>'` | 释放技能，如 `do('skill:sparkle')`；受该技能冷却约束，冷却中或宠物被拖拽/下落中时静默无操作 |

可选的第二参数 `target` 指定哪只宠物执行：宠物下标（`0` 起）或宠物 id 字符串，如 `PagePet.do('sleep', 1)`、`PagePet.do('skill:sparkle', 'default-cat')`（同 id 多只时命中第一只）。不带目标时作用于第一只宠物；目标不存在时静默无操作。

未知 action、宠物未启动时均为静默无操作。

## say(text, durationMs?, target?)

在宠物头顶显示说话气泡：`PagePet.say('支付成功！')`。消息排队显示，最多 2 条排队（超出的被丢弃）；每条默认显示 2500 ms，可用 `durationMs` 指定。第三参数 `target`（下标或宠物 id）指定说话的宠物，不带时为第一只。每只宠物的气泡与队列互相独立。宠物未启动时静默无操作。说话也算一次正向互动，会小幅提升该宠物的心情（见下文）。

## getState(target?)

读取宠物当前状态。宠物未启动（或已 `destroy()`）时返回 `null`。

**不带目标、单宠物模式**（与旧版完全一致）：

```js
const s = PagePet.getState();
// {
//   state: 'walk',            // 当前状态名（idle/walk/run/sleep/fall/climb/react/dragged/skill）
//   mood: 72,                 // 心情 0–100
//   energy: 64,               // 精力 0–100
//   personality: { activity: 0.5, curiosity: 0.5, sleepiness: 0.5, bravery: 0.5 },
// }
```

**不带目标、多宠物模式**：返回 `{ pets: [...] }`，每项是对应宠物的快照加上 `petId` 与 `index`：

```js
const all = PagePet.getState();
// {
//   pets: [
//     { petId: 'default-cat', index: 0, state: 'run', mood: 80, energy: 61, personality: { … } },
//     { petId: 'default-cat', index: 1, state: 'sleep', mood: 66, energy: 92, personality: { … } },
//   ],
// }
```

**带目标**（下标或宠物 id）：返回该只宠物的条目（快照 + `petId` + `index`），单宠物模式下同样可用；目标不存在时返回 `null`：

```js
PagePet.getState(1);              // 第二只宠物
PagePet.getState('default-cat');  // 第一只该 id 的宠物
```

## getStats(target?)

读取本地互动统计（规范见 [SPEC.md](SPEC.md) 4.4）。形状与目标约定与 `getState()` 完全一致：不带目标时单宠物模式返回该宠物的计数对象、多宠物模式返回 `{ pets, totals }`；带目标（下标或 id）返回该宠物的条目（计数 + `petId` + `index`）；宠物未启动或目标不存在时返回 `null`。

```js
const stats = PagePet.getStats();
// {
//   petClicks: 12,          // 点击宠物次数
//   drags: 5,               // 拖拽次数
//   throws: 2,              // 抛掷次数（松手速度达到抛掷阈值的拖拽）
//   skillsCast: { sparkle: 3, thunder: 1 },  // 按技能 id 计的释放次数（只计成功释放）
//   elementsVisited: 8,     // 造访过的不同元素数（描述符去重）
//   platformLandings: 21,   // 落在元素上的总次数（含重访）
//   sessionActiveMs: 184000 // 会话活跃时长（页面可见期间的主循环时间）
// }
```

统计只在本机计算与保存：默认仅会话内有效，`persistStats: true` 时存入 localStorage 跨会话保留。**引擎不做任何网络上报**——此条有自动化测试强制（源码扫描 + 浏览器端全流量拦截断言零请求）。

## 配置面板

可视化配置面板（规范见 [SPEC.md](SPEC.md) 4.5）是给站长的开发期工具：

```js
PagePet.init({ pet: 'default-cat', configPanel: true }); // 启动即打开
// 或运行时随时打开/关闭：
await PagePet.openConfigPanel();
PagePet.closeConfigPanel();
```

- **禁区**：点「圈选禁区」后在页面上拖出矩形即可新增禁区（视窗坐标），即时生效——宠物不会再站上禁区内的元素；列表里可逐个删除；可勾选「记住禁区」把矩形存入 localStorage，下次打开面板时恢复。init 里传入的选择器禁区会列出但面板不修改它。
- **宠物**：每只宠物四个性格滑杆（活泼度/好奇心/慵懒度/胆量）与一个缩放滑杆，拖动即时生效，不重启宠物。
- **技能**：会话级「主动技能」总开关与技能频率（低/正常/高），外加逐只宠物、逐个技能的「可自主释放」开关——后者只影响宠物自主释放，宿主 `do('skill:…')` 不受影响。
- **统计**：查看 `getStats()` 的全部计数（每秒刷新），可重置、可复制统计 JSON。
- **导出配置**：生成与面板当前状态一致的 init 配置 JSON（宠物/性格/缩放、技能开关与频率、禁区），一键复制，粘回 `PagePet.init(…)` 即复现（不含 `petUrl`，它按脚本位置推导）。
- 面板默认不存在于页面中（零 DOM 足迹）；面板模块按需懒加载（ES/CJS 构建为独立 chunk，打开时才下载执行；iife 单文件构建内联同一份代码，未打开不执行）。关闭面板或 `destroy()` 后无残留；面板元素全部带 `data-pet="ignore"`，不会被宠物当成平台。

## 联动模板

`templates/` 目录有四套可直接抄的业务联动模板，每套含一份说明（.md）与一个可运行示例页（.html，均以默认猫演示，只用公开 API）：

| 模板 | 联动点 |
| --- | --- |
| [shop](../templates/shop.md) | 加入购物车 → 宠物走到购物车旁；支付成功 → 放技能 + 说话庆祝 |
| [blog](../templates/blog.md) | 阅读进度 → 宠物跟随进度标记，读完庆祝；评论发表成功 → 庆祝 |
| [docs](../templates/docs.md) | 搜索出结果 → 宠物领到第一条结果旁；复制代码 → 反应确认 |
| [admin](../templates/admin.md) | 任务完成 → 放技能庆祝；报错 toast → 宠物过去查看并安慰 |

其中反复出现的模式是「合成 click 围观」：引擎会围观被真实点击的元素，业务代码对目标元素派发一次 `dispatchEvent(new MouseEvent('click', { bubbles: true }))` 即可把宠物喊过去（目标不可达时原地反应）；目标元素自身的 click 处理应无害或可重入，各模板文档里有具体说明。

## 性格、状态量与记忆

- **性格**（`personality` 配置）：四个参数真实影响决策——`activity` 调走/跑权重与待机时长，`curiosity` 调探索（爬平台、看价格、故地重游）频率，`sleepiness` 调睡眠概率与时长，`bravery` 决定愿意爬多高的平台。预设与参数定义见 [规范](SPEC.md) 4.1；不传即 `'calm'` 基线，行为与旧版本一致。
- **精力**：走/跑/爬/下落消耗（跑最快），待机缓慢消耗，睡眠恢复（长睡回满）。精力 < 25 时宠物强烈偏向睡觉且散步变短；精力见底时在下一个决策点强制睡觉。
- **心情**：被点击、被拖着玩、`say()`、放技能、围观成功都会上升；随时间缓慢衰减；被狠摔（松手速度过大）或高空坠落会下降。心情 ≥ 80 时更爱奔跑与反应表演；心情 < 30 时减少探索，并会主动走向用户最后的光标位置、到跟前后反应一下求关注。
- **记忆**：宠物记住站过/围观过的元素与用户常点的元素（身份为描述符，不持有 DOM 引用；上限 50 条，LRU 淘汰）。熟悉元素在选目标时获得权重加成；宠物偶尔会故地重游最爱元素；最爱元素（互动 ≥ 3 次且居首）被点击时，宠物愿意跨平台专程赶去围观。默认仅会话内有效，`persistMemory: true` 时跨会话保留。

## on(event, handler)

订阅事件，返回退订函数。`destroy()` 后所有订阅自动清空。

处理函数签名为 `handler(payload, meta)`：`payload` 见下表（与旧版一致）；第二参数 `meta` 指明事件来自哪只宠物，形如 `{ petId: 'default-cat', petIndex: 1 }`。`'init'` 在每只宠物启动后各触发一次（带该宠物的 meta）；`'destroy'` 是会话级事件，只触发一次且 meta 为 `undefined`。只关心 payload 的旧处理函数无需任何改动。

| 事件 | 触发时机 | payload |
| --- | --- | --- |
| `'init'` | 每只宠物包加载完成、运行时真正启动后（每只各一次） | 无 |
| `'destroy'` | `destroy()` 移除了宠物时 | 无 |
| `'click'` | 用户点中宠物（短促、近乎原地的按下） | 无 |
| `'sleep'` | 宠物每次进入睡眠时（自主决策或 `do('sleep')`） | 无 |
| `'skill'` | 技能释放成功时（自主或宿主调用；被冷却/状态拒绝的不算） | 技能 id 字符串，如 `'sparkle'`；触发连招时为连招 id，如 `'storm-sparkle'`（见下文「连招」） |

## destroy()

停止主循环与一切监听，移除覆盖层、说话气泡、粒子，并**无残留地**清掉技能给宿主元素加的临时效果类与引擎注入的样式元素。调用后可再次 `init()` 重新召唤。

## 技能

技能是数据不是代码，格式见 [规范](SPEC.md) 第 5 节：

```json
{
  "id": "sparkle",
  "name": "星光闪烁",
  "action": "skill-sparkle",
  "trigger": { "type": "random", "weight": 1 },
  "cooldownSec": 20,
  "radius": 180,
  "durationMs": 900,
  "particles": "star",
  "elementEffect": { "type": "glow", "durationMs": 800 }
}
```

- **来源**：三层注册，后者按 id 覆盖前者——引擎内置技能 → 当前宠物包 `pet.json` 的 `skills` 数组 → 宿主 init 配置的 `skills` 数组。`trigger.type` 为 `random` 的技能可被宠物自主释放；所有技能都可由宿主 `do('skill:<id>')` 调用。
- **宿主自定义技能**：把定义放进 init 配置即可，无需改引擎：

```js
PagePet.init({
  pet: 'default-cat',
  skills: [
    {
      id: 'cheer', name: '喝彩', action: 'skill-cheer',
      trigger: { type: 'api', weight: 1 },
      cooldownSec: 8, radius: 200, durationMs: 1000,
      particles: 'petal',
      elementEffect: { type: 'bounce', durationMs: 800 },
    },
    { id: '这不是合法定义' }, // 被跳过并在控制台警告，其余一切照常
  ],
});
```

- **内置技能**（八个可释放技能，八类粒子与七类元素效果各有其一；外加三个连招结果技能 `storm-sparkle` / `steam` / `frenzy`，只呈现连招、不参与自主释放，见下节）：

| id | 名称 | 粒子 | 元素效果 | 备注 |
| --- | --- | --- | --- | --- |
| `sparkle` | 星光闪烁 | `star` 星光 | `glow` 发光 | 默认宠物包有专属动作图 `skill-sparkle` |
| `thunder` | 十万伏特 | `arc` 电弧 | `shake` 抖动 | 默认宠物包有专属动作图 `skill-thunder` 与同名定义 |
| `snowfall` | 飘雪 | `snow` 雪花 | `glow` 发光 | |
| `rainbow` | 彩虹轨迹 | `rainbow` 彩虹轨迹 | `bounce` 弹跳 | 轨迹持续 3 秒，宠物移动时身后留彩带 |
| `ember` | 火焰升腾 | `fire` 火焰 | `tilt` 推歪回正 | |
| `blossom` | 花瓣吹字 | `petal` 花瓣 | `scatter` 逐字打乱复原 | |
| `splash` | 泡泡翻翻 | `bubble` 泡泡 | `flip` 翻转 | |
| `jolt` | 电击碎裂 | `spark` 电火花 | `shatter` 碎裂（视觉近似） | |

- **释放表现**：宠物播放 `action` 指定的动作（资产包缺该动作图时回退到 `react`）；粒子在宠物身上爆发——`arc` 电弧会从宠物跳向最近的命中元素；半径内被感知引擎分类的元素获得临时效果（`shake` 抖动、`glow` 发光、`flip` 翻转、`bounce` 弹跳、`scatter` 逐字偏移、`tilt` 倾斜回正、`shatter` 抖动 + 背景色碎片迸溅，最多同时命中 6 个元素；连招呈现为 9 个）。
- **清理保证**：元素效果只是临时样式类 + 一份引擎注入的 `<style>`，到期自动移除；同一元素同一时间只承受一个效果，重复命中只刷新时长；`scatter` 在包裹文字前保存原始 `innerHTML`，结束或 `destroy()` 时整段还原，与触发前逐字节一致；`destroy()` 时全部效果立即清除。

### 连招

连招由技能定义里的 `combo` 步骤声明（格式见 [规范](SPEC.md) 5.1），不是引擎写死的表：内置、宠物包与宿主自定义技能都可以声明。两次成功释放在步骤窗口内（默认 **2.5 秒**）衔接且满足步骤条件时，第二次释放改由**结果技能**的定义呈现（粒子、元素效果、半径），`on('skill')` 收到的 payload 改为结果 id。结果技能自己也能声明步骤（以前一次释放的有效 id 为锚），因此三段连招可以逐段拼出。

**冷却规则**：普通释放只付自身冷却；完成连招时改由结果技能支付冷却，触发技能本次不重复付费——一套连招的总成本恰为先手技能的冷却（其释放时已付）加结果技能的冷却。结果技能正在冷却时连招不触发，本次按普通释放处理。`result` / `after` 指向未注册技能的步骤永不触发，引擎会在控制台给出警告。

引擎内置三个连招（声明在内置技能上，结果技能同为内置定义）：

| 连招 id | 触发 | 表现 |
| --- | --- | --- |
| `storm-sparkle` | `sparkle` 与 `thunder` 先后释放（不限顺序） | 电弧粒子，命中元素交替承受 shake 与 glow，半径 300，命中上限 9 |
| `steam` | 一个 `fire` 粒子技能与一个 `snow` 粒子技能先后释放（不限具体技能） | 一团灰白色蒸汽泡，不产生元素效果 |
| `frenzy` | 同一技能连续释放三次（每次衔接 ≤2.5 秒） | 彩虹粒子爆发并附带 3 秒彩虹轨迹 |

宿主自定义连招示例（`encore` 在 `cheer` 之后释放时升级为 `big-cheer`）：

```js
PagePet.init({
  pet: 'default-cat',
  skills: [
    { id: 'cheer', name: '喝彩', action: 'skill-cheer', trigger: { type: 'api', weight: 1 },
      cooldownSec: 8, radius: 200, durationMs: 1000, particles: 'petal',
      elementEffect: { type: 'bounce', durationMs: 800 } },
    { id: 'encore', name: '返场', action: 'skill-cheer', trigger: { type: 'api', weight: 1 },
      cooldownSec: 8, radius: 200, durationMs: 1000, particles: 'star',
      elementEffect: { type: 'glow', durationMs: 800 },
      combo: { after: 'cheer', result: 'big-cheer' } },
    { id: 'big-cheer', name: '全场喝彩', action: 'skill-cheer', trigger: { type: 'api', weight: 1 },
      cooldownSec: 20, radius: 320, durationMs: 1400, particles: 'rainbow',
      elementEffect: { type: 'bounce', durationMs: 900 } },
  ],
});
```

demo 页（[examples/demo.html](../examples/demo.html)）有逐个触发全部内置技能与宿主自定义技能 `cheer` 的按钮，可直接试连招。

## 渲染器与 Live2D

资产包用 `renderer` 字段选择渲染器（格式见 [规范](SPEC.md) 2.6–2.8），宿主不需要为渲染器写任何代码，四种渲染器对行为层完全一致（同一套动作词表、同一套互动）：

| 渲染器 | 素材 | 说明 |
| --- | --- | --- |
| `sprite` | WebP 条带图 | 默认档位，逐帧绘制 |
| `vector` | SVG 条带图 | 加载时按设备像素比光栅化一次，叠加呼吸/挤压等程序化生命感 |
| `puppet` | 九张整帧图层图 | 引擎逐帧拼装图层并程序化驱动（呼吸、眨眼、耳抖、摆腿、睡姿等），零外部依赖 |
| `live2d` | Cubism 模型 | 见下，有额外运行时要求 |

Live2D 档位要求宿主补两样东西（引擎有意不打包 Cubism 运行时：体积与授权由宿主决定）：

1. **Cubism Core 脚本**：默认从 Live2D 官方 CDN 加载；不能加载第三方脚本时，把该文件自托管并用 `live2dCoreUrl` 指过去。
2. **运行时工厂**：在 `init()` 之前把一个工厂函数挂到 `window.PagePetLive2dRuntime`，签名 `(core, modelUrl) => modelHandle | Promise<modelHandle | null>`，通常基于宿主自备的运行时（如 pixi-live2d-display）构造。`modelHandle` 的成员全部可选，引擎用到什么调什么：

| 成员 | 引擎如何使用 |
| --- | --- |
| `startMotion(group)` | 动作切换时请求动作组：`Idle` / `Walk` / `Fall` / `Tap` |
| `setParameterValueById(id, value)` | 程序化眨眼写 `ParamEyeLOpen` / `ParamEyeROpen`（睡眠时保持 0） |
| `update(dtMs)` | 每帧推进模型自身模拟 |
| `render(ctx, { x, y, scale, flip, rotation })` | 每帧按宠物当前位姿绘制 |
| `dispose()` | `destroy()` 时释放模型 |

两样缺任何一样（或工厂返回 null），**只有那只 live2d 宠物不启动**并在控制台留下警告，其余宠物与宿主页面完全不受影响。

## data-pet 标记（可选增强）

不加任何标记时系统完整工作；宿主可按需微调自动感知结果：

| 标记 | 效果 |
| --- | --- |
| `data-pet="stand"` | 强制把该元素顶边作为可站立平台 |
| `data-pet="ignore"` | 把该元素从感知中完全排除（宠物不会站它、不会围观它） |

## 一个联动示例

```js
PagePet.init({ pet: 'default-cat' });
PagePet.on('skill', (id) => console.log('宠物放了技能', id));

// 业务关键节点（如支付成功）让宠物庆祝：
checkoutButton.addEventListener('click', () => {
  PagePet.do('skill:sparkle');
  PagePet.say('支付成功！');
});
```

可运行的完整示例见 [examples/demo.html](../examples/demo.html)。

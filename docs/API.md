# 宿主 API 参考

本文档描述宿主页面与宠物引擎的全部通信接口，以实现为准（阶段 4 / P2 落地）。设计约定见 [技术方案](DESIGN.md) 第 9 节，配置与技能格式的规范源头见 [规范](SPEC.md) 第 4、5 节。

## 快速开始

```html
<script src="https://cdn.example.com/page-pet@0.3.0/page-pet.iife.js"></script>
<script>
  PagePet.init({ pet: 'default-cat' });
</script>
```

或 npm：

```js
import { init, do as petDo, say, on, destroy, getState } from 'page-pet';
```

全局对象 `PagePet` 暴露六个方法：`init` / `destroy` / `on` / `do` / `say` / `getState`。

**总原则**：宠物永远不能弄坏宿主页面。所有 API 在宠物未启动、包加载失败等情况下均为静默无操作（仅控制台报错），绝不向宿主代码抛异常。

## init(config)

挂载宠物覆盖层并启动。重复调用无效果（幂等）。配置对象字段：

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `pet` | string | `'default-cat'` | 宠物 id（见 [规范](SPEC.md) 第 2 节） |
| `petUrl` | string | 按脚本位置推导 | 资产包目录 URL（放 `pet.json` 的目录）；自托管资产包时使用 |
| `position` | string \| {x, y} | `'bottom-right'` | 初始位置：`'bottom-right'` / `'bottom-left'` 预设，或视窗坐标（锚点） |
| `scale` | number | 资产包 `defaultScale` 或 1 | 宠物缩放 |
| `enabledSkills` | boolean | `true` | 是否允许宠物**主动**释放技能（不影响宿主 `do('skill:…')` 调用，但冷却仍生效） |
| `skills` | array | `[]` | 宿主自定义技能定义（[规范](SPEC.md) 第 5 节格式），在内置与资产包定义之后注册、同 id 覆盖；非法条目逐条跳过并在控制台警告，绝不抛错。示例见下文「技能」 |
| `skillFrequency` | `'low' \| 'normal' \| 'high'` | `'normal'` | 主动放技能的频率档位（每次决策的触发概率约为 3% / 6% / 12%） |
| `personality` | string \| object | `'calm'` | 性格：预设名 `'lively' \| 'calm' \| 'curious' \| 'lazy'`，或参数对象 `{ activity, curiosity, sleepiness, bravery }`（各 0–1），见下文「性格、状态量与记忆」 |
| `persistMemory` | boolean | `false` | 把宠物对页面元素的记忆存入 localStorage（键含源与宠物 id），跨会话保留；存储不可用时静默退化为会话内记忆 |
| `forbiddenZones` | array | `[]` | 禁区，见下文 |
| `mobile` | `'simplified' \| 'off' \| 'full'` | `'simplified'` | 移动端策略（预留字段，当前版本未按档位分化行为） |
| `respectReducedMotion` | boolean | `true` | 预留字段（当前版本未分化行为） |
| `sounds` | boolean | `false` | 音效开关（资产包带音效时才有效） |

### 禁区 forbiddenZones

数组元素为视窗坐标矩形 `{x, y, width, height}` 或元素选择器字符串（每次查询时按实时文档解析）。禁区内的元素表面对宠物不可见：宠物不会站上禁区内的元素，也不会把禁区内的元素作为落点。矩形以视窗坐标给出，页面滚动后不跟随文档内容移动；需要跟随内容时请用选择器形式。

## do(action)

命令宠物执行一个动作，`PagePet.do(action)`：

| action | 效果 |
| --- | --- |
| `'idle'` / `'walk'` / `'run'` / `'sleep'` / `'fall'` / `'react'` | 强制进入对应行为（walk/run 随机选一个目标点） |
| `'skill:<技能 id>'` | 释放技能，如 `do('skill:sparkle')`；受该技能冷却约束，冷却中或宠物被拖拽/下落中时静默无操作 |

未知 action、宠物未启动时均为静默无操作。

## say(text, durationMs?)

在宠物头顶显示说话气泡：`PagePet.say('支付成功！')`。消息排队显示，最多 2 条排队（超出的被丢弃）；每条默认显示 2500 ms，可用 `durationMs` 指定。宠物未启动时静默无操作。说话也算一次正向互动，会小幅提升宠物的心情（见下文）。

## getState()

读取宠物当前状态：`PagePet.getState()`。宠物未启动（或已 `destroy()`）时返回 `null`。

```js
const s = PagePet.getState();
// {
//   state: 'walk',            // 当前状态名（idle/walk/run/sleep/fall/climb/react/dragged/skill）
//   mood: 72,                 // 心情 0–100
//   energy: 64,               // 精力 0–100
//   personality: { activity: 0.5, curiosity: 0.5, sleepiness: 0.5, bravery: 0.5 },
// }
```

## 性格、状态量与记忆

- **性格**（`personality` 配置）：四个参数真实影响决策——`activity` 调走/跑权重与待机时长，`curiosity` 调探索（爬平台、看价格、故地重游）频率，`sleepiness` 调睡眠概率与时长，`bravery` 决定愿意爬多高的平台。预设与参数定义见 [规范](SPEC.md) 4.1；不传即 `'calm'` 基线，行为与旧版本一致。
- **精力**：走/跑/爬/下落消耗（跑最快），待机缓慢消耗，睡眠恢复（长睡回满）。精力 < 25 时宠物强烈偏向睡觉且散步变短；精力见底时在下一个决策点强制睡觉。
- **心情**：被点击、被拖着玩、`say()`、放技能、围观成功都会上升；随时间缓慢衰减；被狠摔（松手速度过大）或高空坠落会下降。心情 ≥ 80 时更爱奔跑与反应表演；心情 < 30 时减少探索，并会主动走向用户最后的光标位置、到跟前后反应一下求关注。
- **记忆**：宠物记住站过/围观过的元素与用户常点的元素（身份为描述符，不持有 DOM 引用；上限 50 条，LRU 淘汰）。熟悉元素在选目标时获得权重加成；宠物偶尔会故地重游最爱元素；最爱元素（互动 ≥ 3 次且居首）被点击时，宠物愿意跨平台专程赶去围观。默认仅会话内有效，`persistMemory: true` 时跨会话保留。

## on(event, handler)

订阅事件，返回退订函数。`destroy()` 后所有订阅自动清空。

| 事件 | 触发时机 | payload |
| --- | --- | --- |
| `'init'` | 宠物包加载完成、运行时真正启动后 | 无 |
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

- **内置技能**（九个，八类粒子与七类元素效果各有其一）：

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

- **释放表现**：宠物播放 `action` 指定的动作（资产包缺该动作图时回退到 `react`）；粒子在宠物身上爆发——`arc` 电弧会从宠物跳向最近的命中元素；半径内被感知引擎分类的元素获得临时效果（`shake` 抖动、`glow` 发光、`flip` 翻转、`bounce` 弹跳、`scatter` 逐字偏移、`tilt` 倾斜回正、`shatter` 抖动 + 背景色碎片迸溅，最多同时命中 6 个元素）。
- **清理保证**：元素效果只是临时样式类 + 一份引擎注入的 `<style>`，到期自动移除；同一元素同一时间只承受一个效果，重复命中只刷新时长；`scatter` 在包裹文字前保存原始 `innerHTML`，结束或 `destroy()` 时整段还原，与触发前逐字节一致；`destroy()` 时全部效果立即清除。

### 连招

两次成功释放在 **2.5 秒**内衔接时，第二次的表现被连招替换，`on('skill')` 收到的 payload 改为连招 id；第二次技能的冷却照常消耗：

| 连招 id | 触发 | 表现 |
| --- | --- | --- |
| `storm-sparkle` | `sparkle` 与 `thunder` 先后释放（不限顺序） | 电弧与星光齐发，命中元素交替承受 shake 与 glow，半径 ×1.5、命中上限 9 |
| `steam` | 一个 `fire` 粒子技能与一个 `snow` 粒子技能先后释放 | 改为一团灰白色蒸汽泡，不产生元素效果 |
| `frenzy` | 同一技能连续释放三次（每次衔接 ≤2.5 秒） | 第三次附带 3 秒彩虹轨迹 |

demo 页（[examples/demo.html](../examples/demo.html)）有逐个触发全部内置技能与宿主自定义技能 `cheer` 的按钮，可直接试连招。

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

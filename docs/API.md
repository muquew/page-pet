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
import { init, do as petDo, say, on, destroy } from 'page-pet';
```

全局对象 `PagePet` 暴露五个方法：`init` / `destroy` / `on` / `do` / `say`。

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
| `skillFrequency` | `'low' \| 'normal' \| 'high'` | `'normal'` | 主动放技能的频率档位（每次决策的触发概率约为 3% / 6% / 12%） |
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

在宠物头顶显示说话气泡：`PagePet.say('支付成功！')`。消息排队显示，最多 2 条排队（超出的被丢弃）；每条默认显示 2500 ms，可用 `durationMs` 指定。宠物未启动时静默无操作。

## on(event, handler)

订阅事件，返回退订函数。`destroy()` 后所有订阅自动清空。

| 事件 | 触发时机 | payload |
| --- | --- | --- |
| `'init'` | 宠物包加载完成、运行时真正启动后 | 无 |
| `'destroy'` | `destroy()` 移除了宠物时 | 无 |
| `'click'` | 用户点中宠物（短促、近乎原地的按下） | 无 |
| `'sleep'` | 宠物每次进入睡眠时（自主决策或 `do('sleep')`） | 无 |
| `'skill'` | 技能释放成功时（自主或宿主调用；被冷却/状态拒绝的不算） | 技能 id 字符串，如 `'sparkle'` |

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

- **来源**：引擎内置技能 + 当前宠物包 `pet.json` 的 `skills` 数组（同 id 时资产包定义覆盖内置）。`trigger.type` 为 `random` 的技能可被宠物自主释放；所有技能都可由宿主 `do('skill:<id>')` 调用。
- **内置技能**：`sparkle`（星光闪烁）——星光粒子 + 半径内元素发光。默认宠物包另行给出了同名定义与专属动作图 `skill-sparkle`。
- **释放表现**：宠物播放 `action` 指定的动作（资产包缺该动作图时回退到 `react`），粒子在宠物身上爆发（内置粒子：`spark` 电火花、`star` 星光、`petal` 花瓣、`bubble` 泡泡），半径内被感知引擎分类的元素获得临时效果（`shake` 抖动、`glow` 发光、`flip` 翻转、`bounce` 弹跳，最多同时命中 6 个元素）。
- **清理保证**：元素效果只是临时样式类 + 一份引擎注入的 `<style>`，到期自动移除；同一元素同一时间只承受一个效果，重复命中只刷新时长；`destroy()` 时全部立即清除。引擎不修改元素内容、属性与事件。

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

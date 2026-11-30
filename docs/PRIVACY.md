# 隐私审计

> 结论先行：**page-pet 引擎零上报。** 它不发统计、不打埋点、不设 Cookie、不做指纹识别。唯一的网络活动是加载宿主自己配置的宠物包素材（以及 Live2D 包的运行时脚本）。本文逐项列出引擎在访客设备上存什么、读什么、绝不做什么，并与代码逐条对照（对照位置在文末）。

## 1. 引擎存什么（全部在本机 localStorage，且默认全关）

默认配置下，宠物的元素记忆与互动统计**只存在于当前页面会话的内存里**，关页即消失。只有宿主显式开启对应开关时，才会写入 localStorage：

| 键 | 开关（默认） | 内容 | 上限 |
| --- | --- | --- | --- |
| `page-pet:memory:<源>:<宠物 id>` | `persistMemory`（默认 `false`） | 元素记忆条目数组：`{ key, visits, clicks, lastTouched }`。`key` 是元素描述符：`标签\|role 或语义分类\|元素直属文本前 24 字\|240px 粗粒度位置桶` | 50 条（LRU 淘汰） |
| `page-pet:stats:<源>:<宠物 id>` | `persistStats`（默认 `false`） | 互动计数：`{ v, petClicks, drags, throws, skillsCast（按技能 id）, visitedKeys（已访元素描述符）, platformLandings, sessionActiveMs }` | 描述符 500 条 |
| `page-pet:panel-zones:<源>` | 配置面板内的持久化开关（默认关，须站长在面板里手动打开） | 面板圈选的禁区：`{ enabled, zones: [{x, y, width, height}] }`（视窗坐标矩形） | — |

补充事实：

- 同一会话内出现多个相同宠物 id 时，记忆/统计键自动加 `#<下标>` 后缀，互不串扰；单宠物时键名与上表一致。
- 描述符里的文本片段是元素**直属文本节点**的前 24 个字符，仅用于让宠物在页面重建后认出「同一个」元素。它只出现在上述两个本机键里，从不离开设备。
- 存储不可用（隐私模式、被浏览器拒绝等）时静默退化为会话内数据，不报错、不重试。

## 2. 引擎读什么（全部本地处理）

为了感知页面，引擎在本地读取：元素几何（`getBoundingClientRect` 等）、标签名、`role` 与语义分类线索、上述 ≤24 字直属文本片段、视频播放/暂停与表单提交事件、指针位置。这些读取只服务于当场的行为决策与第 1 节的本机记忆，**不序列化、不外传**。引擎不读取表单字段值、输入内容、剪贴板（配置面板的「复制配置」按钮是站长点击时把面板生成的 JSON 写进剪贴板，方向相反）、密码框或任何用户输入。

## 3. 引擎绝不做什么

- **零上报**：没有分析、埋点、错误上报或任何遥测端点。统计模块的源码被单元测试扫描（禁止网络 API 字样），浏览器端有全流量拦截的端到端测试断言宠物活动期间零请求（宿主自己的页面流量除外）。
- **无 Cookie**：引擎从不读写 `document.cookie`。
- **无指纹**：不采集 UA、屏幕、字体、Canvas/WebGL 指纹等设备特征（`navigator` 在引擎源码中仅出现于面板的剪贴板写入）。
- **无第三方**：不加载任何第三方脚本/像素/字体。两个例外都由宿主显式配置且属于素材加载：见第 4 节。

## 4. 引擎唯一的网络活动（素材加载）

1. **宠物包**：从宿主配置的 `petUrl` 拉取 `pet.json` 与精灵/图层图片。这是引擎工作的前提（没有素材就没有宠物），目标地址完全由宿主决定。
2. **Live2D 运行时**：仅当资产包声明 `renderer: "live2d"` 时，从宿主配置的 `live2dCoreUrl`（默认 Live2D 官方 CDN）加载 Cubism Core 脚本。普通精灵/矢量/分层包永远不会触发它。

托管版的远程配置拉取**不在引擎内**：它是宿主侧的加载器示例代码（`examples/hosted/loader.js`），拉的是宿主自己的配置地址，引擎只收到合并后的 init 配置。框架封装（React/Vue）与 WordPress 插件同样不添加任何遥测；插件的设置保存在站点自己的 WordPress options 里（站长配置，非访客数据）。

## 5. 如何关闭与清除

- **宿主关闭持久化**：不传 `persistMemory` / `persistStats`（默认即关）；不要打开配置面板的禁区持久化开关。关闭后 localStorage 里不会新增任何 page-pet 键。
- **访客清除**：在浏览器中清除该站点的站点数据即可；或在控制台逐键删除：

```js
for (const k of Object.keys(localStorage)) {
  if (k.startsWith('page-pet:')) localStorage.removeItem(k);
}
```

- **彻底移除宠物**：宿主调用 `PagePet.destroy()` 或删掉接入脚本。已写入的本机键不会被引擎主动删除（避免误删站长数据），按上一条清除即可。

## 6. 与代码的对照

| 断言 | 代码位置 |
| --- | --- |
| 记忆的字段、50 条上限、描述符构成 | `src/core/memory.ts`、`src/session.ts`（`keyForEntry`） |
| 统计的字段、500 条上限、源码网络 API 扫描测试 | `src/core/stats.ts`、`tests/core/stats.test.ts` |
| 记忆/统计的键名与下标后缀规则 | `src/session.ts`（会话构造） |
| 面板禁区的键名与 `{enabled, zones}` 形状 | `src/panel/index.ts` |
| 唯一的 fetch（宠物包）与唯一的脚本注入（Live2D Core） | `src/assets/index.ts`、`src/render/live2d.ts` |
| 零请求的浏览器端断言 | `tests/e2e/host-panel.spec.ts`（隐私底线用例） |

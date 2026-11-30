# Hosted edition（托管版）：远程配置下发

「托管版」不是一份单独的引擎构建，而是一个**接入模式**：引擎本体不做任何配置网络请求（隐私底线，见 [docs/PRIVACY.md](../../docs/PRIVACY.md)），由宿主页面自己用一小段加载器代码拉取远程 JSON 配置、合并本地默认值后调用 `PagePet.init()`。开关、性格、频率、禁区等全部 init 配置字段都可以这样远程下发，改配置不用发版。

本目录是这个模式的参考实现：

| 文件 | 作用 |
| --- | --- |
| `loader.js` | 加载器：`PagePetHosted.load(url, defaults)` —— 拉取远程配置（1.5 秒超时），只接受已知 init 配置键，与本地默认值合并后启动宠物；返回最终生效配置的 Promise |
| `config.json` | 示例远程配置：`lazy` 性格 + 1.5 倍缩放 + 低技能频率 |
| `index.html` | 示例页：`?config=` 参数可切换配置地址（默认 `config.json`） |

## 失败与回滚

- **任何失败都静默回退**：离线、超时、HTTP 错误、非法 JSON、非对象载荷 —— 一律使用内联默认值启动宠物，只在控制台留一条警告。宠物永远不会因为配置服务挂掉而消失或报错。
- **回滚**：改回或删除远程 JSON 即可，下一次页面加载生效；要紧急停用，把加载器调用的 URL 置空（`load(null, defaults)`）或直接下线加载器脚本，宠物回到纯本地配置。
- **缓存**：加载器以 `cache: 'no-store'` 拉取，保证配置变更立即生效；宿主也可以换成带版本号的 URL 做灰度。

## 用法

```html
<script src="https://cdn.jsdelivr.net/npm/page-pet@0.9.0/dist/page-pet.slim.min.js"></script>
<script src="/path/to/loader.js"></script>
<script>
  PagePetHosted.load('https://config.example.com/page-pet.json', {
    pet: 'default-cat',
    // 本地默认值：远程不可达时用这套
  });
</script>
```

远程 JSON 的格式就是 init 配置对象的子集，例如：

```json
{
  "personality": "lively",
  "skillFrequency": "low",
  "enabledSkills": true,
  "forbiddenZones": ["#checkout-modal"]
}
```

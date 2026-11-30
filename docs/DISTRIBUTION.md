# 分发

page-pet 的全部分发渠道一览。每种渠道与「一行 script」的接入成本等价，宠物包（素材）与引擎分开走各自的通道。

| 渠道 | 产物 | 说明 |
| --- | --- | --- |
| 一行 script（CDN） | `dist/page-pet.slim.min.js` | 推荐默认。无配置面板，gzip 29.4 KB（预算 <30 KB，见 [性能报告](PERFORMANCE.md)） |
| 一行 script（完整版） | `dist/page-pet.min.js` | 内联配置面板的单文件构建，gzip 34.3 KB |
| npm | `page-pet` | ESM + CJS + 类型声明；附带 `pets/default-cat` 默认包 |
| React | `page-pet-react`（`packages/react`） | `<PagePet>` 组件 + ref API，与核心同版本发布 |
| Vue | `page-pet-vue`（`packages/vue`） | `<PagePet>` 组件 + `usePagePet` 组合式函数 |
| WordPress | `wordpress/dist/page-pet.zip` | 自带引擎与三只宠物，`pnpm build:wordpress` 构建 |
| 托管版（远程配置） | `examples/hosted/` 参考实现 | 模式而非产物：宿主侧加载器拉远程 JSON 配置 |
| 宠物包独立通道 | `pnpm pack-pet` | 二进制素材不进 git，经任意静态托管/CDN 分发（见下） |

## CDN 与 SRI

两个 IIFE 产物都可以挂在任意静态 CDN 上。常用地址形态（把 `<version>` 换成发布版本）：

```text
# jsDelivr（npm 源）
https://cdn.jsdelivr.net/npm/page-pet@<version>/dist/page-pet.slim.min.js
# jsDelivr（GitHub 源）
https://cdn.jsdelivr.net/gh/muquew/page-pet@<version>/dist/page-pet.slim.min.js
# unpkg
https://unpkg.com/page-pet@<version>/dist/page-pet.slim.min.js
```

包的 `unpkg` / `jsdelivr` 字段已指向 slim 版，`https://unpkg.com/page-pet` 这类裸地址默认拿到的就是它。

带 SRI 的一行接入（推荐）：

```html
<script src="https://cdn.jsdelivr.net/npm/page-pet@0.9.0/dist/page-pet.slim.min.js"
        integrity="sha384-56uIwvd809sImBAplQVuRCLMo5dcFv0Rs5mYOh/yvwFqOJVx3JQWvkx+d87Umrv+"
        crossorigin="anonymous"></script>
<script>PagePet.init({ pet: 'default-cat' });</script>
```

> 上面的哈希对应 **0.9.0 当前构建**（slim 版）。完整版 IIFE 的哈希为 `sha384-IUgk9JeZIT31zqVCE4TlLHHjgk6uc2fWQgTk9DKHBMzowMb0NM1f8tGbkOeNO+Kc`。SRI 哈希只对逐字节相同的产物有效：**每次发布前运行 `pnpm sri` 重新生成**并记录到发布说明里（`tests/tools/distribution.test.ts` 保证生成算法与独立计算逐字节一致）。

为什么有 slim 与完整两个 IIFE：单文件构建无法分片，配置面板只能内联，会把体积推过 30 KB 核心预算。slim 版把面板换成一个提示桩——宠物行为完全一致，只有 `openConfigPanel()` 会提示改用完整版。ES/CJS 构建不受此限：面板是独立懒加载 chunk（约 5.8 KB gzip），打开时才下载。

## npm

```bash
npm install page-pet
```

```js
import { init } from 'page-pet';
init({ pet: 'default-cat' });
```

发布就绪状态：`package.json` 已备齐 `exports`（`.` 与 `./package.json`）、`types`、`files` 白名单（`dist` + `pets/default-cat`）、`sideEffects: false`（模块顶层无副作用，可在 Node/SSR 环境安全 import）。配置面板没有独立子路径导出——它由 `openConfigPanel()` 在引擎内部懒加载，不是公开入口。发布前跑 `pnpm test:consumer`：它会 `npm pack` 并把安装包装进一个临时消费者项目，验证 ESM/CJS 加载、类型检查与浏览器内真实启动全链路。

## React / Vue 封装

`packages/react`（`page-pet-react`）与 `packages/vue`（`page-pet-vue`）是与核心同仓、同版本的薄封装：

```tsx
// React：props 即 init 配置，ref 暴露 do/say/getState/getStats 等
import { PagePet } from 'page-pet-react';
<PagePet pet="default-cat" personality="lively" />
```

```vue
<!-- Vue：config prop + 模板 ref；或 usePagePet(config) 组合式函数 -->
<PagePet :config="{ pet: 'default-cat', personality: 'lively' }" />
```

两边都有可运行示例（各自包内的 `example/`，`pnpm build:examples` 构建，端到端测试覆盖挂载/卸载/StrictMode 双效应）。引擎是页面级单例，两个封装都按「挂载即 init、卸载即 destroy」工作；同一页面只挂一个。

## WordPress 插件

`pnpm build:wordpress` 产出 `wordpress/dist/page-pet.zip`：后台上传启用后，在「设置 → Page Pet」里开全站开关、选宠物/性格/缩放，引擎脚本可选插件自带或 CDN 地址；单页放置用短代码 `[pagepet pet="vector-cat" personality="lively"]`。细节见 [wordpress/README.md](../wordpress/README.md)。

## 托管版（远程配置）

模式说明与参考实现在 [examples/hosted/](../examples/hosted/README.md)：宿主侧加载器以 1.5 秒超时拉取远程 JSON（只接受已知 init 配置键），与本地默认值合并后 `init()`；任何失败静默回退本地配置，改配置/回滚都不用发版。引擎本体不含这段网络代码（见 [隐私审计](PRIVACY.md)）。

## 宠物包独立分发通道

宠物包里的精灵图是二进制文件，过不了只传文本的通道（例如某些 git 镜像连接器），因此宠物包**不依赖 git 仓库分发**，走独立通道：

```bash
pnpm pack-pet pack pets/default-cat          # → dist-packs/default-cat/（含 pack-manifest.json）
pnpm pack-pet verify dist-packs/default-cat   # 按清单逐文件复核 sha256 与大小
```

打包产物 = 包文件本体 + `pack-manifest.json`（格式 `page-pet-pack/1`：包 id、包版本、每个文件的相对路径/字节数/sha256）。把整个文件夹放到任意静态托管或 CDN 上，宿主用 `petUrl` 指向它即可；下载方可用 verify 模式逐字节验真。npm 渠道的包内只随附 `default-cat` 一只默认宠物，其余宠物都走这条通道。

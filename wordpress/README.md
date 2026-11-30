# Page Pet — WordPress 插件

把 page-pet 引擎装进 WordPress：全站开关一开，每页都有一只宠物；或者只在指定文章/页面里放一个 `[pagepet]` 短代码。插件自带引擎脚本与三只宠物包（default-cat / vector-cat / puppet-cat），不依赖外部服务即可运行（引擎脚本也可以改走 CDN，见设置页）。

## 构建

在仓库根目录：

```bash
pnpm build:wordpress
```

它会先构建引擎，再把 slim 版脚本与宠物包复制进 `wordpress/page-pet/assets/`，最后打包出 `wordpress/dist/page-pet.zip`（插件文件夹位于 zip 顶层，可直接上传）。

## 安装

1. WordPress 后台 → 插件 → 安装插件 → 上传插件，选择 `page-pet.zip`，安装并启用。
2. 设置 → Page Pet：
   - **Site-wide pet**：全站显示开关；
   - **Script source**：用插件自带脚本（离线友好）或填一个 CDN 地址（只有引擎脚本走 CDN，宠物包始终从插件目录加载）；
   - **Pet / Personality / Scale**：选宠物、性格与缩放。
3. 单页放置：在文章或页面里插入短代码 ——

```
[pagepet]
[pagepet pet="vector-cat" personality="lively" scale="1.25"]
```

全站开关已开时，短代码是安全的空操作（引擎的 `init` 幂等，页面上始终只有一只由设置页配置的宠物）。

## 说明

- 插件代码在 `page-pet/page-pet.php`（设置项经 `register_setting` 注册并做白名单清洗，输出全部转义）；`assets/` 由构建脚本生成，不要手工编辑。
- 宠物遵循引擎的全部底线：访客系统开启「减少动态效果」时宠物静止在角落（可在短代码/配置层之外由引擎默认处理）、统计与记忆默认只在会话内、零网络上报（引擎唯一的网络请求是加载宿主指定的宠物包文件）。

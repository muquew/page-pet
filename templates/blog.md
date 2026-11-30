# 联动模板 · 博客

适用场景：博客/专栏/长文阅读页。两个联动点：

- **阅读进度** → 宠物跟着进度标记移动，读到 100% 时庆祝
- **评论发表成功** → 宠物释放技能庆祝

可运行示例：[blog.html](blog.html)（需先 `pnpm build`，再静态托管仓库根目录后打开）。

## 接入

```html
<script src="https://cdn.example.com/page-pet/page-pet.min.js"></script>
<script>
  PagePet.init({ pet: 'default-cat' });
</script>
```

## 联动代码

```js
// 阅读进度（滚动监听里）：进度标记是一个随进度移动的元素，
// 每跨过一个里程碑，对它派发一次合成 click，宠物就会走过去围观。
progressMarker.dispatchEvent(new MouseEvent('click', { bubbles: true }));

// 读到 100%（只触发一次）：
PagePet.do('react');
PagePet.say('读完啦，辛苦了！');

// 评论发表成功（提交接口的成功回调里）：
PagePet.do('skill:sparkle');
PagePet.say('评论发表成功！');
```

说明：

- 引擎本身也会对真实表单 `submit` 事件做出庆祝反应（语义感知），但显式调用 `do`/`say` 不依赖感知结果、时机可控，是推荐写法。
- 里程碑不要太密：每次围观都是一次完整的走动，25% 一档比较合适；`say` 的气泡自带队列（最多排队 2 条），连发不会刷屏。
- 进度标记元素自身的 click 处理应当无害（它只是一个指示器），避免合成 click 误触业务逻辑。

# 联动模板 · 文档站

适用场景：文档/帮助中心。两个联动点：

- **搜索出结果** → 宠物走到第一条结果旁，帮读者定位
- **复制代码** → 宠物反应并确认

可运行示例：[docs.html](docs.html)（需先 `pnpm build`，再静态托管仓库根目录后打开）。

## 接入

```html
<script src="https://cdn.example.com/page-pet/page-pet.min.js"></script>
<script>
  PagePet.init({ pet: 'default-cat' });
</script>
```

## 联动代码

```js
// 搜索成功、结果渲染完成后，把宠物领到第一条结果旁：
// 对结果元素派发一次合成 click，引擎的点击围观会带它走过去。
// 注意留足延迟：目标元素要先进入引擎的感知表（DOM 变化后约 150 ms 内重建），
// 且提交表单会让宠物先庆祝并放一个技能（约 1 秒），期间它不接受围观邀请。
setTimeout(function () {
  firstResult.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}, 1200);

// 复制成功后：
PagePet.do('react');
PagePet.say('代码已复制');
```

说明：

- 结果元素自身的 click 处理应当无害或可重入（文档站的结果项通常是链接/卡片，合成 click 会触发其真实处理——若不希望跳转，给结果项加一层“仅展示”的容器再派发，或改用 `do('react')` + `say` 的原地反应）。
- `say` 的气泡最多排队 2 条，搜索连发时不会堆积。
- 宠物不可达目标时会原地反应——文档页列宽较窄时这是常见结果，属预期行为。

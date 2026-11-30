# 联动模板 · 商城

适用场景：电商/结账类页面。两个联动点：

- **加入购物车** → 宠物走到购物车按钮旁围观
- **支付成功** → 宠物释放庆祝技能并说话

可运行示例：[shop.html](shop.html)（需先 `pnpm build`，再静态托管仓库根目录后打开）。

## 接入

一行引入 + 一行初始化（与任何页面相同）：

```html
<script src="https://cdn.example.com/page-pet/page-pet.min.js"></script>
<script>
  PagePet.init({ pet: 'default-cat' });
</script>
```

## 联动代码

```js
// 支付成功（结算接口的成功回调里）：
PagePet.do('skill:sparkle');
PagePet.say('支付成功！');

// 加入购物车后，把宠物喊到购物车按钮旁：
// 引擎会围观“被点击的元素”——对目标元素派发一次合成 click 即可，
// 宠物会走过去（元素不可达时原地反应）。目标元素自身的 click
// 处理应当无害（如购物车徽标只是个指示器），避免重复触发业务。
document
  .getElementById('cart-btn')
  .dispatchEvent(new MouseEvent('click', { bubbles: true }));
```

说明：

- `do('skill:…')` 受技能冷却约束，冷却中或宠物被拖拽/下落时静默无操作——业务代码不需要判断宠物状态，也永远不会被宠物报错打断。
- 技能可换：宠物包有专属庆祝动作时用对应技能 id；宿主也可在 init 的 `skills` 里下发自定义技能（见 [规范](../docs/SPEC.md) 第 5 节）。
- 想监听宠物放了什么技能，用 `PagePet.on('skill', (id) => { … })`。

# 联动模板 · 后台

适用场景：管理后台/任务类应用。两个联动点：

- **任务完成** → 宠物释放技能庆祝
- **报错出现** → 宠物走到报错提示旁并出声安慰

可运行示例：[admin.html](admin.html)（需先 `pnpm build`，再静态托管仓库根目录后打开）。

## 接入

```html
<script src="https://cdn.example.com/page-pet/page-pet.min.js"></script>
<script>
  PagePet.init({ pet: 'default-cat' });
</script>
```

## 联动代码

```js
// 任务被标记完成时：
PagePet.do('skill:blossom');
PagePet.say('任务完成，干得漂亮！');

// 报错 toast 渲染后（留一点延迟等它进入感知表）：
// 对 toast 派发一次合成 click，宠物会走过去查看。
setTimeout(function () {
  toast.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  PagePet.say('好像出错了…');
}, 350);
```

说明：

- toast 是动态创建的元素：引擎的感知表会在 DOM 变化后约 150 ms 内重建，延迟派发合成 click 是为了让目标先被感知到。
- toast 自身的 click 处理（如点击关闭）会被合成 click 触发——若不希望它立刻关闭，延迟关闭计时或把围观目标设为 toast 的内层只读元素。
- 后台页面元素多、宠物可站立面也多；若不希望宠物进入某些区域（如数据表格），用 init 的 `forbiddenZones` 或给元素加 `data-pet="ignore"`（见 [API 参考](../docs/API.md)）。

# 性能预算报告

> 本报告由 `pnpm perf`（scripts/perf-report.mjs）在 2026-11-30 于项目开发 VM 上实测生成：headless Chromium 159.0.8154.6，视窗 1000×700，共享 vCPU 环境。数字是这台机器上的真实测量，不是目标值；在不同硬件上绝对值会变，预算结论（核心包体积、零长任务）应保持成立。

## 包体积（gzip，Node zlib 默认级别）

| 产物 | 原始 | gzip |
| --- | ---: | ---: |
| dist/page-pet.slim.min.js | 99306 B | 30509 B |
| dist/page-pet.min.js | 114911 B | 35857 B |
| dist/page-pet.es.js | 155793 B | 43501 B |
| dist/page-pet.cjs | 100935 B | 30966 B |
| dist/panel-2nzOaLNE.js (lazy panel chunk, ES) | 16862 B | 5837 B |

核心预算：script 一行接入版（slim）gzip < 30720 B（30 KB）→ 实测 **30509 B**，✅ 达标。完整版 IIFE 内联了配置面板（单文件无法分片），体积见上表；ES/CJS 构建中面板是独立懒加载 chunk，不进主包。

## 重型页面会话（1500 元素 fixture，20 秒采样）

方法：页面加载并稳定 3 秒后开始采样；采样期执行同一套轻互动脚本（滚动 → 点击一张卡片的按钮 → 滚回）。长任务为 PerformanceObserver `longtask` 条目（>50 ms）；帧率为 rAF 计数；堆内存为 `performance.memory`（`--enable-precise-memory-info`），仅作量级参考。

| 指标 | 无宠物（基线） | 有宠物 |
| --- | ---: | ---: |
| 长任务数（>50 ms） | 0 | 0 |
| 平均帧率（rAF/s） | 60.0 | 59.9 |
| JS 堆增量（采样期） | — | 0.97 MB |

归因于宠物的长任务：**0**（宠物场长任务数 − 基线长任务数，下限 0）。预算要求为 0。

## 结论

- 核心包体积预算：达标（slim 30509 B / 预算 30720 B）。
- 零长任务预算：达标（归因长任务 0 个）。
- 帧率：基线 60.0 → 宠物 59.9（同机对比，无可感差异的判读以长任务为准）。

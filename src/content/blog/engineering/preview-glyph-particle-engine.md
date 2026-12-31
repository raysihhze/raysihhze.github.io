---
title: 写作室实时预览的双向笔画粒子引擎：打字聚合与删字碎散的实现方案
link: preview-glyph-particle-engine
date: 2026-12-31 15:15:00
description: 记录如何用单层 120Hz Canvas、离屏字体笔画像素采样与惰性 DOM 预检，在 Markdown 实时预览里实现「打字粒子聚合成字」与「删字碎散成星尘」的对称微交互，兼顾中文输入法、高频退格与零 DOM 残留。
tags:
  - 前端工程
  - Canvas
  - 动画工程
  - 写作室
  - 浏览器渲染
categories:
  - 工程
colophon:
  - ai-lead
---

在分栏 Markdown 编辑器里，左侧打字、右侧预览通常靠防抖重渲染（例如停顿 `180ms` 后整块更新 HTML）来同步。功能上没问题，但视觉上始终有一层割裂感：**新敲出来的字在一帧之内硬生生蹦出来，按退格删掉的字又在一帧之内凭空蒸发**。

为了让写作室的实时反馈既克制又有生命力，我们在右侧预览区实现了一套**基于真实字体笔画采样的双向粒子引擎**：

- **打字新增**：微粒从字形外围带着轻微旋度向内聚拢，拼出真实的汉字或英文笔画后，由底层高清文字无缝接管；
- **退格删除**：被删文字在原地沿自右向左的轻微波浪碎散成星尘微粒，带着失重微扬飘散并渐隐；
- **选中改写 / 输入法替换**：旧词碎散与新词聚合在同一坐标自然衔接，像拼音字母直接重组为汉字。

整套方案完全隔离在写作室预览层内，不侵入正式博客正文的静态输出。下面按模块拆解它的核心设计与踩坑细节。

## 1. 架构拆分与最关键的时序边界

整套逻辑拆成四个边界清晰的模块，纯数据计算与浏览器 DOM/Canvas 副作用严格分离：

| 模块 | 职责 | 是否有 DOM 依赖 |
| --- | --- | --- |
| `preview-ink-diff.ts` | 纯函数双端 Diff、UTF-16 代理对保护与体量分级降级 | 无（可直接跑 `node:test`） |
| `preview-ink-dom.ts` | 可见文本遍历、惰性 `<template>` 预提取、临时区间包裹与无痕拆包 | 有（DOM） |
| `preview-particles.ts` | 离屏笔画像素采样、单层 120Hz Canvas 粒子模拟与自动停帧 | 有（Canvas 2D） |
| `PreviewSurface.tsx` | 串联 React 渲染前后的删除采样、新增聚合与顶栏开关状态 | React 边界 |

这里最容易踩坑的地方在于 **React 更新时序**：`useEffect` 和 `useLayoutEffect` 都是在 React 提交新 DOM **之后**才执行。到了那个时机，被删掉的字符早就从页面上消失了，根本无从测量它们的字体、字号和屏幕坐标。

解法非常直接——把 **删除碎散** 提前到 `setPreview(...)` 调用前的那一帧，把 **新增聚合** 留在 React 提交后的 `requestAnimationFrame` 里，两者共享同一张挂在 `<article key={preview.version}>` 外部的持久化 `<canvas>`：

```mermaid
sequenceDiagram
    participant E as 左侧编辑器
    participant R as PreviewSurface
    participant O as 旧 DOM（仍在屏）
    participant C as 持久化 Particle Canvas
    participant N as 新 DOM（提交后）

    E->>R: 发送最新 Markdown 源码
    R->>R: 渲染并 DOMPurify 净化得到 nextHtml
    R->>O: 提取 livePrevText，并与惰性 template(nextHtml) 做双端 Diff
    alt 存在 1~36 字删除区间
        R->>O: 临时包裹被删区间，读取真实字体与坐标
        O->>C: 离屏采样笔画 → 触发 dissolve 碎散粒子
        R->>O: 立即无痕拆包恢复旧节点
    end
    R->>N: setPreview() 提交新 DOM
    N->>N: 还原滚动位置、分页与折叠状态
    alt 存在 1~36 字新增区间
        N->>C: 包裹新增区间 → 离屏采样笔画 → 触发 coalesce 聚合粒子
        N->>N: 底层文字 340ms 延迟渐显接管，420ms 后拆包并 normalize()
    end
```

因为 `<canvas class="preview-particle-canvas">` 位于 keyed `<article>` 之外，即使高频连续打字或连按退格触发多次预览重渲染，**上一批尚未播完的聚合或碎散粒子也不会被打断**，而是各自独立走完生命周期。

## 2. 纯函数双端 Diff 与体量分级 (`preview-ink-diff.ts`)

我们不需要重型 Myers Diff，只需要找出新旧可见文本的最长公共前缀 `prefixLen` 与最长公共后缀 `suffixLen`，就能一次性切出：

- 旧文本中被删掉的区间：`prev.slice(prefixLen, prev.length - suffixLen)`
- 新文本中新增的区间：`next.slice(prefixLen, next.length - suffixLen)`

在这个基础上，必须守住四条工程红线：

1. **代理对安全（Surrogate Pair）**：Emoji（如 `👋`、`😀`）在 JavaScript 字符串里占两个 UTF-16 码元，像 `😀` 和 `😃` 甚至共享同一个高位代理 `\uD83D`。如果公共前缀或后缀刚好切在高低代理之间，必须回退 1 位，保证删除或替换 Emoji 时采样的是完整字符而不是半个乱码。
2. **空白改动静默**：按回车换行、敲空格或删空行时，去掉空白后的可见字符数为 `0`，直接返回 `none`，避免屏幕莫名冒出游离亮点。
3. **体量分级降级**：
   - `1 ~ 36` 个可见字符：启用真·笔画粒子（`particles`）；
   - `37 ~ 180` 个可见字符（仅新增，如粘贴一小段摘录）：降级为轻柔墨水淡入（`soft-fade`）；
   - `> 180` 字或整篇内容替换（公共前后缀占比 `< 25%`）：直接静默（`none`），绝不卡顿。
4. **跨状态屏蔽**：首次加载、切换文档（`draftId` 变化）、切换正文/完整文章预览模式（`mode` 变化）、切换明暗主题时，全部跳过粒子触发。

正因为 `diffPreviewInk(prev, next)` 是零 DOM 依赖的纯函数，上述所有边界都可以用 `node:test` 在几毫秒内完整回归。

## 3. 零副作用捕获“即将消失的字” (`preview-ink-dom.ts`)

要在旧 DOM 卸载前算出 `nextText`，不能把 `nextHtml` 塞进普通 `<div>`——那样浏览器会立刻对里面的 `<img>` 发起额外网络请求。使用惰性 `<template>` 元素解析则既不会触发布局，也不会加载图片或执行脚本：

```typescript
const template = document.createElement('template');
template.innerHTML = html;
```

但在实测里很快会遇到第二个暗坑：**线上预览 DOM 经过了 `ContentEnhancer` 与 `enhanceEditorPreview` 的二次增强**。具体来说：

- 代码块顶部会被注入 React Portal 工具栏（带有 `PYTHON`、`MD` 等语言标签）；
- Mermaid 代码块会被异步替换成 `<svg>`；
- 链接预览卡片会异步回填抓取到的标题与摘要；
- 多标签页（`.tab-group`）与折叠块（`details.collapse-block`）的当前激活态保存在 `uiState` 中。

如果不把这些额外注入的节点排除掉，旧 DOM 里多出来的工具栏文字就会和新 HTML 的纯文本错位，导致整段误判为删除或新增。

因此我们在 `preview-ink-dom.ts` 中维护了统一的过滤选择器 `HIDDEN_PREVIEW_SELECTOR`（跳过所有工具栏挂载点、Mermaid、KaTeX、异步链接卡片以及未激活的 `.tab-panel:not(.active)`），并在遍历 `<template>` 前，先用与线上完全一致的 `resolveRestoredTabIndex` 把 `uiState` 里保存的分页和折叠状态同步到模板副本上。这样一来，哪怕用户先手动切到了第二个分页再去增删文字，前后两份可见文本依然逐字符严格对齐。

## 4. 离屏 Canvas 真实笔画采样与文档锁定坐标 (`preview-particles.ts`)

拿到目标 `<span>` 后，如何知道每个字真正的笔画长什么样？答案是借用一张隐藏的离屏画布（`willReadFrequently: true`）：

1. **按视觉行切分**：当新增或删除的词句刚好跨行折行时，`el.getClientRects()` 会返回多条矩形。通过 `TreeWalker` + `Range` 逐字符按行高容差合并成多个 `LineSegment`，确保每一行文字都在自己的精确坐标上采样。
2. **复用真实排版字体**：直接读取 `getComputedStyle(el)` 的 `fontStyle`、`fontWeight`、`fontSize`、`fontFamily` 和 `letterSpacing`，并用 `measureText()` 的 `fontBoundingBoxAscent / Descent` 计算垂直基线偏移，让离屏画布渲染出的字形与页面上的 Maple Mono 像素级重合。
3. **像素抽样**：扫描离屏 `ImageData`，提取透明度 `alpha > 96` 的笔画像素点；少于等于 14 字时步长 `step = 2`，更长片段自动放宽到 `step = 3`，单次爆发硬限 `620` 颗、全局存活硬限 `1800` 颗。
4. **文档坐标锁定**：采样时把每个粒子的纵坐标记为文档绝对坐标 `tyDoc = seg.top + window.scrollY + py`，每帧绘制时再减回当前的 `window.scrollY`。这样即使右侧预览正在平滑自动跟踪光标滚动，半空中的粒子依然死死钉在对应文字行上，不会飘移错位。

## 5. 对称物理曲线与 120Hz 性能护栏

为了让「聚合」和「碎散」在手感上形成明确的物理呼吸感，而不是简单把同一套直线运动倒放，两种模式采用了各自的缓动与波形：

| 维度 | 打字聚合 (`coalesce`) | 删字碎散 (`dissolve`) |
| --- | --- | --- |
| 起点 → 终点 | 外围 `8~22px` + 旋度偏移 → 真实笔画坐标 | 真实笔画坐标 → 外围 `10~26px` + 向上微扬 |
| 波浪方向 | 自左向右轻微延迟（`0~61ms`），贴合书写顺序 | 自右向左轻微延迟（`0~54ms`），贴合退格方向 |
| 运动曲线 | 四次方缓出 $1 - (1 - t)^4$，落笔干脆利落 | 三次方缓出 $1 - (1 - t)^3$ + 正弦微旋 + 二次方微扬 $-d \cdot t^2$ |
| 透明度与半径 | 渐亮 → 拼合定型 → 交棒隐去；半径恒定 | 短暂定格轮廓（`0.94`）→ 平滑消隐；半径柔和缩小至 `55%` |
| 单粒子时长 | `270 ~ 345ms` | `300 ~ 390ms` |

底层真实文字的显隐交接放在纯 CSS 合成层上完成（仅动画 `opacity`）：

```css
@keyframes preview-ink-materialize {
  0% { opacity: 0; }
  44% { opacity: 0; }
  100% { opacity: 1; }
}
```

前 `44%` 时间里真字保持透明，完全把舞台让给向内收敛的笔画粒子；后半段真字平滑浮现的同时，Canvas 上的粒子刚好拼成完整字形并淡出消散。动画结束后，定时器自动拆掉所有临时 `<span data-ink-reveal>` 并调用父节点 `normalize()` 合并文本节点，页面 DOM 回归零污染。

配色上呼应全站的 1px 棱镜彩边：**72% 中性主体微粒**（暗色银白 `#f8fafc / #e2e8f0`，亮色石墨 `#0f172a / #334155`）搭配 **28% 低饱和彩光点缀**（天蓝、靛蓝、玫瑰粉、琥珀黄），远看干净克制，近看有细腻的光学层次。

最后是三道性能与体验护栏：

- **静止零开销**：粒子数组清空的瞬间自动停止 `requestAnimationFrame`，不打字时 Canvas 占用 0% CPU；
- **尊重减弱动态**：自动响应系统 `prefers-reduced-motion` 与全站动画等级设置；
- **随时可控**：在预览顶栏同步按钮旁提供星光开关（持久化至 `localStorage`），一键切换开关。

## 6. 顺手补齐的换行体验

在打磨写作室实时反馈的同时，我们也把 Markdown 管线里的段落内单次回车改成了与 Obsidian 默认体验一致的软换行转硬换行（`remarkSoftBreaks`），同时接入写作室浏览器端预览与 Astro 静态构建：段落内按一次 `Enter` 即可直接换行，不必再手动补 `\`，而历史文章里已有的 `\` 换行、代码块和空行分段完全不受影响。

## 小结

好的编辑器微交互应该像一支顺手的钢笔：**写下去时墨迹自然落纸，擦掉时轻烟散去，停笔时画面纹丝不动**。靠纯函数守住 Diff 边界、用惰性 `<template>` 在提交前捕捉旧字形、再用单层自停帧 Canvas 承载 120Hz 笔画粒子，这套方案把“酷”和“稳”同时留在了写作室里。

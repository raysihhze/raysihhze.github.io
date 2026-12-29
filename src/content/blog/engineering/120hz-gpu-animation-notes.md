---
title: 120Hz 屏幕下如何写出不掉帧的网页动效：一次实战踩坑记录
link: 120hz-gpu-animation-notes
date: 2026-12-29 10:15:00
description: 从 8.33ms 帧预算出发，梳理高刷屏下保持网页动效丝滑的几条硬规则：只动合成属性、用 rAF 合并高频事件、规避 CSS animation 继承冲突，以及流式渐显的克制写法。
tags:
  - 前端性能
  - CSS
  - 动画工程
  - 浏览器渲染
categories:
  - 工程
colophon:
  - ai-lead
---

在 60Hz 显示器上，浏览器每一帧有 $16.67\text{ms}$ 的预算；换到 120Hz 高刷屏后，单帧预算直接腰斩到 **$8.33\text{ms}$**。很多在 60Hz 下“勉强能看”的动画，一上高刷屏就会立刻露馅：拖动掉帧、滚动卡顿、文字发糊。

这篇记录整理几条实际调校网页动效时踩出来的经验，尽量不谈虚概念，只留能直接落地的做法。

## 1. 先盯住浏览器渲染管线的最后一步

浏览器渲染一帧通常要经过四段流水线：

```mermaid
flowchart LR
    A[JS / 样式计算] --> B[Layout 布局]
    B --> C[Paint 绘制]
    C --> D[Composite 合成]
```

想稳住 120fps，核心原则只有一句：**动画进行期间，尽量不要触发 `Layout` 和 `Paint`，只把变化留在 `Composite` 合成层**。

| 属性类型 | 典型属性 | 触发阶段 | 120Hz 建议 |
| --- | --- | --- | --- |
| 几何布局 | `top`、`left`、`width`、`height`、`margin` | Layout → Paint → Composite | 动画过程禁用 |
| 外观重绘 | `background-color`、`box-shadow`、`filter: blur()` | Paint → Composite | 谨慎使用，大面积慎用模糊 |
| 合成属性 | `transform`、`opacity` | 仅 Composite | **首选**，直接交给 GPU |

比如做顶部阅读进度条，直接改 `width: 42%` 会让浏览器每次滚动都重新算布局；换成 `transform: scaleX(0.42)` 配合 `transform-origin: left`，主线程几乎零开销。

## 2. 高频事件别直接写 DOM，用 `rAF` 合并

鼠标移动（`pointermove`）和滚轮事件在高回报率鼠标上每秒能触发几百上千次。如果在回调里一边 `getBoundingClientRect()` 读布局、一边写 CSS 变量，很容易把单帧 $8.33\text{ms}$ 吃光。

更稳的写法是**事件只记坐标，真正读写 DOM 交给 `requestAnimationFrame` 一帧合并执行一次**：

```typescript
let activeCard: HTMLElement | null = null;
let pointerX = 0;
let pointerY = 0;
let rafId = 0;

function flushSpotlight(): void {
  rafId = 0;
  if (!activeCard || !activeCard.isConnected) return;
  const rect = activeCard.getBoundingClientRect();
  activeCard.style.setProperty('--spot-x', `${(pointerX - rect.left).toFixed(1)}px`);
  activeCard.style.setProperty('--spot-y', `${(pointerY - rect.top).toFixed(1)}px`);
}

document.addEventListener(
  'pointermove',
  (event) => {
    if (event.pointerType === 'touch') return;
    activeCard = (event.target as Element | null)?.closest<HTMLElement>('.spotlight-card') ?? null;
    if (!activeCard) return;
    pointerX = event.clientX;
    pointerY = event.clientY;
    if (!rafId) rafId = requestAnimationFrame(flushSpotlight);
  },
  { passive: true },
);
```

这样无论鼠标回报率是 125Hz 还是 1000Hz，浏览器都只会严格按照屏幕刷新率更新一次位置，彻底杜绝多余重排。

## 3. 一个极隐蔽的 CSS 坑：`animation-name` 继承 `infinite`

实际项目里经常会给同一个容器叠加两种效果——例如代码块外框本身有一条 `10s linear infinite` 的缓慢流光边框，同时页面滚动入场脚本又想让它淡入显示。

如果入场样式只写了：

```css
/* 危险写法：只改了 animation-name，却继承了原本的 infinite 和 10s */
[data-reveal="in"] {
  animation-name: motion-fade;
}
```

最终结果就是：**整个代码块陷入每 10 秒循环淡入淡出一次的诡异闪烁**。

:::warning
同一个元素如果已经有常驻 `@keyframes`（如边框流光、呼吸光点），它的入场显隐尽量改用 `transition`（过渡 `opacity` 和 `transform`）而不是再套一层 `animation`，两条通道天生互不覆盖。
:::

## 4. 为什么流式文字不要靠 `blur` 和整块跳动

做类似大模型 SSE 流式输出的文本渐显时，有两个很容易显得“死板”的误区：

1. **逐字硬切**：一个字一个字蹦出来，节奏像老式打字机，长段落看着眼累；
2. **整段加 `blur()` 拍进来**：每次一整块带模糊弹出，帧率再高也像 PPT 切页。

更自然的做法是借用浏览器原生的 `Intl.Segmenter` 按人类阅读的**短语/词组**切分，在 120Hz `rAF` 驱动下按标点加入轻微停顿，每个短语只做纯 `opacity: 0 -> 1` 的 `380ms` 缓动。由于同时有十来个短语处于不同透明度，肉眼看到的会是一道顺着句子滑过去的柔和渐变尾迹；播完后立刻把临时 `<span>` 还原回原始文本节点，不给页面留一点额外 DOM 负担。

## 小结

高刷动效好不好看，往往不取决于堆了多少炫技特效，而在于三件小事：**不抢布局、不叠冲突动画、动完立刻释放合成层**。把这三条守住，哪怕全站加上微交互，滚动起来依然会像静态白纸一样干脆。

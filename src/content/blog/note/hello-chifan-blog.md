---
title: 你好，Chifan's Blog
link: hello-chifan-blog
date: 2026-12-28 22:50:00
description: 博客正式启用：基于 Astro 搭建的个人技术笔记站点，全站采用 Maple Mono 字体与黑白极简彩边双模式设计，配备在线写作室与写作记录看板，通过 GitHub Actions 自动构建上线。
tags:
  - Astro
  - 博客搭建
  - Maple Mono
categories:
  - 笔记
sticky: true
---

欢迎来到 **Chifan's Blog**。

这里用于长期记录编程学习、系统设计、工具折腾与日常工程实践。

## 站点基础配置

- **构建框架**：Astro + Tailwind CSS + TypeScript（纯静态输出）
- **视觉与字体**：亮色极简浅灰纯白与暗色极黑双模式设计，全站统一 1px 精细彩边与 `Maple Mono` 等宽字体（英文/代码可变字重 + 中文按需分片）
- **写作体验**：支持本地 Markdown 文件、浏览器在线写作室（`/editor`）与本地 CMS 实时预览
- **自动部署**：推送源码到 GitHub 后，由 GitHub Actions 自动编译并发布至 GitHub Pages

## 排版与技术写作能力自检

### 1. 代码块与编程连字（Maple Mono）

检查 `->`、`=>`、`===`、`!==`、`>=`、`<=` 等连字与代码高亮：

```python
from dataclasses import dataclass

@dataclass
class BuildPipeline:
    framework: str = "Astro"
    font: str = "Maple Mono"
    deploy_target: str = "GitHub Pages"

    def summary(self) -> str:
        return f"{self.framework} + {self.font} => {self.deploy_target}"


if __name__ == "__main__":
    pipeline = BuildPipeline()
    print(pipeline.summary())
```

### 2. 提醒块

:::info
所有文章源码都存放在仓库的 `src/content/blog/` 目录中，只要保留源码并推送到 GitHub，换任何电脑 `git clone` 下来都能继续写作。
:::

### 3. 数学公式（KaTeX）

行内公式示例：二分查找的时间复杂度为 $O(\log n)$。

块级公式示例：

$$
T(n) = T\left(\frac{n}{2}\right) + O(1) \implies T(n) = O(\log n)
$$

### 4. 架构流程图（Mermaid）

```mermaid
flowchart LR
    A[本地编写 Markdown / 写作室] --> B[git push 到 GitHub]
    B --> C[GitHub Actions 自动构建]
    C --> D[发布至 raysihhze.github.io]
```

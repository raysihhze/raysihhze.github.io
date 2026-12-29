---
title: 日常写作、在线写作室与自动发布速查
link: writing-workflow
date: 2026-12-28 22:55:00
description: 新建文章、使用浏览器可视化写作室与本地 CMS、以及通过 Git 推送触发自动部署的日常命令清单。
tags:
  - 工作流
  - GitHub Pages
  - CMS
categories:
  - 工具
---

这份笔记作为日常维护速查，熟悉流程后可以随时修改或删除。

## 方式一：命令行新建文章

在项目根目录运行：

```bash
pnpm koharu new post
```

按提示输入标题、分类和标签，文章会自动生成在 `src/content/blog/` 目录中。也可以直接手动新建 `.md` 文件，确保顶部 frontmatter 包含 `title`、`link`、`date` 字段即可：

```yaml
---
title: 文章标题
link: url-slug
date: 2026-12-28 23:00:00
categories:
  - 笔记
tags:
  - Python
---
```

## 方式二：浏览器可视化写作室 + 本地 CMS

这个站点保留了内置写作室，可以**一边写 Markdown、一边实时看博客最终渲染效果**：

1. **预览整个站点 & 浏览器草稿写作室**：
   ```bash
   pnpm dev
   ```
   打开 `http://localhost:4321` 预览博客，打开 `http://localhost:4321/editor/` 进入写作室（草稿暂存在浏览器本地，可一键导出 `.md`）。

2. **直接保存到本地文件的 CMS 模式**：
   保持 `pnpm dev` 运行的同时，另开一个终端运行：
   ```bash
   pnpm cms
   ```
   打开 `http://localhost:4322`，选择已有文章或新建文章，点击保存会直接写回 `src/content/blog/` 下的 `.md` 文件。

## 发布上线（CI/CD 自动部署）

写完文章确认无误后，只需要推送源码到 GitHub：

```bash
git add .
git commit -m "post: 添加新文章"
git push
```

GitHub Actions 会自动执行构建并更新 `https://raysihhze.github.io`，通常等待 1～2 分钟刷新即可看到新内容。

# 资讯雷达 (News Radar)

一个公开访问、自动更新的资讯推荐平台，托管在 GitHub Pages 上。

## 工作原理

```
GitHub Actions (每 2 小时)
  └─ node scripts/fetch.mjs   抓取公开 RSS/Atom 源
       └─ data.json           去重、计算推荐分、保留 7 天内资讯
            └─ 自动 commit & push
                 └─ GitHub Pages 重新发布静态站点
```

- `index.html`：单文件前端（分类切换 / 推荐与最新排序 / 搜索 / 每 10 分钟自动检查更新）。
- `data.json`：资讯数据，由定时任务生成，前端运行时加载。
- `scripts/fetch.mjs`：抓取脚本，无第三方依赖，Node 18+ 可运行。
- `.github/workflows/update.yml`：定时任务，也支持在 Actions 页手动触发（workflow_dispatch）。

## 自定义

- **增删来源 / 换分类**：编辑 `scripts/fetch.mjs` 顶部的 `SOURCES` 数组（name / category / weight / url）。
- **更新频率**：编辑 workflow 中的 cron 表达式（当前为每 2 小时）。
- **推荐算法**：`score = 100 × 来源权重 × exp(-小时龄 / 30)`，可在脚本中调整。
- **保留时长 / 条数上限**：脚本顶部 `MAX_AGE_MS`、`MAX_ITEMS`。

## 本地运行

```bash
node scripts/fetch.mjs   # 生成 data.json
# 用任意静态服务器预览，例如：
npx serve .
```

直接双击 index.html 会因浏览器安全限制无法加载 data.json，页面会降级显示内置示例数据并给出提示。

## 说明

- 所有资讯内容版权归原来源所有，页面仅提供标题、摘要与原文链接。
- 单个来源抓取失败不会阻塞整体更新，会沿用该来源上一轮的近期数据。

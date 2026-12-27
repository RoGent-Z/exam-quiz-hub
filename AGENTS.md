# AGENTS.md - Project_08 exam-quiz-hub

## 开始工作

项目位于长期工作区时，先读[工作区规则](../AGENTS.md)，按[控制台的任务阅读顺序](../00_Workspace_Console.md#任务开始时的阅读顺序)查阅适用手册。
每次接手项目都要读[项目 README](README.md)，确认当前入口和验收方式，再按本项目规则操作。

## 项目目标

把 `毛概题库.json`（1,344 题）与 `英语课文词汇填空题库.json`（475 题）整合为**同一个静态刷题网站内的两个顶层分页**（`#maogai` 与 `#english`），各自保持专属视觉主题与独立本地进度，统一托管于 GitHub 仓库 `RoGent-Z/exam-quiz-hub`，并通过 GitHub Pages 发布。

## 项目约束

- `source/` 中的原始题库 JSON 严禁改动；前端数据由 `scripts/build-data.mjs` 生成至 `public/data/`。
- 每个顶层题库分页内仅保留 `随机刷题`、`错题本`、`题库` 三个子分页，不再堆叠额外模式或设置面板。
- 每轮随机刷题固定 50 题；有单选/多选/判断之分的题库按题量总量最大余数法比例分配（毛概：23 / 16 / 11）。
- 抽题权重严格遵循：未练 `1p`，首次答错一次性加权至 `6p`（最优先），每次答对 `×0.9`，后续答错 `×1.1`（上限 `6p`）。
- PC 端刷题支持滚轮切上下题、单选/判断左键直出答案、多选题右键确认答案。
- 两站本地存储命名空间严格隔离：`exam-quiz:maogai:v1` 与 `exam-quiz:english:v1`（深浅色偏好共用 `exam-quiz:theme:v1`）。
- 静态资源与页面跳转一律使用相对路径，零外部 CDN 依赖。

## 常用命令

- 生成数据：`npm run build:data`
- 运行测试：`npm test`
- 本地预览：`npm run serve`

## 版本发布规则

- 仓库从 `v0.0.1` 起维护版本树（详见 [CHANGELOG.md](CHANGELOG.md)）。
- 每次发版同步更新 `package.json` 的 `version`、`public/index.html` 的 `?v=X.Y.Z` 缓存参数、`CHANGELOG.md`、带附注的 Git 标签 `vX.Y.Z` 及 GitHub Release。

## 验证标准

- [ ] `npm run build:data` 无报错且与 `public/data/` 一致
- [ ] `npm test` 全部通过（数据完整性、判题与加权算法、静态资源与相对路径校验）
- [ ] 门户页、毛概站、英语站均在真实浏览器完成关键交互核验
- [ ] GitHub Pages 构建通过且线上三页可访问、无资源报错

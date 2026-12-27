# AGENTS.md - Project_08 exam-quiz-hub

## 开始工作

项目位于长期工作区时，先读[工作区规则](../AGENTS.md)，按[控制台的任务阅读顺序](../00_Workspace_Console.md#任务开始时的阅读顺序)查阅适用手册。
每次接手项目都要读[项目 README](README.md)，确认当前入口和验收方式，再按本项目规则操作。

## 项目目标

把 `毛概题库.json`（1,344 题）与 `英语课文词汇填空题库.json`（475 题）整合为**同一个静态刷题网站内的两个顶层分页**（`#maogai` 与 `#english`），各自保持专属视觉主题与独立本地进度，统一托管于 GitHub 仓库 `RoGent-Z/exam-quiz-hub`，并通过 GitHub Pages 发布。

## 项目约束

- `source/` 中的原始题库 JSON 严禁改动；所有前端数据由 `scripts/build-data.mjs` 生成至 `public/data/`。
- 题目 ID（`mg-0000`..`mg-1343`、`en-0000`..`en-0474`）一旦发布保持稳定，避免破坏用户浏览器 `localStorage` 答题历史。
- 两站本地存储命名空间严格隔离：`exam-quiz:maogai:v1` 与 `exam-quiz:english:v1`（仅深浅色偏好共用 `exam-quiz:theme:v1`）。
- 静态资源与页面跳转一律使用相对路径，禁止出现以 `/` 开头的站点根路径，保证 GitHub Pages 子路径 `/exam-quiz-hub/` 与离线 `file://` 打开均可用。
- 模拟考试严格区分“卷面分”和“答对题数/正确率”；多选题严格采用选项集合完全一致才得分（支持 `ABCDE` 五选多选）。
- 零外部 CDN 依赖（不外链字体/脚本/图标库）。

## 常用命令

- 生成数据：`npm run build:data`
- 运行测试：`npm test`
- 本地预览：`npm run serve`

## 验证标准

- [ ] `npm run build:data` 无报错且与 `public/data/` 一致
- [ ] `npm test` 全部通过（数据完整性、判题与加权算法、静态资源与相对路径校验）
- [ ] 门户页、毛概站、英语站均在真实浏览器完成关键交互核验
- [ ] GitHub Pages 构建通过且线上三页可访问、无资源报错

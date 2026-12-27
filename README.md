# 刷题站合集（exam-quiz-hub）

单站点多分页静态刷题网站：把两份课程题库整合在**同一个站点的顶部双分页**中（`毛概 1,344` | `英语词汇填空 475`），切换分页不刷新整页、主题随之切换，且两份题库的进度、错题本、收藏夹与答题历史完全隔离。

## 在线入口

- 站点入口：[https://rogent-z.github.io/exam-quiz-hub/](https://rogent-z.github.io/exam-quiz-hub/)
- 毛概分页：[https://rogent-z.github.io/exam-quiz-hub/#maogai](https://rogent-z.github.io/exam-quiz-hub/#maogai)
- 英语词汇填空分页：[https://rogent-z.github.io/exam-quiz-hub/#english](https://rogent-z.github.io/exam-quiz-hub/#english)

> 旧子路径 `/maogai/` 与 `/english/` 已保留轻量跳转页，分别自动跳转至 `/#maogai` 与 `/#english`。

## 两大分页与功能

### 1. 毛概分页（`#maogai` · `public/apps/maogai.{js,css}`）

- 题量：**1,344 题**（源自 `source/毛概题库.json`，0 重复）
  - 单选题 586 题（含 4 道五选单选）
  - 多选题 399 题（含 16 道五选多选，严格全对才得分，支持 `ABCDE`）
  - 判断题 293 题（`正确` / `错误`）
  - 填空题 40 题（自动识别分号分隔多标准答案，并支持人工复核）
  - 简答背诵 26 题（自动拆分 `①②③…` 要点，支持翻背自评）
- 章节：导论（77）、第一章（83）、第二章（195）、第三章（235）、第四章（138）、第五章（136）、第六章（168）、第七章（98）、第八章（105）、综合巩固（83）、简答背诵（26）。
- 子分页：概览、错题本、收藏、简答背诵、题库、历史（含设置与独立 JSON 进度导入导出）。
- 视觉与存储：宣纸素底 + 朱砂红，`localStorage` 键 `exam-quiz:maogai:v1`。

### 2. 英语词汇填空分页（`#english` · `public/apps/english.{js,css}`）

- 题量：**475 题**（源自 `source/英语课文词汇填空题库.json`，0 重复，100% 含词义解析与填空标记）
- 分组：按原题库顺序每 50 题一组（第 1–9 组各 50 题，第 10 组 25 题）。
- 子分页：概览、错题本、收藏、词汇卡、词库、历史（含设置与独立 JSON 进度导入导出）。
- 模式：智能选择题填空（句内实时回填目标词）、拼写默写模式（按中文释义填词，带词长/首字母提示）、模拟测验（50×2=100 分 / 20×2=40 分）、词汇卡翻背与 Web Speech API 朗读。
- 视觉与存储：词典素纸 + 深松青，`localStorage` 键 `exam-quiz:english:v1`。

## 目录结构

```text
Project_08_exam-quiz-hub/
├─ AGENTS.md
├─ README.md
├─ package.json
├─ .github/workflows/deploy.yml    # GitHub Pages 自动测试与部署
├─ source/                         # 原始题库 JSON（保持只读）
│  ├─ 毛概题库.json
│  └─ 英语课文词汇填空题库.json
├─ scripts/
│  ├─ build-data.mjs               # 生成稳定 ID、章节/分组索引及 JS/JSON 双格式数据
│  └─ dev-server.mjs               # 本地零依赖静态预览服务器
├─ public/                         # GitHub Pages 发布目录
│  ├─ index.html                   # 统一单站点入口（顶部切换毛概 / 英语词汇填空分页）
│  ├─ shared/                      # 通用核心、图标、样式与分页切换壳 shell.js
│  ├─ apps/                        # 两个独立挂载模块（maogai.{js,css} / english.{js,css}）
│  ├─ data/                        # 生成后的 maogai.{json,js} 与 english.{json,js}
│  ├─ maogai/index.html            # 旧链接跳转至 ../#maogai
│  └─ english/index.html           # 旧链接跳转至 ../#english
└─ tests/                          # 数据完整性、判题回归、相对路径与单站分页校验
```

## 常用入口

```powershell
# 重新生成题库数据
npm run build:data

# 运行全部测试
npm test

# 本地启动预览（http://127.0.0.1:4173/）
npm run serve
```

> 注：Windows PowerShell 若拦截 `npm.ps1`，请改用 `npm.cmd run build:data` / `npm.cmd test` / `npm.cmd run serve`。

也可直接双击打开 `public/index.html` 离线使用。更换浏览器或设备前，请在对应分页的“历史”→“进度备份”中导出 JSON 并在新设备导入。

## 当前状态

- 已整合为统一单站点顶部双分页结构（`#maogai` / `#english`），并保留旧子路径 `/maogai/`、`/english/` 重定向兼容。
- 14 项自动化测试全部通过；桌面端（1280×900）与移动端（390×844）浏览器交互与布局核验通过（零控制台错误、零资源失败、无横向溢出）。

## 后续维护

- 修正题目内容或答案时保持 `id` 不变，先改 `source/` 再执行 `npm run build:data` 与 `npm test`。
- 推送 `main` 分支将触发 GitHub Actions 运行测试并自动发布至 GitHub Pages。

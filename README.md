# 优绩主义（exam-quiz-hub）

单站点顶部双分页刷题网站（`毛概 1,344` | `基础学术英语 475`），**每个分页内仅保留「随机刷题」「错题本」「题库」三个功能**，两份题库本地进度完全隔离。

## 在线入口

- 统一站点：[https://rogent-z.github.io/exam-quiz-hub/](https://rogent-z.github.io/exam-quiz-hub/)
- 毛概分页：[https://rogent-z.github.io/exam-quiz-hub/#maogai](https://rogent-z.github.io/exam-quiz-hub/#maogai)
- 基础学术英语分页：[https://rogent-z.github.io/exam-quiz-hub/#english](https://rogent-z.github.io/exam-quiz-hub/#english)

> 旧子路径 `/maogai/` 与 `/english/` 保留轻量跳转页，分别跳回 `/#maogai` 与 `/#english`。

## 核心规则

### 1. 每轮固定 50 题（按题型总量比例分配）

- **毛概**（客观题 1,278 题）：按总量自动分配为 **单选 23 题 + 多选 16 题 + 判断 11 题 = 50 题**；题库页完整展示全部 **1,344 题**（含填空 40 与简答 26，可按题型筛选和搜索）。
- **基础学术英语**（475 题）：每轮随机抽取 **50 题**；题库页完整展示全部 **475 题**。

### 2. 抽题概率权重

- 未练题：正常权重 **`1p`**
- 首次答错（**每道题限一次，且最优先执行**）：直接加权至 **`6p`**（即使此前曾答对过，第一次答错仍直接跳至 `6p`）
- 任意题目每做对一次：权重降至当前的 **`0.9` 倍**
- 已用过首错加权后每做错一次：权重增至当前的 **`1.1` 倍**（上限 **`6p`**）

### 3. PC 端刷题交互

- **鼠标滚轮**：向下切下一题、向上切上一题（带防抖与题号栏滚动保护）
- **左键点击选项**：单选、判断与英语填空**左键直接出答案**（无需二次点击）；多选题左键勾选/取消
- **右键确认**：毛概多选题在题目卡片内**右键**直接提交确认答案（同时保留提交按钮供触屏/触控板使用）

## 目录结构

```text
Project_08_exam-quiz-hub/
├─ AGENTS.md
├─ README.md
├─ package.json
├─ .github/workflows/deploy.yml    # GitHub Pages 自动测试与部署
├─ source/                         # 原始题库 JSON（保持只读）
├─ scripts/
│  ├─ build-data.mjs               # 生成稳定 ID 与 JS/JSON 双格式数据
│  └─ dev-server.mjs               # 本地零依赖静态预览服务器
├─ public/                         # GitHub Pages 发布目录
│  ├─ index.html                   # 单站点双分页入口
│  ├─ shared/                      # quiz-core.js / icons.js / shell.js / tokens.css
│  ├─ apps/                        # maogai.{js,css} / english.{js,css}
│  ├─ data/                        # maogai.{json,js} / english.{json,js}
│  ├─ maogai/index.html            # 旧链接跳转至 ../#maogai
│  └─ english/index.html           # 旧链接跳转至 ../#english
└─ tests/                          # 数据完整性、权重与比例、静态与精简校验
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

> Windows PowerShell 若拦截 `npm.ps1`，请改用 `npm.cmd`。

## 当前状态

- 当前版本：[v0.6.0](https://github.com/RoGent-Z/exam-quiz-hub/releases/tag/v0.6.0)（版本树见 [CHANGELOG.md](CHANGELOG.md)）。
- 配套题库生成器：[优绩主义 · 题库工坊](https://rogent-z.github.io/youji-bank-studio/)（独立仓库 `RoGent-Z/youji-bank-studio`，同源共享 IndexedDB，生成后可一键跳转回 `#imported/<key>` 自动加载，也支持导出/拖拽 `youji-bank-v1` JSON）。
- 顶栏含统一首页仪表盘（`#home`，底部提供极简无框四轴 `E/I · S/N · T/F · J/P` MBTI 偏好条，默认中性、下轮生效）与两科独立分页（`#maogai` / `#english`，各保留随机刷题 / 错题本 / 题库三分页，页内居中细线页签无突兀通栏白条，顶栏锁定位置并带滑动下划线），并提供全站一键全屏按钮与 `theme-color` 六态联动。
- 已完成移动端与窄屏适配（`viewport-fit=cover` 与安全区适配、`<=680px` 底部拇指操作栏与平面 `题号` 底抽屉、掌握度条点击提示、`>=44px` 触控热区、防 iOS 自动放大 `16px` 输入框、`360px` 原生表格排版与无横向溢出）；底层 FSRS 调度、无偏校准 Beta-Binomial 预测模型与 PC 端鼠标操作保持不变。
- 自动化测试 `23/23` 通过；已推送并部署至 GitHub Pages。

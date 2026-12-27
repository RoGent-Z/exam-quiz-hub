# 刷题站合集（exam-quiz-hub）

基于两份课程题库分开打造的**两个独立静态刷题网站**，零外部依赖、支持离线打开与 GitHub Pages 子路径部署，两站进度、错题本、收藏夹与答题历史完全隔离。

## 在线入口

- 总入口：[https://rogent-z.github.io/exam-quiz-hub/](https://rogent-z.github.io/exam-quiz-hub/)
- 毛概刷题站：[https://rogent-z.github.io/exam-quiz-hub/maogai/](https://rogent-z.github.io/exam-quiz-hub/maogai/)
- 英语课文词汇填空站：[https://rogent-z.github.io/exam-quiz-hub/english/](https://rogent-z.github.io/exam-quiz-hub/english/)

## 题库与功能

### 1. 毛概刷题站（`public/maogai/`）

- 题量：**1,344 题**（源自 `source/毛概题库.json`，0 重复）
  - 单选题 586 题（含 4 道五选单选）
  - 多选题 399 题（含 16 道五选多选，严格全对才得分，支持 `ABCDE`）
  - 判断题 293 题（`正确` / `错误`）
  - 填空题 40 题（自动识别分号分隔多标准答案，并支持人工复核）
  - 简答背诵 26 题（自动拆分 `①②③…` 要点，支持翻背自评）
- 章节：导论（77）、第一章（83）、第二章（195）、第三章（235）、第四章（138）、第五章（136）、第六章（168）、第七章（98）、第八章（105）、综合巩固（83）、简答背诵（26）。
- 模式：智能加权练习、顺序刷题、随机专项、模拟考试（标准 100 分卷：单选 40×1 + 多选 20×2 + 判断 20×1；快速 50 分卷）、错题本、收藏夹、简答背诵卡、总题库检索、答题历史与进度导入导出。
- 视觉：宣纸素底与朱砂红主色，独立深浅色切换，本地存储键 `exam-quiz:maogai:v1`。

### 2. 英语课文词汇填空站（`public/english/`）

- 题量：**475 题**（源自 `source/英语课文词汇填空题库.json`，0 重复，100% 含词义解析与填空标记）
- 分组：按原题库顺序每 50 题一组（第 1–9 组各 50 题，第 10 组 25 题）。
- 模式：智能选择题填空（句内实时回填目标词）、拼写默写模式（按中文释义填词，支持提示首字母/词长）、模拟测验（50×2=100 分 / 20×2=40 分）、词汇卡翻背、浏览器语音朗读（Web Speech API）、错题本、收藏夹、词库检索、答题历史与进度导入导出。
- 视觉：词典素纸与深松青主色，独立深浅色切换，本地存储键 `exam-quiz:english:v1`。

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
│  ├─ index.html                   # 双站独立入口门户
│  ├─ shared/                      # 无关主题的通用评分/加权/存储核心与图标
│  ├─ data/                        # 生成后的 maogai.{json,js} 与 english.{json,js}
│  ├─ maogai/                      # 毛概独立刷题站
│  └─ english/                     # 英语课文词汇填空独立刷题站
└─ tests/                          # 数据完整性、判题回归、相对路径静态校验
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

也可直接双击打开 `public/index.html`、`public/maogai/index.html` 或 `public/english/index.html` 离线使用。更换浏览器或设备前，请在对应站点的“进度备份”中导出 JSON 并在新设备导入。

## 当前状态

- `v1.0.0` 已发布至 GitHub 仓库 `RoGent-Z/exam-quiz-hub`，并通过 GitHub Actions 部署 GitHub Pages。
- 数据完整性、判题回归、加权选题、备份校验与相对路径静态检查共 13 项测试通过。
- 本地三站端到端交互与移动端（390px）检查通过，零控制台错误与零资源失败。

## 后续维护

- 修正题目内容或答案时保持 `id` 不变，先改 `source/` 再执行 `npm run build:data` 与 `npm test`。
- 推送 `main` 分支将触发 GitHub Actions 运行测试并自动发布至 GitHub Pages。

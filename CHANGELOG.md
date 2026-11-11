# 发布记录（CHANGELOG）

每次发布前在顶部追加一条。线上地址固定：`https://kids-english-home.app.workbuddy.host/?sharecode=3ON7DDCKUO`。  
发布前固定动作见 README「发布前固定动作」：git 存档 + tag + 本文件追加 + build + 托管发布 + 线上校验。

## 2026-11-11 16:41 · 第十次发布（release-20261111-1641）

- 账号：首次设密码（邮箱验证码 / 邮箱密码 / 手机短信）；家长↔孩子统一 PIN 锁定
- 发音：整段 TTS 优先 + 真发声探测 + 静默才逐词 MP3 回落
- 同步：学习域行级并集；内容域业务键三方逐行合并；云端 version + CAS + 冲突重试
- 事故修复：同步覆盖本机学习/积分 → 改 smartSync + 覆盖前学习备份 + 一键恢复
- 校验：第十次发布后线上已为新客户端，走 CAS 与行级合并

## 2026-11-11 20:53 · 第十一次发布（release-20261111-2053）

- 阶段1 回归基线：统一 BASE_URL 默认 5173 + 抽 `scripts/_config.mjs` 共享配置（修复 23 个脚本端口分裂）；
  三个自检脚本（sign/ise/ai）补断言与非零退出；新增 `npm test` 汇总 runner（自动起 vite、跑 27 个本地套件、汇总退出码）；
  新增 `smoke-unit.mjs` 纯函数单测；构建注入 commit/buildTime 清单（`window.__BUILD__`）；线上校验改用构建清单比对；
  `check-online-backup.mjs` 破坏性 `localStorage.clear()` 加 `ONLINE_RESET=1` 守卫
- 阶段2 P1 真 bug（B1–B4）：单元挑战跳卡修复（SprintSession 改 `remaining[0]`）；兑换统一 `spendable` 并审批复核余额（待审批占用可用额、不足自动拒绝并记 `note`）；
  听写归一化保留连字符/破折号（`ice-cream`≡`ice cream`）；答错词次日进复习（`recordSprintExposure` 仅非答错非到期才恢复原 `dueAt`）
- 阶段2 P1 真 bug（B5–B7）：`ensureLog` 改计划追溯打断打卡（当天已开始/已完成则不动 tasks 结构）；
  `speak()` 单例并发挂起修复（引入 `activeSpeak` 上下文，新朗读先取消上一个确保旧 Promise 必 settle）；
  新增 `ErrorBoundary` 包裹根，避免单组件异常整页白屏
- 回归中暴露并修复：B2 审批逻辑漏置 `status='approved'`（余额复核通过却不置状态，导致待审批态）；`test-all.mjs` 误从 `node:path` 导入 `fileURLToPath`（属 `node:url`）
- 本地浏览器套件回归 27/27 全绿（含主流程 `smoke.mjs` 兑换审批）；`tsc -b` 与 `npm run build` 通过

## 待发布（本次未上线）

（无）


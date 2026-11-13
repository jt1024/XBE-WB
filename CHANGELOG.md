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

## 2026-11-12 上午上线 · 第十二次发布（commit / tag 11-11 23:55，release-20261111-2355）

- **A 删除墓碑（第 ④ 层根除）**：`AppState.tombstones` 业务键集合，删除词条 / 清空单元 / 删商品 / 删孩子自动登记；
  合并时取双方并集并按墓碑过滤内容行——旧设备回传「删除前整包」不再复活已删内容（此前唯一不可逆生产风险）；
  重新导入 / 重加同一词条自动摘除墓碑，整册覆盖与家长重加不受阻；新增 `smoke-tombstone.mjs` 18 项回归
- **B 下掉手机验证码独立登录入口**：手机验证码是与邮箱互相隔离的独立账号（看不到邮箱账号数据），入口已移除，
  登录仅保留「邮箱验证码 / 邮箱密码」两种；`smoke-account` / `smoke-sync` 断言同步更新
- **C 线上改用 dist 静态托管**：发布链改为本地 `npm run build`（git 可用 → `__COMMIT__` 正确注入）→ 托管 dist 静态产物，
  根治线上 `window.__BUILD__.commit` 显示 `unknown`、`check-online` 无法确定性校验的问题
- `test-all.mjs` 将 `list-models.mjs` 移入 EXCLUDE（需真实云登录会话才有 `/.cloud/llm/models` 响应，与 check-online 同类）
- 本地回归 31/31 全绿（新增 smoke-tombstone；smoke-syncmerge 补 tombstones 字段写回条件后 13 项全过）；`tsc -b` 通过
- 发布方式改为 dist 静态托管：本地 `npm run build` 产物复制到 `site/`，沙箱用 `python3 -m http.server --directory site` 服务；`window.__BUILD__.commit` = `587e0f6`，线上可确定性比对
- **发布状态（11-12 上午，已上线）**：`verified:true`，链接不变（sharecode `3ON7DDCKUO`）。浏览器会话校验：HTTP 200 / 标题「英语自学屋」/ `window.__BUILD__.commit` 与本地 HEAD 一致 / 无 pageerror 与 4xx；`/src/kid/speech.tsx` 返回 404 证明线上已不是 dev server；`/.cloud/llm/models` 由网关返回 401 JSON（非静态 404）证明云通道分流仍在。**插曲**：首次发布 `SITES_START_FAILED`（`startCmd` 里 `$PORT` 未展开 → Python 退回默认 8000，平台探测 3000 超时），失败重启了原沙箱致链接临时不可用；用户明确授权后把端口写死 3000 重发恢复。**遗留已于 11-13 08:38 关闭**：用户明确指令「提交github」后权限放行，`git push origin main --tags` 成功，远端 main = `587e0f6`、远端已有 tag `release-20261111-2355`（此前因读 `~/.ssh/` 密钥被权限规则拒绝）。

## 2026-11-13 08:38 · 第十三次发布（release-20261113-0838）

- **性质**：补推送 + 文档归档 + 按固定链重新部署，**业务代码零改动**（与第十二次 `587e0f6` 同一份源码）。
- 归档内容：第十二次发布状态从「未上线」更正为「已上线」并关闭 git 遗留；需求文档 §10.9 与变更记录同步；README 新增「静态托管发布要点」（端口写死 3000、`site/` 临时目录、`$PORT` 不展开、失败会重启沙箱）；项目 MEMORY.md 与 11-12 / 11-13 每日日志入仓。
- 发布方式沿用静态托管：`npm run build` → 复制 dist 到临时 `site/` → `python3 -m http.server 3000 --bind 0.0.0.0 --directory site`（`language=static`、`port=3000`、复用 appId）。因 HEAD 变化重新构建，让 `window.__BUILD__.commit` 与本次提交一致。
- 线上校验结果在本条发布完成后以会话为准；**发布后不再 commit**，避免本地 HEAD 变化使线上构建清单失去确定性比对能力。

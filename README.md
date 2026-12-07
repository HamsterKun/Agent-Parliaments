# Agent Parliaments

本地多 Agent Harness 圆桌议会桌面端应用：将本机安装并登录好的多个 Agent Harness（首批已接入 **Antigravity (`agy`)** 与 **OpenAI Codex (`codex app-server`)**，并预留 **Claude Code (`claude`)** 与 **DeepSeek Harness (`dsh`)** 扩展位，同时内置 **Council Simulator** 离线演练引擎）编入同一个讨论组，自由搭配模型与思考档位（`low` / `medium` / `high` / `xhigh`），由指定的主持 Agent 驱动多轮盲写、交叉评审与共识表决，达成一致后自动交付并停止。

## 核心特性

- **统一 Harness 适配层 (`src/main/harnesses/`)**
  - **Codex Adapter (`codex-adapter.ts`)**：自动探测 Windows AppX (`OpenAI.Codex`)、`CODEX_BINARY_PATH`、`@openai/codex` 与 `PATH`，使用原生 `codex app-server --stdio` JSON-RPC 2.0 双向流式通信（支持动态拉取 `model/list`、多轮 Thread 复用、思考流与工具事件推送、自动拒绝非授权审批防卡死、进程树清理）。
  - **Antigravity Adapter (`agy-adapter.ts`)**：自动探测 `AGY_BINARY_PATH`、`%LOCALAPPDATA%\agy\bin\agy.exe`、`~/.local/bin/agy` 与 `PATH`，使用 `agy models` 动态获取模型清单，并通过 `agy --input-format stream-json --output-format stream-json --model <id> --effort <level>` 实现多轮持久会话流式交互。
  - **Claude Code / DeepSeek Harness 预留位 (`stub-adapters.ts`)**：自动检测本机 CLI 安装状态，后续只需补齐对应 Adapter 即可无缝启用。
  - **Council Simulator (`mock-adapter.ts`)**：内置离线演练引擎，零 Token 消耗即可完整体验多轮流式辩论、共识表决与自动交付闭环。
- **议会有限状态机编排引擎 (`src/main/orchestrator/`)**
  - 流程：`briefing` → `blind_draft`（独立盲写防盲从）→ `critique_refine`（主持统筹与交叉打磨）→ `consensus_gate`（全员结构化表决）→ `finalizing` → `completed`（全员无阻塞异议后自动停机并释放子进程）。
  - 支持人工随时**暂停 / 恢复 / 插话引导 / 提前终审 / 手动停止**，以及 `maxRounds` 硬熔断与协议解析安全降级。
  - 本地原子化持久化（会话 JSON 快照 + JSONL 事件日志）。
- **三栏桌面端 UI (`src/renderer/`)**
  - 左侧：本地 Harness 健康状态指示 + 讨论组列表 + 新建讨论组弹窗（模型、思考档位、角色、沙箱权限、主持席位自由选配）。
  - 中间：多 Agent 实时流式辩论窗（可折叠思考过程、工具调用日志、共识表决徽章、人工插话栏）。
  - 右侧：实时演进的中央交付产物（支持版本切换与一键复制）与全员共识矩阵。

## 快速开始

> Windows PowerShell 默认策略若禁用 `.ps1` 脚本，请使用 `npm.cmd` / `npx.cmd`（或在 CMD 中执行 `npm`）。

```powershell
# 1. 安装依赖
npm.cmd install

# 2. 启动桌面端开发模式
npm.cmd run dev

# 3. 类型检查 / 单元测试 / 生产构建
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
```

### 本地 CLI 准备

- **Codex**：已安装 Windows AppX 版 Codex 或 `codex` CLI 并登录即可自动识别。
- **Antigravity CLI (`agy`)**：若尚未安装独立 CLI，可在 PowerShell 运行：
  ```powershell
  irm https://antigravity.google/cli/install.ps1 | iex
  ```
  安装完成后重新打开终端并执行 `agy` 完成登录，在软件内点击「本地 Harness 引擎 -> 刷新」即可使用。

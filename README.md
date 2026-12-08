# Agent Parliaments

本地多 Agent Harness 圆桌议会桌面端应用。将本机的 **Antigravity (`agy`)**、**OpenAI Codex (`codex app-server`)**、**Claude Code (`claude`)**、**DeepSeek Harness (`dsh`)**、**WorkBuddy (`codebuddy`)** 和 **自定义 API** 编入同一个讨论组，自由搭配模型与思考档位，由指定的主持 Agent 驱动多轮盲写、交叉评审与共识表决，达成一致后自动交付并停止。

## 核心特性

- **统一 Harness 适配层 (`src/main/harnesses/`)**
  - **Codex Adapter (`codex-adapter.ts`)**：自动探测 Windows AppX (`OpenAI.Codex`)、`CODEX_BINARY_PATH`、`@openai/codex` 与 `PATH`，使用原生 `codex app-server --stdio` JSON-RPC 2.0 双向流式通信（支持动态拉取 `model/list`、多轮 Thread 复用、思考流与工具事件推送、自动拒绝非授权审批防卡死、进程树清理）。
  - **Antigravity Adapter (`agy-adapter.ts`)**：自动探测 `AGY_BINARY_PATH`、`%LOCALAPPDATA%\agy\bin\agy.exe`、`~/.local/bin/agy` 与 `PATH`，使用 `agy models` 动态获取模型清单，并通过 `agy --input-format stream-json --output-format stream-json --model <id> --effort <level>` 实现多轮持久会话流式交互。
  - **Claude Code / DeepSeek Harness**：探测本机 CLI，支持多轮流式会话。
  - **WorkBuddy Adapter (`workbuddy-adapter.ts`)**：优先使用独立 `codebuddy`，从 CLI 读取模型清单，通过双向 `stream-json` 传输多轮对话、思考增量和工具事件。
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

Windows x64 和 ARM64 可在「本地 Agent Harness 引擎」中点击「安装 CLI」。选择下载和安装目录，再点击「开始安装」。安装完成后可打开官方登录窗口，完成授权后返回面板刷新。已经安装的 CLI 也可在面板打开登录窗口。

安装器从各引擎的官方发布源下载程序，DeepSeek 和 WorkBuddy 会按需下载并共用应用专用的 Node.js 24，无需预装 Node.js 或修改系统 PATH。

- **Codex**：已安装 Windows AppX 版 Codex 或 `codex` CLI 并登录即可自动识别。
- **Antigravity CLI (`agy`)**：若尚未安装独立 CLI，可在 PowerShell 运行：
  ```powershell
  irm https://antigravity.google/cli/install.ps1 | iex
  ```
  安装完成后重新打开终端并执行 `agy` 完成登录，在软件内点击「本地 Harness 引擎 -> 刷新」即可使用。

#### WorkBuddy

在 Windows PowerShell 中安装并启动官方独立 CLI。macOS / Linux 使用 `npm` 和 `codebuddy`。

```powershell
npm.cmd install -g @tencent-ai/codebuddy-code
codebuddy.cmd
```

按 CLI 提示完成首次登录，或在交互会话内使用 `/login`。随后在 Agent Parliaments 中打开「本地 Agent Harness 引擎」并点击「刷新」，在席位的 Harness 下拉框中选择 WorkBuddy，再选择模型和思考档位。云端模型清单随 CLI 版本及账号可用权限而异。

使用 API Key 时，在启动 Agent Parliaments 的环境中设置 `CODEBUDDY_API_KEY`。中国站还需设置 `CODEBUDDY_INTERNET_ENVIRONMENT=internal`。自定义 CLI 安装位置可通过 `CODEBUDDY_BINARY_PATH` 指定入口或可执行文件。Windows 在找不到独立 CLI 时可探测常见安装目录及 `D:\Workbuddy` 下的桌面内置 CLI，并显示其已配置的 `custom-local:*` 模型。云端席位使用独立 CLI 的登录态。

[官方安装指南](https://www.codebuddy.cn/docs/cli/installation) · [官方认证说明](https://www.codebuddy.cn/docs/cli/iam)

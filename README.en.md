<div align="center">

<img src="resources/icon.png" width="88" alt="Agent Parliaments" />

# Agent Parliaments

**Seat the AI agents on your computer at one round table. They discuss, review each other, vote, and hand you an answer they all agree on.**

Antigravity · Codex · Claude Code · DeepSeek · WorkBuddy · Qoder · Qoder CN · ZCode · any OpenAI-compatible API

[简体中文](README.md) · **English** · [日本語](README.ja.md)

</div>

![Home](docs/screenshots/home.png)

> The app's interface is available in English, Japanese and Simplified Chinese: switch it with the language button at the top right. The screenshots in this guide show the Chinese interface, so button names are given in Chinese followed by their English meaning.

---

## One agent's answer is often just its first instinct

Ask the same question and every agent answers differently. Each has its strengths and each has its blind spots. Until now you had to copy and paste between windows and be the judge yourself.

Agent Parliaments lets them hold a meeting instead. Every member first writes a proposal on its own, without seeing the others. The moderator merges them into one draft. Then everyone votes. If anyone objects, the draft goes back for another round of review with those objections, until everyone agrees. What you get at the end has been worked over several times and has everyone's approval.

Everything runs on your own computer, using the agents you have already installed and signed in to.

## Watch them meet

Here is a real session. The topic is one line: **"Write the most human-sounding one-line greeting."** Antigravity moderates; Codex and DeepSeek take part as members.

### Independent proposals first

Once the topic is posted, every member writes its own proposal without seeing what the others wrote, so nobody simply follows the crowd. The seat list on the right shows in real time whether each member is thinking, writing or done.

![The discussion](docs/screenshots/chamber.png)

### Vote until everyone agrees

The moderator turns everyone's views into a draft and calls a vote. Every vote comes with a reason. If anyone objects, the discussion goes back to review and the draft is revised with that objection in mind, for as many rounds as you allow. This time both members voted yes, the moderator signed off, and the session ended on its own.

![Consensus reached](docs/screenshots/consensus.png)

### Get the final deliverable

The result lives in the deliverable tab (交付文档). Every round of revision is kept as a version, so you can go back and see how it improved step by step, or copy it with one click.

> The greeting they chose: **"没啥事，就问问你最近过得怎么样。"** ("Nothing much — just wanted to ask how you've been.")
> The document explains why. Opening with "nothing much" reassures the other person that you are not about to ask for a favour, and the rest puts the focus on them, so it feels natural and carries no pressure. It also lists when to use it, when to avoid it, and how to check that it really sounds human.

![The deliverable](docs/screenshots/deliverable.png)

## You decide how the meeting runs

Different questions call for different meetings. Some need several rounds of critique; for others a quick round of comments is enough. In the **workflow editor** you build your own meeting flow from blocks:

- **Topic kickoff / Final sign-off**: where the meeting starts and ends
- **Blind proposals**: each member proposes independently
- **Round robin**: members speak one after another, building on the previous speaker
- **Peer review**: members review each other's proposals and suggest changes
- **Red team vs. blue team**: the red team hunts for problems, the blue team answers them
- **Moderator synthesis**: the moderator sums up and updates the draft
- **Vote**: unanimous, simple majority or at least two thirds; a failed vote sends the draft back
- **Human decision**: pause at a key point and wait for you to approve or send it back
- **Custom step**: define the step with your own prompt

![Workflow editor](docs/screenshots/workflow.png)

Several ready-made workflows are built in:

| Workflow | Good for |
|---|---|
| **Standard consensus** (标准共识议会) | Independent proposals, moderator merge, final draft once the vote is unanimous. Most questions worth polishing |
| **Red vs. blue · human decision** (红蓝攻防 · 人类拍板) | Attack and defend, then revise; you decide whether it ships. Design reviews and risk checks |
| **Quick round table** (极速圆桌模式) | Everyone speaks once, the moderator sums up and delivers. A quick read of everyone's opinion |
| **Deep refinement** (深度直连打磨) | Blind proposals, peer critique and a round-table pass, layer by layer. Complex design questions |

Copy any built-in workflow with one click and edit it. The editor checks your flow and flags branches that lead nowhere.

## You stay in charge

The agents do the talking, but you keep the wheel:

- **Step in any time**: while the discussion runs, add requirements, correct its course or attach reference material
- **Pause and resume**: want to see where everyone stands? Pause whenever you like
- **Wrap up early**: good enough already? Have the moderator finish and deliver
- **Stop any time**: one click ends the session and every agent process is shut down cleanly
- **Acceptance criteria**: write down what "done" means up front, and every member judges against it
- **Bring material**: drag or paste images, videos and documents straight into the input box
- **Pick a workspace**: point a session at a project folder so the agents can read your code; each seat can be set to read-only or writable

## Build your own parliament

Configure every seat on its own: which agent, which model, how hard it thinks, and what role it plays (architect, red-team reviewer, product designer…). Mix agents from different vendors, or let different models from the same vendor debate. If you don't want to set up seats one by one, click 一键配双席 (two seats in one click) and start right away.

Supported agents:

| Agent | Notes |
|---|---|
| **Google Antigravity** | Uses the local `agy` CLI |
| **OpenAI Codex** | Detects the Codex desktop app or the `codex` CLI |
| **Claude Code** | Uses the local `claude` CLI |
| **DeepSeek Harness** | Detects the DSH desktop app or the `dsh` CLI |
| **WorkBuddy** | Uses the `codebuddy` CLI |
| **Qoder** | International edition (qoder.com accounts), using the `qoder` CLI; installable from the app |
| **Qoder CN** | China edition (qoder.cn accounts, formerly Tongyi Lingma), using the `qodercn` CLI; installable from the app |
| **ZCode** | Uses the `zcode` CLI; installable from the app, with the model set in ZCode's own config |
| **Custom API** | Any OpenAI-compatible model service; just enter the URL and key |

The bottom-left corner shows which agents are ready. The Engines panel (引擎) shows where each one is installed and which models it offers, and lets you sign in. **Agents you haven't installed yet can be installed from inside the app with one click**, with no environment setup on your part.

![Engines panel](docs/screenshots/engines.png)

---

## Getting started

### Install

Windows is supported today. Download the installer from [Releases](https://github.com/HamsterKun/Agent-Parliaments/releases/latest) and run it, or run from source (see below).

Installed copies check for new versions at launch and while running. When one is out, a "New version" badge appears at the top right: open it and choose "Download and restart". Once the download finishes, the app restarts and installs it.

### First run

1. Click 引擎 (Engines) in the top-right corner and make sure at least two agents show 已就绪 (ready). For any that are missing, click 安装 CLI (install CLI), then 登录 (sign in).
2. On the home page, name your session and click 进入讨论组 (enter).
3. On the right, click 一键配双席 (two seats in one click), or add the members you want one by one.
4. Type your topic in the box at the bottom and press Enter. The meeting begins.

<details>
<summary><b>Installing agents manually</b></summary>

<br>

The in-app installer downloads each agent from its official source and sets up the Node.js that DeepSeek, WorkBuddy, Qoder and Qoder CN need, without touching your system environment. If you prefer to install them yourself:

- **Codex**: install the Codex desktop app or the `codex` CLI and sign in; the app finds it automatically.
- **Antigravity**: run the command below in PowerShell, then run `agy` once in a new terminal to sign in.
  ```powershell
  irm https://antigravity.google/cli/install.ps1 | iex
  ```
- **WorkBuddy**: install the official CLI, start it and follow the sign-in prompt (or type `/login` in a session).
  ```powershell
  npm.cmd install -g @tencent-ai/codebuddy-code
  codebuddy.cmd
  ```
  To use an API key, set `CODEBUDDY_API_KEY`. The China site also needs `CODEBUDDY_INTERNET_ENVIRONMENT=internal`. See the [installation guide](https://www.codebuddy.cn/docs/cli/installation) and [authentication docs](https://www.codebuddy.cn/docs/cli/iam).

- **Qoder**: run the official install script in PowerShell, then sign in (or set `QODER_PERSONAL_ACCESS_TOKEN`).
  ```powershell
  irm https://qoder.com/install.ps1 | iex
  qoder login
  ```
- **Qoder CN**: the edition for mainland-China accounts. Its accounts are separate from the international ones, and its token variable is `QODERCN_PERSONAL_ACCESS_TOKEN` (create one at qoder.cn/account/integrations). See the [official guide](https://docs.qoder.cn/cli/installation).
  ```powershell
  irm https://static.qoder.com.cn/qoder-cli-cn/install.ps1 | iex
  qodercn login
  ```
- **ZCode**: there is no official Windows CLI. The in-app install is a single-file build we make from the [official ZCode source](https://github.com/zai-org/ZCode) (Apache-2.0), published in this project's Releases and checked against its SHA-256 when downloaded; `scripts/build-zcode-cli.mjs` shows how it is built. You can also build it yourself as the ZCode repository describes. Then sign in with `zcode login`. The model is chosen in ZCode's own config.

Then click 刷新 (refresh) in the Engines panel. If an agent lives somewhere unusual, point the app to it with environment variables such as `CODEX_BINARY_PATH`, `AGY_BINARY_PATH`, `CODEBUDDY_BINARY_PATH`, `QODER_BINARY_PATH`, `QODERCN_BINARY_PATH` or `ZCODE_BINARY_PATH`.

</details>

<details>
<summary><b>Running from source</b></summary>

<br>

```powershell
npm.cmd install
npm.cmd run dev
```

Build the Windows installer:

```powershell
npm.cmd run package:win
```

To release a new version, bump the version in `package.json`, set a GitHub token with write access to the repository, and run the release script. It builds the app and uploads the installer, `latest.yml` and the `.blockmap` to a draft release for that version; check it, then publish it on GitHub. Installed copies find new versions through `latest.yml`, so a release needs all three files.

```powershell
$env:GH_TOKEN = "<your GitHub token>"
npm.cmd run release:win
```

> If PowerShell blocks `.ps1` scripts, use `npm.cmd` as shown above, or run `npm` from CMD.

</details>

## Privacy

All sessions, deliverables and workflows are stored only on your computer. Each agent uses the account you are already signed in with on this machine; Agent Parliaments itself sends nothing through any intermediate server.

## License

[MIT](LICENSE)

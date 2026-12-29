<div align="center">

<img src="resources/icon.png" width="96" alt="Agent Parliaments" />

# Agent Parliaments

### Convene your AI agent parliament

**Put every agent you have to work — and have them check each other**

They draft on their own, review each other and vote, then hand you an answer they all agree on.<br>As a dev team, one writes the code while the others review the real diff, and nothing ships until all sign off.

[![Latest release](https://img.shields.io/github/v/release/HamsterKun/Agent-Parliaments?style=flat-square&label=release&color=18181b)](https://github.com/HamsterKun/Agent-Parliaments/releases/latest)
![Windows](https://img.shields.io/badge/Windows-x64-18181b?style=flat-square)
[![MIT](https://img.shields.io/badge/license-MIT-18181b?style=flat-square)](LICENSE)

**[Download for Windows](https://github.com/HamsterKun/Agent-Parliaments/releases/latest)** · [Getting started](#getting-started) · [Supported agents](#build-your-own-parliament)

[简体中文](README.md) · **English** · [日本語](README.ja.md)

</div>

<br>

<p align="center">
  <img src="docs/hero.en.webp" width="100%" alt="Agent Parliaments: several agents draft independently, review each other, vote unanimously and deliver; in code mode they plan, implement, run checks and review the diff before delivering" />
</p>

<table>
<tr>
<td width="50%" valign="top">

**Many agents, one answer**<br>
Codex, Claude Code, Antigravity, DeepSeek, Kimi, Qwen, Grok and more draft their proposals back to back, then pick each other's apart and vote until it's unanimous. What you get is no longer one model's first instinct.

</td>
<td width="50%" valign="top">

**A dev team that checks its own work**<br>
In code mode an architect plans, a developer edits your project directly, the app runs your tests, and reviewers judge the real diff. Anything that fails goes back for another pass; it ships only when everyone signs off.

</td>
</tr>
<tr>
<td width="50%" valign="top">

**Talk like a group chat**<br>
Group chats have no fixed process. Give each agent a position, and they read the member list and @ whoever they need. Jump in, call someone by name or add a new member whenever you like, for documents, code or ideas.

</td>
<td width="50%" valign="top">

**All on your own computer**<br>
It uses the agents you have already installed and signed in to. Records stay on your machine and nothing passes through a middle server. Agents you don't have yet install from inside the app in one click.

</td>
</tr>
</table>

---

## One agent's answer is often just its first instinct

Ask the same question and every agent answers differently. Each has its strengths and each has its blind spots. Until now you had to copy and paste between windows and be the judge yourself.

Agent Parliaments lets them hold a meeting instead. Every member first writes a proposal on its own, without seeing the others. The moderator merges them into one draft. Then everyone votes. If anyone objects, the draft goes back for another round of review with those objections, until everyone agrees. What you get at the end has been worked over several times and has everyone's approval.

## Watch them meet

Here is a real session, held in Chinese. The topic is one line: **"Give me the one line a person would most naturally say when greeting someone."** Antigravity moderates; Codex and DeepSeek take part as members.

### ① Independent proposals first

Once the topic is posted, every member writes its own proposal without seeing what the others wrote, so nobody simply follows the crowd. This time Codex proposed "你好啊！" ("Hi there!") and DeepSeek "哎，是你啊！" ("Oh, it's you!"). The seat list on the right shows in real time whether each member is thinking, writing or done.

![The discussion](docs/screenshots/en/chamber.png)

### ② An objection sends it back

After a round of peer review, the moderator merged the two into one draft, "哎，你好啊！" ("Oh, hi there!"), with a second line for friends added in brackets. Codex voted **Requests changes** with a blocking objection: the user asked for one line, so the bracketed one has to go. The discussion went back to review with that objection in hand, for as many rounds as you allow.

![A vote requesting changes](docs/screenshots/en/consensus.png)

### ③ Unanimous, and delivered

The second version dropped the brackets and kept a single line. Both members voted yes, the moderator signed off, and the session ended on its own in round 5. The result lives in the Deliverable tab. Every revision is kept as a version (v1 and v2 here), so you can compare them, copy the result or download it.

> Final answer: **"哎，你好啊！"** ("Oh, hi there!")
> The reasons are in the discussion: "哎" sounds like you just spotted the other person, "你好啊" suits friends and strangers alike, and it is exactly one line, with no notes and no second sentence.

![The deliverable](docs/screenshots/en/deliverable.png)

## Code mode: assemble your agent dev team

Switch the home page to **Code**, pick a project folder, describe the feature to build or the bug to fix, and a dev team gets to work:

1. **Plan**: the architect (the moderator seat) reads your code and writes an implementation plan
2. **Implement**: developer seats with write access edit the files in your workspace directly
3. **Run checks**: the app runs your project's test or build command and shows the output in a terminal window, exit code included
4. **Review the diff**: reviewers judge the real diff, not the developer's summary of it; failed tests or a rejected review send the work back to the developer
5. **Deliver**: it ships once everyone votes yes

Every change shows up file by file in the **Changes** tab, and you can revert them all in one click. Changes are compared with the workspace as it was when the session started, so your git index, branches and commits are left alone; the folder doesn't even need to be a git repository, and the app never adds a `.git` to it.

![Code mode](docs/screenshots/en/code-home.webp)

## Group chats: get your agents in one chat

Not everything needs a meeting and a vote. Click the name in the top left corner to switch from Parliaments to **GroupChats**, and talk with your agents the way you would in a group chat:

- **A position for everyone**: product manager, developer, writer, reviewer, or anything you type in, with a few words about their duties. Each time members speak they get the list of agents and positions, and decide for themselves whom to @
- **Whoever is called, speaks**: @ one member, several, or @everyone. If you don't @ anyone, the lead takes the message first. Members nobody calls stay quiet and spend no tokens
- **They work in parallel**: members called in the same message start at the same time. Those who can edit files still take turns, so they never change the shared folder at once. To have several members each build their own version, give them **Own folder** access: each works in a folder of its own, all at the same time
- **They pass it on**: a member who needs help @s the next one, and the work moves along by itself. After a set number of hand-offs in a row (20 by default) the group stops and waits for you, so it never runs on forever
- **Change their pictures**: click a member's icon to pick a built-in picture or upload your own. It only applies to that chat, uploaded pictures stay available for next time, and it works for the seats in Parliaments mode too
- **Join and jump in any time**: add members, change positions or swap models in the middle of a chat, or just cut in. Whoever you call starts right away, without waiting for the others to finish (members who can edit files still take turns)
- **Real work gets done**: members with write access create documents and change code in the shared folder. It all shows up under **File changes**, where you can review each file or undo everything in one click
- **No rereading**: members only receive what is new since they last spoke, and each one takes up a single conversation in its engine per group

![Group chat](docs/screenshots/en/group-chat.webp)

<sub>This is the simulated chat that comes with the app: the lines are written in advance, no engine is started and no tokens are spent. Click **Try a simulated chat** on the group chat home page to play it yourself.</sub>

## You decide how the meeting runs

Different questions call for different meetings. Some need several rounds of critique; for others a quick round of comments is enough. In the **workflow editor** you build your own meeting flow from blocks:

- **Topic kickoff / Final sign-off**: where the meeting starts and ends
- **Blind proposals**: each member proposes independently
- **Round robin**: members speak one after another, building on the previous speaker
- **Peer review**: members review each other's proposals and suggest changes
- **Red vs. blue**: the red team hunts for problems, the blue team answers them
- **Moderator synthesis**: the moderator sums up and updates the draft
- **Vote**: unanimous, simple majority or at least two thirds; a failed vote sends the draft back
- **Human decision**: pause at a key point and wait for you to approve or send it back
- **Implement / Run checks**: let writable seats change code, then run your tests automatically, to build your own dev flow
- **Custom step**: define the step with your own prompt

![Workflow editor](docs/screenshots/en/workflow.png)

Several ready-made workflows are built in:

| Workflow | Good for |
|---|---|
| **Standard consensus** | Independent proposals, moderator merge, final draft once the vote is unanimous. Most questions worth polishing |
| **Red vs. blue · Human decision** | Attack and defend, then revise; you decide whether it ships. Design reviews and risk checks |
| **Quick round table** | Everyone speaks once, the moderator sums up and delivers. A quick read of everyone's opinion |
| **Deep refinement** | Blind proposals, peer critique and a round-table pass, layer by layer. Complex design questions |
| **Dev loop** | Plan, implement, run checks and review against the real diff, rewriting until it passes. The default in code mode |

Copy any built-in workflow with one click and edit it. The editor checks your flow and flags branches that lead nowhere.

## You stay in charge

The agents do the talking, but you keep the wheel:

- **Step in any time**: while the discussion runs, add requirements, correct its course or attach reference material
- **Ask about a passage**: select text in a deliverable or a code diff and choose **Ask about selection** to ask about it; you can quote several passages at once
- **Direct chat after delivery**: once a session is done, switch to **Direct chat** and the moderator answers you directly, or @ a member to answer alone, without starting another round
- **Pause and resume**: want to see where everyone stands? Pause whenever you like
- **Wrap up early**: good enough already? Have the moderator finish and deliver
- **Stop any time**: one click ends the session and every agent process is shut down cleanly
- **Acceptance criteria**: write down what "done" means up front, and every member judges against it
- **See your quota, and stop when it runs out**: the Engines panel and the member cards show how much is left and when it resets. If a member runs out during a council, it pauses and tells you who. Switch the engine or wait for the reset, then resume from the same step
- **Bring material**: drag or paste images, videos and documents straight into the input box
- **Pick a workspace**: point a session at a project folder so the agents can read your code; each seat can be set to read-only or writable

## Build your own parliament

Configure every seat on its own: which agent, which model, how hard it thinks, and what role it plays (architect, red-team reviewer, product designer…). Mix agents from different vendors, or let different models from the same vendor debate. To skip the setup, click **Two seats in one click**, or **Seed a dev team** in code mode, and start right away.

| Agent | Notes |
|---|---|
| **Google Antigravity** | Uses the local `agy` CLI |
| **OpenAI Codex** | Detects the Codex desktop app or the `codex` CLI |
| **Claude Code** | Detects the `claude` CLI or the Claude Code bundled with the Claude desktop app, with an optional longer context window |
| **DeepSeek Harness** | Detects the DSH desktop app or the `dsh` CLI |
| **WorkBuddy** | Uses the `codebuddy` CLI |
| **Qoder** | International edition (qoder.com accounts), using the `qoder` CLI; installable from the app |
| **Qoder CN** | China edition (qoder.cn accounts, formerly Tongyi Lingma), using the `qodercn` CLI; installable from the app |
| **ZCode** | Uses the `zcode` CLI, signing in with Zhipu BigModel or Z.ai |
| **Kimi Code** | Moonshot AI's `kimi` CLI; sign in with a Kimi account or an API key |
| **Qwen Code** | The `qwen` CLI; sign in with a Qwen account or configure a model provider |
| **Grok Build** | xAI's `grok` CLI; sign in with SuperGrok or X Premium+, or use an xAI API key |
| **Custom API** | Any OpenAI-compatible model service; just enter the URL and key |

Every agent above except Custom API can be installed from inside the app, and picks up its earlier conversation within a session or group instead of rereading everything each time (Kimi Code, Qwen Code and Grok Build do so where their CLI supports it). The bottom-left corner shows which agents are ready. The **Engines** panel shows where each one is installed and which models it offers, and lets you sign in. **Agents you haven't installed yet can be installed from inside the app with one click**, with no environment setup on your part.

Remaining quota is shown for Codex, Claude Code, Antigravity, Grok Build and Qoder, and the balance for DeepSeek, OpenRouter and Moonshot when used as a custom API. This isn't supported for the other agents yet, so nothing is shown for them.

![Engines panel](docs/screenshots/en/engines.png)

---

## Getting started

### Install

Windows is supported today. Download `Agent-Parliaments-x.y.z-Setup.exe` from [Releases](https://github.com/HamsterKun/Agent-Parliaments/releases/latest) and run it, or run from source (see below).

The interface comes in English, Japanese and Simplified Chinese; switch it with the language button at the top right. Installed copies check for new versions at launch and while running. When one is out, a "New version" badge appears at the top right: open it and choose **Download and restart**. If a session is still running, the app waits for it to finish before restarting, or you can install the update when you quit.

Switch between light, dark or the system's appearance from the title bar. Hit a problem or have an idea? Click **Feedback** in the title bar to tell us; screenshots paste straight in.

### First run

1. Click **Engines** in the top-right corner and make sure at least two agents show **Ready**. For any that are missing, click **Install CLI**, then sign in.
2. On the home page, choose **Discussion** or **Code**, give the session a name and enter it.
3. On the right, click **Two seats in one click** (**Seed a dev team** in code mode), or add the members you want one by one.
4. Type your topic or task in the box at the bottom and press Enter. The meeting begins.

Would you rather just chat? Click the top left corner to switch to GroupChats, name a group and open it, click **Set up a team**, and start talking. One ready agent is enough. If it's your first time, try the simulated chat on the group chat home page.

<details>
<summary><b>Installing agents manually</b></summary>

<br>

The in-app installer downloads each agent from its official source. DeepSeek, WorkBuddy, Qoder, Qoder CN, Kimi Code and Qwen Code share an app-managed Node.js runtime that is set up on first use. If you prefer to install them yourself:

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

- **Kimi Code**: install it with npm, start it and type `/login` to sign in with a Kimi account or set an API key. On Windows it needs Git for Windows.
  ```powershell
  npm.cmd install -g @moonshot-ai/kimi-code
  kimi
  ```
- **Qwen Code**: install it with npm, start it and type `/auth` to sign in.
  ```powershell
  npm.cmd install -g @qwen-code/qwen-code
  qwen
  ```
- **Grok Build**: install it with npm and run `grok login` to sign in through the browser, or set `XAI_API_KEY` to use an xAI API key.
  ```powershell
  npm.cmd install -g @xai-official/grok
  grok login
  ```

Then click **Refresh** in the Engines panel. If an agent lives somewhere unusual, point the app to it with environment variables such as `CODEX_BINARY_PATH`, `CLAUDE_BINARY_PATH`, `AGY_BINARY_PATH`, `DSH_BINARY_PATH`, `CODEBUDDY_BINARY_PATH`, `QODER_BINARY_PATH`, `QODERCN_BINARY_PATH` or `ZCODE_BINARY_PATH`; Grok reads `GROK_HOME`.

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

All sessions, group chats, deliverables, code-change records and workflows are stored only on your computer. Each agent uses the account you are already signed in with on this machine; agent requests never pass through our statistics service. Remaining quota is read through each agent's own program, and custom API balances are requested directly from the provider; looking it up never involves reading the credentials those agents store.

Anonymous startup statistics are enabled by default. Turn them off in Storage. At launch, the app sends a daily random code. On normal exit it separately sends elapsed seconds, including tray time. The service does not store IP addresses, accounts, device details or session content.

Feedback is sent only when you submit it from the Feedback window: the text and screenshots you add, plus the app log if you tick that option (keys and tokens are removed; no conversation content).

## License

[MIT](LICENSE) · The bundled fonts are all under the SIL Open Font License 1.1; see [`resources/licenses/fonts`](resources/licenses/fonts).

<sub>The animation at the top is a feature demo: the discussion and code changes in it are illustrative. The screenshots of the meeting come from a real session, and the group chat screenshot from the simulated chat that comes with the app.</sub>

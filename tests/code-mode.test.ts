import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectCheckCommand, runCheckCommand, WorkspaceGit } from '../src/main/code/workspace-git';
import { codePartOf, nextCodeSeat } from '../src/shared/code-seats';
import { builtInWorkflowPresets, CODE_WORKFLOW_ID, DEFAULT_WORKFLOW_ID, validateWorkflowPreset, workflowKind } from '../src/shared/workflow';
import { formatCodeContext, implementStagePrompt, moderatorSynthesizeStagePrompt, systemInstructions } from '../src/main/orchestrator/prompts';
import type { MemberConfig, ParliamentSession } from '../src/shared/types';
import { HarnessRegistry } from '../src/main/harnesses/registry';
import type { HarnessAdapter, HarnessSessionConfig } from '../src/main/harnesses/types';
import { ParliamentOrchestrator } from '../src/main/orchestrator/engine';
import { ParliamentStore } from '../src/main/storage/store';
import { WorkflowStore } from '../src/main/storage/workflow-store';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });

let root: string;
beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'parliament-code-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe('WorkspaceGit', () => {
  it('tracks a plain folder in a private store, without adding .git to it, and reverts it', async () => {
    const work = path.join(root, 'work');
    mkdirSync(path.join(work, 'src'), { recursive: true });
    mkdirSync(path.join(work, 'node_modules', 'dep'), { recursive: true });
    writeFileSync(path.join(work, 'src', 'a.ts'), 'one\ntwo\n');
    writeFileSync(path.join(work, 'gone.txt'), 'bye\n');
    const tracker = new WorkspaceGit(work, path.join(root, 'history.git'));
    const base = await tracker.baseline('s1');
    expect(await tracker.inRepository()).toBe(false);
    expect(existsSync(path.join(work, '.git'))).toBe(false);

    writeFileSync(path.join(work, 'src', 'a.ts'), 'one\nTWO\nthree\n');
    mkdirSync(path.join(work, 'src', 'new'), { recursive: true });
    writeFileSync(path.join(work, 'src', 'new', 'b.ts'), 'fresh\n');
    rmSync(path.join(work, 'gone.txt'));
    writeFileSync(path.join(work, 'node_modules', 'dep', 'index.js'), 'ignored');

    const changes = await tracker.changes(base);
    expect(changes.files.map(file => [file.status, file.path, file.added, file.removed]).sort()).toEqual([
      ['added', 'src/new/b.ts', 1, 0], ['deleted', 'gone.txt', 0, 1], ['modified', 'src/a.ts', 2, 1],
    ].sort());
    expect(changes.patch).toContain('+TWO');

    expect(await tracker.revert(base)).toBe(3);
    expect(readFileSync(path.join(work, 'src', 'a.ts'), 'utf8')).toBe('one\ntwo\n');
    expect(readFileSync(path.join(work, 'gone.txt'), 'utf8')).toBe('bye\n');
    expect(existsSync(path.join(work, 'src', 'new'))).toBe(false);
    expect((await tracker.changes(base)).files).toEqual([]);
  });

  it('measures only its folder inside a repository and leaves the index, branch and stash alone', async () => {
    const repo = path.join(root, 'repo');
    mkdirSync(path.join(repo, 'pkg'), { recursive: true });
    mkdirSync(path.join(repo, 'other'), { recursive: true });
    git(root, 'init', '--quiet', repo);
    writeFileSync(path.join(repo, 'pkg', 'main.ts'), 'v1\n');
    writeFileSync(path.join(repo, 'other', 'x.ts'), 'x1\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '--quiet', '-m', 'init');
    writeFileSync(path.join(repo, 'pkg', 'staged.ts'), 'staged\n');
    git(repo, 'add', 'pkg/staged.ts');
    const statusBefore = git(repo, 'status', '--porcelain');

    const tracker = new WorkspaceGit(path.join(repo, 'pkg'), path.join(root, 'unused.git'));
    const base = await tracker.baseline('s2');
    expect(await tracker.inRepository()).toBe(true);
    writeFileSync(path.join(repo, 'pkg', 'main.ts'), 'v2\n');
    writeFileSync(path.join(repo, 'other', 'x.ts'), 'x2\n');

    const changes = await tracker.changes(base);
    expect(changes.files).toEqual([{ path: 'main.ts', status: 'modified', added: 1, removed: 1 }]);
    expect(git(repo, 'stash', 'list')).toBe('');
    expect(git(repo, 'diff', '--cached', '--name-only').trim()).toBe('pkg/staged.ts');
    expect(git(repo, 'for-each-ref', '--format=%(refname)', 'refs/agent-parliaments').trim()).toBe('refs/agent-parliaments/s2/baseline');

    await tracker.revert(base);
    expect(readFileSync(path.join(repo, 'pkg', 'main.ts'), 'utf8')).toBe('v1\n');
    // Outside the workspace nothing is put back
    expect(readFileSync(path.join(repo, 'other', 'x.ts'), 'utf8')).toBe('x2\n');
    writeFileSync(path.join(repo, 'other', 'x.ts'), 'x1\n');
    expect(git(repo, 'status', '--porcelain')).toBe(statusBefore);
    expect(existsSync(path.join(root, 'unused.git'))).toBe(false);
  });
});

describe('checks', () => {
  it('detects the test command from the project files', () => {
    const dir = (name: string, files: Record<string, string>) => {
      const folder = path.join(root, name);
      mkdirSync(folder);
      for (const [file, content] of Object.entries(files)) writeFileSync(path.join(folder, file), content);
      return folder;
    };
    expect(detectCheckCommand(dir('npm', { 'package.json': '{"scripts":{"test":"vitest run"}}' }))).toBe('npm test');
    expect(detectCheckCommand(dir('pnpm', { 'package.json': '{"scripts":{"test":"vitest"}}', 'pnpm-lock.yaml': '' }))).toBe('pnpm test');
    expect(detectCheckCommand(dir('placeholder', { 'package.json': '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1","build":"tsc"}}' })))
      .toBe('npm run build');
    expect(detectCheckCommand(dir('rust', { 'Cargo.toml': '' }))).toBe('cargo test');
    expect(detectCheckCommand(dir('go', { 'go.mod': '' }))).toBe('go test ./...');
    expect(detectCheckCommand(dir('py', { 'pyproject.toml': '' }))).toBe('python -m pytest');
    expect(detectCheckCommand(dir('empty', {}))).toBeUndefined();
  });

  it('runs a command and keeps its verdict and output', async () => {
    const pass = await runCheckCommand(root, 'node -e "console.log(\'all good\')"', 20_000);
    expect(pass).toMatchObject({ passed: true, exitCode: 0 });
    expect(pass.output).toContain('all good');
    const fail = await runCheckCommand(root, 'node -e "console.error(\'boom\'); process.exit(3)"', 20_000);
    expect(fail).toMatchObject({ passed: false, exitCode: 3 });
    expect(fail.output).toContain('boom');
    const slow = await runCheckCommand(root, 'node -e "setTimeout(() => {}, 20000)"', 300);
    expect(slow).toMatchObject({ passed: false, timedOut: true });
  });
});

describe('code seats and prompts', () => {
  const seat = (isModerator: boolean, sandbox: MemberConfig['sandbox']) => ({ isModerator, sandbox, role: '' });

  it('fills a code team in order: architect, developer, then reviewers', () => {
    expect(nextCodeSeat([])).toBe('architect');
    expect(nextCodeSeat([seat(true, 'read-only')])).toBe('developer');
    expect(nextCodeSeat([seat(true, 'read-only'), seat(false, 'workspace-write')])).toBe('reviewer');
    expect(nextCodeSeat([seat(false, 'workspace-write')])).toBe('architect');
  });

  it('gives each seat its part from its access, and leaves discussions as they were', () => {
    const member = { displayName: 'A', role: 'x', sandbox: 'workspace-write', isModerator: false } as MemberConfig;
    expect(systemInstructions(member, 'code')).toContain('You are a developer');
    expect(systemInstructions({ ...member, sandbox: 'read-only' }, 'code')).toContain('reviewer with read-only access');
    expect(systemInstructions({ ...member, isModerator: true }, 'code')).toContain('architect');
    expect(systemInstructions({ ...member, sandbox: 'read-only' })).toContain('Keep the workspace read-only');
    expect(systemInstructions(member)).not.toContain('developer');
  });

  it('keeps a seat in its part whatever its file access', () => {
    const seat = { displayName: 'A', role: '自己写的', isModerator: false, sandbox: 'workspace-write', harnessId: 'codex' } as MemberConfig;
    expect(codePartOf({ ...seat, codePart: 'reviewer' })).toBe('reviewer');
    expect(codePartOf({ ...seat, codePart: 'developer', sandbox: 'read-only' })).toBe('developer');
    // Seats saved before the part existed: a default role name in any language, then the file access as before
    expect(codePartOf({ ...seat, role: '审查者' })).toBe('reviewer');
    expect(codePartOf({ ...seat, role: 'Reviewer' })).toBe('reviewer');
    expect(codePartOf({ ...seat, role: '开发者', sandbox: 'read-only' })).toBe('developer');
    expect(codePartOf(seat)).toBe('developer');
    expect(codePartOf({ ...seat, sandbox: 'read-only' })).toBe('reviewer');

    const writable = systemInstructions({ ...seat, codePart: 'reviewer' }, 'code');
    expect(writable).toContain('You are a reviewer, not a developer');
    expect(writable).toContain('run builds and tests');
    expect(writable).not.toContain('read-only');
    expect(systemInstructions({ ...seat, codePart: 'developer', harnessId: 'custom-api' }, 'code')).toContain('you cannot edit files');
  });

  it('formats the changes and checks the next prompts carry', () => {
    const text = formatCodeContext({
      files: [{ path: 'a.ts', status: 'modified', added: 2, removed: 1 }], patch: 'diff --git a/a.ts b/a.ts\n+x', truncated: true, added: 2, removed: 1,
    }, { command: 'npm test', exitCode: 1, passed: false, output: 'FAIL a.test.ts', durationMs: 1500, finishedAt: 0 });
    expect(text).toContain('- M a.ts (+2 -1)');
    expect(text).toContain('cut short');
    expect(text).toContain('`npm test`: failed with exit code 1 (1.5 s)');
    expect(formatCodeContext(undefined, undefined, 'git was not found')).toContain('cannot track changes here: git was not found');
  });

  it('gives the architect the team by label and has it split the work between developers', () => {
    const session = { kind: 'code', topic: 't', acceptanceCriteria: '', messages: [], members: [], votes: {}, workspaceDir: 'D:/p', currentRound: 1 } as unknown as ParliamentSession;
    const member = (displayName: string, modelId: string) => ({ displayName, modelId }) as MemberConfig;
    const architect = member('WorkBuddy', 'glm-5.4');
    const pair = { architect, developers: [member('DeepSeek', 'claude-opus-5-5'), member('DeepSeek', 'deepseek-flash')], reviewers: [member('Codex', 'gpt-6.2-sol')] };
    const plan = moderatorSynthesizeStagePrompt(session, [], undefined, true, pair);
    expect(plan).toContain('- Developer 1: DeepSeek (claude-opus-5-5)\n- Developer 2: DeepSeek (deepseek-flash)\n- Reviewer 1: Codex (gpt-6.2-sol)');
    expect(plan).toContain('"Assignment" section');
    const solo = moderatorSynthesizeStagePrompt(session, [], undefined, true, { ...pair, developers: pair.developers.slice(0, 1) });
    expect(solo).toContain('- Developer 1: DeepSeek (claude-opus-5-5)');
    expect(solo).not.toContain('Assignment');
    expect(moderatorSynthesizeStagePrompt({ ...session, kind: 'discussion' } as ParliamentSession, [], undefined, true, pair)).not.toContain('# Team');
  });

  it('tells each developer which part is theirs and has the later ones build on the earlier ones', () => {
    const session = { kind: 'code', topic: 't', acceptanceCriteria: '', messages: [], members: [], votes: {}, workspaceDir: 'D:/p', currentRound: 1 } as unknown as ParliamentSession;
    const first = implementStagePrompt(session, [], [], true, undefined, { index: 0, count: 2 });
    expect(first).toContain('You are Developer 1 of 2');
    expect(first).toContain('implement only the part it gives to Developer 1');
    expect(first).not.toContain('as the last developer');
    const second = implementStagePrompt(session, [], [], true, undefined, { index: 1, count: 2 });
    expect(second).toContain('You are Developer 2 of 2');
    expect(second).toContain('do not start over');
    expect(second).toContain('as the last developer');
    const solo = implementStagePrompt(session, [], [], true, undefined, { index: 0, count: 1 });
    expect(solo).toContain('Implement the plan in the workspace now');
    expect(solo).not.toContain('Developer 1');
  });

  it('ships a valid dev-loop preset that sends failures back to implementation', () => {
    const preset = builtInWorkflowPresets().find(item => item.id === CODE_WORKFLOW_ID)!;
    expect(validateWorkflowPreset(preset).valid).toBe(true);
    const implement = preset.nodes.find(node => node.type === 'implement')!;
    expect(preset.edges.filter(edge => edge.target === implement.id && edge.sourceHandle === 'rejected')).toHaveLength(3);
  });
});

describe('a code session', () => {
  let orchestrator: ParliamentOrchestrator | undefined;
  afterEach(async () => { await orchestrator?.disposeAll(); orchestrator = undefined; });

  it('plans, implements, fails its checks, fixes, passes review and delivers, with the real diff in the prompts', async () => {
    const data = path.join(root, 'data');
    const work = path.join(root, 'project');
    mkdirSync(work, { recursive: true });
    writeFileSync(path.join(work, 'check.js'), "process.exit(require('fs').readFileSync('done.txt','utf8').trim()==='ok'?0:1)\n");
    const workflows = new WorkflowStore(data);
    const builtIn = workflows.getPreset(CODE_WORKFLOW_ID)!;
    const preset = workflows.savePreset({
      ...builtIn, id: undefined, name: 'dev loop test',
      nodes: builtIn.nodes.map(node => node.type === 'run_checks' ? { ...node, config: { ...node.config, command: 'node check.js' } }
        : node.type === 'finalize' ? node : node),
    });

    const prompts: Array<{ member: string; task: string; prompt: string }> = [];
    const configs: HarnessSessionConfig[] = [];
    let implementations = 0;
    const block = (fence: string, value: object) => ['```' + fence, JSON.stringify(value), '```'].join('\n');
    const adapter: HarnessAdapter = {
      id: 'codex', name: 'Scripted', shortName: 'Scripted',
      async probe() { return { id: 'codex', name: 'Scripted', shortName: 'Scripted', availability: 'ready', models: [], checkedAt: Date.now() }; },
      async createSession(config) {
        configs.push(config);
        return {
          harnessId: 'codex', modelId: config.modelId, effort: config.effort,
          async sendTurn(prompt, callbacks) {
            const task = /^Parliament task: (\w+)/.exec(prompt)?.[1] ?? '';
            prompts.push({ member: config.memberName, task, prompt });
            let text: string;
            if (task === 'implement') {
              implementations++;
              writeFileSync(path.join(config.cwd, 'done.txt'), implementations === 1 ? 'half\n' : 'ok\n');
              text = `第 ${implementations} 次实现完成`;
            } else if (task === 'moderate') text = block('parliament_control', { action: 'CONTINUE', summary: '计划', deliverableMarkdown: '# 计划\n写 done.txt' });
            else if (task === 'finalize') text = block('parliament_control', { action: 'FINALIZE', summary: '已交付', deliverableMarkdown: '# 交付说明' });
            else text = block('parliament_vote', { verdict: 'approve', summary: '通过', blockingObjections: [] });
            callbacks?.onDelta?.(text);
            return { text, thinking: '', toolEvents: [] };
          },
          interrupt: async () => {},
          dispose: async () => {},
        };
      },
    };
    orchestrator = new ParliamentOrchestrator(new HarnessRegistry([adapter]), new ParliamentStore(data), () => undefined, root, workflows);
    const base = { harnessId: 'codex', modelId: 'm', effort: 'low', role: '' } as const;
    const created = await orchestrator.createSession({
      kind: 'code', title: '写入完成标记', topic: '让 done.txt 写成 ok', workspaceDir: work, workflowId: preset.id, moderatorIndex: 0, autoStart: true,
      members: [
        { ...base, displayName: '架构', sandbox: 'read-only', isModerator: true },
        { ...base, displayName: '开发', sandbox: 'workspace-write', isModerator: false },
        { ...base, displayName: '审查', sandbox: 'read-only', isModerator: false },
      ],
    });
    expect(created.kind).toBe('code');

    const done: ParliamentSession = await vi.waitFor(() => {
      const session = orchestrator!.getSession(created.id)!;
      expect(session.phase, `node=${session.currentNodeLabel} error=${session.error}`).toBe('completed');
      return session;
    }, { timeout: 15_000, interval: 25 });

    const checks = done.messages.filter(message => message.check).map(message => message.check!.passed);
    expect(checks).toEqual([false, true]);
    // One trip back to implement is one more round: the forward steps after it stay in that round
    expect(done.messages.filter(message => message.check).map(message => message.round)).toEqual([1, 2]);
    expect(done.currentRound).toBe(2);
    expect(prompts.filter(call => call.task === 'implement').map(call => call.member)).toEqual(['开发', '开发']);
    const plan = prompts.find(call => call.task === 'moderate')!.prompt;
    expect(plan).toContain('- Architect (you): 架构 (m)\n- Developer 1: 开发 (m)\n- Reviewer 1: 审查 (m)');
    expect(plan).not.toContain('Assignment');
    expect(prompts.filter(call => call.task === 'implement')[1].prompt).toContain('Checks `node check.js`: failed with exit code 1');
    const review = prompts.find(call => call.task === 'code_review')!;
    expect(review.member).toBe('审查');
    expect(review.prompt).toContain('# Code changes since the work began');
    expect(review.prompt).toContain('A done.txt (+1 -0)');
    expect(review.prompt).toContain('+ok');
    expect(configs.find(config => config.memberName === '开发')?.allowCommands).toBe(true);
    expect(configs.find(config => config.memberName === '审查')?.allowCommands).toBeUndefined();
    expect(existsSync(path.join(work, '.git'))).toBe(false);

    const changes = await orchestrator.codeChanges(created.id);
    expect(changes.state === 'ready' && changes.changes.files.map(file => file.path)).toEqual(['done.txt']);
    expect(await orchestrator.revertCodeChanges(created.id)).toBe(1);
    expect(existsSync(path.join(work, 'done.txt'))).toBe(false);

    await orchestrator.deleteSession(created.id);
    expect(existsSync(new ParliamentStore(data).codeHistoryPath(created.id))).toBe(false);
  }, 30_000);

  /** Runs the built-in dev loop with an architect and these seats, and returns who took which step */
  async function devLoop(name: string, seats: Partial<MemberConfig>[]) {
    const data = path.join(root, name);
    const work = path.join(root, `${name}-project`);
    mkdirSync(work, { recursive: true });
    const calls: string[] = [];
    const running = new Set<string>();
    let overlap = false;
    let team = '';
    const block = (fence: string, value: object) => ['```' + fence, JSON.stringify(value), '```'].join('\n');
    const adapter: HarnessAdapter = {
      id: 'codex', name: 'Scripted', shortName: 'Scripted',
      async probe() { return { id: 'codex', name: 'Scripted', shortName: 'Scripted', availability: 'ready', models: [], checkedAt: Date.now() }; },
      async createSession(config) {
        return {
          harnessId: 'codex', modelId: config.modelId, effort: config.effort, interrupt: async () => {}, dispose: async () => {},
          async sendTurn(prompt) {
            const task = /^Parliament task: (\w+)/.exec(prompt)?.[1] ?? '';
            calls.push(`${task}:${config.memberName}`);
            if (task === 'moderate') team = /# Team\n([\s\S]*?)\n\n/.exec(prompt)?.[1] ?? '';
            if (task === 'code_review' && config.sandbox === 'workspace-write') {
              if (running.size) overlap = true;
              running.add(config.memberName);
              await new Promise(resolve => setTimeout(resolve, 20));
              running.delete(config.memberName);
            }
            const text = task === 'implement' ? '完成'
              : task === 'moderate' ? block('parliament_control', { action: 'CONTINUE', summary: '计划', deliverableMarkdown: '# 计划' })
              : task === 'finalize' ? block('parliament_control', { action: 'FINALIZE', summary: '已交付', deliverableMarkdown: '# 交付' })
              : block('parliament_vote', { verdict: 'approve', summary: '通过', blockingObjections: [] });
            return { text, thinking: '', toolEvents: [] };
          },
        };
      },
    };
    orchestrator = new ParliamentOrchestrator(new HarnessRegistry([adapter]), new ParliamentStore(data), () => undefined, root, new WorkflowStore(data));
    const base = { harnessId: 'codex', modelId: 'm', effort: 'low', role: 'x', isModerator: false, sandbox: 'read-only' } as const;
    const { id } = await orchestrator.createSession({
      kind: 'code', title: name, topic: 't', workspaceDir: work, moderatorIndex: 0, autoStart: true,
      members: [{ ...base, displayName: '架构', isModerator: true }, ...seats.map(seat => ({ ...base, displayName: '', ...seat }))],
    });
    await vi.waitFor(() => expect(orchestrator!.getSession(id)!.phase).toBe('completed'), { timeout: 15_000, interval: 25 });
    const who = (task: string) => calls.filter(call => call.startsWith(`${task}:`)).map(call => call.slice(task.length + 1));
    return { implement: who('implement'), review: who('code_review'), overlap, team };
  }

  it('has reviewers with write access review, one after another, and never implement', async () => {
    const run = await devLoop('writable-reviewers', [
      { displayName: '开发', codePart: 'developer', sandbox: 'workspace-write' },
      { displayName: '审查一', codePart: 'reviewer', sandbox: 'workspace-write' },
      { displayName: '审查二', codePart: 'reviewer', sandbox: 'workspace-write' },
      { displayName: '审查三', codePart: 'reviewer' },
    ]);
    expect(run.implement).toEqual(['开发']);
    expect([...run.review].sort()).toEqual(['审查一', '审查三', '审查二'].sort());
    expect(run.overlap).toBe(false);
    expect(run.team).toContain('- Developer 1: 开发 (m)\n- Reviewer 1: 审查一 (m)');
  }, 30_000);

  it('has the architect review when the team has no reviewer, not the developers themselves', async () => {
    const run = await devLoop('no-reviewer', [{ displayName: '开发', codePart: 'developer', sandbox: 'workspace-write' }]);
    expect(run.implement).toEqual(['开发']);
    expect(run.review).toEqual(['架构']);
  }, 30_000);

  it('saves a seat\'s part', async () => {
    const data = path.join(root, 'part');
    orchestrator = new ParliamentOrchestrator(new HarnessRegistry([]), new ParliamentStore(data), () => undefined, root, new WorkflowStore(data));
    const created = await orchestrator.createSession({ kind: 'code', title: 'x' });
    const seat = { harnessId: 'codex', modelId: 'm', effort: 'low', role: 'x', displayName: 'A', sandbox: 'workspace-write' } as const;
    const updated = await orchestrator.updateSession(created.id, { members: [{ ...seat, isModerator: true }, { ...seat, isModerator: false, codePart: 'reviewer' }] });
    expect(updated.members.map(member => member.codePart)).toEqual([undefined, 'reviewer']);
  });

  it('starts new code sessions on the dev loop', async () => {
    const data = path.join(root, 'data2');
    orchestrator = new ParliamentOrchestrator(new HarnessRegistry([]), new ParliamentStore(data), () => undefined, root, new WorkflowStore(data));
    expect((await orchestrator.createSession({ kind: 'code', title: 'x' })).workflowId).toBe(CODE_WORKFLOW_ID);
    expect((await orchestrator.createSession({ title: 'y' })).kind).toBe('discussion');
  });

  it('keeps code workflows to code sessions and discussion workflows to discussions', async () => {
    const data = path.join(root, 'data3');
    const workflows = new WorkflowStore(data);
    orchestrator = new ParliamentOrchestrator(new HarnessRegistry([]), new ParliamentStore(data), () => undefined, root, workflows);
    expect(workflowKind(workflows.resolvePreset(CODE_WORKFLOW_ID))).toBe('code');
    expect(workflowKind(workflows.resolvePreset(DEFAULT_WORKFLOW_ID))).toBe('discussion');

    await expect(orchestrator.createSession({ kind: 'code', title: 'x', workflowId: DEFAULT_WORKFLOW_ID })).rejects.toThrow('讨论流程');
    await expect(orchestrator.createSession({ title: 'y', workflowId: CODE_WORKFLOW_ID })).rejects.toThrow('代码流程');
    const code = await orchestrator.createSession({ kind: 'code', title: 'x' });
    const talk = await orchestrator.createSession({ title: 'y' });
    await expect(orchestrator.updateSession(code.id, { workflowId: 'quick-roundtable' })).rejects.toThrow('讨论流程');
    await expect(orchestrator.updateSession(talk.id, { workflowId: CODE_WORKFLOW_ID })).rejects.toThrow('代码流程');

    // A copy of the dev loop is a code workflow too; a deleted one falls back to the default of the session's kind
    const copy = workflows.duplicatePreset(CODE_WORKFLOW_ID);
    expect((await orchestrator.updateSession(code.id, { workflowId: copy.id })).workflowId).toBe(copy.id);
    workflows.deletePreset(copy.id);
    expect(workflows.resolvePreset(copy.id, CODE_WORKFLOW_ID).id).toBe(CODE_WORKFLOW_ID);
    expect((await orchestrator.updateSession(code.id, { workflowId: copy.id })).workflowId).toBe(CODE_WORKFLOW_ID);
  });
});

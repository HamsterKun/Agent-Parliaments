import { GROUP_RELAY_LIMIT, withUniqueNames } from '@shared/group';
import { t, type MessageKey } from '@shared/i18n';
import { findMentionedMembers, mentionsEveryone } from '@shared/mentions';
import type {
  CodeChangesResult, DispatchPromptInput, GroupCall, HarnessStatus, MemberConfig, ParliamentMessage, ParliamentSession, ParliamentStreamEvent,
  UpdateParliamentInput,
} from '@shared/types';

/** The practice group only exists in the window: it is never saved, and no engine is started for it */
export const DEMO_SESSION_ID = 'demo-group';
export const isDemo = (sessionId: string | undefined | null) => sessionId === DEMO_SESSION_ID;

let current: GroupDemo | undefined;

/** The practice group behind a session id, if it is one: the store hands it what would otherwise go to the engine */
export const demoFor = (sessionId: string): GroupDemo | undefined => (isDemo(sessionId) ? current : undefined);

export function setDemo(demo: GroupDemo | undefined): void {
  current = demo;
}

/** The amount the script's question is about: a question that mentions it gets the scripted answer */
const QUESTION_CUE = '180';
const THINK_MS = 1_100;
const CHUNK_MS = 42;
const BETWEEN_MS = 900;

type Part = 'lead' | 'planner' | 'reviewer';
type Actor = Pick<HarnessStatus, 'id' | 'shortName' | 'models'>;

/** Stand-ins for whoever is missing among the engines the user has */
const UNDERSTUDIES: Actor[] = [
  { id: 'claude', shortName: 'Claude', models: [] }, { id: 'codex', shortName: 'Codex', models: [] }, { id: 'deepseek', shortName: 'DeepSeek', models: [] },
];

/** Three members, played by the user's own engines where there are enough of them */
export function castDemo(harnesses: HarnessStatus[]): Actor[] {
  const own = harnesses.filter(harness => harness.availability === 'ready' && harness.id !== 'custom-api');
  return [...own, ...UNDERSTUDIES.filter(actor => !own.some(harness => harness.id === actor.id))].slice(0, 3);
}

/**
 * A group chat that plays itself. Who speaks next is decided as in a real group (the lead takes unaddressed messages,
 * whoever is @-ed answers), and the window is told about it through the same events; only the words are written in
 * advance. After the script the members keep answering, saying that they are only rehearsing.
 */
export class GroupDemo {
  private readonly session: ParliamentSession;
  private readonly parts: Record<Part, string>;
  private queue: GroupCall[] = [];
  private act: 'opening' | 'question' | 'encore' = 'opening';
  private asked = false;
  private encores = 0;
  private playing = false;
  /** Raised by stop(): whatever was being said under an older number is dropped */
  private take = 0;
  private hold?: { promise: Promise<void>; release: () => void };
  private written = false;

  constructor(
    private readonly emit: (event: ParliamentStreamEvent) => void,
    cast: Actor[],
    private readonly wait: (ms: number) => Promise<void> = ms => new Promise(resolve => { setTimeout(resolve, ms); }),
  ) {
    const roles: Array<[Part, MessageKey]> = [
      ['lead', 'group.position.coordinator'], ['planner', 'demo.role.planner'], ['reviewer', 'group.position.reviewer'],
    ];
    const members = withUniqueNames(roles.map(([part, role], index): MemberConfig => ({
      id: `demo-${part}`, displayName: cast[index].shortName, harnessId: cast[index].id, modelId: cast[index].models[0]?.id ?? '',
      effort: cast[index].models[0]?.defaultEffort ?? 'medium', role: t(role), isModerator: part === 'lead',
      sandbox: part === 'planner' ? 'workspace-write' : 'read-only',
    })));
    this.parts = { lead: members[0].id, planner: members[1].id, reviewer: members[2].id };
    const now = Date.now();
    this.session = {
      id: DEMO_SESSION_ID, kind: 'group', title: t('demo.title'), topic: '', acceptanceCriteria: '', workspaceDir: '', workspaceManaged: true,
      maxRounds: GROUP_RELAY_LIMIT, currentRound: 0, phase: 'idle', members, moderatorId: members[0].id, messages: [], votes: {},
      deliverable: null, deliverableHistory: [], groupQueue: [], createdAt: now, updatedAt: now,
    };
  }

  snapshot(): ParliamentSession {
    return structuredClone({ ...this.session, groupQueue: this.queue });
  }

  /** The message the user sends first, and the question they may put to a member after that */
  get opening(): string {
    return t('demo.say.opening');
  }

  get question(): string {
    return t('demo.say.question', { name: this.name('reviewer') });
  }

  /** Whether the members have finished what they had to say to the user's last message */
  get quiet(): boolean {
    return !this.playing;
  }

  say(input: DispatchPromptInput): ParliamentSession {
    const { session } = this;
    const content = input.message.trim();
    const called = mentionsEveryone(content) ? session.members : findMentionedMembers(content, session.members);
    const lead = session.members.find(member => member.id === session.moderatorId) ?? session.members[0];
    const targets = called.length ? called : lead ? [lead] : [];
    this.asked = content.includes(QUESTION_CUE);
    this.post({ senderType: 'user', senderName: 'User', content, ...(input.references?.length ? { references: input.references } : {}) });
    const ids = new Set(targets.map(member => member.id));
    this.queue = [...targets.map(member => ({ memberId: member.id })), ...this.queue.filter(call => !ids.has(call.memberId))];
    this.resume();
    if (!this.playing) void this.play();
    else this.sync();
    return this.snapshot();
  }

  stop(): ParliamentSession {
    this.take++;
    this.queue = [];
    this.hold?.release();
    this.hold = undefined;
    for (const message of this.session.messages.filter(item => item.streaming)) this.finish(message);
    this.settle();
    return this.snapshot();
  }

  pause(): ParliamentSession {
    if (this.playing && !this.hold) {
      let release!: () => void;
      this.hold = { promise: new Promise(resolve => { release = resolve; }), release };
      this.setPhase('paused');
    }
    return this.snapshot();
  }

  resume(): ParliamentSession {
    if (this.hold) {
      this.hold.release();
      this.hold = undefined;
      this.setPhase('group_chat');
    }
    return this.snapshot();
  }

  update(patch: UpdateParliamentInput): ParliamentSession {
    const { session } = this;
    if (patch.title?.trim()) session.title = patch.title.trim();
    if (patch.maxRounds) session.maxRounds = patch.maxRounds;
    if (patch.members) {
      session.members = withUniqueNames(patch.members.map((member, index) => ({
        ...member, id: member.id || `demo-${Date.now()}-${index}`, role: member.role.trim() || t('group.position.member'),
      })));
      this.queue = this.queue.filter(call => session.members.some(member => member.id === call.memberId));
    }
    for (const member of session.members) {
      const avatar = patch.avatars?.[member.id];
      if (avatar !== undefined) member.avatar = avatar ?? undefined;
    }
    const lead = patch.moderatorId ?? session.moderatorId;
    session.moderatorId = session.members.some(member => member.id === lead) ? lead : session.members[0]?.id ?? '';
    session.members = session.members.map(member => ({ ...member, isModerator: member.id === session.moderatorId }));
    this.sync();
    return this.snapshot();
  }

  /** The file the planner "writes" at the end, for the changes panel */
  changes(): CodeChangesResult {
    if (!this.written) return { state: 'no_baseline' };
    const path = t('demo.file.name');
    const lines = t('demo.file.content').split('\n');
    return {
      state: 'ready',
      changes: {
        files: [{ path, status: 'added', added: lines.length, removed: 0 }], truncated: false, added: lines.length, removed: 0,
        patch: [`diff --git a/${path} b/${path}`, 'new file mode 100644', '--- /dev/null', `+++ b/${path}`, `@@ -0,0 +1,${lines.length} @@`,
          ...lines.map(line => `+${line}`)].join('\n'),
      },
    };
  }

  revert(): { files: number } {
    const files = this.written ? 1 : 0;
    this.written = false;
    return { files };
  }

  private name(part: Part): string {
    return this.session.members.find(member => member.id === this.parts[part])?.displayName ?? this.session.members[0]?.displayName ?? '';
  }

  /** What this member says now. The script only runs while its three parts are still there. */
  private line(member: MemberConfig, call: GroupCall): string {
    const part = (Object.keys(this.parts) as Part[]).find(key => this.parts[key] === member.id);
    const names = { lead: this.name('lead'), planner: this.name('planner'), reviewer: this.name('reviewer') };
    const whole = Object.values(this.parts).every(id => this.session.members.some(candidate => candidate.id === id));
    if (part && whole && this.act === 'opening') return t(`demo.line.${part}.opening`, names);
    if (part && whole && this.act === 'question') {
      if (part === 'planner' && call.by) {
        this.written = true;
        this.act = 'encore';
        return t('demo.line.planner.file', { file: t('demo.file.name') });
      }
      if (part === 'lead') return t(call.by ? 'demo.line.lead.record' : this.asked ? 'demo.line.lead.answer' : 'demo.line.lead.improvise', names);
      return t(this.asked ? 'demo.line.any.answer' : 'demo.line.any.improvise', names);
    }
    const encores: MessageKey[] = ['demo.line.encore.1', 'demo.line.encore.2', 'demo.line.encore.3'];
    return t(encores[this.encores++ % encores.length], { role: member.role });
  }

  private async play(): Promise<void> {
    const { session } = this;
    const take = this.take;
    this.playing = true;
    session.runStartedAt = Date.now();
    session.completedAt = undefined;
    this.setPhase('group_chat');
    while (this.queue.length) {
      await this.hold?.promise;
      if (take !== this.take) return;
      const [call, ...rest] = this.queue;
      this.queue = rest;
      const member = session.members.find(candidate => candidate.id === call.memberId);
      if (!member) continue;
      this.sync();
      const message = await this.speak(member, this.line(member, call), take);
      if (!message) return;
      const waiting = new Set(this.queue.map(next => next.memberId));
      const called = findMentionedMembers(message.content, session.members).filter(next => next.id !== member.id && !waiting.has(next.id));
      this.queue = [...this.queue, ...called.map(next => ({ memberId: next.id, by: member.id }))];
      this.sync();
      await this.wait(BETWEEN_MS);
      if (take !== this.take) return;
    }
    this.settle();
  }

  private async speak(member: MemberConfig, text: string, take: number): Promise<ParliamentMessage | undefined> {
    const message = this.post({
      senderType: 'agent', senderName: member.displayName, memberId: member.id, harnessId: member.harnessId, modelId: member.modelId,
      effort: member.effort, role: member.role, content: '', streaming: true,
    });
    await this.wait(THINK_MS);
    for (const delta of text.match(/[\s\S]{1,2}/gu) ?? []) {
      await this.hold?.promise;
      if (take !== this.take) return undefined;
      message.content += delta;
      this.emit({ type: 'message_delta', sessionId: DEMO_SESSION_ID, messageId: message.id, delta });
      await this.wait(CHUNK_MS);
    }
    if (take !== this.take) return undefined;
    this.finish(message);
    return message;
  }

  private settle(): void {
    this.playing = false;
    this.session.completedAt = Date.now();
    if (this.act === 'opening') this.act = 'question';
    this.setPhase('idle');
  }

  private post(fields: Pick<ParliamentMessage, 'senderType' | 'senderName' | 'content'> & Partial<ParliamentMessage>): ParliamentMessage {
    const now = Date.now();
    const message: ParliamentMessage = {
      id: crypto.randomUUID(), sessionId: DEMO_SESSION_ID, round: 0, phase: 'group_chat', thinking: '', toolEvents: [], createdAt: now,
      ...(fields.streaming ? {} : { completedAt: now }), ...fields,
    };
    this.session.messages.push(message);
    this.emit({ type: 'message_started', sessionId: DEMO_SESSION_ID, message: structuredClone(message) });
    return message;
  }

  private finish(message: ParliamentMessage): void {
    message.streaming = false;
    message.completedAt = Date.now();
    this.emit({ type: 'message_completed', sessionId: DEMO_SESSION_ID, message: structuredClone(message) });
  }

  private setPhase(phase: ParliamentSession['phase']): void {
    this.session.phase = phase;
    this.sync();
  }

  private sync(): void {
    this.session.updatedAt = Date.now();
    this.emit({ type: 'session_updated', session: this.snapshot() });
  }
}

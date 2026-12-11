import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  builtInWorkflowPresets, DEFAULT_WORKFLOW_ID, isBuiltInWorkflowId, validateWorkflowPreset, WorkflowPresetSchema,
  type SaveWorkflowInput, type WorkflowPreset,
} from '../../shared/workflow';
import { t } from '../../shared/i18n';

function builtIn(id: string): WorkflowPreset | undefined {
  return isBuiltInWorkflowId(id) ? builtInWorkflowPresets().find(preset => preset.id === id.toLowerCase()) : undefined;
}

export class WorkflowStore {
  private readonly directory: string;

  constructor(baseDir: string) {
    this.directory = path.join(baseDir, 'workflows');
    fs.mkdirSync(this.directory, { recursive: true });
  }

  listPresets(): WorkflowPreset[] {
    const custom = fs.readdirSync(this.directory)
      .filter(file => file.endsWith('.json') && !isBuiltInWorkflowId(file.slice(0, -5)))
      .flatMap(file => this.readCustom(file.slice(0, -5)) ?? [])
      .sort((a, b) => b.updatedAt - a.updatedAt);
    return [...builtInWorkflowPresets(), ...custom];
  }

  getPreset(id: string): WorkflowPreset | null {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) return null;
    const template = builtIn(id);
    return template ? structuredClone(template) : this.readCustom(id);
  }

  resolvePreset(id?: string, fallbackId = DEFAULT_WORKFLOW_ID): WorkflowPreset {
    return (id && this.getPreset(id)) || structuredClone(builtIn(fallbackId) ?? builtIn(DEFAULT_WORKFLOW_ID)!);
  }

  savePreset(input: SaveWorkflowInput): WorkflowPreset {
    const id = input.id ?? randomUUID();
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error(t('error.workflow.invalidId'));
    if (builtIn(id)) throw new Error(t('error.workflow.builtInReadOnly'));
    const previous = this.readCustom(id);
    const now = Date.now();
    const parsed = WorkflowPresetSchema.safeParse({
      ...input, id: previous?.id ?? id, isBuiltIn: false, version: (previous?.version ?? 0) + 1,
      createdAt: previous?.createdAt ?? now, updatedAt: now,
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(t('error.workflow.invalidField', { path: issue.path.join('.'), message: issue.message }));
    }
    const validation = validateWorkflowPreset(parsed.data);
    if (!validation.valid) throw new Error(validation.issues.find(issue => issue.severity === 'error')!.message);

    const file = this.file(id);
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify(parsed.data, null, 2), { encoding: 'utf8', flag: 'wx' });
      fs.renameSync(temp, file);
    } finally {
      fs.rmSync(temp, { force: true });
    }
    return parsed.data;
  }

  duplicatePreset(id: string, newName?: string): WorkflowPreset {
    const source = this.getPreset(id);
    if (!source) throw new Error(t('error.workflow.copySourceMissing'));
    return this.savePreset({ ...source, id: undefined, name: newName?.trim() || t('workflow.copyName', { name: source.name }) });
  }

  deletePreset(id: string): boolean {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) return false;
    if (builtIn(id)) throw new Error(t('error.workflow.builtInDelete'));
    try {
      fs.unlinkSync(this.file(id));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }

  private readCustom(id: string): WorkflowPreset | null {
    try {
      const result = WorkflowPresetSchema.safeParse(JSON.parse(fs.readFileSync(this.file(id), 'utf8')));
      if (!result.success) return null;
      const preset = result.data;
      if (preset.isBuiltIn || preset.id.toLowerCase() !== id.toLowerCase()) return null;
      return validateWorkflowPreset(preset).valid ? preset : null;
    } catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  private file(id: string): string {
    return path.join(this.directory, `${id.toLowerCase()}.json`);
  }
}

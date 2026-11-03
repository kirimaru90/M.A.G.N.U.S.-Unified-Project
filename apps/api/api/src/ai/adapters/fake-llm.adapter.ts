import {
  LlmAdapter,
  LlmError,
  LlmGenerateRequest,
  LlmGenerateResult,
  LlmListModelsRequest,
  LlmUsage,
} from './llm-adapter';

export type FakeStep =
  | { text?: string; usage?: LlmUsage | null; delayMs?: number }
  | { error: LlmError; delayMs?: number };

const DEFAULT_USAGE: LlmUsage = {
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/**
 * Scripted adapter for unit specs only. Nothing outside a spec imports it, and
 * `fake` is not a selectable profile type.
 */
export class FakeLlmAdapter implements LlmAdapter {
  readonly generateCalls: LlmGenerateRequest[] = [];
  readonly listModelsCalls: LlmListModelsRequest[] = [];
  private readonly script: FakeStep[] = [];
  /** Outcome of `listModels`: the listed ids, or the error to throw. */
  models: string[] | LlmError = ['model-a'];

  /** Queue the outcomes of the next `generate` calls; default is a success. */
  enqueue(...steps: FakeStep[]) {
    this.script.push(...steps);
    return this;
  }

  async generate(request: LlmGenerateRequest): Promise<LlmGenerateResult> {
    this.generateCalls.push(request);
    const step = this.script.shift() ?? {};
    if (step.delayMs) {
      await new Promise((resolve) => setTimeout(resolve, step.delayMs));
    }
    if ('error' in step) throw step.error;
    return {
      text: step.text ?? 'ok',
      usage: step.usage === undefined ? DEFAULT_USAGE : step.usage,
    };
  }

  listModels(request: LlmListModelsRequest): Promise<string[]> {
    this.listModelsCalls.push(request);
    return this.models instanceof LlmError
      ? Promise.reject(this.models)
      : Promise.resolve(this.models);
  }
}

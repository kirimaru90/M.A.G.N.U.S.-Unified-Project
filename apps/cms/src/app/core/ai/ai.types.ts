import type { components } from '../../../api/generated/openapi-types';

type Schemas = components['schemas'];

export type AiProfile = Schemas['AiProfileResponseDto'];
export type CreateAiProfileBody = Schemas['CreateAiProfileDto'];
export type UpdateAiProfileBody = Schemas['UpdateAiProfileDto'];
export type AiCampaignConfig = Schemas['AiCampaignConfigResponseDto'];
export type AiAssignmentsBody = Schemas['UpdateAiAssignmentsDto'];
export type AiLimits = Schemas['AiLimitsResponseDto'];
export type AiLimitsBody = Schemas['UpdateAiLimitsDto'];
export type AiConnectionTest = Schemas['AiConnectionTestResponseDto'];
export type AiAvailability = Schemas['AiAvailabilityResponseDto'];
export type AiTaskAvailability = Schemas['AiTaskAvailabilityDto'];
export type AiTrialResult = Schemas['AiTrialResponseDto'];
export type AiUsageReport = Schemas['AiUsageReportDto'];
export type AiUsageRow = Schemas['AiUsageRowDto'];
export type AiProfileUsage = Schemas['AiProfileUsageDto'];

export type AiTask = AiTaskAvailability['task'];
export type AiState = AiTaskAvailability['state'];
export type AiUsageGroup = AiUsageReport['groupBy'];

export const AI_TASKS: AiTask[] = [
  'assistant',
  'chronicler',
  'personality_meta',
  'personality_ingame',
  'guardian',
  'public_lore',
];

export const AI_TASK_LABELS: Record<AiTask, string> = {
  assistant: 'Assistente del Master',
  chronicler: 'Cronista',
  personality_meta: 'Personalità (meta)',
  personality_ingame: 'Personalità (in gioco)',
  guardian: 'Guardiano',
  public_lore: 'Lore pubblica',
};

export const AI_STATE_LABELS: Record<AiState, string> = {
  unassigned: 'Non assegnato',
  disabled: 'Disattivato',
  budget_exhausted: 'Budget esaurito',
  available: 'Disponibile',
  starting: 'In avvio',
  auth_error: 'Errore di autenticazione',
  unreachable: 'Non raggiungibile',
};

export const AI_PROFILE_TYPE_LABELS: Record<AiProfile['type'], string> = {
  anthropic: 'Anthropic',
  'openai-compat': 'Compatibile OpenAI',
};

/** Why a state is what it is, for the trial panel. */
const AI_STATE_MESSAGES: Record<AiState, string> = {
  unassigned: 'Nessun profilo è assegnato a questo compito.',
  disabled: 'Il profilo assegnato è disattivato.',
  budget_exhausted: 'Il budget è esaurito: il profilo a pagamento non può essere usato.',
  available: 'Il servizio è disponibile, ma la richiesta non è andata a buon fine.',
  starting: 'Il server sta ancora caricando il modello. Riprova tra poco.',
  auth_error: 'Il server ha rifiutato la chiave API, oppure la chiave salvata non è leggibile.',
  unreachable: 'Il server non è raggiungibile. La macchina potrebbe essere spenta.',
};

/** The body of a gateway refusal; every field beyond `code` depends on it. */
interface AiRefusal {
  code?: string;
  state?: AiState;
  retryAfter?: number;
  estimatedTokens?: number;
  contextTokens?: number;
}

/** An Italian message for a failed trial, one per refusal code. */
export function describeAiError(err: { error?: unknown } | null | undefined): string {
  const body = (err?.error ?? {}) as AiRefusal;
  switch (body.code) {
    case 'ai_unavailable':
      return body.state ? AI_STATE_MESSAGES[body.state] : 'Il servizio non è disponibile.';
    case 'rate_limited':
      return `Troppe richieste. Riprova tra ${body.retryAfter ?? 60} secondi.`;
    case 'tokens_exhausted':
      return 'Il limite giornaliero di token per utente è stato raggiunto.';
    case 'context_exceeded':
      return `Il prompt non entra nel contesto del profilo: stimati ${body.estimatedTokens} token su ${body.contextTokens}.`;
    case 'queue_full':
      return 'La coda del profilo è piena. Riprova tra poco.';
    case 'too_many_pending':
      return 'Hai già una richiesta in corso.';
    case 'ai_timeout':
      return 'Il server non ha risposto entro il tempo massimo.';
    case 'ai_provider_error':
      return 'Il server ha risposto con un errore.';
    default:
      return 'Errore durante la generazione di prova.';
  }
}

export function isPaidProfile(profile: AiProfile): boolean {
  const { input, output, cacheRead, cacheWrite } = profile.prices;
  return input > 0 || output > 0 || cacheRead > 0 || cacheWrite > 0;
}

const USD = new Intl.NumberFormat('it-IT', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

const INTEGER = new Intl.NumberFormat('it-IT');

export function formatUsd(value: number): string {
  return USD.format(value);
}

export function formatCount(value: number): string {
  return INTEGER.format(value);
}

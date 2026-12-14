import {
  accountSummarySchema,
  journalRecordSchema,
  tradingPlanSchema,
  userSettingsSchema,
  type AccountSummary,
  type ConsentState,
  type LegalEntity,
  type OptionalConsent,
  type PrivacyResponse,
  type CoachChatRequest,
  type CoachStatusDto,
  type CoachStreamEvent,
  type Currency,
  type JournalRecord,
  type Scenario,
  type SyncSummary,
  type TradingPlan,
  type UserSettings,
} from '@yestrading/shared';
import type {
  Achievement,
  CurriculumModule,
  Debrief,
  DrillId,
  DrillProgress,
  PostTradeAnalysis,
  ProcessScore,
  PropChallengeConfig,
  PropChallengeResult,
  Readiness,
  SupportLevel,
  TraderLevel,
} from '@yestrading/coach';

/** Toda mutação leva o cabeçalho próprio exigido pelo servidor (proteção CSRF). */
const MUTATION_HEADERS = { 'content-type': 'application/json', 'x-yes-client': '1' };

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Erro ${res.status}`;
    try {
      const b = (await res.json()) as { message?: string };
      if (b.message) message = b.message;
    } catch {
      // corpo vazio
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export async function fetchAccounts(): Promise<AccountSummary[]> {
  return accountSummarySchema.array().parse(await json(await fetch('/api/accounts')));
}

export async function resetAccount(id: string, initialMinor?: number): Promise<void> {
  await json(
    await fetch(`/api/accounts/${encodeURIComponent(id)}/reset`, {
      method: 'POST',
      headers: MUTATION_HEADERS,
      body: JSON.stringify(initialMinor ? { initialMinor } : {}),
    }),
  );
}

export async function fetchSettings(): Promise<UserSettings> {
  return userSettingsSchema.parse(await json(await fetch('/api/settings')));
}

export async function saveSettings(s: UserSettings): Promise<UserSettings> {
  return userSettingsSchema.parse(
    await json(
      await fetch('/api/settings', {
        method: 'PUT',
        headers: MUTATION_HEADERS,
        body: JSON.stringify(s),
      }),
    ),
  );
}

export async function fetchPlan(): Promise<TradingPlan> {
  return tradingPlanSchema.parse(await json(await fetch('/api/plan')));
}

export async function savePlan(p: TradingPlan): Promise<TradingPlan> {
  return tradingPlanSchema.parse(
    await json(
      await fetch('/api/plan', {
        method: 'PUT',
        headers: MUTATION_HEADERS,
        body: JSON.stringify(p),
      }),
    ),
  );
}

export async function fetchJournal(accountId?: string): Promise<JournalRecord[]> {
  const q = accountId ? `?accountId=${encodeURIComponent(accountId)}` : '';
  return journalRecordSchema.array().parse(await json(await fetch(`/api/journal${q}`)));
}

export async function saveLesson(id: string, lesson: string): Promise<void> {
  await json(
    await fetch(`/api/journal/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: MUTATION_HEADERS,
      body: JSON.stringify({ lesson }),
    }),
  );
}

export async function uploadScreenshot(body: {
  sessionId: string;
  tradeId: string;
  kind: 'entry' | 'exit';
  dataUrl: string;
}): Promise<void> {
  await json(
    await fetch('/api/journal/screenshot', {
      method: 'POST',
      headers: MUTATION_HEADERS,
      body: JSON.stringify(body),
    }),
  );
}

export function screenshotUrl(sessionId: string, tradeId: string, kind: 'entry' | 'exit'): string {
  return `/api/screenshots/${encodeURIComponent(sessionId)}/${encodeURIComponent(`${tradeId}-${kind}.png`)}`;
}

// ─────────────────────────────────── coach ───────────────────────────────────

export async function fetchCoachStatus(): Promise<CoachStatusDto> {
  return json<CoachStatusDto>(await fetch('/api/coach/status'));
}

export async function fetchCoachTrade(id: string): Promise<PostTradeAnalysis> {
  return json<PostTradeAnalysis>(await fetch(`/api/coach/trade/${encodeURIComponent(id)}`));
}

export type DebriefDto = Debrief & { accountId: string | null; currency: Currency };

export async function fetchDebrief(
  period: 'day' | 'week',
  accountId?: string,
): Promise<DebriefDto> {
  const q = new URLSearchParams({ period, ...(accountId ? { accountId } : {}) });
  return json<DebriefDto>(await fetch(`/api/coach/debrief?${q}`));
}

/** Pergunta ao coach com resposta em streaming (NDJSON): chama `onEvent` a cada linha. */
export async function streamCoachChat(
  body: CoachChatRequest,
  onEvent: (e: CoachStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/coach/chat', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok || !res.body) throw new Error(`Erro ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) onEvent(JSON.parse(line) as CoachStreamEvent);
    }
  }
  if (buf.trim()) onEvent(JSON.parse(buf) as CoachStreamEvent);
}

// ─────────────────────────────────── treino ───────────────────────────────────

async function mutate<T>(method: 'POST' | 'DELETE', url: string, body: unknown = {}): Promise<T> {
  return json<T>(
    await fetch(url, { method, headers: MUTATION_HEADERS, body: JSON.stringify(body) }),
  );
}

export interface DrillView {
  id: DrillId;
  name: string;
  description: string;
  target: number;
  active: boolean;
  startedAt: number | null;
  completedAt: number | null;
  progress: DrillProgress | null;
}

export interface TrainingOverview {
  onboarding: { done: boolean; level: TraderLevel | null; at: number | null };
  support: { level: SupportLevel; reason: string };
  drills: DrillView[];
  challenge: {
    config: PropChallengeConfig;
    currency: Currency;
    result: PropChallengeResult;
  } | null;
  propReality: string;
  achievements: Achievement[];
  process: {
    overall: ProcessScore | null;
    last: (Partial<ProcessScore> & { sessionId: string; date: string; symbol: string }) | null;
  };
  scenarios: Array<{ id: Scenario; label: string }>;
  levelQuiz: Array<{ id: string; q: string; options: string[] }>;
}

export const fetchTraining = async () => json<TrainingOverview>(await fetch('/api/training'));

export interface OnboardingResult {
  correct: number;
  total: number;
  level: TraderLevel;
  plan: TradingPlan;
  review: Array<{
    id: string;
    q: string;
    chosen: number | null;
    answer: number;
    options: string[];
    explain: string;
    ok: boolean;
  }>;
}

export const gradeOnboarding = (answers: number[]) =>
  mutate<OnboardingResult>('POST', '/api/training/onboarding', { answers });
export const completeOnboarding = () =>
  mutate<{ ok: true }>('POST', '/api/training/onboarding/complete');
export const startDrill = (id: DrillId) => mutate('POST', `/api/training/drills/${id}`);
export const stopDrill = (id: DrillId) => mutate('DELETE', `/api/training/drills/${id}`);
export const startChallenge = (b: {
  accountId: string;
  targetPct: number;
  dailyLossPct: number;
  maxDrawdownPct: number;
}) => mutate('POST', '/api/training/challenge', b);
export const stopChallenge = () => mutate('DELETE', '/api/training/challenge');

export interface ReadinessView {
  accountId: string | null;
  currency: Currency;
  readiness: Readiness;
  support: { level: SupportLevel; reason: string };
  wellbeing: { pauseUntil: number | null; message: string | null; activeMinutes: number };
  help: string;
}

export async function fetchReadiness(accountId?: string): Promise<ReadinessView> {
  const q = accountId ? `?accountId=${encodeURIComponent(accountId)}` : '';
  return json<ReadinessView>(await fetch(`/api/readiness${q}`));
}

export type ModuleView = Omit<CurriculumModule, 'quiz'> & {
  quiz: Array<{ id: string; q: string; options: string[] }>;
  progress: { best: number; total: number; attempts: number; passedAt: number | null } | null;
};

export const fetchCurriculum = async () => json<ModuleView[]>(await fetch('/api/curriculum'));

export interface QuizResult {
  correct: number;
  total: number;
  passed: boolean;
  newCards: number;
  review: Array<{
    id: string;
    chosen: number | null;
    answer: number;
    ok: boolean;
    explain: string;
  }>;
}

export const submitQuiz = (id: string, answers: number[]) =>
  mutate<QuizResult>('POST', `/api/curriculum/${encodeURIComponent(id)}/quiz`, { answers });

export interface CardsView {
  total: number;
  due: Array<{
    id: string;
    front: string;
    back: string;
    source: 'erro' | 'quiz';
    reps: number;
    intervalDays: number;
  }>;
  nextDue: number | null;
}

export const fetchCards = async () => json<CardsView>(await fetch('/api/flashcards'));
export const syncCards = () => mutate<{ created: number }>('POST', '/api/flashcards/sync');
export const reviewCardApi = (id: string, grade: number) =>
  mutate('POST', `/api/flashcards/${encodeURIComponent(id)}/review`, { grade });

export interface SyncView {
  code: string;
  symbol: string;
  mine: SyncSummary | null;
  ranking: Array<SyncSummary & { id: string }>;
}

export const fetchSync = async () => json<SyncView>(await fetch('/api/sync'));
export const importSync = (s: unknown) => mutate<{ ok: true }>('POST', '/api/sync/import', s);

// ──────────────────────── privacidade (LGPD / RGPD) ────────────────────────

export interface LegalInfo {
  saas: boolean;
  legal: LegalEntity | null;
  versions: PrivacyResponse['versions'];
}
export const fetchLegal = async () => json<LegalInfo>(await fetch('/api/legal'));
export const fetchPrivacy = async () => json<PrivacyResponse>(await fetch('/api/privacy'));

export async function setConsent(
  kind: OptionalConsent,
  granted: boolean,
): Promise<{ consents: ConsentState[]; erased: number }> {
  return json(
    await fetch('/api/privacy/consents', {
      method: 'PUT',
      headers: MUTATION_HEADERS,
      body: JSON.stringify({ kind, granted }),
    }),
  );
}

export async function deleteAccount(password: string): Promise<void> {
  await json(
    await fetch('/api/account', {
      method: 'DELETE',
      headers: MUTATION_HEADERS,
      body: JSON.stringify({ password, confirm: 'EXCLUIR' }),
    }),
  );
}

/** O aluno consentiu registrar o estado emocional? Fora do SaaS, sempre sim. */
export function emotionAllowed(p: PrivacyResponse | undefined): boolean {
  if (!p?.saas) return true;
  return p.consents.some((c) => c.kind === 'emotional_data' && c.granted);
}

/** GET com verificação de status: um 401/500 vira erro da query, nunca "dados". */
export const getJson = async <T>(url: string): Promise<T> => json<T>(await fetch(url));

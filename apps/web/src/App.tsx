import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Chart } from './components/Chart';
import { ChecklistDialog } from './components/ChecklistDialog';
import { CoachPage } from './pages/CoachPage';
import { LearnPage } from './pages/LearnPage';
import { ReadinessPage } from './pages/ReadinessPage';
import { TrainingPage } from './pages/TrainingPage';
import { OnboardingDialog } from './components/OnboardingDialog';
import { JournalPage } from './pages/JournalPage';
import { MetricsPage } from './pages/MetricsPage';
import { PlanPage } from './pages/PlanPage';
import { TaxPage } from './pages/TaxPage';
import { isLegalRoute, isMailRoute, ROUTES, useRoute } from './lib/router';
import { MailLinkPage } from './pages/MailLinkPage';
import { LegalPage } from './pages/LegalPage';
import { ReconsentDialog } from './components/ReconsentDialog';
import { Dom } from './components/Dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ConfirmDialog, Toasts } from './components/Overlays';
import { AccountPanel, BottomTabs } from './components/Panels';
import { SessionBar } from './components/SessionBar';
import { TimeframeStack } from './components/TimeframeStack';
import { DemoScreen } from './components/DemoScreen';
import { SettingsDialog } from './components/SettingsDialog';
import { StartScreen } from './components/StartScreen';
import { Ticket } from './components/Ticket';
import { reconnectNow, useConnection, type LiveSessionState } from './lib/connection';
import { STATIC_PREVIEW } from './lib/env';
import { money, rMultiple, toneClass } from './lib/format';
import { useHotkeys } from './lib/hotkeys';
import { usePrefs } from './lib/prefs';
import { LOCALES, getLocale, setLocale, type Locale } from './lib/i18n';
import { logout, useAuth } from './lib/auth';
import { LoginScreen } from './components/LoginScreen';
import { AccountPage } from './pages/AccountPage';

function ConnectionBadge() {
  const { state, latencyMs, retryInSec } = useConnection();
  if (STATIC_PREVIEW) {
    return (
      <span className="inline-flex items-center gap-2 text-xs text-muted">
        <span aria-hidden className="size-2 rounded-full bg-muted" />
        Prévia sem servidor
      </span>
    );
  }
  const label =
    state === 'open'
      ? `Servidor conectado${latencyMs !== null ? `, ${latencyMs} ms` : ''}`
      : state === 'connecting'
        ? 'Conectando ao servidor…'
        : `Sem conexão. Nova tentativa em ${retryInSec ?? 1} s`;
  const dot = state === 'open' ? 'bg-up' : state === 'connecting' ? 'bg-warn' : 'bg-down';
  return (
    <span
      role="status"
      aria-live="polite"
      className="inline-flex items-center gap-2 text-xs text-muted"
    >
      <span aria-hidden className={`size-2 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

function PrefsControls() {
  const { theme, palette, setTheme, setPalette } = usePrefs();
  const btn = (active: boolean) =>
    `px-2 py-0.5 text-xs rounded-[3px] ${active ? 'bg-raised text-text' : 'text-muted hover:text-text'}`;
  return (
    <div className="flex items-center gap-2">
      <label className="flex items-center gap-1 text-xs">
        <span className="sr-only">Idioma</span>
        <select
          value={getLocale()}
          onChange={(e) => setLocale(e.target.value as Locale)}
          className="rounded border border-line bg-bg px-1.5 py-0.5"
          data-no-localize
        >
          {LOCALES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.id}
            </option>
          ))}
        </select>
      </label>
      <div role="group" aria-label="Tema" className="flex rounded border border-line p-0.5">
        <button
          type="button"
          aria-pressed={theme === 'dark'}
          className={btn(theme === 'dark')}
          onClick={() => setTheme('dark')}
        >
          Escuro
        </button>
        <button
          type="button"
          aria-pressed={theme === 'light'}
          className={btn(theme === 'light')}
          onClick={() => setTheme('light')}
        >
          Claro
        </button>
      </div>
      <div
        role="group"
        aria-label="Cores de alta e baixa"
        className="flex rounded border border-line p-0.5"
      >
        <button
          type="button"
          aria-pressed={palette === 'default'}
          className={btn(palette === 'default')}
          onClick={() => setPalette('default')}
        >
          Verde e vermelho
        </button>
        <button
          type="button"
          aria-pressed={palette === 'cb'}
          className={btn(palette === 'cb')}
          onClick={() => setPalette('cb')}
        >
          Azul e laranja
        </button>
      </div>
    </div>
  );
}

function EndedBanner({ session, onNew }: { session: LiveSessionState; onNew: () => void }) {
  const t = session.trades;
  const cur = session.account.currency;
  const wins = t.filter((x) => x.netAccountMinor > 0).length;
  const withStop = t.filter((x) => x.initialStop !== null).length;
  return (
    <section aria-labelledby="end-h" className="rounded border border-brand/60 bg-panel px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="end-h" className="text-lg font-semibold">
            Pregão encerrado
          </h2>
          <p className="text-sm">
            {t.length} trades, {wins} com lucro, {withStop} com stop desde a entrada. Resultado{' '}
            <span className={toneClass(session.account.dailyPnlMinor)}>
              {money(session.account.dailyPnlMinor, cur, true)}
            </span>
            ,{' '}
            <span className={toneClass(session.risk.dailyR)}>{rMultiple(session.risk.dailyR)}</span>
            .
          </p>
          <p className="text-xs text-muted">
            O resultado já está no saldo da conta. Diário, métricas e análise do coach chegam nas
            próximas fases.
          </p>
        </div>
        <button
          type="button"
          onClick={onNew}
          className="rounded bg-brand px-4 py-2 text-sm font-semibold text-bg"
        >
          Abrir outro pregão
        </button>
      </div>
    </section>
  );
}

function Terminal({ session, onNew }: { session: LiveSessionState; onNew: () => void }) {
  return (
    <>
      <SessionBar session={session} />
      <main className="mx-auto grid max-w-[1800px] gap-3 px-3 py-3 lg:px-4">
        {session.status === 'ended' && <EndedBanner session={session} onNew={onNew} />}
        <div className="grid gap-3 xl:h-[calc(100vh-280px)] xl:min-h-[520px] xl:grid-cols-[minmax(0,1fr)_280px_320px]">
          <ErrorBoundary label="gráfico">
            <Chart session={session} />
          </ErrorBoundary>
          <ErrorBoundary label="DOM">
            <Dom session={session} />
          </ErrorBoundary>
          <div className="flex min-h-0 flex-col gap-3 xl:overflow-y-auto">
            <ErrorBoundary label="stack de tempos">
              <TimeframeStack session={session} />
            </ErrorBoundary>
            <ErrorBoundary label="boleta">
              <Ticket session={session} />
            </ErrorBoundary>
            <AccountPanel session={session} />
          </div>
        </div>
        <ErrorBoundary label="posições e histórico">
          <BottomTabs session={session} />
        </ErrorBoundary>
        <p className="text-xs text-muted">
          Atalhos: compra e venda a mercado com o bracket da boleta, zerar e cancelar tudo (teclas
          nas configurações). Simulador educativo: não é recomendação de investimento.
        </p>
      </main>
    </>
  );
}

export function App() {
  const session = useConnection((s) => s.session);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [forceStart, setForceStart] = useState(false);
  const qc = useQueryClient();
  const route = useRoute();
  const auth = useAuth();
  useHotkeys();
  // modo com login (LAN): sem usuário, só a tela de entrada
  const needsLogin = !STATIC_PREVIEW && auth.data?.mode === 'login' && !auth.data.user;

  const liveSession = session && !(forceStart && session.status === 'ended') ? session : null;
  // ao chegar um pregão novo, sai do modo "abrir outro pregão"
  if (forceStart && session && session.status !== 'ended') setForceStart(false);

  return (
    <div className="min-h-screen">
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-[1800px] flex-wrap items-center justify-between gap-3 px-3 py-2 lg:px-4">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <h1 className="text-xl font-semibold tracking-tight">YeStrading</h1>
            {!STATIC_PREVIEW && (
              <nav aria-label="Seções" className="flex gap-1">
                {ROUTES.map((r) => (
                  <a
                    key={r.id}
                    href={`#/${r.id}`}
                    aria-current={route === r.id ? 'page' : undefined}
                    className={`rounded-[3px] px-2.5 py-1 text-sm ${route === r.id ? 'bg-raised text-text' : 'text-muted hover:text-text'}`}
                  >
                    {r.label}
                  </a>
                ))}
              </nav>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <ConnectionBadge />
            {auth.data?.mode === 'login' && auth.data.user && (
              <span className="flex items-center gap-2 text-xs">
                <span className="text-muted">
                  {auth.data.user.name}
                  {auth.data.user.role === 'mentor' ? ' (mentor)' : ''}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void logout().then(async () => {
                      await qc.invalidateQueries();
                      reconnectNow();
                    })
                  }
                  className="rounded border border-line px-2 py-0.5 hover:bg-raised"
                >
                  Sair
                </button>
              </span>
            )}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              disabled={STATIC_PREVIEW}
              className="rounded border border-line px-2.5 py-1 text-xs hover:bg-raised disabled:opacity-40"
            >
              Configurações
            </button>
            <PrefsControls />
          </div>
        </div>
      </header>
      {STATIC_PREVIEW ? (
        <DemoScreen />
      ) : isLegalRoute(route) ? (
        <LegalPage doc={route} />
      ) : isMailRoute(route) ? (
        <MailLinkPage page={route} />
      ) : needsLogin ? (
        <LoginScreen auth={auth.data!} />
      ) : auth.isPending ? (
        <main className="px-4 py-8 text-sm text-muted">Carregando…</main>
      ) : route === 'conta' ? (
        <AccountPage />
      ) : route === 'diario' ? (
        <JournalPage />
      ) : route === 'metricas' ? (
        <MetricsPage />
      ) : route === 'plano' ? (
        <PlanPage />
      ) : route === 'impostos' ? (
        <TaxPage />
      ) : route === 'coach' ? (
        <CoachPage />
      ) : route === 'treino' ? (
        <TrainingPage />
      ) : route === 'aprender' ? (
        <LearnPage />
      ) : route === 'prontidao' ? (
        <ReadinessPage />
      ) : session === null ? (
        <main className="px-4 py-8 text-sm text-muted">Carregando o estado do servidor…</main>
      ) : liveSession ? (
        <Terminal
          session={liveSession}
          onNew={() => {
            setForceStart(true);
            void qc.invalidateQueries({ queryKey: ['accounts'] });
          }}
        />
      ) : (
        <StartScreen />
      )}
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
      <ConfirmDialog />
      {!STATIC_PREVIEW && auth.data && !isLegalRoute(route) && !isMailRoute(route) && (
        <ReconsentDialog auth={auth.data} />
      )}
      <ChecklistDialog />

      {!STATIC_PREVIEW &&
        !needsLogin &&
        !isLegalRoute(route) &&
        !isMailRoute(route) &&
        auth.data && <OnboardingDialog />}
      <Toasts />
    </div>
  );
}

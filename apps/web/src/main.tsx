import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './styles.css';
import './lib/prefs';
import { App } from './App';
import { startConnection } from './lib/connection';
import { BROWSER_BACKEND, STATIC_PREVIEW } from './lib/env';
import { startLocaleAdapter } from './lib/i18n';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

const root = document.getElementById('root');
if (!root) throw new Error('#root ausente');

function render() {
  createRoot(root!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </StrictMode>,
  );
  // pt-PT: adapta o vocabulário de todo texto renderizado (ver lib/i18n.ts)
  startLocaleAdapter(root!);
}

function fail(message: string) {
  root!.innerHTML = '';
  const p = document.createElement('p');
  p.className = 'mx-auto max-w-[640px] px-4 py-10 text-sm';
  p.textContent = message;
  root!.append(p);
}

if (BROWSER_BACKEND) {
  root.textContent =
    'Abrindo o YeStrading no seu navegador… Na primeira vez ele baixa o banco local (uns 5 MB) e pode levar até 20 segundos.';
  root.className = 'p-6 text-sm text-muted';
  void import('@yestrading/server/browser')
    .then((m) => m.startBrowserBackend())
    .then((r) => {
      root.className = '';
      if (!r.ok) return fail(r.message);
      root.textContent = '';
      startConnection();
      render();
    })
    .catch((e: unknown) => fail(`Falha ao abrir o YeStrading: ${String(e)}`));
} else {
  if (!STATIC_PREVIEW) startConnection();
  render();
}

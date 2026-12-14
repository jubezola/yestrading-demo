import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { login, register, type AuthState } from '../lib/auth';
import { reconnectNow } from '../lib/connection';

/** Entrada no modo com login (LAN): entrar ou criar conta de aluno ou mentor. */
export function LoginScreen({ auth }: { auth: AuthState }) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'entrar' | 'criar'>(auth.canAdoptLocal ? 'criar' : 'entrar');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'aluno' | 'mentor'>('aluno');
  const [adopt, setAdopt] = useState(auth.canAdoptLocal);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // SaaS: termos (18+), privacidade e risco obrigatórios; registro emocional opcional
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [risk, setRisk] = useState(false);
  const [emotional, setEmotional] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      if (tab === 'entrar') await login(username, password);
      else
        await register({
          username,
          password,
          name: name || username,
          role,
          adoptLocal: adopt,
          ...(auth.saas ? { email } : {}),
          ...(auth.saas
            ? { consents: { terms: true, privacy: true, risk: true, emotionalData: emotional } }
            : {}),
        });
      await qc.invalidateQueries();
      reconnectNow();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao entrar.');
    } finally {
      setBusy(false);
    }
  }

  const field = 'rounded border border-line bg-bg px-2 py-1.5';
  return (
    <main className="mx-auto max-w-[420px] px-4 py-10">
      <h2 className="text-xl font-semibold">{tab === 'entrar' ? 'Entrar' : 'Criar conta'}</h2>
      <p className="mt-1 text-sm text-muted">
        {auth.saas
          ? 'Simulador de day trade com dinheiro fictício e coach de processo e risco. Nada aqui é recomendação de investimento.'
          : 'Este servidor está no modo de rede local: cada pessoa entra com a própria conta. Os dados ficam no PC que roda o servidor.'}
      </p>
      <div
        role="tablist"
        aria-label="Entrar ou criar conta"
        className="mt-4 flex gap-1 border-b border-line"
      >
        {(['entrar', 'criar'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => {
              setTab(t);
              setError(null);
            }}
            className={`border-b-2 px-3 py-1.5 text-sm ${tab === t ? 'border-brand text-text' : 'border-transparent text-muted hover:text-text'}`}
          >
            {t === 'entrar' ? 'Entrar' : 'Criar conta'}
          </button>
        ))}
      </div>
      <form
        className="mt-4 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {tab === 'criar' && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs text-muted">Nome</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              autoComplete="name"
              className={field}
            />
          </label>
        )}
        {tab === 'criar' && auth.saas && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs text-muted">E-mail</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              maxLength={200}
              autoComplete="email"
              className={field}
            />
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs text-muted">Usuário</span>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
            minLength={3}
            maxLength={30}
            autoComplete="username"
            autoCapitalize="none"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs text-muted">
            Senha {tab === 'criar' && '(mínimo 8 caracteres)'}
          </span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={tab === 'criar' ? 8 : 1}
            autoComplete={tab === 'criar' ? 'new-password' : 'current-password'}
            className={field}
          />
        </label>
        {tab === 'entrar' && auth.mail && (
          <a href="#/redefinir" className="block text-xs text-muted underline hover:text-text">
            Esqueci a senha
          </a>
        )}
        {tab === 'criar' && (
          <>
            <fieldset className="text-sm">
              <legend className="mb-1 text-xs text-muted">Tipo de conta</legend>
              <div className="flex gap-4">
                {(['aluno', 'mentor'] as const).map((r) => (
                  <label key={r} className="flex items-center gap-1.5">
                    <input
                      type="radio"
                      name="role"
                      checked={role === r}
                      onChange={() => setRole(r)}
                    />
                    {r === 'aluno' ? 'Aluno' : 'Mentor (lê o diário de quem convidar)'}
                  </label>
                ))}
              </div>
            </fieldset>
            {auth.saas && (
              <fieldset className="space-y-2 text-sm">
                <legend className="mb-1 text-xs text-muted">Aceites</legend>
                <Check checked={terms} onChange={setTerms} required>
                  Tenho 18 anos ou mais e aceito os{' '}
                  <a href="#/termos" className="text-brand underline">
                    Termos de uso
                  </a>
                  .
                </Check>
                <Check checked={privacy} onChange={setPrivacy} required>
                  Li a{' '}
                  <a href="#/privacidade" className="text-brand underline">
                    Política de privacidade
                  </a>
                  .
                </Check>
                <Check checked={risk} onChange={setRisk} required>
                  Li o{' '}
                  <a href="#/risco" className="text-brand underline">
                    Aviso de risco
                  </a>
                  : é um simulador, o dinheiro é fictício e day trade real tem alto risco de perda.
                </Check>
                <Check checked={emotional} onChange={setEmotional}>
                  Opcional: autorizo registrar como me sinto em cada trade (calmo, ansioso…) para o
                  diário e o coach. Posso retirar na página Conta, e o que foi registrado é apagado.
                </Check>
              </fieldset>
            )}
            {auth.canAdoptLocal && (
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={adopt}
                  onChange={(e) => setAdopt(e.target.checked)}
                  className="mt-1"
                />
                <span>
                  Usar os dados que já estão neste PC (contas, diário, plano e treino). É o primeiro
                  acesso com login: só a primeira conta pode assumir esses dados.
                </span>
              </label>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-down">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded bg-brand px-4 py-2 text-sm font-semibold text-bg disabled:opacity-40"
        >
          {tab === 'entrar' ? 'Entrar' : 'Criar conta e entrar'}
        </button>
      </form>
      {auth.saas && (
        <nav aria-label="Documentos legais" className="mt-6 flex gap-3 text-xs text-muted">
          <a href="#/termos" className="underline hover:text-text">
            Termos de uso
          </a>
          <a href="#/privacidade" className="underline hover:text-text">
            Privacidade
          </a>
          <a href="#/risco" className="underline hover:text-text">
            Aviso de risco
          </a>
        </nav>
      )}
    </main>
  );
}

function Check({
  checked,
  onChange,
  required,
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="flex items-start gap-2">
      <input
        type="checkbox"
        checked={checked}
        required={required}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1"
      />
      <span>{children}</span>
    </label>
  );
}

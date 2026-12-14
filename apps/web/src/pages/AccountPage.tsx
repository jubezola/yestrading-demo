import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  EMOTION_LABELS,
  VIOLATION_LABELS,
  journalRecordSchema,
  type JournalRecord,
} from '@yestrading/shared';
import { useAuth } from '../lib/auth';
import { askConfirm } from '../lib/confirm';
import { pushToast } from '../lib/connection';
import { exchangeDateTime, setupName } from '../lib/journal';
import { getLocale } from '../lib/i18n';
import { money, rMultiple, toneClass } from '../lib/format';
import { JournalComments } from '../components/JournalComments';
import { PrivacySection } from '../components/PrivacySection';
import { PlanSection } from '../components/PlanSection';
import { EmailStatus } from '../components/EmailStatus';
import { getJson, screenshotUrl } from '../lib/api';
import { BROWSER_BACKEND } from '../lib/env';
import { downloadApi } from '../lib/apiUrl';

const H = { 'content-type': 'application/json', 'x-yes-client': '1' };
const fail = (e: unknown) =>
  pushToast({
    kind: 'reject',
    tone: 'error',
    text: e instanceof Error ? e.message : 'Falha na operação.',
  });

async function post<T>(url: string, body: unknown = {}, method = 'POST'): Promise<T> {
  const r = await fetch(url, { method, headers: H, body: JSON.stringify(body) });
  const d = (await r.json().catch(() => ({}))) as { message?: string };
  if (!r.ok) throw new Error(d.message ?? `Erro ${r.status}`);
  return d as T;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded border border-line bg-panel" aria-label={title}>
      <h3 className="border-b border-line px-3 py-2 text-sm font-semibold">{title}</h3>
      <div className="space-y-3 px-3 py-3 text-sm">{children}</div>
    </section>
  );
}

function DataSection({ saas }: { saas: boolean }) {
  const qc = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function onFile(f: File | undefined) {
    if (!f) return;
    try {
      const backup = JSON.parse(await f.text()) as unknown;
      if (
        !(await askConfirm(
          `Importar "${f.name}"? Os seus dados atuais (contas, pregões, diário, plano, treino e datasets) serão substituídos pelos do arquivo.`,
        ))
      )
        return;
      setBusy(true);
      const r = await post<{ counts: Record<string, number> }>('/api/import', backup);
      await qc.invalidateQueries();
      pushToast({
        kind: 'risk',
        tone: 'success',
        text: `Backup importado: ${r.counts.accounts} contas, ${r.counts.sessions} pregões, ${r.counts.journal} trades no diário.`,
      });
    } catch (e) {
      fail(e instanceof SyntaxError ? new Error('O arquivo não é um JSON válido.') : e);
    } finally {
      setBusy(false);
      if (file.current) file.current.value = '';
    }
  }

  return (
    <Section title="Dados">
      <p className="text-muted">
        O backup em JSON leva tudo o que é seu: contas e saldos, pregões, ordens, execuções, diário
        com comentários, plano, treino, flashcards e datasets de replay. O diário também sai em CSV
        na página Diário.
      </p>
      <div className="flex flex-wrap gap-2">
        <a
          href="/api/export"
          download
          onClick={(e) => {
            if (!BROWSER_BACKEND) return;
            e.preventDefault();
            void downloadApi(
              '/api/export',
              `yestrading-backup-${new Date().toISOString().slice(0, 10)}.json`,
            );
          }}
          className="rounded bg-brand px-3 py-1.5 text-xs font-semibold text-bg"
        >
          Exportar backup (JSON)
        </a>
        <label
          className={`cursor-pointer rounded border border-line px-3 py-1.5 text-xs hover:bg-raised ${busy ? 'opacity-40' : ''}`}
        >
          Importar backup
          <input
            ref={file}
            type="file"
            accept="application/json,.json"
            className="sr-only"
            disabled={busy}
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
        </label>
      </div>
      {!saas && (
        <p className="text-xs text-muted">
          Cópia do banco inteiro (todos os usuários), mesmo com o servidor ligado: rode{' '}
          <code className="rounded bg-raised px-1">pnpm backup</code> na pasta do projeto (grava em
          data/backups).
        </p>
      )}
    </Section>
  );
}

interface Person {
  id: string;
  name: string;
  username: string | null;
}

function StudentJournal({ student }: { student: Person }) {
  const q = useQuery({
    queryKey: ['student-journal', student.id],
    queryFn: async () => {
      const r = await fetch(`/api/mentor/students/${encodeURIComponent(student.id)}/journal`);
      if (!r.ok) throw new Error(`Erro ${r.status}`);
      return journalRecordSchema.array().parse(await r.json());
    },
  });
  const [open, setOpen] = useState<string | null>(null);
  if (q.isPending) return <p className="text-muted">Carregando o diário…</p>;
  if (q.isError) return <p className="text-down">Diário indisponível.</p>;
  const rows = [...q.data].reverse();
  if (!rows.length)
    return <p className="text-muted">{student.name} ainda não tem trades no diário.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-xs">
        <caption className="pb-1 text-left text-muted">
          Diário de {student.name} (só leitura)
        </caption>
        <thead className="text-muted">
          <tr className="border-b border-line">
            {['Data (bolsa)', 'Instrumento', 'Lado', 'Setup', 'Líquido', 'R', 'Plano'].map((h) => (
              <th key={h} scope="col" className="px-2 py-1 text-left font-normal">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <StudentRow
              key={r.id}
              r={r}
              open={open === r.id}
              onToggle={() => setOpen(open === r.id ? null : r.id)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StudentRow({
  r,
  open,
  onToggle,
}: {
  r: JournalRecord;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <tr className="border-b border-line/60">
        <td className="px-2 py-1">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            className="underline-offset-2 hover:underline"
          >
            {exchangeDateTime(r)} <span className="text-muted">{r.tradeId}</span>
          </button>
        </td>
        <td className="px-2">{r.symbol}</td>
        <td className={`px-2 ${r.direction === 'long' ? 'text-up' : 'text-down'}`}>
          {r.direction === 'long' ? 'Compra' : 'Venda'}
        </td>
        <td className="px-2">{setupName(r.setupId)}</td>
        <td className={`px-2 ${toneClass(r.netAccountMinor)}`}>
          {money(r.netAccountMinor, r.accountCurrency, true)}
        </td>
        <td className={`px-2 ${toneClass(r.r ?? 0)}`}>{rMultiple(r.r)}</td>
        <td className="px-2">
          {r.adherent ? (
            <span className="text-up">✓</span>
          ) : (
            <span className="text-down">✗ {r.violations.length}</span>
          )}
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={7} className="bg-raised px-2 py-2">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1">
                <p>
                  Entrada {r.avgEntry.toLocaleString(getLocale())} → saída{' '}
                  {r.avgExit.toLocaleString(getLocale())}; stop{' '}
                  {r.initialStop?.toLocaleString(getLocale()) ?? '—'}, alvo{' '}
                  {r.initialTarget?.toLocaleString(getLocale()) ?? '—'}
                </p>
                <p className="text-muted">
                  {r.reason
                    ? `Checklist: ${r.reason} (confiança ${r.confidence}, ${r.emotion ? EMOTION_LABELS[r.emotion].toLowerCase() : '—'})`
                    : 'Sem checklist'}
                </p>
                {!r.adherent && (
                  <p className="text-down">
                    Violações: {r.violations.map((v) => VIOLATION_LABELS[v]).join('; ')}
                  </p>
                )}
                {r.lesson && <p>Lição: {r.lesson}</p>}
                <div className="flex gap-2">
                  {(['entry', 'exit'] as const).map((k) =>
                    r.screenshots[k] ? (
                      <a
                        key={k}
                        href={screenshotUrl(r.sessionId, r.tradeId, k)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-brand underline"
                      >
                        Imagem da {k === 'entry' ? 'entrada' : 'saída'}
                      </a>
                    ) : null,
                  )}
                </div>
              </div>
              <JournalComments journalId={r.id} />
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function MentorSection({ role }: { role: 'aluno' | 'mentor' }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['mentor'],
    queryFn: () => getJson<{ mentors: Person[]; students: Person[] }>('/api/mentor'),
  });
  const [invite, setInvite] = useState<{ code: string; expiresAt: number } | null>(null);
  const [code, setCode] = useState('');
  const [student, setStudent] = useState<Person | null>(null);
  const reload = () => qc.invalidateQueries({ queryKey: ['mentor'] });

  return (
    <Section title="Mentoria">
      <p className="text-muted">
        Um mentor lê o seu diário (trades, checklist, violações, lições e imagens) e comenta. Ele
        não opera nem muda nada na sua conta.
      </p>
      <div className="space-y-2">
        <h4 className="text-xs text-muted">Seus mentores</h4>
        {q.data?.mentors.length ? (
          <ul className="space-y-1">
            {q.data.mentors.map((m) => (
              <li key={m.id} className="flex items-center gap-2">
                {m.name} <span className="text-muted">@{m.username}</span>
                <button
                  type="button"
                  onClick={() =>
                    void askConfirm(
                      `Remover ${m.name} como mentor? Ele deixa de ver o seu diário.`,
                    ).then(async (ok) => {
                      if (!ok) return;
                      await post(`/api/mentor/mentors/${m.id}`, {}, 'DELETE').then(reload, fail);
                    })
                  }
                  className="rounded border border-line px-2 py-0.5 text-xs hover:bg-raised"
                >
                  Remover
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted">Nenhum.</p>
        )}
        <button
          type="button"
          onClick={() =>
            void post<{ code: string; expiresAt: number }>('/api/mentor/invite').then(
              setInvite,
              fail,
            )
          }
          className="rounded border border-line px-3 py-1 text-xs hover:bg-raised"
        >
          Gerar convite para um mentor
        </button>
        {invite && (
          <p role="status">
            Código: <strong className="font-mono text-base tracking-widest">{invite.code}</strong>{' '}
            <span className="text-xs text-muted">
              (uso único, vale até{' '}
              {new Date(invite.expiresAt).toLocaleString(getLocale(), {
                dateStyle: 'short',
                timeStyle: 'short',
              })}
              )
            </span>
          </p>
        )}
      </div>
      {role === 'mentor' && (
        <div className="space-y-2 border-t border-line pt-3">
          <h4 className="text-xs text-muted">Seus alunos</h4>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void post('/api/mentor/redeem', { code })
                .then(() => {
                  setCode('');
                  pushToast({ kind: 'risk', tone: 'success', text: 'Aluno vinculado.' });
                  return reload();
                })
                .catch(fail);
            }}
          >
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted">Código de convite do aluno</span>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                maxLength={10}
                className="w-40 rounded border border-line bg-bg px-2 py-1 font-mono tracking-widest"
              />
            </label>
            <button
              type="submit"
              disabled={code.length !== 10}
              className="rounded bg-brand px-3 py-1.5 text-xs font-semibold text-bg disabled:opacity-40"
            >
              Vincular
            </button>
          </form>
          {q.data?.students.length ? (
            <ul className="flex flex-wrap gap-2">
              {q.data.students.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    aria-pressed={student?.id === s.id}
                    onClick={() => setStudent(s)}
                    className={`rounded border px-3 py-1 text-xs ${student?.id === s.id ? 'border-brand' : 'border-line hover:bg-raised'}`}
                  >
                    {s.name} <span className="text-muted">@{s.username}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted">Nenhum aluno vinculado.</p>
          )}
          {student && <StudentJournal key={student.id} student={student} />}
        </div>
      )}
    </Section>
  );
}

export function AccountPage() {
  const auth = useAuth();
  const a = auth.data;
  return (
    <main className="mx-auto max-w-[1100px] space-y-3 px-4 py-4 lg:px-6">
      <div>
        <h2 className="text-xl font-semibold">Conta</h2>
        <p className="text-sm text-muted">
          {a?.mode === 'login' && a.user
            ? `${a.user.name} (@${a.user.username}), conta de ${a.user.role === 'mentor' ? 'mentor' : 'aluno'}.`
            : 'Modo local: o servidor só aceita conexões deste PC e não pede login.'}
        </p>
        {a && <EmailStatus auth={a} />}
      </div>
      <DataSection saas={!!a?.saas} />
      {a?.saas && <PlanSection />}
      {a?.saas && <PrivacySection />}
      {a?.mode === 'login' && a.user ? (
        <MentorSection role={a.user.role} />
      ) : (
        <Section title="Rede local e mentoria">
          <p>
            Para treinar com outra pessoa na mesma rede ou ter um mentor, rode{' '}
            <code className="rounded bg-raised px-1">pnpm lan</code>: o servidor passa a aceitar
            conexões da rede local e exige login. No primeiro acesso, a primeira conta criada pode
            assumir os dados deste PC.
          </p>
        </Section>
      )}
    </main>
  );
}

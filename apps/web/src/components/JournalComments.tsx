import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getLocale } from '../lib/i18n';

interface Comment {
  id: string;
  text: string;
  createdAt: number;
  authorId: string;
  authorName: string;
}

const H = { 'content-type': 'application/json', 'x-yes-client': '1' };

/** Comentários de um trade do diário (o aluno e o mentor vinculado). */
export function JournalComments({ journalId }: { journalId: string }) {
  const qc = useQueryClient();
  const key = ['comments', journalId];
  const q = useQuery({
    queryKey: key,
    queryFn: async () => {
      const r = await fetch(`/api/journal/${encodeURIComponent(journalId)}/comments`);
      if (!r.ok) throw new Error(`Erro ${r.status}`);
      return (await r.json()) as Comment[];
    },
  });
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setError(null);
    const r = await fetch(`/api/journal/${encodeURIComponent(journalId)}/comments`, {
      method: 'POST',
      headers: H,
      body: JSON.stringify({ text }),
    });
    if (!r.ok) {
      setError('Não foi possível comentar.');
      return;
    }
    setText('');
    await qc.invalidateQueries({ queryKey: key });
  }

  return (
    <section aria-label="Comentários" className="space-y-2 text-sm">
      <h4 className="text-xs text-muted">Comentários</h4>
      {q.isPending ? (
        <p className="text-xs text-muted">Carregando…</p>
      ) : q.isError ? (
        <p className="text-xs text-down">Comentários indisponíveis.</p>
      ) : q.data.length === 0 ? (
        <p className="text-xs text-muted">Nenhum comentário.</p>
      ) : (
        <ul className="space-y-1.5">
          {q.data.map((c) => (
            <li key={c.id} className="rounded border border-line bg-bg px-2 py-1.5">
              <p className="text-xs text-muted">
                {c.authorName} ·{' '}
                {new Date(c.createdAt).toLocaleString(getLocale(), {
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
              </p>
              <p className="whitespace-pre-wrap">{c.text}</p>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void send();
        }}
      >
        <label className="sr-only" htmlFor={`cmt-${journalId}`}>
          Novo comentário
        </label>
        <input
          id={`cmt-${journalId}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={2000}
          placeholder="Escreva um comentário"
          className="min-w-0 flex-1 rounded border border-line bg-bg px-2 py-1"
        />
        <button
          type="submit"
          disabled={!text.trim()}
          className="rounded border border-line px-3 py-1 text-xs hover:bg-raised disabled:opacity-40"
        >
          Comentar
        </button>
      </form>
      {error && <p className="text-xs text-down">{error}</p>}
    </section>
  );
}

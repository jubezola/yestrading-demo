/**
 * i18n pt-BR / pt-PT. São variantes da mesma língua: os textos da interface (e os que vêm do
 * servidor, como os do coach) são escritos em pt-BR e, em pt-PT, passam por um glossário de
 * vocabulário. Números, moeda e datas usam o `Intl` do locale escolhido.
 */
export type Locale = 'pt-BR' | 'pt-PT';
export const LOCALES: Array<{ id: Locale; label: string }> = [
  { id: 'pt-BR', label: 'Português (Brasil)' },
  { id: 'pt-PT', label: 'Português (Portugal)' },
];

const KEY = 'yes.locale.v1';

/** Detecta pelo navegador: pt-PT só quando ele pede pt-PT; qualquer outro português vira pt-BR. */
export function detectLocale(langs: readonly string[]): Locale {
  for (const l of langs) {
    const x = l.toLowerCase();
    if (x === 'pt-pt' || x.startsWith('pt-pt')) return 'pt-PT';
    if (x.startsWith('pt')) return 'pt-BR';
  }
  return 'pt-BR';
}

function load(): Locale {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'pt-BR' || v === 'pt-PT') return v;
  } catch {
    // sem armazenamento: detecta
  }
  return typeof navigator !== 'undefined'
    ? detectLocale(navigator.languages?.length ? navigator.languages : [navigator.language])
    : 'pt-BR';
}

let current: Locale = typeof window !== 'undefined' ? load() : 'pt-BR';

export function getLocale(): Locale {
  return current;
}

/** Troca o locale. A página recarrega para reformatar tudo (o estado do pregão fica no servidor). */
export function setLocale(l: Locale): void {
  try {
    localStorage.setItem(KEY, l);
  } catch {
    // sem persistência: vale só até recarregar
  }
  current = l;
  location.reload();
}

/**
 * Glossário pt-BR → pt-PT (vocabulário que muda; palavras iguais nas duas variantes ficam).
 * Só trocas de mesmo gênero, para não quebrar a concordância. Cada regra é idempotente.
 */
const GLOSSARY: Array<[string, string]> = [
  ['configurações', 'definições'],
  ['configuração', 'definição'],
  ['salvar', 'guardar'],
  ['salvo', 'guardado'],
  ['salva', 'guardada'],
  ['salvos', 'guardados'],
  ['salvas', 'guardadas'],
  ['usuários', 'utilizadores'],
  ['usuário', 'utilizador'],
  ['senhas', 'palavras-passe'],
  ['senha', 'palavra-passe'],
  ['arquivos', 'ficheiros'],
  ['arquivo', 'ficheiro'],
  ['registros', 'registos'],
  ['registro', 'registo'],
  ['registrados', 'registados'],
  ['registrado', 'registado'],
  ['registrar', 'registar'],
  ['cadastro', 'registo'],
  ['celular', 'telemóvel'],
  ['contato', 'contacto'],
  ['fatos', 'factos'],
  ['fato', 'facto'],
  ['econômicos', 'económicos'],
  ['econômico', 'económico'],
  ['acadêmicos', 'académicos'],
  ['acadêmico', 'académico'],
  ['gerenciar', 'gerir'],
  ['equipe', 'equipa'],
  ['planilha', 'folha de cálculo'],
  ['zeragem', 'liquidação automática'],
  ['zerar', 'fechar'],
  ['zerada', 'fechada'],
  ['zerado', 'fechado'],
  ['baixar', 'descarregar'],
];

const W = (src: string) => `(?<![\\p{L}\\p{N}_-])${src}(?![\\p{L}\\p{N}_])`;
const RULES = GLOSSARY.map(([br, pt]) => ({ re: new RegExp(W(br), 'giu'), pt }));

/** "pregão" (m.) vira "sessão" (f.): ajusta o determinante antes e o adjetivo logo depois. */
const DET: Record<string, string> = {
  o: 'a',
  um: 'uma',
  do: 'da',
  no: 'na',
  ao: 'à',
  pelo: 'pela',
  num: 'numa',
  dum: 'duma',
  este: 'esta',
  esse: 'essa',
  neste: 'nesta',
  nesse: 'nessa',
  deste: 'desta',
  desse: 'dessa',
  outro: 'outra',
  próximo: 'próxima',
  último: 'última',
  mesmo: 'mesma',
  novo: 'nova',
  seu: 'sua',
  meu: 'minha',
  todo: 'toda',
  primeiro: 'primeira',
  cada: 'cada',
  os: 'as',
  dos: 'das',
  nos: 'nas',
  aos: 'às',
  pelos: 'pelas',
  estes: 'estas',
  esses: 'essas',
  outros: 'outras',
  seus: 'suas',
  meus: 'minhas',
  todos: 'todas',
  vários: 'várias',
  dois: 'duas',
};
const ADJ: Record<string, string> = {
  encerrado: 'encerrada',
  fechado: 'fechada',
  aberto: 'aberta',
  simulado: 'simulada',
  inteiro: 'inteira',
  sintético: 'sintética',
  sorteado: 'sorteada',
  compacto: 'compacta',
  novo: 'nova',
  pausado: 'pausada',
  retomado: 'retomada',
  iniciado: 'iniciada',
  gerado: 'gerada',
  restaurado: 'restaurada',
  anterior: 'anterior',
  real: 'real',
  normal: 'normal',
  encerrados: 'encerradas',
  fechados: 'fechadas',
  abertos: 'abertas',
  simulados: 'simuladas',
  seguidos: 'seguidas',
  limpos: 'limpas',
  inteiros: 'inteiras',
};
const SESSION_RE = new RegExp(
  `${W(`(?:(${Object.keys(DET).join('|')})\\s+)?(pregão|pregões)(?:\\s+(${Object.keys(ADJ).join('|')}))?`)}`,
  'giu',
);

const keepCase = (src: string, dst: string) =>
  src === src.toUpperCase() && src.length > 1
    ? dst.toUpperCase()
    : src[0] === src[0]!.toUpperCase()
      ? dst[0]!.toUpperCase() + dst.slice(1)
      : dst;

/** Adapta um texto em pt-BR para o locale. */
export function localize(text: string, locale: Locale = current): string {
  if (locale === 'pt-BR' || !text) return text;
  let out = text.replace(
    SESSION_RE,
    (m, det: string | undefined, noun: string, adj: string | undefined) => {
      const plural = noun.toLowerCase() === 'pregões';
      const parts = [
        det ? keepCase(det, DET[det.toLowerCase()] ?? det) : null,
        keepCase(noun, plural ? 'sessões' : 'sessão'),
        adj ? keepCase(adj, ADJ[adj.toLowerCase()] ?? adj) : null,
      ].filter(Boolean);
      return keepCase(m, parts.join(' '));
    },
  );
  for (const r of RULES) out = out.replace(r.re, (m) => keepCase(m, r.pt));
  return out;
}

const ATTRS = ['aria-label', 'title', 'placeholder', 'alt'];

/**
 * Em pt-PT, adapta todo texto renderizado (inclusive o que chega do servidor). Só reescreve
 * o valor do nó de texto ou do atributo, sem trocar nós: compatível com o React.
 */
export function startLocaleAdapter(root: HTMLElement = document.body): () => void {
  document.documentElement.lang = current;
  if (current === 'pt-BR') return () => {};
  const fixText = (n: Node) => {
    if (n.nodeType !== Node.TEXT_NODE || !n.nodeValue) return;
    const p = n.parentElement;
    if (
      p &&
      (p.closest('input, textarea, [contenteditable=true], [data-no-localize]') ||
        p.tagName === 'SCRIPT' ||
        p.tagName === 'STYLE')
    )
      return;
    const v = localize(n.nodeValue);
    if (v !== n.nodeValue) n.nodeValue = v;
  };
  const fixAttrs = (el: Element) => {
    if (el.closest('[data-no-localize]')) return;
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (v) {
        const l = localize(v);
        if (l !== v) el.setAttribute(a, l);
      }
    }
  };
  const walk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) return fixText(n);
    if (n.nodeType !== Node.ELEMENT_NODE) return;
    fixAttrs(n as Element);
    const it = document.createTreeWalker(n, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let x = it.nextNode(); x; x = it.nextNode())
      if (x.nodeType === Node.TEXT_NODE) fixText(x);
      else fixAttrs(x as Element);
  };
  walk(root);
  const obs = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'characterData') fixText(m.target);
      else if (m.type === 'attributes') fixAttrs(m.target as Element);
      else m.addedNodes.forEach(walk);
    }
  });
  obs.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTRS,
  });
  const titleObs = new MutationObserver(() => {
    const t = localize(document.title);
    if (t !== document.title) document.title = t;
  });
  const title = document.querySelector('title');
  if (title) titleObs.observe(title, { childList: true, characterData: true, subtree: true });
  return () => {
    obs.disconnect();
    titleObs.disconnect();
  };
}

/**
 * Playbook: setups com regras objetivas. Base no anexo de domínio (docs/dominio.md).
 * As estatísticas de cada setup vêm do próprio usuário (diário), nunca de promessa de resultado.
 */
export const SETUP_IDS = [
  'orb',
  'pullback',
  'vwap',
  'gap_and_go',
  'red_to_green',
  'reversal',
] as const;
export type SetupId = (typeof SETUP_IDS)[number];

export interface PlaybookSetup {
  id: SetupId;
  name: string;
  summary: string;
  condition: string;
  entry: string;
  stop: string;
  target: string;
  invalidation: string;
  note: string;
}

export const PLAYBOOK: readonly PlaybookSetup[] = [
  {
    id: 'orb',
    name: 'ORB de 5 minutos',
    summary: 'Rompimento da faixa de abertura na direção do primeiro candle de 5 min.',
    condition: 'Primeiro candle de 5 min com corpo claro; em ações, só com volume relativo ≥ 100%.',
    entry: 'Na abertura do segundo candle de 5 min, na direção do primeiro.',
    stop: 'No outro extremo do primeiro candle.',
    target: '10R ou saída no fechamento.',
    invalidation: 'Preço volta para dentro da faixa e fecha do outro lado.',
    note: 'Acerto típico de 17–24%: a vantagem vem dos poucos ganhos grandes. Backtest não é resultado real.',
  },
  {
    id: 'pullback',
    name: 'Pullback / bandeira',
    summary: 'Recuo raso depois de um impulso forte, até a EMA 9/20 ou a VWAP.',
    condition: 'Impulso forte seguido de recuo raso com volume menor.',
    entry: 'Rompimento da máxima do recuo (na compra) ou da mínima (na venda).',
    stop: 'Abaixo da mínima do recuo (na compra) ou acima da máxima (na venda).',
    target: '2R ou a máxima/mínima do impulso.',
    invalidation: 'Recuo perde a EMA 20 ou a VWAP com volume.',
    note: 'Evite quando o recuo for profundo: vira reversão, não continuação.',
  },
  {
    id: 'vwap',
    name: 'VWAP',
    summary:
      'Primeiro recuo que segura na VWAP em dia de tendência, ou volta à VWAP em dia lateral.',
    condition: 'Tendência clara acima/abaixo da VWAP, ou extensão longe da VWAP em dia lateral.',
    entry: 'Candle de rejeição na VWAP (tendência) ou falha de extensão (lateral).',
    stop: 'Do outro lado da VWAP, com folga de 1 ATR.',
    target: 'Máxima/mínima do dia (tendência) ou a própria VWAP (lateral).',
    invalidation: 'Fechamento firme do outro lado da VWAP em dia de tendência.',
    note: 'Identifique o tipo de dia antes: o mesmo toque na VWAP pede ações opostas.',
  },
  {
    id: 'gap_and_go',
    name: 'Gap-and-go',
    summary: 'Continuação de um gap com catalisador e volume relativo alto.',
    condition: 'Gap com catalisador e volume relativo alto.',
    entry: 'Rompimento da máxima do pré-mercado ou da primeira máxima do dia.',
    stop: 'Abaixo da faixa de abertura ou da VWAP.',
    target: '2R ou trailing.',
    invalidation: 'Gap começa a fechar e perde a VWAP.',
    note: 'Spreads largos na abertura: o custo pesa mais.',
  },
  {
    id: 'red_to_green',
    name: 'Red-to-green',
    summary: 'Preço que abriu abaixo do fechamento anterior e cruza para cima dele (ou o inverso).',
    condition: 'Abertura abaixo do fechamento anterior com força compradora crescente.',
    entry: 'Cruzamento do fechamento anterior com volume.',
    stop: 'Abaixo da mínima formada antes do cruzamento.',
    target: 'Próximo nível relevante ou 2R.',
    invalidation: 'Volta para baixo do fechamento anterior.',
    note: 'O fechamento anterior aparece como linha pontilhada no gráfico.',
  },
  {
    id: 'reversal',
    name: 'Reversão',
    summary: 'Falha de rompimento ou exaustão num nível relevante, com confirmação.',
    condition:
      'Extensão grande até um nível (máxima/mínima anterior, banda de VWAP) e sinal de falha.',
    entry: 'Confirmação: candle de reversão fechado ou rompimento da estrutura curta.',
    stop: 'Além do extremo da falha.',
    target: 'VWAP ou ponto de partida da extensão.',
    invalidation: 'Novo extremo além do nível.',
    note: 'Operar contra a tendência do timeframe maior: menor taxa de acerto, exige R:R maior.',
  },
];

export function getSetup(id: string): PlaybookSetup | undefined {
  return PLAYBOOK.find((s) => s.id === id);
}

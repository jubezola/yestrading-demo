import type { QuizQuestion, DrillId } from './training';

/**
 * Currículo educativo. Conteúdo resumido de material educativo sobre day trade;
 * números e regras citados lá, com a data de referência de novembro de 2026.
 */

export interface Lesson {
  id: string;
  title: string;
  paragraphs: string[];
}

export type Exercise =
  | { kind: 'drill'; drillId: DrillId; text: string }
  | { kind: 'scenario'; scenario: string; text: string }
  | { kind: 'page'; route: string; text: string };

export interface CurriculumModule {
  id: string;
  title: string;
  summary: string;
  lessons: Lesson[];
  quiz: QuizQuestion[];
  exercise: Exercise;
}

/** Acertos mínimos para concluir o quiz de um módulo. */
export const QUIZ_PASS = 0.75;

export const CURRICULUM: CurriculumModule[] = [
  {
    id: 'fundamentos',
    title: 'Fundamentos',
    summary: 'O que é day trade, a realidade em números e como o mercado funciona por dentro.',
    lessons: [
      {
        id: 'realidade',
        title: 'A realidade em números',
        paragraphs: [
          'Os melhores estudos usam os registos completos das bolsas. Em Taiwan (1992–2006), menos de 1% dos day traders ganhou de forma previsível depois de custos. No Brasil, 97% de quem fez day trade de minicontratos de índice por 300 dias ou mais perdeu dinheiro, e não houve evidência de aprendizagem.',
          'Persistir não resolve: aumenta sobretudo o total perdido. A minoria que ganha tem um método estreito e testado, instrumentos líquidos nas horas mais ativas, custos controlados e risco pequeno e constante.',
          'O que se aprende de facto: mecânica de ordens, gestão de risco, psicologia e a estatística do próprio desempenho. É isso que este simulador treina.',
        ],
      },
      {
        id: 'o-que-e',
        title: 'O que é (e o que não é) day trade',
        paragraphs: [
          'Day trade é abrir e fechar a posição no mesmo dia. Elimina o risco da noite, mas concentra custos e decisões num período curto.',
          'Day, swing e position trading são especulativos e baseados em gráficos. Investir a longo prazo baseia-se em fundamentos: são atividades diferentes, com riscos e resultados esperados diferentes.',
        ],
      },
      {
        id: 'microestrutura',
        title: 'Bid, ask, spread e livro',
        paragraphs: [
          'O bid é o melhor preço de compra; o ask, o melhor de venda. A diferença é o spread. Uma ordem a mercado atravessa o spread: é um custo imediato em todas as operações.',
          'O livro (nível 2) mostra as quantidades em espera a cada preço. Em movimentos rápidos ou pouco líquidos, a execução sai pior que o esperado (derrapagem), sobretudo nos stops.',
          'Do outro lado estão, muitas vezes, algoritmos e instituições mais bem equipados. Antes de custos o jogo é de soma zero; depois de custos, negativo para quem negocia.',
        ],
      },
    ],
    quiz: [
      {
        id: 'f1',
        q: 'Segundo o estudo da FGV/USP com dados da CVM, quantos dos que persistiram 300 dias ou mais no WIN perderam dinheiro?',
        options: ['50%', '75%', '97%', '10%'],
        answer: 2,
        explain: 'Dos 1.551 que persistiram 300 dias ou mais, 97% perderam dinheiro.',
      },
      {
        id: 'f2',
        q: 'Ao comprar a mercado, você paga normalmente qual preço?',
        options: ['O bid', 'O ask', 'O último negócio', 'A VWAP'],
        answer: 1,
        explain:
          'A ordem a mercado de compra atravessa o spread e executa no ask (ou pior, se consumir o livro).',
      },
      {
        id: 'f3',
        q: 'O que é derrapagem (slippage)?',
        options: [
          'A taxa da corretora',
          'Executar a preço pior do que o esperado',
          'O imposto do day trade',
          'A diferença entre abertura e fechamento',
        ],
        answer: 1,
        explain:
          'Derrapagem é a diferença entre o preço esperado e o executado, comum em stops e movimentos rápidos.',
      },
      {
        id: 'f4',
        q: 'Persistir no day trade por anos faz a maioria aprender a ganhar?',
        options: ['Sim, sempre', 'Não há evidência disso', 'Só com robôs', 'Só em CFD'],
        answer: 1,
        explain:
          'Os dados brasileiros não mostram aprendizagem: persistir aumentou sobretudo o total perdido.',
      },
    ],
    exercise: {
      kind: 'scenario',
      scenario: 'low_liquidity',
      text: 'Abra um pregão de baixa liquidez e compare o spread e a derrapagem de uma ordem a mercado com um pregão normal.',
    },
  },
  {
    id: 'ordens',
    title: 'Ordens',
    summary: 'Mercado, limitada, stop, stop-limitada, OCO/bracket e trailing.',
    lessons: [
      {
        id: 'tipos',
        title: 'Tipos de ordem',
        paragraphs: [
          'A mercado: executa já, ao melhor preço disponível. Execução garantida, preço incerto.',
          'Limitada: executa ao preço indicado ou melhor. Preço garantido, execução não. No simulador, só executa quando o preço negocia através dela.',
          'Stop: ao tocar o preço de ativação, vira ordem a mercado. Garante a saída, mas pode derrapar em gaps. Stop-limitada: vira limitada; num gap pode não executar e a posição continua a perder.',
          'OCO/bracket: entrada com stop e alvo ligados — quando um executa, o outro é cancelado. Trailing: o stop acompanha o preço a uma distância fixa ou em ATR.',
        ],
      },
      {
        id: 'regra-de-ouro',
        title: 'A regra de ouro',
        paragraphs: [
          'Nenhuma entrada sem um stop definido antes de carregar no botão. O stop decide quanto se perde se a ideia estiver errada. Sem ele, a perda não tem limite conhecido.',
          'Na boleta do YeStrading, a entrada sai sempre como bracket: entrada, stop e alvo juntos.',
        ],
      },
    ],
    quiz: [
      {
        id: 'o1',
        q: 'Qual ordem garante o preço mas não a execução?',
        options: ['A mercado', 'Limitada', 'Stop', 'Trailing'],
        answer: 1,
        explain: 'A limitada executa ao preço indicado ou melhor, mas pode não ser executada.',
      },
      {
        id: 'o2',
        q: 'Num gap através do stop, o que acontece com uma stop-limitada?',
        options: ['Executa no stop', 'Pode não executar', 'Vira a mercado', 'É cancelada'],
        answer: 1,
        explain:
          'Ela vira limitada no preço de ativação; se o preço saltar além, pode não executar.',
      },
      {
        id: 'o3',
        q: 'Num bracket, o alvo é executado. O que acontece com o stop?',
        options: ['Fica ativo', 'É cancelado', 'Vira trailing', 'Dobra a posição'],
        answer: 1,
        explain: 'Stop e alvo formam um OCO: quando um executa, o outro é cancelado.',
      },
      {
        id: 'o4',
        q: 'Quando o stop deve ser definido?',
        options: [
          'Depois de ver se o trade vai mal',
          'Antes de entrar',
          'Só em dia de notícia',
          'Nunca',
        ],
        answer: 1,
        explain: 'A regra de ouro: stop definido antes de carregar no botão.',
      },
    ],
    exercise: {
      kind: 'drill',
      drillId: 'limit_only',
      text: 'Faça um pregão só com entradas por ordem limitada e veja quantas não executam.',
    },
  },
  {
    id: 'risco',
    title: 'Gestão de risco',
    summary: 'R, tamanho de posição, expectativa, séries de perdas e disjuntores.',
    lessons: [
      {
        id: 'regra-base',
        title: 'A regra base e o R',
        paragraphs: [
          'Arrisque 0,5–1% da conta por operação (no máximo 2%). O valor arriscado é o R: se arrisca R$ 100, um ganho de R$ 200 vale 2R.',
          'Tamanho da posição = (capital × % de risco) ÷ risco por unidade. Exemplo do guia: conta de R$ 20.000, risco de 1% = R$ 200, stop de 300 pontos no WIN = R$ 60 por contrato → 3 contratos.',
          'Stop pela volatilidade: 1–1,5 × ATR(14). Quando o ATR sobe, o stop afasta-se e o tamanho tem de descer para manter o mesmo risco.',
        ],
      },
      {
        id: 'expectativa',
        title: 'Expectativa: a métrica que decide',
        paragraphs: [
          'Expectativa = acerto × ganho médio − erro × perda média. Com 40% de acerto, ganhos de 2R e perdas de 1R: 0,4 × 2 − 0,6 × 1 = +0,2R por operação, antes de custos.',
          'Taxa de acerto para empatar = 1 ÷ (1 + ganho:risco): 50% com 1:1, 33% com 2:1, 25% com 3:1.',
          'Recuperar uma perda custa mais: −20% exige +25%; −50% exige +100%.',
        ],
      },
      {
        id: 'disjuntores',
        title: 'Séries de perdas e disjuntores',
        paragraphs: [
          'Com 40% de acerto, séries de 8 a 10 perdas seguidas tornam-se prováveis ao longo de centenas de operações. Com 1% de risco, 10 perdas custam cerca de 9,6% da conta; com 5%, cerca de 40%.',
          'Disjuntores pessoais: perda diária máxima (2–3R ou 2%), perda semanal (5%), número máximo de operações e pausa depois de 3 perdas seguidas. No YeStrading, o plano define esses limites e a corretora os aplica.',
        ],
      },
    ],
    quiz: [
      {
        id: 'r1',
        q: 'Conta de € 10.000, risco de 1%, compra a € 50,00 e stop a € 48,50. Quantas ações?',
        options: ['20', '66', '100', '200'],
        answer: 1,
        explain: '€ 100 ÷ € 1,50 = 66 ações (risco de € 99).',
      },
      {
        id: 'r2',
        q: 'Acerto de 40%, ganho médio de 2R e perda média de 1R. Expectativa?',
        options: ['+0,2R', '−0,2R', '+0,8R', '0R'],
        answer: 0,
        explain: '0,4 × 2 − 0,6 × 1 = +0,2R por operação, antes de custos.',
      },
      {
        id: 'r3',
        q: 'Com R:R de 3:1, qual a taxa de acerto de equilíbrio?',
        options: ['33%', '25%', '50%', '10%'],
        answer: 1,
        explain: '1 ÷ (1 + 3) = 25%.',
      },
      {
        id: 'r4',
        q: 'A conta caiu 50%. Quanto precisa ganhar para voltar ao início?',
        options: ['+50%', '+75%', '+100%', '+200%'],
        answer: 2,
        explain: 'De 50 para 100 é preciso dobrar: +100%.',
      },
    ],
    exercise: {
      kind: 'drill',
      drillId: 'stop_20',
      text: 'Respeite o stop 20 vezes seguidas, sem afastar nem remover.',
    },
  },
  {
    id: 'setups',
    title: 'Setups',
    summary: 'ORB, pullback, VWAP, gap-and-go, red-to-green e reversão — e o que a evidência diz.',
    lessons: [
      {
        id: 'orb',
        title: 'ORB de 5 minutos',
        paragraphs: [
          'É a estratégia intradiária com melhor documentação académica. Entrada na direção do primeiro candle de 5 min, na abertura do segundo; stop no extremo oposto do primeiro candle; alvo 10R ou saída no fechamento.',
          'Atenção aos números: mesmo nas melhores ações, a taxa de acerto foi de 17–24%. A vantagem vem de poucos ganhos grandes e obriga a aguentar longas séries de perdas. São testes históricos, não resultados reais; sem filtro de volume relativo, o resultado médio ficou perto de zero.',
        ],
      },
      {
        id: 'outros',
        title: 'Pullback, VWAP, gap-and-go, red-to-green e reversão',
        paragraphs: [
          'Pullback/bandeira: impulso forte, recuo curto com menos volume até a média de 9/20 ou a VWAP; entrar no rompimento da máxima do recuo, stop abaixo da mínima do recuo.',
          'VWAP em tendência: comprar o primeiro recuo à VWAP que segura (compras só acima dela). Falha quando a VWAP é rompida com decisão.',
          'Gap-and-go e red-to-green dependem de gap, catalisador e volume. Reversões têm acerto mais baixo e vão contra a tendência.',
          'No modo Treino, o scanner mostra quando cada setup aparece e quais critérios foram cumpridos. No modo Prova, fica desligado: é você quem identifica.',
        ],
      },
      {
        id: 'sem-almoco',
        title: 'Sem almoço grátis',
        paragraphs: [
          'Nenhuma estratégia funciona sempre, e quase todas são muito sensíveis a custos e derrapagem. O simulador sintético treina mecânica, risco e disciplina; não prova que um setup tem vantagem.',
        ],
      },
    ],
    quiz: [
      {
        id: 's1',
        q: 'No ORB de 5 minutos, onde fica o stop?',
        options: [
          'Na VWAP',
          'No extremo oposto do primeiro candle de 5 min',
          'A 10R',
          'No fechamento anterior',
        ],
        answer: 1,
        explain: 'O stop vai no outro extremo do primeiro candle de 5 minutos.',
      },
      {
        id: 's2',
        q: 'Qual foi a taxa de acerto típica do ORB nos estudos citados?',
        options: ['17–24%', '50–60%', '70–80%', '90%'],
        answer: 0,
        explain: 'Entre 17% e 24%: a vantagem vem de poucos ganhos grandes.',
      },
      {
        id: 's3',
        q: 'Num pullback de compra, o que se espera do volume durante o recuo?',
        options: ['Maior que no impulso', 'Menor que no impulso', 'Igual', 'Zero'],
        answer: 1,
        explain: 'Recuo com volume menor sugere realização, não reversão.',
      },
      {
        id: 's4',
        q: 'O modo Prova serve para quê?',
        options: [
          'Ganhar mais',
          'Operar sem o scanner, identificando os setups sozinho',
          'Desligar o stop',
          'Usar dinheiro real',
        ],
        answer: 1,
        explain: 'No modo Prova o scanner fica desligado; é a avaliação do que você aprendeu.',
      },
    ],
    exercise: {
      kind: 'drill',
      drillId: 'orb_10',
      text: 'Faça 10 trades de ORB dentro do plano, de preferência num pregão de tendência.',
    },
  },
  {
    id: 'psicologia',
    title: 'Psicologia e disciplina',
    summary: 'Vieses que custam dinheiro, rotinas e quando o trading parece jogo.',
    lessons: [
      {
        id: 'vieses',
        title: 'Vieses que custam dinheiro',
        paragraphs: [
          'Aversão à perda: recusar fechar uma perda à espera de que volte. Antídoto: stop antes da entrada e OCO.',
          'Efeito disposição: vender os ganhos cedo e manter as perdas. Antídoto: alvo e stop móvel definidos antes.',
          'Excesso de confiança: aumentar o tamanho depois de uma boa série. Antídoto: tamanho fixo por regra.',
          'Vingança: entrar logo depois de uma perda para recuperar. Antídoto: pausa obrigatória e limite diário. FOMO: perseguir o preço depois do movimento. Antídoto: só entrar no gatilho.',
          'Falácia do jogador ("depois de cinco perdas, a próxima ganha") e viés de recência: cada operação é independente; avalie com amostras grandes.',
        ],
      },
      {
        id: 'jogo',
        title: 'Quando o trading se parece com jogo',
        paragraphs: [
          'Num estudo australiano com 9.245 pessoas, 7,6% dos day traders cumpriam critérios de jogo problemático, contra 1,4% dos não traders.',
          'Sinais de alerta: perseguir perdas, esconder perdas, pedir dinheiro emprestado para operar, operar para regular o humor. Onde pedir ajuda: em Portugal, o ICAD (antigo SICAD); no Brasil, os CAPS e os Jogadores Anônimos.',
          'Rotinas que protegem: dormir bem e operar em horas fixas, preparar e rever a sessão, fazer pausas, não operar cansado, doente ou zangado.',
        ],
      },
    ],
    quiz: [
      {
        id: 'p1',
        q: 'Sair cedo dos ganhos e segurar as perdas é qual viés?',
        options: ['FOMO', 'Efeito disposição', 'Falácia do jogador', 'Viés de recência'],
        answer: 1,
        explain: 'É o efeito disposição, documentado em day traders de Taiwan e da Finlândia.',
      },
      {
        id: 'p2',
        q: '"Depois de cinco perdas, a próxima tem de ganhar." Qual o erro?',
        options: ['Viés de recência', 'Falácia do jogador', 'Aversão à perda', 'Nenhum'],
        answer: 1,
        explain:
          'Cada operação é independente: perdas anteriores não mudam a probabilidade da próxima.',
      },
      {
        id: 'p3',
        q: 'Qual destes é um sinal de alerta de trading problemático?',
        options: [
          'Registar todos os trades',
          'Pedir dinheiro emprestado para operar',
          'Fazer pausas',
          'Operar em horas fixas',
        ],
        answer: 1,
        explain:
          'Pedir dinheiro emprestado para operar é um critério de parada e um sinal de alerta.',
      },
      {
        id: 'p4',
        q: 'Qual o antídoto para o trade de vingança?',
        options: [
          'Dobrar o tamanho',
          'Pausa obrigatória e limite diário',
          'Tirar o stop',
          'Operar mais rápido',
        ],
        answer: 1,
        explain: 'Pausa e limite diário cortam a cadeia de vingança.',
      },
    ],
    exercise: {
      kind: 'drill',
      drillId: 'no_first_5',
      text: 'Fique fora dos primeiros 5 minutos em 3 pregões: espere o mercado mostrar a direção.',
    },
  },
  {
    id: 'custos-impostos',
    title: 'Custos e impostos (PT/BR)',
    summary: 'Os custos que não aparecem no gráfico e as regras fiscais de Portugal e do Brasil.',
    lessons: [
      {
        id: 'custos',
        title: 'Os custos que não aparecem no gráfico',
        paragraphs: [
          'Corretagem, emolumentos, spread, derrapagem, financiamento noturno de CFD, câmbio, plataformas e cursos.',
          'Exemplo do guia (ilustrativo, WIN): custo total de R$ 2,50 por operação completa. Alvo e stop de 50 pontos com 55% de acerto dão +R$ 1,00 bruto, mas −R$ 1,50 líquido por operação. Um sistema que ganha antes de custos passa a perder depois deles.',
        ],
      },
      {
        id: 'impostos',
        title: 'Impostos em Portugal e no Brasil',
        paragraphs: [
          'Brasil: day trade paga 20% sobre o ganho líquido mensal, com retenção de 1% e DARF código 6015 até o último dia útil do mês seguinte (mínimo de R$ 10). Prejuízo de day trade só compensa ganho de day trade.',
          'Portugal: mais-valias (categoria G) pagam 28% ou entram no englobamento. O englobamento é obrigatório para ganhos de curto prazo quando o rendimento atinge o último escalão (€ 86.634 para os rendimentos de 2026).',
          'As regras mudam todos os anos: use a página Impostos para simular e fale com um contabilista ou contador antes de declarar.',
        ],
      },
    ],
    quiz: [
      {
        id: 'c1',
        q: 'No Brasil, qual a alíquota do day trade?',
        options: ['15%', '20%', '28%', '17,5%'],
        answer: 1,
        explain: '20% sobre o ganho líquido mensal (a MP que propunha 17,5% caducou).',
      },
      {
        id: 'c2',
        q: 'Qual o código do DARF do day trade?',
        options: ['6015', '3317', '0190', '8045'],
        answer: 0,
        explain: 'DARF 6015, até o último dia útil do mês seguinte.',
      },
      {
        id: 'c3',
        q: 'Em Portugal, qual a taxa especial das mais-valias (categoria G)?',
        options: ['20%', '28%', '35%', '48%'],
        answer: 1,
        explain: '28%, ou englobamento (obrigatório no último escalão para ganhos de curto prazo).',
      },
      {
        id: 'c4',
        q: 'No exemplo do scalper no WIN, o que acontece depois dos custos?',
        options: ['Continua a ganhar', 'Passa a perder', 'Empata', 'Os custos não importam'],
        answer: 1,
        explain: '+R$ 1,00 bruto vira −R$ 1,50 líquido por operação.',
      },
    ],
    exercise: {
      kind: 'page',
      route: 'impostos',
      text: 'Simule os impostos do seu diário na página Impostos (Brasil e Portugal).',
    },
  },
];

export function getModule(id: string): CurriculumModule | undefined {
  return CURRICULUM.find((m) => m.id === id);
}

/** Corrige um quiz: respostas por índice da pergunta. */
export function gradeQuiz(
  mod: CurriculumModule,
  answers: readonly number[],
): { correct: number; total: number; passed: boolean; wrong: QuizQuestion[] } {
  const wrong = mod.quiz.filter((q, i) => answers[i] !== q.answer);
  const correct = mod.quiz.length - wrong.length;
  return { correct, total: mod.quiz.length, passed: correct / mod.quiz.length >= QUIZ_PASS, wrong };
}

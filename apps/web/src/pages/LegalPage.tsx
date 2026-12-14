import { useQuery } from '@tanstack/react-query';
import type { LegalEntity } from '@yestrading/shared';
import { fetchLegal } from '../lib/api';
import type { LegalRouteId } from '../lib/router';

/**
 * Termos de uso, Política de privacidade e Aviso de risco do modo SaaS. Abrem sem login.
 * O controlador dos dados vem da configuração do servidor (nada inventado no texto).
 */
export function LegalPage({ doc }: { doc: LegalRouteId }) {
  const q = useQuery({ queryKey: ['legal'], queryFn: fetchLegal, staleTime: Infinity });
  const versions = q.data?.versions;
  const version = versions
    ? versions[doc === 'termos' ? 'terms' : doc === 'privacidade' ? 'privacy' : 'risk']
    : null;
  const title =
    doc === 'termos'
      ? 'Termos de uso'
      : doc === 'privacidade'
        ? 'Política de privacidade'
        : 'Aviso de risco';
  return (
    <main className="mx-auto max-w-[760px] px-4 py-8 text-sm leading-relaxed">
      <nav aria-label="Documentos legais" className="mb-4 flex flex-wrap gap-3 text-xs text-muted">
        <a href="#/operar" className="underline hover:text-text">
          Voltar ao YeStrading
        </a>
        <a
          href="#/termos"
          aria-current={doc === 'termos' ? 'page' : undefined}
          className="underline hover:text-text"
        >
          Termos de uso
        </a>
        <a
          href="#/privacidade"
          aria-current={doc === 'privacidade' ? 'page' : undefined}
          className="underline hover:text-text"
        >
          Privacidade
        </a>
        <a
          href="#/risco"
          aria-current={doc === 'risco' ? 'page' : undefined}
          className="underline hover:text-text"
        >
          Aviso de risco
        </a>
      </nav>
      <h2 className="text-xl font-semibold">{title}</h2>
      {version && <p className="mt-1 text-xs text-muted">Versão de {version}</p>}
      {q.isPending ? (
        <p className="mt-4 text-muted">Carregando…</p>
      ) : q.isError ? (
        <p role="alert" className="mt-4 text-down">
          Não foi possível carregar: {q.error.message}
        </p>
      ) : doc === 'risco' ? (
        <Risk />
      ) : !q.data.saas || !q.data.legal ? (
        <LocalMode />
      ) : doc === 'termos' ? (
        <Terms legal={q.data.legal} />
      ) : (
        <Privacy legal={q.data.legal} />
      )}
    </main>
  );
}

function H({ children }: { children: React.ReactNode }) {
  return <h3 className="mt-6 text-base font-semibold">{children}</h3>;
}
function P({ children }: { children: React.ReactNode }) {
  return <p className="mt-2">{children}</p>;
}
function Ul({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="mt-2 list-disc space-y-1 pl-5">
      {items.map((x, i) => (
        <li key={i}>{x}</li>
      ))}
    </ul>
  );
}

function Controller({ legal }: { legal: LegalEntity }) {
  return (
    <P>
      <strong>{legal.name}</strong> ({legal.taxId}), {legal.address}. Contato para privacidade e
      para exercer seus direitos:{' '}
      <a href={`mailto:${legal.privacyEmail}`} className="text-brand underline">
        {legal.privacyEmail}
      </a>
      .
    </P>
  );
}

function LocalMode() {
  return (
    <>
      <P>
        Este servidor roda no modo local ou de rede local: não há empresa tratando os seus dados.
        Tudo fica no banco do PC que roda o servidor, sem telemetria e sem enviar nada para fora,
        exceto se você configurar um provedor de IA externo no arquivo <code>.env</code>.
      </P>
      <P>
        Para levar ou apagar os seus dados, use a página Conta (exportar e importar) ou apague a
        pasta <code>data/</code> com o servidor parado.
      </P>
    </>
  );
}

function Terms({ legal }: { legal: LegalEntity }) {
  return (
    <>
      <H>1. Quem presta o serviço</H>
      <Controller legal={legal} />
      <H>2. O que é o YeStrading</H>
      <P>
        Um simulador educacional de day trade com dinheiro fictício. O mercado é simulado ou
        reproduzido a partir de dados que você importa; nenhuma ordem chega a uma bolsa ou
        corretora, e nenhum valor real é ganho ou perdido nas operações. O coach ensina processo,
        critérios e gestão de risco. Nada no serviço é recomendação de investimento, oferta de
        valores mobiliários ou consultoria.
      </P>
      <H>3. Quem pode usar</H>
      <P>
        Pessoas com 18 anos ou mais. Ao criar a conta, você declara ter essa idade. A conta é
        pessoal: guarde a senha e não a compartilhe. Contas de mentor só leem o diário de quem as
        convidou.
      </P>
      <H>4. Uso aceitável</H>
      <Ul
        items={[
          'Não tente acessar dados de outras pessoas nem contornar limites técnicos do serviço.',
          'Não use o serviço para automatizar ataques, sobrecarregar o servidor ou revender o acesso.',
          'Importe apenas dados de mercado que você tem direito de usar.',
        ]}
      />
      <H>5. Plano pago</H>
      <P>
        O plano gratuito inclui o simulador, o diário, as métricas, o treino e o coach por regras. O
        plano Pro, quando oferecido, acrescenta o coach com IA externa dentro de uma cota mensal. A
        assinatura é cobrada pelo processador de pagamentos indicado na página Conta, renova
        automaticamente e pode ser cancelada a qualquer momento, com efeito no fim do período já
        pago. Você pode desistir da primeira contratação em até 7 dias (Brasil, art. 49 do Código de
        Defesa do Consumidor) ou 14 dias (União Europeia) com reembolso integral, pelo contato
        acima.
      </P>
      <H>6. Disponibilidade e mudanças</H>
      <P>
        O serviço é oferecido como está. Podemos corrigir, mudar ou encerrar funções; se encerrarmos
        o serviço, avisaremos com antecedência razoável para você exportar os seus dados. Quando
        estes termos mudarem, a versão muda e pedimos um novo aceite.
      </P>
      <H>7. Responsabilidade</H>
      <P>
        Resultados no simulador não indicam resultados no mercado real (veja o Aviso de risco). Não
        respondemos por decisões de investimento que você tomar fora do serviço. Nada nestes termos
        limita direitos que a lei do consumidor do seu país lhe garante.
      </P>
      <H>8. Encerramento da conta</H>
      <P>
        Você pode excluir a sua conta quando quiser na página Conta; os seus dados são apagados
        (veja a Política de privacidade). Podemos suspender contas que violem estes termos.
      </P>
    </>
  );
}

function Privacy({ legal }: { legal: LegalEntity }) {
  return (
    <>
      <P>
        Esta política segue a Lei Geral de Proteção de Dados (LGPD, Brasil) e o Regulamento Geral
        sobre a Proteção de Dados (RGPD, União Europeia).
      </P>
      <H>Controlador e contato</H>
      <Controller legal={legal} />
      <H>Que dados tratamos e por quê</H>
      <Ul
        items={[
          <>
            <strong>Conta</strong>: nome, nome de usuário, e-mail e a senha guardada só como hash
            (argon2id). O e-mail serve para confirmar o endereço, recuperar a senha e, no plano Pro,
            receber os recibos do processador de pagamentos; não enviamos marketing. Base legal:
            execução do contrato (LGPD art. 7º, V; RGPD art. 6º, 1, b).
          </>,
          <>
            <strong>Uso do simulador</strong>: contas fictícias, ordens, trades, plano de trading,
            diário, métricas, progresso do treino e datasets que você importa. Mesma base legal: é o
            próprio serviço.
          </>,
          <>
            <strong>Estado emocional nos trades</strong> (opcional): só com o seu consentimento
            (LGPD art. 7º, I; RGPD art. 6º, 1, a). Pode ser retirado na página Conta, e o que foi
            registrado é apagado.
          </>,
          <>
            <strong>Coach com IA externa</strong> (opcional, plano Pro): com o seu consentimento, os
            dados dos trades citados na conversa são enviados ao provedor de IA (Anthropic, nos EUA)
            para gerar a resposta. Sem consentimento, o coach responde por regras e nada sai do
            servidor.
          </>,
          <>
            <strong>Pagamento</strong> (plano Pro): o processador de pagamentos (Stripe) recebe os
            dados de pagamento diretamente; aqui guardamos só o identificador do cliente, o da
            assinatura e o status. Base legal: execução do contrato e obrigações legais e fiscais.
          </>,
          <>
            <strong>Cookie</strong>: um único cookie de sessão, estritamente necessário para manter
            você conectado. Não usamos cookies de publicidade, análise ou rastreamento, nem
            telemetria.
          </>,
        ]}
      />
      <H>Com quem compartilhamos</H>
      <P>
        Só com operadores necessários ao serviço: o provedor de hospedagem e banco de dados, o
        provedor de envio de e-mail, o processador de pagamentos e, se você consentir, o provedor de
        IA. Não vendemos dados. As transferências internacionais (por exemplo, para os EUA) seguem
        cláusulas contratuais padrão (LGPD art. 33; RGPD art. 46).
      </P>
      <H>Por quanto tempo</H>
      <P>
        Enquanto a sua conta existir. Ao excluir a conta, os dados são apagados do banco na hora;
        cópias de segurança do provedor são sobrescritas no ciclo normal delas. Registros fiscais de
        pagamento ficam com o processador de pagamentos pelo prazo que a lei exige.
      </P>
      <H>Seus direitos</H>
      <Ul
        items={[
          'Acessar e levar os seus dados: exportação completa em JSON na página Conta.',
          'Corrigir dados: pelas próprias páginas do serviço ou pelo contato acima.',
          'Retirar consentimentos opcionais a qualquer momento, na página Conta.',
          'Eliminar: excluir a conta na página Conta apaga todos os seus dados.',
          'Reclamar à autoridade: ANPD (Brasil) ou CNPD (Portugal).',
        ]}
      />
      <H>Segurança</H>
      <P>
        Conexão só por HTTPS, senha com hash argon2id, cookie de sessão httpOnly e restrito ao
        próprio site, proteção contra CSRF, limite de tentativas de login e política de segurança de
        conteúdo (CSP) no navegador.
      </P>
      <H>Menores de idade</H>
      <P>O serviço não é destinado a menores de 18 anos.</P>
    </>
  );
}

function Risk() {
  return (
    <>
      <P>
        <strong>O YeStrading é um simulador.</strong> O dinheiro é fictício, as ordens não chegam a
        nenhuma bolsa e nenhum resultado aqui é ganho ou perda real.
      </P>
      <H>Resultado simulado não é resultado real</H>
      <Ul
        items={[
          'O mercado sintético e o replay não reproduzem toda a liquidez, o slippage, as falhas de conexão e as filas de execução de um pregão real.',
          'No simulador não há dinheiro seu em jogo; a pressão emocional de operar com dinheiro real muda decisões.',
          'Um bom desempenho em uma amostra pequena de trades pode ser sorte: a página Métricas mostra a significância estatística.',
        ]}
      />
      <H>Day trade real tem alto risco de perda</H>
      <P>
        A maioria das pessoas que faz day trade perde dinheiro. Um estudo com dados da B3 (Chague,
        De-Losso e Giovannetti, 2019) acompanhou pessoas físicas que operaram minicontratos de
        índice entre 2013 e 2015: entre as que insistiram por mais de 300 pregões, 97% tiveram
        prejuízo. Operações alavancadas podem gerar perdas maiores que o valor depositado.
      </P>
      <H>Não é recomendação de investimento</H>
      <P>
        O coach (por regras ou com IA) ensina processo e gestão de risco a partir dos seus próprios
        trades simulados. Ele pode errar e não conhece a sua situação financeira. Antes de investir
        dinheiro real, procure um profissional certificado e registrado na CVM (Brasil) ou na CMVM
        (Portugal) e só arrisque o que pode perder.
      </P>
    </>
  );
}

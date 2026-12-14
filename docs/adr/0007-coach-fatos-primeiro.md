# ADR-0007: Coach "fatos primeiro" com verificação dos números citados

Data: 2026-12-04. Estado: aceito.

## Contexto

O coach precisa explicar trades com números confiáveis, funcionar sem LLM e nunca recomendar nada para o mercado real. Modelos pequenos locais erram contas e inventam números.

## Decisão

- **Fatos no motor** (`packages/coach`, funções puras): contexto de mercado num instante (sem olhar o futuro), rastro por replay do log de comandos (stop afastado/removido, aumentos de posição), contrafactuais sobre o caminho real do preço do mesmo pregão (seed), 16 detectores com limiares configuráveis, análise pós-trade e debrief.
- **Ferramentas** (`get_trade`, `get_session_summary`, `get_market_context`, `get_user_plan`, `get_stats`, `get_debrief`, `run_counterfactual`) implementadas no servidor, com argumentos validados por zod. O modo só regras usa as mesmas ferramentas e templates.
- **Guardrails fora do LLM**: a pergunta passa por um classificador antes do modelo (recomendação para ativo real ou dinheiro real → recusa educativa fixa; promessa de retorno → resposta fixa). A resposta do LLM passa por `checkGrounding`: todo número citado tem de aparecer nos resultados das ferramentas, na pergunta ou no histórico (aceita %, centavos→reais e arredondamento). Se falhar, a resposta é descartada e trocada pela das regras, com aviso. O mesmo acontece se o modelo recusar, cair ou pedir ferramentas demais.
- **Provedores** (`@yestrading/coach/llm`, só no servidor): Ollama (padrão, modelo detectado em `/api/tags` se `LLM_MODEL` vazio), servidor compatível com OpenAI e Anthropic pelo SDK oficial (`claude-haiku-5-5` por padrão, esforço baixo, blocos do assistente devolvidos sem mudança). Sem provedor disponível, o coach cai para as regras.
- Respostas em streaming (NDJSON em `POST /api/coach/chat`); o texto final verificado substitui o que chegou em streaming.

## Consequências

- Um LLM que cita um número calculado de cabeça é reprovado mesmo se estiver certo: o prompt manda buscar tudo nas ferramentas.
- Contrafactuais assumem os mesmos custos do trade real e execução do stop no primeiro preço além dele (premissas mostradas na resposta).
- "Oportunidades perdidas" (setups que apareceram e não foram operados) dependem do scanner de setups da Fase 4. Entregue depois do SaaS: só sinais que o plano do aluno permitiria, sem posição aberta e até onde o pregão andou, sempre com o saldo inteiro (alvos e stops) para não premiar o retrovisor.

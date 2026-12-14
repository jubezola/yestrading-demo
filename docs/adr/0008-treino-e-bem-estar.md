# ADR-0008: Treino, scanner, prontidão e bem-estar

Data: 2026-12-04. Estado: aceito.

## Decisões

- **Cenários no motor**, não na interface: fazem parte do `SessionConfig` e do replay. RNG separado por cenário para não alterar o pregão "auto" (o snapshot golden do gerador continua igual).
- **Scanner de setups** (`packages/coach/src/scanner.ts`): avalia só barras de 1 min já fechadas (testado: mudar o futuro não muda os sinais), com cooldown de 15 barras por setup e direção. Ligado só no modo **Treino**; no modo **Prova** o servidor não emite sinais. Reversão só entre 2,5 e 6 ATR da VWAP, com pico de volume e alvo limitado a 4R (na verificação, a regra sem limite sinalizava venda contra tendência forte com alvo de 25R).
- **Apoio que diminui**: o nível (alto, médio, baixo) sai da aderência e da expectativa dos últimos 50 trades; com apoio baixo, o sinal do scanner perde a explicação dos critérios.
- **Bem-estar no servidor**, como trava da corretora: vingança em cadeia (2 entradas seguidas até 5 min depois de perdas) e aumento de tamanho depois de 2 perdas seguidas impõem pausa de 15 min de relógio real; 2 h de tela sem pausa impõem 10 min; madrugada (0–5 h em Lisboa) só avisa. A mensagem traz ICAD (PT), CAPS e Jogadores Anônimos (BR).
- **Semáforo** com os critérios do guia (≥200 trades, expectativa > 0 com IC95% > 0 ou t ≥ 2, aderência ≥ 90%, drawdown ≤ 15R) e critérios de parada que forçam vermelho. Nunca promete: mesmo verde, orienta conta micro e risco ≤ 0,5%.
- **Score de processo** 0–100 (50 aderência, 30 risco, 20 disciplina) ignora o lucro; é o critério do desafio sincronizado (código `desafio-AAAA-MM-DD`, WINSIM), com troca de resumos por arquivo JSON validado.
- **Conquistas só por disciplina**; nenhuma por lucro.
- **Flashcards** SM-2, gerados dos erros detectados no diário (um por tipo, com o exemplo mais recente) e das perguntas erradas nos quizzes.
- **Currículo** em código (`packages/coach/src/curriculum.ts`), resumido do guia do repositório; respostas dos quizzes nunca vão para o cliente antes da correção.
- Drills e desafios contam trades pelo **início real da sessão**, não pelo horário do trade (que é o relógio simulado).

## Consequências

- Protocolo WS na versão 3 (modo, cenário, sinais, eventos `setup` e `wellbeing`).
- Migração `0003_treino`: `training_state`, `flashcards`, `sync_results` e `sessions.mode`.
- O aceite E2E da Fase 4 roda pela API (`apps/server/src/student-flow.test.ts`), sem navegador; Playwright fica para quando houver memória para subir servidor + navegador junto da suíte.

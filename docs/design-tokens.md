# Design tokens

Fonte da verdade: `apps/web/src/styles.css` (variáveis CSS mapeadas para o tema do Tailwind 4).

## Direção

Terminal profissional, denso, escuro por padrão. Base em tinta-petróleo (não preto puro), uma única família condensada com algarismos tabulares em tudo. O destaque visual é a faixa de relógios dos pregões, com a hora da bolsa e a hora de Lisboa. O resto fica sóbrio.

## Cor

| Token                     | Escuro                | Claro                 | Uso                                      |
| ------------------------- | --------------------- | --------------------- | ---------------------------------------- |
| `bg`                      | `#0F1A1F`             | `#EEF2F3`             | fundo da página                          |
| `panel`                   | `#15232A`             | `#FFFFFF`             | painéis                                  |
| `raised`                  | `#1B2C34`             | `#F5F8F9`             | hover, botão ativo                       |
| `line`                    | `#24363E`             | `#CFDADD`             | bordas e divisórias                      |
| `text`                    | `#DCE6E8`             | `#14232A`             | texto principal                          |
| `muted`                   | `#8DA3A9`             | `#4F656C`             | texto secundário                         |
| `brand`                   | `#B9A8FF`             | `#5B45D6`             | foco e marca (não colide com alta/baixa) |
| `warn`                    | `#E8C35C`             | `#8A6400`             | atenção                                  |
| `up` / `down`             | `#3DBE8B` / `#EE736B` | `#0F7A52` / `#C0352C` | alta / baixa                             |
| `up` / `down` (daltônico) | `#4C9BE8` / `#F0A030` | `#1F66B3` / `#A85F00` | opção azul/laranja                       |

Tema e paleta são atributos em `<html>` (`data-theme`, `data-palette`) e ficam salvos no navegador.

## Tipo

IBM Plex Sans Condensed 400/500/600 (OFL, auto-hospedada). Escala 1,2 a partir de 14 px: 11,2 · 12,5 · 14 · 16,8 · 20,2 · 24,2, e 41,6 px para o relógio. `font-variant-numeric: tabular-nums` global.

## Princípios

- Números sempre tabulares e alinhados à direita em tabelas.
- Cor de alta/baixa só para direção de preço/resultado, nunca decorativa.
- Foco visível em lilás; movimento reduzido respeitado.
- Texto colorido (alta, baixa, aviso, secundário) com contraste mínimo de 4,5:1 (WCAG AA) sobre `bg`, `panel` e `raised`, nos dois temas e na paleta para daltônicos. A auditoria do E2E (`pnpm e2e`) confere.

# Importação do Notion para o Postgres (etapa 2b)

Gerado por `npm run import:notion` em 2026-12-28 17:54 UTC. Modo: **gravação** no banco `dev`; posse: `flor`. Pessoas aparecem só pelo fim do ID da página no Notion.

## Contagens

| Dado | Lidas | Importadas | Ignoradas | Motivo |
| --- | --- | --- | --- | --- |
| Floristas ativas | 74 | 74 | 0 | — |
| Floristas arquivadas | 39 | 30 | 9 | ver Arquivadas ignoradas |
| Flores | 646 | 646 | 0 | — |
| Posses de ativas | 10090 | 9933 | 157 | só no lado da florista |
| Posses de arquivadas | 2496 | 1978 | 518 | de arquivadas ignoradas |
| Competição de ativas | 988 | 970 | 18 | sem posse |
| Competição de arquivadas | 430 | 0 | 430 | não se importa |

- Ativas: 48 Matriz, 26 Baby. Arquivadas importadas: 11 Matriz, 19 Baby.
- Admins: 13 (Líder 2, Co-líder 5, Ancião 6).
- Sem e-mail: 1 ativas, 1 arquivadas.
- Sem ID de jogador: 2 ativas, 1 arquivadas.
- Com senha: 1 ativas (hash copiado sem alteração).
- Flores sem pontuação base: 1; sem primeira aparição: 252.
- Flores por raridade: UR 62, SSR 158, SR 244, R 182, N 0.

## Erros

Nenhum.

## Avisos

- florista …981d: mesmo e-mail em guildas diferentes (permitido)
- florista …8280: mesmo e-mail em guildas diferentes (permitido)

## Divergências de posse

157 posses só no lado da florista e 0 só no lado da flor. Vale o lado da flor: as que só existem no lado da florista **não** foram importadas.

| Florista | Guilda | Lado da florista | Lado da flor | Só na florista | Só na flor |
| --- | --- | --- | --- | --- | --- |
| …2638 | matriz | 136 | 20 | 116 | 0 |
| …981d | matriz | 85 | 60 | 25 | 0 |
| …be28 | baby | 27 | 13 | 14 | 0 |
| …6d74 | matriz | 143 | 142 | 1 | 0 |
| …89c3 | matriz | 240 | 239 | 1 | 0 |

## Competição descartada (sem posse)

| Florista | Quantidade | Flores |
| --- | --- | --- |
| …2638 | 1 | …d1dc |
| …1cb7 | 12 | …0db1, …2f91, …ce40, …827c, …b68a, …d43d, …87fa, …d64d, …21f6, …dfd9, …debe, …ad0c |
| …4546 | 4 | …14b4, …235d, …60bf, …cb84 |
| …70e9 | 1 | …d1dc |

## Arquivadas ignoradas

| Florista | Motivo |
| --- | --- |
| …80b2 | sem guilda e sem cargo |
| …eb66 | sem guilda e sem cargo |
| …96d7 | sem guilda e sem cargo |
| …4325 | sem guilda e sem cargo |
| …dd1d | sem guilda e sem cargo |
| …3b00 | sem guilda e sem cargo |
| …26ac | sem guilda e sem cargo |
| …5bf3 | sem guilda e sem cargo |
| …2f51 | mesmo ID de jogador da ativa …0462, na mesma guilda |

## Arquivadas que coincidem com uma ativa

Regra: a arquivada fica de fora se o ID de jogador **ou** o e-mail for igual ao de uma ativa da mesma guilda. Em guildas diferentes, é importada.

| Arquivada | Ativa | Em comum | Guilda | Decisão | Motivo |
| --- | --- | --- | --- | --- | --- |
| …2f51 | …0462 | ID de jogador | a mesma | não importada | é a mesma conta; vale a página ativa |
| …8280 | …981d | e-mail | diferente | importada | são contas diferentes; o banco permite uma por guilda |

**Para a etapa 3:** a busca de login por e-mail deve filtrar `ativo = true`. Sem isso, um e-mail que também está numa conta arquivada pode encontrar a conta errada.

## Flores com espaço duplo no nome

Mantido como está, porque os pontos extras no Redis usam o nome exato. O Markdown pode juntar os espaços ao exibir.

- `Cassiopeia - Asas do Palácio Estelar (Cassiopeia -  Wings of Stellar Palace)` (…3066)
- `Cravo-francês amarelo-vermelhão  (Vermilion-Yellow French Marigold)` (…f9bf)

## Gravação nesta execução

| Tabela | Inseridas | Atualizadas |
| --- | --- | --- |
| floristas | 0 | 0 |
| flores | 0 | 0 |
| florista_flores | 0 | 0 |

## Validação por SQL (antes de confirmar a transação)

| Verificação | Esperado | No banco |
| --- | --- | --- |
| Floristas ativas | 74 | 74 |
| Floristas arquivadas | 30 | 30 |
| Flores | 646 | 646 |
| Posses de ativas | 9933 | 9933 |
| Posses de arquivadas | 1978 | 1978 |
| Pares na competição | 970 | 970 |
| Admins | 13 | 13 |
| Competição de arquivadas | 0 | 0 |
| Flores sem raridade | 0 | 0 |
| Floristas sem guilda | 0 | 0 |
| Arquivadas com admin ou senha | 0 | 0 |
| E-mails repetidos na mesma guilda | 0 | 0 |

Competição sem posse é impossível pelo schema: `na_competicao` é uma coluna da própria linha de posse.

## Importações registradas em `auditoria`

Uma execução que não muda nada não gera registro.

| Quando (UTC) | Inseridas (floristas / flores / posses) | Atualizadas |
| --- | --- | --- |
| 2026-12-28 17:49:00 | 104 / 646 / 11911 | 0 / 0 / 0 |

## Privacidade

Conferido pelo script antes de gravar: nenhum e-mail, senha, nome de florista ou ID completo neste arquivo.

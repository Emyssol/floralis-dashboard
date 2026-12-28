# Inspeção do Notion e proposta de schema (etapa 2a)

**Contagens da duplicata: 74 floristas ativas (48 Matriz, 26 Baby), 39 arquivadas, 646 flores.** Compare com o Notion oficial.

Leitura de 27–28/12/2026, com `npm run notion:inspect` (token somente leitura) sobre a **duplicata** do Notion. Os números são de um retrato antigo e os IDs das páginas diferem dos oficiais. O relatório só tem estrutura e contagens. As partes sobre o app vêm da leitura do código; o app não foi executado e o Redis não foi acessado.

## Resumo: o que muda alguma decisão

1. **Com os nomes de cargo da duplicata, ninguém é admin no app.** A sessão guarda o cargo com emoji (`👑 Líder`) e `CARGOS_ADMIN` compara com `Líder`. Confira no oficial (seção 3.2).
2. **157 posses não aparecem no app.** Elas existem no lado da florista e faltam no lado da flor, que é o que o app lê. São 5 floristas; numa delas, 136 contra 20 (seção 5).
3. **Nenhum e-mail está nas duas guildas entre as ativas.** Uma arquivada da Baby tem o e-mail de uma ativa da Matriz (seções 3.1 e 7).
4. **18 flores estão na competição sem posse**, em 4 floristas. O schema atual não comporta isso (seção 5).
5. **8 das 39 arquivadas não têm guilda nem cargo**, que são obrigatórios no schema (seção 7).
6. **A base Solicitações está vazia** e nenhuma tela do app lista ou resolve solicitações (seção 6).
7. **O reset semanal não limpa o status no Notion.** Quem concluiu continua como "Concluiu" na semana seguinte até registrar progresso ou alguém corrigir à mão (seção 3.4).
8. **Os avatares também estão no Notion** (59 floristas) e precisam do mesmo destino das flores (seção 14.4).

## 1. Bases

| Base | Páginas | Uso no app | Conteúdo |
|---|---|---|---|
| Floristas | 74 | `NOTION_MEMBERS_DB` | membros ativos, login, competição |
| Flores | 646 | `NOTION_FLOWERS_DB` | catálogo e posse |
| Solicitações | 0 | `NOTION_SOLICITACOES_DB` | fila de reserva do app |
| Arquivo de Floristas | 39 | nenhum | ex-membros |
| Flores 💚 | 1 | nenhum | cópia da estrutura de Flores com uma página só com título (5 caracteres). Pode ser ignorada |

São as únicas cinco bases que a integração enxerga. "BloomSync Manager" não apareceu. Todas as propriedades, tipos, opções e contagens estão no [Apêndice](#apêndice-propriedades-por-base).

## 2. Membros

| Item | Resultado |
|---|---|
| Guilda | select `🎖️ Guilda`: `🦋 Floralis` 48, `🧸 Floralis Baby` 26, vazios 0 |
| Cargo | `👑 Líder` 2, `⚔️ Co-líder` 5, `🏺 Ancião` 6, `🛡️ Elite` 13, `🌿 Membro` 48 |
| E-mail | tipo e-mail: 73 preenchidos, 1 vazio, 8 com maiúsculas, 0 inválidos, 0 com espaço nas pontas |
| Duplicatas de e-mail | 0 na mesma guilda, 0 entre guildas |
| ID de jogador | número inteiro, 72 de 74, de 24.010.714 a 400.002.707 (8 ou 9 dígitos), sem repetição. Cabe em `number` |
| Servidor | sempre igual ao ID dividido por 1 milhão (72 de 72). Pode ser derivado |
| Senha (hash) | 1 preenchida, formato bcrypt |
| Nick | sem vazios nem repetidos; 2 com espaço nas pontas |
| Status | `🟢 Em Missão` 53, `✅ Concluiu` 20, vazio 1 |

Guilda × cargo:

| | Líder | Co-líder | Ancião | Elite | Membro |
|---|---|---|---|---|---|
| Matriz | 1 | 3 | 4 | 8 | 32 |
| Baby | 1 | 2 | 2 | 5 | 16 |

## 3. Login, admin e estado semanal (código)

### 3.1 Mesmo e-mail nas duas guildas
Nenhum caso na duplicata. Se acontecer, `getFloristaByEmail` (`app/lib/auth.ts`) usa a **primeira página que o Notion devolver**, sem ordenação definida. A pessoa entra sempre em uma conta só, sem poder escolher.

- O e-mail é buscado em minúsculas. Testei as 8 floristas com maiúsculas e a busca encontrou todas, então elas conseguem entrar.
- `floristaId`, cargo e guilda são gravados no cookie só no login. Mudar o cargo ou a guilda no Notion não tem efeito até a pessoa entrar de novo.
- Pelo mesmo motivo, quem sai da base de Floristas não consegue fazer novo login, mas uma sessão já aberta continua valendo até expirar.

### 3.2 Como o admin é decidido
`CARGOS_ADMIN = ["Líder", "Co-líder", "Ancião"]`, comparado com `session.user.cargo`.

**Problema:** `auth.ts` guarda o nome do select como está no Notion, com emoji. `"👑 Líder"` nunca é igual a `"Líder"`, então o teste dá falso para todos os cargos. O erro é para o lado seguro: ninguém ganha acesso indevido, mas os botões de admin somem e as rotas de admin respondem 403. Se no oficial as opções tiverem emoji, é o que acontece em produção.

**Outro problema de emoji:** `stripEmoji` (`getDashboardData.ts`) não remove o caractere invisível de `⚔️` e `🛡️`. "Co-líder" e "Elite" ficam com um caractere a mais e não encontram seu estilo em `cargoStyle`, caindo no de "Membro".

**Mapeamento:** guardar o cargo limpo e fazer `is_admin = true` para Líder, Co-líder e Ancião. Na duplicata são **13 pessoas** (8 Matriz, 5 Baby). Depois da importação, `is_admin` é a única fonte da permissão, e o cargo vira só um rótulo.

### 3.3 Chaves do Redis

| Chave | Formato | Conteúdo | Duração |
|---|---|---|---|
| `missoes:concluidas` | hash: `{floristaId}` → inteiro | progresso da semana, de 0 a 24 (Matriz) ou 18 (Baby) | apagada a cada semana |
| `pontos-extra` | hash: `{floristaId}::{nome da flor}` → 1 a 4 | bônus permanente por flor | permanente |

Posse e competição ficam só no Notion. Em `pontos-extra` a flor é identificada pelo **nome**: renomear uma flor no Notion faz o bônus sumir da tela. Nenhum nome contém `::`, então a chave pode ser separada sem ambiguidade.

### 3.4 Reset semanal
- O cron roda às segundas, 11:00 UTC (08:00 em Brasília), e apaga `missoes:concluidas`. O botão "Reativar todas agora" faz o mesmo. **Nenhum histórico é guardado.**
- Nenhum dos dois altera `⚔️ Status na competição` no Notion. As telas de disputa só contam quem está "Em Missão", então quem concluiu na semana anterior fica de fora até registrar progresso. No Postgres isso desaparece, porque "concluiu" passa a ser calculado.

### 3.5 Teto de missões (24/18)

| Onde | Uso |
|---|---|
| `app/lib/missoesMax.ts` | definição |
| `api/dashboard`, `api/floristas/concluir-missoes` | quem concluiu; limite do progresso |
| `Dashboard.tsx`, `MemberModal.tsx`, `FocoDaSemanaCard.tsx` | limite na tela |
| `MissoesView.tsx`, `useGuildView.ts` | só `isBabyGuildString` |
| `scripts/seed.ts` | padrão inicial das guildas |
| **`ClientDashboard.tsx` (linhas 158 e 161) e `Dashboard.tsx` (linha 313)** | **24 fixo, fora de `missoesMax.ts`** |

O 24 fixo é um bug para a Baby: ao completar 18, a tela não mostra "Concluiu" até recarregar os dados. Com totais configuráveis por semana, passa a afetar as duas guildas.

### 3.6 Rotas que escrevem

| Rota | Quem pode | O que grava hoje |
|---|---|---|
| `POST /api/floristas/concluir-missoes` | própria ou admin | Redis `missoes:concluidas`; Notion `⚔️ Status na competição` (se o Notion falhar, segue sem avisar) |
| `POST /api/flores/marcar-posse` | própria ou admin | Notion `👑 Quem tem` na **flor**; ao remover, tira da competição e apaga o bônus no Redis |
| `POST /api/flores/marcar-competicao` | própria ou admin | Notion `🎖️ Flores para Competição` na **florista**; substitui a lista e ignora flores sem posse |
| `POST /api/floristas/pontos-extra` | própria ou admin | Redis `pontos-extra`; **não confere a posse** |
| `POST /api/floristas/senha` | própria ou admin | Notion `🔑 Senha (hash)`, bcrypt |
| `POST /api/solicitacoes` | própria ou admin | cria página em Solicitações |
| `PATCH /api/solicitacoes` | admin | muda `✅ Status`; nenhuma tela chama |
| `POST /api/admin/reativar-missoes` | admin | apaga `missoes:concluidas` |
| `GET /api/cron/reset-missoes` | cron (segredo) | apaga `missoes:concluidas` |

## 4. Flores

| Item | Resultado |
|---|---|
| Raridade | select **com emoji**: `❤️ UR` 62, `💛 SSR` 158, `💜 SR` 244, `💙 R` 182, `💚 N` 0. Nenhuma vazia |
| Origem | select único, sempre preenchido, com 85 opções (84 em uso), várias no formato `Categoria → Detalhe`: Evento 176, Canteiro 107, Mercado de Flores 90, Pacote de Flores 45, Astral 42 |
| Pontuação base | 645 de 646. SR vale 23 (200 flores) ou 21 (44); UR vale 28 (49) ou 30 (12); SSR vale 25; R vale 14 |
| Diamantes para dobrar | sempre 3 × a pontuação, nas 644 preenchidas. Pode ser derivado |
| Imagem | 646 de 646, um arquivo por flor |
| Nomes | 0 repetidos (nem ignorando caixa e acento), 0 com espaço nas pontas, 2 com espaço duplo no meio |
| Primeira aparição | 394 de 646 |

A pontuação **não** se deduz da raridade, porque SR e UR têm dois valores cada.

## 5. Posse e competição

São relations do Notion, com espelho nos dois lados:

| | Lado da flor | Lado da florista | Quem o app lê e escreve |
|---|---|---|---|
| Posse | `👑 Quem tem`: 9.933 | `🌸 Flores que tem`: 10.090 | flor |
| Competição | `💎 Preferida por`: 988 | `🎖️ Flores para Competição`: 988 | florista |

Todas as ligações apontam para páginas da própria duplicata; nenhuma está quebrada.

**A posse diverge.** Há 157 pares só no lado da florista e nenhum só no lado da flor. O contador e o filtro do próprio Notion concordam com o lado da flor.

| Florista (fim do ID) | Guilda | Lado da florista | Lado da flor (o que o app mostra) |
|---|---|---|---|
| …2638 | Matriz | 136 | 20 |
| …981d | Matriz | 85 | 60 |
| …be28 | Baby | 27 | 13 |
| …6d74 | Matriz | 143 | 142 |
| …89c3 | Matriz | 240 | 239 |

Não dá para saber, só pela duplicata, se isso também existe no oficial ou se nasceu na duplicação. O importador deve ler os **dois** lados, comparar e listar as diferenças antes de gravar.

**Competição sem posse:** 18 pares, em 4 floristas, pelo lado da flor (17 pelo lado da florista).

Por florista: posse de 0 a 555 flores (mediana 103); competição de 0 a 42 (mediana 10). Há 2 sem nenhuma flor na competição e 29 flores sem nenhuma dona.

## 6. Solicitações

- 0 páginas na duplicata. Não há contagem por status nem dados para importar.
- Propriedades: título, `📋 Tipo`, `✅ Status` (Pendente, Em andamento, Concluído), `👤 Florista`, `🌸 Flor`, `🔗 Origem`, `👑 Admin` (pessoa), `📅 Recebido em`. As duas relations são de mão única.
- **Tipo tem opções duplicadas**, com e sem emoji. O app grava as sem emoji: "Possui Flor" e "Competição".
- O app só cria uma solicitação quando a gravação direta da posse ou da competição **falha**. Com tudo no Postgres, essa função deixa de fazer sentido.
- Não existe status "recusada" nem solicitação de flor nova.

## 7. Arquivo de Floristas

39 páginas. O app não lê esta base.

| Diferença em relação a Floristas | |
|---|---|
| Relations | mão única: as arquivadas não aparecem em `👑 Quem tem` |
| Senha | propriedade não existe |
| Cargo | opções diferentes: `💎 Co-líder` e `🧸 Floralis Baby` como cargo (as duas sem uso) |
| Dados | 2.496 posses e 430 flores de competição preservadas |

Situação: 20 Baby, 11 Matriz e **8 sem guilda, cargo nem status**. Dessas 8, uma tem e-mail e uma tem ID de jogador, mas todas têm flores.

**Duas arquivadas coincidem com uma ativa, cada uma em um só dado** (correção: a primeira versão dizia que era uma só, com e-mail e ID iguais):
- **Caso A:** a arquivada …2f51 tem o mesmo ID de jogador da ativa …0462. As duas são da Baby; e-mail e nick são diferentes. Não é importada.
- **Caso B:** a arquivada …8280 (Baby) tem o mesmo e-mail da ativa …981d (Matriz). ID de jogador e nick são diferentes. É importada.

**Mapeamento proposto:** mesma tabela, com `ativo = false`, `is_admin = false` e sem senha. As posses são importadas e as flores da competição não.
- Não é importada a que tem o ID de jogador **ou** o e-mail de uma ativa da mesma guilda; vale a página ativa. Em guildas diferentes, é importada.
- **Etapa 3:** a busca de login por e-mail deve filtrar `ativo = true`, porque um e-mail pode estar também numa conta arquivada (caso B).
- As 8 sem guilda precisam da sua decisão (seção 13).

## 8. Inconsistências

| Item | Quantidade |
|---|---|
| Posses só no lado da florista | 157 |
| Competição sem posse | 18 |
| Arquivadas sem guilda e cargo | 8 |
| Floristas sem e-mail (não conseguem entrar) | 1 |
| Floristas sem ID de jogador | 2 |
| Floristas sem status | 1 |
| E-mails com maiúsculas | 8 ativas, 4 arquivadas |
| Nicks com espaço nas pontas | 2 ativas, 1 arquivada |
| Flores sem pontuação / sem diamantes | 1 / 2 |
| Flores com espaço duplo no nome | 2 |
| Relations quebradas | 0 |

## 9. As três flores conhecidas

As três existem em Flores, uma vez cada, com o nome idêntico, foto e pontuação:

| Flor | Raridade | Origem | Donas |
|---|---|---|---|
| White Flamingo Flower | R | 🏅 Recompensas do Mercado | 43 |
| Yellow Dancing Lady Orchid | R | ❓ Desconhecido | 43 |
| Yellow Himalayan Poppy | R | ❓ Desconhecido | 41 |

O Notion não explica por que ficaram "não resolvidas". O que sobra em aberto é a origem desconhecida de duas delas.

## 10. Limites da API

- 333 requisições em 4 min 30 s, cerca de 1,2 por segundo. Nenhum erro 429 e nenhuma repetição. O gargalo foi a resposta do Notion (0,8 s por chamada, uma por vez).
- Consultas vêm em páginas de até 100. Relations grandes chegam cortadas e exigem chamadas extras: 118 em Flores, 76 em Floristas, 31 no Arquivo.
- Links de arquivos expiram em cerca de 1 hora.
- Páginas na lixeira não aparecem na consulta. As datas de criação e edição da duplicata são todas de 27/12/2026, então não servem de histórico.

## 11. Campos do Notion sem equivalente no schema

| Campo | Proposta |
|---|---|
| `⭐ Pontuação Base` | `flores.pontos_base`. **Necessário:** o app mostra os pontos em várias telas |
| `💎 Diamantes para Dobrar` | não guardar; calcular 3 × pontos |
| `📅 Primeira Aparição` | `flores.primeira_aparicao`; o app não usa |
| `🔄️` (25 flores marcadas) | não sei o significado (seção 13) |
| `🖼️ Avatar`, `📝 Bio`, `🎂 Aniversário` | colunas em `floristas`. **Necessário:** aparecem no perfil |
| `🌷 Floralis since:` | `floristas.membro_desde`; o app não usa |
| `Servidor` | não guardar; derivar do ID de jogador |
| `🆗` (72 de 74 marcadas) | não sei o significado (seção 13) |
| `⚔️ Status na competição` | não guardar; derivar do progresso |
| `🎂 Mês do aniversário`, `👥 Quantidade`, `🟢 Status das preferências` | não guardar; são calculados |
| Solicitações | tabelas novas (seção 15.2) |

## 12. Campos do schema sem origem no Notion

| Campo | De onde vem |
|---|---|
| `florista_flores.pontos_extra` | Redis `pontos-extra` |
| `missoes_semana.progresso` | Redis `missoes:concluidas`, só da semana atual |
| `floristas.is_admin` | derivado do cargo |
| `floristas.ativo` | a base em que a página está |
| `guildas.slug`, `guildas.missoes_semanais` | seed |
| `semanas`, `semana_guildas`, `config`, `auditoria` | novos; começam vazios |
| `flores_atualizadas_em`, `concluida_em` | novos (seção 15) |

## 13. Riscos e perguntas

### Preciso da sua resposta
1. **Admin no oficial:** os cargos lá têm emoji? O botão "Reativar todas agora" aparece para você?
2. **157 posses divergentes:** se existirem no oficial, qual lado vale? Sugiro confirmar com as 5 floristas; as três maiores diferenças concentram 155 delas.
3. **18 flores na competição sem posse:** importar criando a posse ou descartar da competição? Sugiro descartar, porque o app já exige a posse.
4. **8 arquivadas sem guilda:** deixar de fora, ou importar com uma guilda e cargo "Membro"? Sugiro deixar de fora, se o histórico delas não importar.
5. **Troca de guilda com a semana aberta:** sugiro que a linha da semana aberta passe para a nova guilda, com o progresso mantido e a conclusão recalculada. As semanas encerradas não mudam.
6. **O que significam `🆗`** (floristas) **e `🔄️`** (flores)?
7. **Avatar, bio e aniversário:** cada florista edita o seu, ou só a admin?
8. **Quem conclui missão por outra pessoa:** quando a admin ajusta o progresso, o alerta de atraso daquela florista zera? Sugiro que sim.
9. **As três flores da seção 9:** onde ficaram "não resolvidas"?

### Riscos
- **IDs:** os da duplicata não servem para o oficial. A importação real precisa de um token somente leitura do Notion oficial.
- **Sessões:** o cookie guarda o ID da página do Notion. Na virada, todas precisarão entrar de novo, ou o app terá de traduzir pelo `notion_id`.
- **Bônus sem posse:** a rota de pontos extras não confere a posse. Pode haver bônus no Redis que não cabem em `florista_flores`; contar na etapa que ler o Redis.
- **Escritas durante a importação:** é preciso uma janela sem gravações, ou uma reimportação final.
- **Login:** só uma florista tem senha na duplicata; as demais só conseguem entrar com Google. O e-mail de cada uma precisa chegar certo ao Postgres.

## 14. O que hoje se faz no Notion

### 14.1 Ações e telas que as substituem
O app só lê estes dados, exceto onde indicado. As ações foram deduzidas da estrutura do Notion e do que o app não permite fazer.

| Ação no Notion | Propriedade | Onde o app depende | Tela de admin |
|---|---|---|---|
| Adicionar membro | nova página em Floristas | login e dashboard | Membros |
| Mudar guilda | `🎖️ Guilda` | teto de missões, filtros, sessão | Membros |
| Mudar cargo | `🏷️ Cargo` | permissão de admin | Membros |
| Corrigir e-mail, nick ou ID | `Email`, `🎮 Nick do jogo`, `ID de Jogador (a)` | login, perfil | Membros |
| Editar avatar, bio, aniversário | `🖼️ Avatar`, `📝 Bio`, `🎂 Aniversário` | perfil, vitrine | Membros ou "Meu perfil" |
| Remover membro | mover para o Arquivo | some do dashboard | Membros (desativar) |
| Voltar o status para "Em Missão" | `⚔️ Status na competição` | telas de disputa | desnecessária: passa a ser calculado |
| Incluir flor | nova página em Flores | catálogo | Flores |
| Corrigir raridade, origem, pontos, foto | propriedades da flor | catálogo, filtros | Flores |
| Resolver solicitação | `✅ Status` | nenhuma tela | Solicitações |

Definir senha, ajustar posse, competição, bônus e progresso de outra florista já tem rota no app, liberada para admin. Se o problema da seção 3.2 existir no oficial, essas rotas recusam todas as admins hoje.

### 14.2 Flor nova
Hoje a flor é criada à mão no Notion. O app relê o catálogo inteiro (cache de 5 minutos ou botão atualizar) e ela aparece para todas marcarem. Não há como a florista pedir uma flor que falta.

Proposta: a florista envia uma solicitação `flor_nova` com o nome, a admin a abre já preenchida no formulário de flor, completa os dados e salva. Isso cria a flor, conclui a solicitação e, se ela pedir, marca a posse.

### 14.3 Membro removido
Mover para o Arquivo tira a pessoa do dashboard, mas a sessão aberta continua valendo e o bônus dela fica no Redis. Nenhuma rota do app apaga ou arquiva páginas.

No Postgres: `ativo = false`, com posses e histórico preservados. **O login e cada rota de escrita precisam conferir `ativo` e `is_admin` no banco**, sem confiar só no cookie.

### 14.4 Imagens

| | Flores | Avatares (ativas) |
|---|---|---|
| Hospedagem | 646 no Notion, 0 externas | 59 no Notion, 0 externas |
| Formatos | png 472, jpg 174 | png 52, jpg 4, jpeg 3 |
| Sem imagem | 0 | 15 |

- **Tamanho dos arquivos:** não medido. A API não informa, e o servidor recusou a consulta sem download (403).
- **Como o app mostra:** `<img>` simples com o link do Notion, quase sempre em miniaturas e cartões pequenos (36 a 112 px de altura). Não há otimização; o navegador baixa o arquivo original de cada flor. `next/image` só é usado em imagens locais, então os `remotePatterns` do Notion não têm uso hoje.

**Importação para o Vercel Blob**, uma imagem por vez:
1. Pular se `imagem_url` já apontar para o Blob, para poder retomar.
2. Pedir a página da flor de novo, para ter um link recém-gerado.
3. Baixar para a memória, conferir se é png, jpg ou webp pelo conteúdo e registrar o tamanho.
4. Enviar para `flores/{id}` com nome único e gravar `imagem_url` só depois do envio.
5. No fim, listar as falhas e quantas flores ainda têm link do Notion.

**Upload pela admin:**
- Rota só para admin, conferida no servidor, com `is_admin` lido do banco.
- Aceitar png, jpg e webp, verificados pelo conteúdo e não pela extensão. Recusar SVG.
- Limite de 4 MB: funções da Vercel recebem até 4,5 MB por requisição.
- Trocar a imagem grava a URL nova e só então apaga a antiga.

Será preciso instalar `@vercel/blob` e criar o token no projeto. Depois, vale usar `next/image` com o host do Blob para servir miniaturas leves; confira antes a cota do plano.

### 14.5 Telas de admin

| Prioridade | Tela | Por quê |
|---|---|---|
| MVP 1 | Acompanhamento da semana | progresso por florista, alertas, ajuste pela admin |
| MVP 2 | Semanas | abrir e encerrar, modo e total por guilda; a tela 1 depende disso |
| MVP 3 | Membros | adicionar, editar, trocar guilda e cargo, desativar, senha |
| MVP 4 | Flores | incluir, editar, imagem |
| Depois | Solicitações | hoje sem uso; entra com o pedido de flor nova |
| Depois | Configurações e auditoria | os prazos podem começar com o valor padrão |
| Etapa 5 | Sorteio | |

As quatro do MVP são o mínimo para deixar de abrir o Notion.

## 15. Proposta para a migração 0001 (não aplicada)

### 15.1 Divergências por tabela

| Tabela | Mudança | Origem |
|---|---|---|
| `guildas` | `nome` obrigatório; `missoes_semanais` vira só o padrão | decisão b |
| `semanas` | status `planejada`, no máximo uma; `fim` depois de `inicio` | decisão a |
| `semana_guildas` | tabela nova: modo e total por guilda | decisão a |
| `missoes_semana` | entra `guilda_id`, `concluida_em` e `progresso_atualizado_em`; sai `teto` | decisões c, e |
| `floristas` | entra `flores_atualizadas_em`, `desativada_em`, avatar, bio, aniversário, `membro_desde` | decisão f, seções 7 e 11 |
| `flores` | entra `pontos_base`, `primeira_aparicao`, `ativa`; raridade limpa com check | seções 4 e 11 |
| `solicitacoes`, `solicitacao_flores` | tabelas novas | seção 6 |

**Notas**
1. **Raridade limpa** (`UR`, `SSR`, `SR`, `R`, `N`), com o emoji só na tela. Hoje mais de dez arquivos comparam com o emoji. Na transição, a camada de leitura devolve `❤️ UR` e as telas não mudam. O mesmo vale para o cargo.
2. **Total 0:** com `progresso >= missoes_total`, uma semana com total 0 marcaria todas como concluídas. Use "concluiu" = `missoes_total > 0 e progresso >= missoes_total`.
3. **`progresso_atualizado_em`, em vez de reaproveitar `atualizado_em`:** este é o único ponto em que sugiro mudar sua decisão (e). `atualizado_em` muda em qualquer gravação. Se a admin alterar o total da guilda e o app recalcular `concluida_em`, todas pareceriam ter acabado de registrar progresso e os alertas sumiriam.
4. **Mudança de total na semana aberta:** `concluida_em` deve ser recalculado para a guilda inteira na mesma transação.
5. **Planejada:** recomendo adotar. Permite preparar modo e total antes de segunda-feira, e abrir a semana passa a ser só uma troca de status.
6. **Semana encerrada travada:** começar com a trava no app, em uma única função de escrita. Um trigger no banco daria garantia maior, mas exige SQL manual na migration; pode vir depois.
7. **`flores.ativa`:** apagar uma flor apagaria a posse de todas as donas. Desativar evita isso.
8. **Arquivadas na mesma tabela:** uma tabela separada quebraria as ligações com histórico, posse e auditoria.

### 15.2 Drizzle sugerido
Trechos com "colunas atuais, mais" mostram só o que muda. Os tipos foram conferidos com o TypeScript; nenhuma migration foi gerada.

```ts
export const guildas = pgTable("guildas", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  nome: text("nome").notNull(),                              // era opcional
  missoesSemanais: integer("missoes_semanais").notNull(),    // agora só o PADRÃO
  ...carimbos(),
}, (t) => [check("guildas_missoes_semanais_check", sql`${t.missoesSemanais} >= 0`)])

export const floristas = pgTable("floristas", {
  // ...colunas atuais, mais:
  id: uuid("id").primaryKey().defaultRandom(),
  floresAtualizadasEm: timestamp("flores_atualizadas_em", { withTimezone: true }),
  desativadaEm: timestamp("desativada_em", { withTimezone: true }),
  avatarUrl: text("avatar_url"),
  bio: text("bio"),
  aniversario: date("aniversario"),
  membroDesde: date("membro_desde"),
})

export const flores = pgTable("flores", {
  // ...colunas atuais, mais:
  id: uuid("id").primaryKey().defaultRandom(),
  raridade: text("raridade", { enum: ["UR", "SSR", "SR", "R", "N"] }).notNull(),
  pontosBase: smallint("pontos_base"),
  primeiraAparicao: date("primeira_aparicao"),
  ativa: boolean("ativa").notNull().default(true),
}, (t) => [
  check("flores_raridade_check", sql`${t.raridade} in ('UR', 'SSR', 'SR', 'R', 'N')`),
  check("flores_pontos_base_check", sql`${t.pontosBase} >= 0`),
])

export const semanas = pgTable("semanas", {
  id: serial("id").primaryKey(),
  rotulo: text("rotulo"),
  inicio: timestamp("inicio", { withTimezone: true }).notNull(),
  fim: timestamp("fim", { withTimezone: true }),
  status: text("status", { enum: ["planejada", "aberta", "encerrada"] }).notNull().default("planejada"),
  ...carimbos(),
}, (t) => [
  check("semanas_status_check", sql`${t.status} in ('planejada', 'aberta', 'encerrada')`),
  check("semanas_periodo_check", sql`${t.fim} is null or ${t.fim} > ${t.inicio}`),
  uniqueIndex("semanas_uma_aberta_unique").on(t.status).where(sql`${t.status} = 'aberta'`),
  uniqueIndex("semanas_uma_planejada_unique").on(t.status).where(sql`${t.status} = 'planejada'`),
])

export const semanaGuildas = pgTable("semana_guildas", {
  semanaId: integer("semana_id").notNull().references(() => semanas.id, { onDelete: "cascade" }),
  guildaId: integer("guilda_id").notNull().references(() => guildas.id, { onDelete: "restrict" }),
  modo: text("modo", { enum: ["competicao", "descanso"] }).notNull().default("competicao"),
  missoesTotal: integer("missoes_total").notNull(),
  ...carimbos(),
}, (t) => [
  primaryKey({ columns: [t.semanaId, t.guildaId] }),
  check("semana_guildas_modo_check", sql`${t.modo} in ('competicao', 'descanso')`),
  check("semana_guildas_missoes_total_check", sql`${t.missoesTotal} >= 0`),
])

export const missoesSemana = pgTable("missoes_semana", {
  floristaId: uuid("florista_id").notNull().references(() => floristas.id, { onDelete: "cascade" }),
  semanaId: integer("semana_id").notNull(),
  guildaId: integer("guilda_id").notNull(),                  // guilda naquela semana
  progresso: integer("progresso").notNull().default(0),
  progressoAtualizadoEm: timestamp("progresso_atualizado_em", { withTimezone: true }), // ver nota 3
  concluidaEm: timestamp("concluida_em", { withTimezone: true }),
  ...carimbos(),                                             // teto: removido
}, (t) => [
  primaryKey({ columns: [t.floristaId, t.semanaId] }),
  foreignKey({
    columns: [t.semanaId, t.guildaId],
    foreignColumns: [semanaGuildas.semanaId, semanaGuildas.guildaId],
    name: "missoes_semana_semana_guilda_fk",
  }).onDelete("cascade"),
  index("missoes_semana_semana_guilda_idx").on(t.semanaId, t.guildaId),
  check("missoes_semana_progresso_check", sql`${t.progresso} >= 0`),
])

export const solicitacoes = pgTable("solicitacoes", {
  id: uuid("id").primaryKey().defaultRandom(),
  notionId: text("notion_id").unique(),
  tipo: text("tipo", { enum: ["posse", "competicao", "flor_nova", "correcao_flor"] }).notNull(),
  status: text("status", { enum: ["pendente", "em_andamento", "concluida", "recusada"] })
    .notNull().default("pendente"),
  floristaId: uuid("florista_id").notNull().references(() => floristas.id, { onDelete: "cascade" }),
  mensagem: text("mensagem"),                                // ex.: nome da flor que falta
  resposta: text("resposta"),                                // ex.: motivo da recusa
  resolvidaPor: uuid("resolvida_por").references(() => floristas.id, { onDelete: "set null" }),
  resolvidaEm: timestamp("resolvida_em", { withTimezone: true }),
  ...carimbos(),
}, (t) => [
  check("solicitacoes_tipo_check", sql`${t.tipo} in ('posse', 'competicao', 'flor_nova', 'correcao_flor')`),
  check("solicitacoes_status_check", sql`${t.status} in ('pendente', 'em_andamento', 'concluida', 'recusada')`),
  index("solicitacoes_status_idx").on(t.status, t.criadoEm),
  index("solicitacoes_florista_id_idx").on(t.floristaId),
])

export const solicitacaoFlores = pgTable("solicitacao_flores", {
  solicitacaoId: uuid("solicitacao_id").notNull().references(() => solicitacoes.id, { onDelete: "cascade" }),
  florId: uuid("flor_id").notNull().references(() => flores.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.solicitacaoId, t.florId] })])
```

`missoes_semana.teto` pode ser removida sem perda, porque a tabela está vazia.

### 15.3 Abrir nova semana
Substitui o cron e o botão "Reativar todas agora". Em uma transação:
1. Encerrar a semana aberta (`status`, `fim`).
2. Abrir a planejada, ou criar uma nova.
3. Criar as linhas de `semana_guildas` que faltarem, com o total padrão de cada guilda e modo competição.
4. Registrar em `auditoria`.

As linhas de `missoes_semana` nascem no primeiro registro de progresso; quem não tem linha conta como 0. A abertura automática pode ser ligada por uma chave em `config`, com o cron chamando a mesma função e `ator_id` nulo. **Sem o reset, repetir a chamada não apaga nada**, mas ela precisa ser idempotente para não abrir duas semanas seguidas.

`missoesMax.ts` passa a servir só ao seed. As telas recebem o total pela API, inclusive nos três pontos com 24 fixo.

### 15.4 Alertas
Chaves em `config`: `dias_atraso_missoes` = 3 e `dias_atraso_flores` = 7. Calculados na consulta (SQL ilustrativo, não executado):

```sql
select f.id,
       coalesce(m.progresso, 0) as progresso,
       sg.missoes_total,
       sg.modo = 'competicao'
         and s.inicio <= now()
         and not (sg.missoes_total > 0 and coalesce(m.progresso, 0) >= sg.missoes_total)
         and greatest(s.inicio, f.criado_em, m.progresso_atualizado_em)
             < now() - make_interval(days => :dias_atraso_missoes) as missoes_atrasadas,
       sg.modo = 'competicao'
         and coalesce(f.flores_atualizadas_em, f.criado_em)
             < now() - make_interval(days => :dias_atraso_flores) as flores_atrasadas
from floristas f
join semanas s on s.status = 'aberta'
join semana_guildas sg on sg.semana_id = s.id and sg.guilda_id = f.guilda_id
left join missoes_semana m on m.semana_id = s.id and m.florista_id = f.id
where f.ativo;
```

- O prazo das missões conta a partir do início da semana, da entrada da florista ou do último registro, o que for mais recente.
- Em descanso, nenhum dos dois alertas aparece.
- Na importação, `flores_atualizadas_em` fica nulo e o prazo conta da data de importação. Sem isso, todas começariam atrasadas.

### 15.5 O que cada rota passa a gravar

| Rota | Dados | `auditoria` |
|---|---|---|
| `concluir-missoes` | cria ou atualiza `missoes_semana`: `progresso`, `progresso_atualizado_em = now()`; `concluida_em` preenchida ao atingir o total (sem trocar a data se já estiver) e limpa se cair abaixo. Recusa se não houver semana aberta | `missoes.progresso`: antes e depois, com a semana |
| `marcar-posse` | insere ou apaga em `florista_flores`; `flores_atualizadas_em = now()` só se algo mudou. Apagar a linha já remove competição e bônus | `posse.marcar` ou `posse.desmarcar`; ao desmarcar, guardar competição e bônus perdidos |
| `marcar-competicao` | atualiza `na_competicao` de toda a lista em uma transação; `flores_atualizadas_em = now()` sempre, mesmo com a lista igual, porque salvar confirma a escolha | `competicao.definir`: listas antes e depois |
| `pontos-extra` | `pontos_extra`, por `flor_id`; recusa sem posse. Não altera `flores_atualizadas_em` | `bonus.definir`: antes e depois |
| `senha` | `senha_hash` | `senha.definir`: só quem e para quem, nunca o hash |
| `solicitacoes` | `solicitacoes` e `solicitacao_flores`; ao resolver, `resolvida_por` e `resolvida_em` | `solicitacao.status`: antes e depois |
| `reativar-missoes`, cron | abrir nova semana (15.3) | `semana.abrir`, `semana.encerrar` |

Os dados e a auditoria são gravados na mesma transação, com `ator_id` de quem fez a ação.

### 15.6 O schema cobre a admin sem o Notion?

| Ação | Coberta com a 0001? |
|---|---|
| Adicionar membro | sim, com `notion_id` nulo |
| Trocar de guilda | sim. O histórico fica em `missoes_semana.guilda_id`; a semana aberta depende da pergunta 5 |
| Desativar membro | sim, mas o app precisa conferir `ativo` a cada uso |
| Incluir e editar flor | sim; falta a infraestrutura do Blob |
| Mudar cargo e admin | sim, independentes. O app deve impedir a remoção da última admin |
| Ajustar posse, competição e bônus | sim |
| Tratar solicitações | sim, incluindo flor nova e recusa |
| Reativar ex-membro | sim. O índice único por e-mail e guilda também conta as inativas: reativar em vez de recadastrar |

### 15.7 Dados para o sorteio (etapa 5)
Semana e modo da guilda (`semana_guildas`), progresso e `concluida_em`, guilda na semana, `ativo`, e possivelmente flores na competição, bônus e `flores_atualizadas_em`.

## Apêndice: propriedades por base

Gerado por `npm run notion:inspect`. "Uso" traz as opções com a quantidade de páginas, a relação de destino ou a faixa de valores.

### Floristas (…d5e2) — 74 páginas

| Propriedade | Tipo | Preenchidas | Uso |
|---|---|---|---|
| 🆗 | checkbox | 72/74 | marcadas 72 |
| ⚔️ Status na competição | select | 73/74 | 🟢 Em Missão=53; ✅ Concluiu=20 |
| 🎂 Mês do aniversário | formula | 58/74 | resultado: string=74 |
| 🎖️ Flores para Competição | relation | 72/74 | -> Flores; espelho de "💎 Preferida por"; ligações 988 |
| 🔑 Senha (hash) | rich_text | 1/74 | maior texto 60 caracteres |
| 🏷️ Cargo | select | 74/74 | 👑 Líder=2; ⚔️ Co-líder=5; 🏺 Ancião=6; 🛡️ Elite=13; 🌿 Membro=48 |
| 🌷 Floralis since: | date | 68/74 | — |
| Servidor | number | 73/74 | min 24, max 400, inteiros 73/73 |
| 🖼️ Avatar | files | 59/74 | arquivos 60; file=60; páginas com mais de um: 1 |
| 🌸 Flores que tem | relation | 72/74 | -> Flores; espelho de "👑 Quem tem"; ligações 10090 |
| ID de Jogador (a) | number | 72/74 | min 24010714, max 400002707, inteiros 72/72 |
| 🎖️ Guilda | select | 74/74 | 🦋 Floralis=48; 🧸 Floralis Baby=26 |
| 📝 Bio | rich_text | 58/74 | maior texto 1140 caracteres |
| Email | email | 73/74 | — |
| 🎂 Aniversário | date | 58/74 | — |
| 🎮 Nick do jogo | title | 74/74 | maior texto 16 caracteres |

### Flores (…981e) — 646 páginas

| Propriedade | Tipo | Preenchidas | Uso |
|---|---|---|---|
| 🖼️ Foto da Flor | files | 646/646 | arquivos 646; file=646; páginas com mais de um: 0 |
| 🛒 Origem | select | 646/646 | 🍃 Em breve=1; ❓ Desconhecido=7; 🌷 Canteiro=107; 💐 Pacote de Flores=45; ⚡ Recarga Acumulada=10; 📜 Decreto Floral=24; 💎 VIP=7; ⌛ Artigos do Passado (VIP & Decreto Floral)=7; 🏪 Mercado de Flores=90; 🏅 Recompensas do Mercado=12; 📕 BloomFolio=4; 🧴 Perfumaria=3; 🪡 Hora do Bordado Floral (Floral Embroidery Time)=3; 👑 Incrustação Floral=3; 🌙 Moonlake Peony=7; 🛍️ Compra em Grupo=18; 👯‍♀️ Dupla (Duo Flower Date)=17; ⏳ Expedição Floral (Floral Expedition)=12; 🌟 Loja Astral 1 → Espírito da Flor=5; 🌟 Loja Astral 2 → Luz Estelar=5; 🌟 Loja Astral 3 → Espírito da Flor=5; 🌌 Astral → Peixes - Abismo de Peixes (Pisces-Abyss)=3; 🌌 Astral → Capricórnio - Véu-Capricórnio (Capricorn-Veil)=3; 🌌 Astral → Aquário - Rastros (Aquarius-Trails)=3; 🌌 Astral → Áries - Rastro de Áries (Aries-Trace)=3; 🌌 Astral → Touro - Fartura (Taurus-Bounty)=3; 🌌 Astral → Gêmeos - Sombras das Estrelas Gêmeas (Gemini: Twin Star Shadows)=3; 🌌 Astral → Câncer - Onda Estelar (Cancer-Starwave)=3; 🌌 Astral → Leão - Corte Dourada (Leo – Golden Court)=3; 🌌 Astral → Virgem - Poema do Jardim de Pedra Azul (Virgo-Bluestone Garden Poem)=3; 🌌 Astral → Libra - Equinócio da Lua Rosa (Libra-Rose Moon Equinox)=3; 🌌 Astral → Escorpião - Devaneio de Rosa Cristalino (Scorpio-Crystalline Roseverie)=3; 🌌 Astral → Sagitário - Angel of Paradise=3; 🌌 Astral → Deusa da Lua - Sussurros da Estrela Crescente=3; 🌌 Astral → Cassiopeia - Asas do Palácio Estelar=3; 🏆 Evento=14; 🏆 Evento → Flower Lantern Wish=2; 🏆 Evento → Dragon Lantern`s Blessing=4; 🏆 Evento → Noite Estrelada de Natal (Christmas Starry Night)=3; 🏆 Evento → Boom Boom Bloom=2; 🏆 Evento → Encontro do Destino=1; 🏆 Evento → Festa do Ovo de Páscoa (Easter Egg Party)=5; 🏆 Evento → Passeio de Primavera Ensolarado (Sunshine Spring Outing)=4; 🏆 Evento → Corredor Fragrante (Fragrant Corridor)=5; 🏆 Evento → Paisagem Onírica Estelar (Stardew Dream Planting)=4; 🏆 Evento → Carnaval Encantado (Whimsical Carnival)=4; 🏆 Evento → História da Suculenta (Succulent Story Begins!)=4; 🏆 Evento → Sinfonia Floral=5; 🏆 Evento → Carnaval de Verão (Summer Carnival)=4; 🏆 Evento → Mansão do Crepúsculo  (Twilight Manor)=3; 🏆 Evento → Verão Gelado (Icy Summer)=5; 🏆 Evento → Encontro Astral (Stellar Encounter)=4; 🏆 Evento → Noite Escarlate (Scarlet Night)=3; 🏆 Evento → País das Maravilhas Astral (Astral Wonderland)=4; 🏆 Evento → Diário da Pequena Suculenta (Little Succie Diary)=4; 🏆 Evento → Contos de Mel Floral (Floral Honey Tales)=5; 🏆 Evento → Celebração de 300 Dias (300-Day Celebration)=5; 🏆 Evento → Era do Dragão Resplandecente (Resplendent Dragon Era)=4; 🏆 Evento → Sonho Celestial (Celestial Dream)=3; 🏆 Evento → Bolhas de Flor de Fantasia (Fantasy Flower Bubbles)=5; 🏆 Evento → Jornada de Mulan (Mulan's Journey)=7; 🏆 Evento → Reino de Porcelana Floral=8; 🏆 Evento → Noite Espiritual de Halloween=5; 🏆 Evento → Trem Noturno Fantasma=3; 🏆 Evento → Caça ao Tesouro à Beira do Lago=6; 🏆 Evento → Festival das Flores de Ação de Graças=2; 🏆 Evento → Festival da Flor da Black Friday=6; 🏆 Evento → Momentos de Cedro (Cedar Moments)=4; 🏆 Evento → Aniversário Florescente (Blooming Anniversary)=7; 🏆 Evento → Aniversário: Festa de Aniversário da Mary (Mary’s Birthday Party)=5; 🏆 Evento → Cerimônia de Coroação (Coronation Ceremony)=4; 📚 Card Album 1 → Trilha Verdejante=2; 📚 Card Album 2 → Festa Gourmet (Gourmet Party)=3; 📚 Card Album 3 → Baía Nebulosa (Cloudrest Shallows)=3; 🏆 Evento → Paraiso do Ronronar (Purr Paradise)=7; 📚 Card Album 4 → Ordem Cósmica Pacífica=3; 📚 Card Album 5 → Cosmos Estrelado (Bright Star Universe)=3; 📚 Card Album 6 → Maré da Roda do Tempo (Time Wheel Tides)=3; 📚 Card Album 7 → Oração de Adivinhação Lunar (Lunar Divination Prayer)=3; 📚 Card Album 8 → Encanto Perfumado de Porcelana (Porcelain Fragrant Charm)=3; 📚 Card Album 9 → Rimas do Caminho Floral (Rhymes of Floral Path)=3; 📚 Card Album 10 → Lazer Fofinho (Fluffy Leisure)=3; 🧜🏻‍♀️ Gala do Florescer=7; 🌱 Flor de Nível=0; 🏆 Evento → Canção de Natal (Christmas Carol)=6 |
| 👥 Quantidade de Floristas | rollup | 646/646 | count(👑 Quem tem → 🎮 Nick do jogo) |
| ⭐ Pontuação Base | number | 645/646 | min 14, max 30, inteiros 645/645; 23=200; 14=182; 25=158; 28=49; 21=44; 30=12 |
| 📅 Primeira Aparição | date | 394/646 | — |
| 💗 Raridade | select | 646/646 | ❤️ UR=62; 💛 SSR=158; 💜 SR=244; 💙 R=182; 💚 N=0 |
| 💎 Diamantes para Dobrar | number | 644/646 | min 42, max 90, inteiros 644/644; 69=200; 42=182; 75=158; 84=48; 63=44; 90=12 |
| 👑 Quem tem | relation | 617/646 | -> Floristas; espelho de "🌸 Flores que tem"; ligações 9933 |
| 🔄️ | checkbox | 25/646 | marcadas 25 |
| 💎 Preferida por | relation | 228/646 | -> Floristas; espelho de "🎖️ Flores para Competição"; ligações 988 |
| 🟢 Status das preferências | rollup | 228/646 | show_unique(💎 Preferida por → ⚔️ Status na competição) |
| 🌸 Nome da Flor | title | 646/646 | maior texto 85 caracteres |

### Solicitações (…9c7a) — 0 páginas

| Propriedade | Tipo | Preenchidas | Uso |
|---|---|---|---|
| 🔗 Origem | select | 0/0 | Dashboard=0 |
| 📅 Recebido em | created_time | 0/0 | — |
| 👑 Admin | people | 0/0 | — |
| ✅ Status | status | 0/0 | Pendente=0; Em andamento=0; Concluído=0 |
| 🌸 Flor | relation | 0/0 | -> Flores; mão única; ligações 0 |
| 📋 Tipo | select | 0/0 | 🏆 Competição=0; 🌸 Possui Flor=0; Competição=0; Possui Flor=0 |
| 👤 Florista | relation | 0/0 | -> Floristas; mão única; ligações 0 |
| 📝 Solicitação | title | 0/0 | maior texto 0 caracteres |

### Arquivo de Floristas (…9510) — 39 páginas

| Propriedade | Tipo | Preenchidas | Uso |
|---|---|---|---|
| 🆗 | checkbox | 4/39 | marcadas 4 |
| ⚔️ Status na competição | select | 31/39 | 🟢 Em Missão=31; ✅ Concluiu=0 |
| 🎂 Mês do aniversário | formula | 12/39 | resultado: string=39 |
| Email | email | 31/39 | — |
| 🎖️ Flores para Competição | relation | 38/39 | -> Flores; mão única; ligações 430 |
| ID de Jogador (a) | number | 31/39 | min 83003747, max 314004900, inteiros 31/31 |
| 🏷️ Cargo | select | 31/39 | 👑 Líder=0; 💎 Co-líder=0; 🏺 Ancião=1; 🛡️ Elite=1; 🌿 Membro=29; 🧸 Floralis Baby=0 |
| 🖼️ Avatar | files | 13/39 | arquivos 13; file=13; páginas com mais de um: 0 |
| 🌸 Flores que tem | relation | 38/39 | -> Flores; mão única; ligações 2496 |
| 🎖️ Guilda | select | 31/39 | 🦋 Floralis=11; 🧸 Floralis Baby=20 |
| 📝 Bio | rich_text | 13/39 | maior texto 1247 caracteres |
| 🎂 Aniversário | date | 12/39 | — |
| 🎮 Nick do jogo | title | 39/39 | maior texto 18 caracteres |
| Servidor | number | 8/39 | min 88, max 314, inteiros 8/8; 222=1; 314=1; 268=1; 161=1; 185=1; 88=1; 210=1; 298=1 |
| 🌷 Floralis since: | date | 32/39 | — |

### Flores 💚 (…571b) — 1 páginas

| Propriedade | Tipo | Preenchidas | Uso |
|---|---|---|---|
| 🖼️ Foto da Flor | files | 0/1 | arquivos 0; —; páginas com mais de um: 0 |
| 🛒 Origem | select | 0/1 | mesmas opções de Flores, quase todas; nenhuma em uso |
| 👥 Quantidade de Floristas | rollup | 1/1 | count(👑 Quem tem → 🎮 Nick do jogo) |
| ⭐ Pontuação Base | number | 0/1 | — |
| 📅 Primeira Aparição | date | 0/1 | — |
| 💗 Raridade | select | 0/1 | ❤️ UR=0; 💛 SSR=0; 💜 SR=0; 💙 R=0; 💚 N=0 |
| 💎 Diamantes para Dobrar | number | 0/1 | — |
| 👑 Quem tem | relation | 0/1 | -> Floristas; mão única; ligações 0 |
| 🔄️ | checkbox | 0/1 | marcadas 0 |
| 💎 Preferida por | relation | 0/1 | -> Floristas; mão única; ligações 0 |
| 🟢 Status das preferências | rollup | 0/1 | show_unique(💎 Preferida por → ⚔️ Status na competição) |
| 🌸 Nome da Flor | title | 1/1 | maior texto 5 caracteres |

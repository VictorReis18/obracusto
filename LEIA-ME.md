# ObraCusto — custeio de obras (uso interno)

App para levantar o **custo** dos produtos que vão entrar num orçamento. O orçamento para o cliente é feito depois, a partir deste custeio. **Nada daqui é para enviar ao cliente.**

## Como abrir

Dê dois cliques no atalho **ObraCusto** (o que tem o ícone do app) ou em **Abrir ObraCusto.bat**. O app abre no navegador em `http://localhost:8765`.

- **Área de trabalho ou barra de tarefas:** copie o atalho ObraCusto para a área de trabalho. Para fixar na barra de tarefas, clique com o botão direito → *Mostrar mais opções* → *Fixar na barra de tarefas*.
- **Se a pasta mudar de lugar ou for para outro computador**, o atalho ObraCusto deixa de funcionar, porque guarda o caminho completo. Nesse caso use o **Abrir ObraCusto.bat**, que funciona em qualquer lugar.
- **Só o navegador fica à mostra.** O servidor do app (`servidor.py`) roda escondido, sem janela, e só atende este computador. Precisa do Python instalado.
- **Encerra sozinho:** cerca de 3 minutos depois que você fecha a última janela do app, o servidor se encerra. Se aparecer a faixa vermelha "O ObraCusto foi encerrado neste computador", abra de novo pelo atalho; nada se perde.
- **Para encerrar na hora:** use **Fechar ObraCusto.bat**.
- **Sem o atalho:** ainda dá para abrir o **index.html** direto, mas aí o botão "Atualizar da planilha do Google" não funciona; só o carregamento de arquivo .xlsx.

> **Custeios salvos:** com a [nuvem](#custeios-compartilhados-nuvem) ligada, os custeios são os mesmos em qualquer computador e no site; o index.html aberto direto não entra na nuvem. Sem a nuvem, abrir pelo atalho e abrir o index.html direto são endereços diferentes, e cada um guarda os seus custeios separados no navegador. Para levar custeios de um para outro:
> 1. No endereço antigo, use **Meus custeios → Exportar cópia**.
> 2. No novo, use **Meus custeios → Importar cópia**.

## Como fazer um custeio

1. Preencha cliente, obra e contato, para saber depois a que orçamento o custeio se refere.
2. Na busca, digite o código (ex.: `F900FDGF`) ou parte da descrição (ex.: `calefator mendoza`), ajuste a **Qtd** e tecle **Enter**.
3. Clique em **▸** para ver as matérias-primas de cada produto: quantidade por unidade, quantidade total, valor da última compra e IPI.
   - **Como ler a tabela:** cada item tem um número (1, 2, 3…), a etiqueta do tipo e uma faixa colorida à esquerda: cinza = produto, verde = matéria-prima, verde-água = cotado, roxo = avulso. O que abre no **▸** aparece num quadro logo abaixo, com a mesma faixa e o título "… do item N", para não confundir com o item seguinte.
4. A aba **Matéria-prima total** soma as matérias-primas de todos os produtos.
5. O **Resumo do custeio** mostra o custo s/ IPI, o IPI e o custo c/ IPI. Em "Custo considerado", escolha qual deles vale como **custo total**.
6. **Custo unitário à mão**: se precisar usar outro custo para um item (produto, matéria-prima, cotado ou avulso montado), digite o valor direto na coluna **Custo → Unit.** O campo fica amarelo e, embaixo da descrição, aparece o custo calculado pela planilha para comparar. Para voltar ao calculado, clique em **↺** ao lado do campo. O valor digitado vale igual para o custo sem e com IPI. Na impressão, ele sai marcado com **\***; no Excel, o item vai para "OUTROS ITENS" com esse custo.
   - **Valor de uma matéria-prima:** para mudar só o valor de uma matéria-prima dentro do item, abra o item com **▸** e digite na coluna **Valor unit.** (vale também para a composição dos avulsos). O custo do item é recalculado na hora. O campo fica amarelo e o **↺** ao lado volta ao valor da planilha. O valor digitado vale só para aquele item daquele custeio, e **Atualizar preços** não apaga o que foi digitado.
7. **Itens que nunca foram comprados** (e por isso não estão na planilha de custos): se a busca não achar, clique em **+ Cadastrar “…” como item cotado novo** no fim da lista (ou tecle **Enter**), preencha unidade e valor, e o item já entra no custeio. Eles também podem ser cadastrados em **Cadastro de itens** e aparecem na busca com a etiqueta **Cotado** (veja [Itens cotados](#itens-cotados)).
8. **+ Item avulso** serve para custos fora das planilhas: frete, instalação, mão de obra etc. Ele pode ser usado de dois jeitos:
   - **Custo direto:** digite o custo unitário na linha do item.
   - **Montado com matérias-primas:** clique em **▸** no item avulso e use a busca que aparece embaixo para acrescentar matérias-primas e itens cotados, com a quantidade por unidade do item. Peça que ainda não existe pode ser cadastrada ali mesmo, pela opção **+ Cadastrar**. O custo unitário passa a ser a soma das peças, como num produto. Dá para mudar a quantidade de cada uma ou tirar com **✕**. Se tirar todas, volta a valer o custo digitado.
   - **Para reaproveitar um item montado** em outros custeios (e para a equipe toda), clique em **Salvar como item montado**. Veja [Itens montados](#itens-montados).
9. **Imprimir custeio / salvar PDF** gera o relatório interno. Marque "Detalhar matérias-primas de cada produto" para incluir a lista de cada produto.
10. **Exportar para Excel (modelo)** gera um .xlsx no formato do Modelo.xlsx, com um bloco por produto (e por item avulso montado com matérias-primas): REF, produto, quantidade, subtotal sem e com IPI e a tabela de matérias-primas. Detalhes:
   - **Peso Liq. Kg** e **L x A x P (mm)** saem em branco, porque a planilha de custos não tem esses dados. Preencha no Excel.
   - Os valores são fórmulas. Se você mudar uma quantidade ou um preço no Excel, os subtotais se recalculam.
   - Matérias-primas avulsas, itens cotados e itens avulsos de custo direto (frete etc.) entram num bloco final **OUTROS ITENS**.
   - No fim vem a linha **TOTAL**, que soma subtotal × quantidade de cada bloco.

Tudo é salvo sozinho. Com a nuvem ligada, os custeios de toda a equipe ficam em **Custeios**; sem ela, ficam no navegador, em **Meus custeios**.

## Custeios compartilhados (nuvem)

Com o Firebase configurado (veja abaixo), os custeios ficam na nuvem e todos da lista de acesso veem e editam os mesmos custeios, em tempo real.

- **Entrar:** o app abre numa tela de entrada. Clique em **Entrar com o Google** e escolha a conta da empresa. Só entra quem está na lista de acesso; as outras contas veem "não está na lista de acesso" e nenhum dado. O login fica guardado; no topo aparecem o seu nome e o botão **Sair**.
- **Sair** também apaga a cópia dos custeios guardada no navegador. Use em computador compartilhado.
- **Tempo real:** o que alguém muda aparece para os outros em cerca de um segundo, com o aviso "Custeio atualizado por Fulano".
- **Quem está mexendo:** embaixo do título aparece "Aberto agora também por Fulano" e "Última alteração por Fulano". Na lista de **Custeios**, cada linha mostra quem alterou por último e quem está com ele aberto.
- **Duas pessoas no mesmo custeio ao mesmo tempo:** vale quem salvou por último. Se a sua mudança for por cima da de outra pessoa, o app avisa.
- **Numeração:** é única para a equipe toda. Um custeio novo aparece como "Custeio novo" e recebe o número quando você preenche o primeiro campo. Custeio novo deixado em branco não vai para a nuvem.
- **Sem internet:** dá para continuar trabalhando. O status mostra "Sem internet" e as mudanças vão para a nuvem quando a conexão voltar. Um custeio criado sem internet recebe o número quando ela volta.
- **Custeios de antes da nuvem:** na primeira vez, uma faixa amarela oferece **Enviar para a nuvem** os custeios que estavam só naquele computador. Se o número já existir na nuvem, o custeio recebe um número novo (o aviso mostra a troca, ex.: 0001 → 0045). Os originais ficam guardados à parte no navegador.
- **Exportar cópia / Importar cópia** continuam funcionando: a cópia leva todos os custeios da equipe, e importar envia os custeios do arquivo para a nuvem.
- **Excluir** apaga o custeio para toda a equipe.
- A **base de preços** e as preferências continuam por computador: cada um clica em **Atualizar da planilha do Google**.

### Configurar o Firebase (uma vez só)

Feito com a conta da empresa, no mesmo projeto do Google Cloud que já tem o acesso às planilhas:

1. Entre em **console.firebase.google.com**, clique em criar projeto e escolha **adicionar o Firebase a um projeto do Google Cloud** que já existe: o do ObraCusto. O Google Analytics pode ficar desligado.
2. **Authentication → Começar → Método de login → Google → Ativar**, escolha o e-mail de suporte e salve.
3. **Authentication → Configurações → Domínios autorizados → Adicionar domínio:** `victorreis18.github.io` (o `localhost` já vem na lista).
4. **Firestore Database → Criar banco de dados**, local **southamerica-east1 (São Paulo)**, **modo de produção**.
5. **Firestore Database → Regras:** apague o que estiver lá, cole todo o conteúdo do arquivo `firestore.rules` e clique em **Publicar**. **Sempre que o `firestore.rules` mudar** (por exemplo, quando entrou o Cadastro de itens), repita este passo; senão o banco recusa as partes novas e o app avisa "publique as regras novas".
6. **Lista de acesso:** em **Firestore Database → Dados → Iniciar coleção**, use o ID de coleção `permitidos`. Crie **um documento por pessoa**, com o **e-mail em letras minúsculas como ID do documento** (ex.: `fulano@empresa.com.br`) e um campo `nome` (string) com o nome da pessoa. Não esqueça de incluir o seu.
7. **Configurações do projeto** (engrenagem) **→ Seus apps → ícone `</>` (Web)**, apelido "ObraCusto", sem Hosting. Copie os valores do `firebaseConfig` que aparecem e cole em `FIREBASE_CONFIG`, no começo do `nuvem.js`.
8. Envie para o GitHub (commit e push). Cada pessoa recarrega o app com **Ctrl+F5**.

**Incluir ou tirar alguém:** crie ou apague o documento da pessoa na coleção `permitidos`. Vale na hora, sem mexer no app.

**Por que é seguro com o repositório público:** a configuração do `nuvem.js` não é senha; o Firebase foi feito para ela ficar no site. Quem protege os dados são o login do Google e as regras do `firestore.rules`, que só deixam ler e gravar quem está na lista. A lista de e-mails fica no banco, não no repositório. Como o público do projeto no Google é "Interno", só contas da empresa conseguem fazer o login.

**Limites do plano gratuito (Spark):** 50 mil leituras e 20 mil gravações por dia e 1 GB de dados. Para uma equipe pequena sobra bastante; se um dia passar, o Firebase para de atender até o dia seguinte (não cobra nada sem um cartão cadastrado). Cada custeio pode ter até cerca de 900 mil caracteres (centenas de itens).

## Atualizar os preços

### Direto do Google Planilhas (recomendado)

Em **Base de preços**, clique em **Atualizar da planilha do Google** e entre com a **conta da empresa** que tem acesso à planilha. O app lê as abas BD_Estruturas, Aux e IR_Produção da planilha de custos, direto do Google:

- para ler, o app pede só permissão de **leitura**;
- a planilha de custos nunca é alterada;
- os itens cotados e montados ficam no **Cadastro de itens** do app, não numa planilha. (Sem a nuvem, o app ainda lê a planilha de cotações e grava na aba **Estruturas** dela; aí o Google pede permissão de **edição**);
- a planilha continua privada.

**Configuração inicial no Google Cloud (uma vez só)**, feita com a conta da empresa:

1. Entre em **console.cloud.google.com** e crie um projeto (ex.: "ObraCusto"). Se aparecer que você não tem permissão para criar projetos, peça à TI.
2. Em *APIs e serviços → Biblioteca*, procure **Google Sheets API** e clique em **Ativar**.
3. Em *Google Auth Platform* (ou *Tela de permissão OAuth*), preencha o nome do app ("ObraCusto") e o seu e-mail, e escolha o público **Interno**.
4. Em *Clientes* (ou *Credenciais → Criar credenciais → ID do cliente OAuth*), escolha **Aplicativo da Web**. Em **Origens JavaScript autorizadas**, adicione `http://localhost:8765`.
5. O **ID do cliente** (termina com `.apps.googleusercontent.com`) já fica gravado no app, em `GOOGLE_PADRAO` no `app.js`, então ninguém precisa colar nada. Se um dia criar outro cliente, troque o ID lá.
6. Clique em **Atualizar da planilha do Google**, escolha a conta da empresa e permita a leitura das planilhas.
7. Se o Google recusar a permissão de edição ao salvar uma estrutura, vá em *Google Auth Platform → Acesso a dados → Adicionar ou remover escopos* e marque `.../auth/spreadsheets` (além do `.../auth/spreadsheets.readonly`).

Se a TI da empresa bloquear apps de terceiros, ela precisa liberar esse projeto. Como o público é "Interno", só contas da empresa conseguem entrar.

### Por arquivo .xlsx (alternativa)

1. No Google Planilhas: **Arquivo → Fazer download → Microsoft Excel (.xlsx)**.
2. No app: **Base de preços → Carregar arquivo .xlsx**.

O arquivo .xlsx traz só a planilha de custos. Os itens cotados e montados continuam os do Cadastro de itens.

Custeios antigos mantêm os preços de quando foram feitos. Ao abrir um deles, uma faixa amarela oferece **Atualizar preços**.

## Itens cotados

Itens que foram pesquisados, mas nunca comprados, não estão na planilha de custos. Com a nuvem ligada, eles ficam no **Cadastro de itens** do app, guardados no Firebase e iguais para toda a equipe.

- **Cadastrar:** em **Cadastro de itens → + Novo item cotado**, ou direto da busca do custeio: quando o item não aparece, clique em **+ Cadastrar “…” como item cotado novo** (ou tecle **Enter**). Preencha descrição, unidade, valor e data da análise (vem com a data de hoje). Cadastrado pela busca, o item já entra no custeio com a **Qtd** digitada.
- **Mudar o preço:** **Editar** na linha do item. Os custeios que usam o item mostram a faixa amarela "item(ns) cotado(s) deste custeio mudou de preço no cadastro", com o botão **Atualizar preços**.
- **Nome repetido:** a mesma descrição (sem diferença de acento, maiúsculas ou espaços) é sempre o mesmo item; o app pergunta antes de trocar os valores.
- **Na busca do custeio**, eles aparecem com a etiqueta **Cotado** e a data da análise.
- **IPI:** o valor da cotação entra igual no custo sem e com IPI.
- **Quando o item for comprado** e entrar na planilha de custos, exclua-o do Cadastro de itens (**✕**), para não aparecer duas vezes na busca. Os custeios que já usam o item continuam com o preço que têm.
- A lista mostra quem alterou cada item por último.

Sem a nuvem, o app ainda usa a planilha de cotações como antes: os itens são cadastrados nela e lidos em **Atualizar da planilha do Google**. O app lê a primeira aba, com este cabeçalho numa das 10 primeiras linhas:

| Descricao | Unidade | Valor da ultima analise | Data da última analise |
|---|---|---|---|
| PARAFUSO SEXTAVADO MAQ RI | CT | R$ 20,50 | 19/11/2026 |

## Itens montados

Um item avulso montado com matérias-primas e itens cotados pode ser salvo para ser usado de novo:

1. No custeio, abra o item avulso com **▸**, monte a composição e confira a **descrição** do item. A descrição é o nome com que ele vai ser salvo e encontrado.
2. Clique em **Salvar como item montado**.

- **Na busca do custeio**, o item aparece com a etiqueta **Montado**. Ao escolher, ele entra como item avulso já com a composição.
- **Preços:** o cadastro guarda só as peças e as quantidades. O preço de cada peça vem da planilha de custos ou dos itens cotados, então o item montado sempre usa os preços mais recentes.
- **Salvar de novo com o mesmo nome** troca a composição antiga pela nova (o app pergunta antes).
- **Peça que sumiu** da planilha de custos ou do cadastro aparece como "sem preço" no item montado.
- Em **Cadastro de itens → Itens montados** dá para ver as peças e o custo atual de cada um (clique na linha) e excluir.

## De onde vêm os números

- **Aba BD_Estruturas**: produto, código da matéria-prima, quantidade e valor da última compra.
- **Custo do produto**: soma de quantidade × valor (sem IPI). É o mesmo número da coluna "CUSTO" da planilha.
- **Cadastro de itens**: preço e data da última análise dos itens que ainda não foram comprados, e a composição dos itens montados.
- **Só matéria-prima**: a planilha não traz mão de obra nem outros custos. Lance esses valores como item avulso.
- **Descrição dos produtos**: vem das abas Aux e IR_Produção. Os produtos sem descrição podem receber uma dentro do custeio.

## Cuidado

Sem a nuvem, os custeios ficam guardados **no navegador deste computador**. Use **Meus custeios → Exportar cópia** de vez em quando. Se limpar os dados do navegador ou trocar de computador, use **Importar cópia** para recuperar tudo. Com a nuvem, uma **Exportar cópia** de vez em quando também é uma boa segurança a mais.

## Arquivos

| Arquivo | O que é |
|---|---|
| ObraCusto (atalho) | abre o app, com o ícone; vale só para esta pasta neste computador |
| Abrir ObraCusto.bat / Fechar ObraCusto.bat | abre o app de qualquer pasta / encerra o servidor do app |
| servidor.py | servidor local que o atalho liga escondido |
| index.html, app.js, estilo.css | o app |
| dados.js | preços e estruturas que vieram com o app (gerados da planilha de 22/10/2026) |
| importar.js | monta a base a partir da planilha (Google ou arquivo .xlsx) |
| google.js | login Google e leitura da planilha pela Google Sheets API |
| nuvem.js | custeios compartilhados no Firebase (login, banco, numeração, quem está com o custeio aberto); a configuração do Firebase fica aqui |
| firestore.rules | regras de acesso do banco, para colar no console do Firebase |
| exportar.js | gera a planilha de custeio no formato do modelo |
| modelo.js | o Modelo.xlsx guardado dentro do app, só com a formatação |
| Modelo.xlsx | o modelo original da exportação |
| manifest.webmanifest | nome e ícone do app para o navegador |
| ICONE.png, img/ | ícone original e as versões geradas dele (logo sem fundo, ícone quadrado, icone.ico do atalho) |
| lib/ | bibliotecas SheetJS (ler Excel) e JSZip (montar o Excel exportado) |
| ferramentas/ | `limpar-modelo.js` (refaz o modelo.js quando o Modelo.xlsx mudar) e `gerar-icones.py` (refaz as imagens quando o ICONE.png mudar) |

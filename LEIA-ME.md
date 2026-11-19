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

> **Custeios salvos:** abrir pelo atalho e abrir o index.html direto são endereços diferentes, e cada um guarda os seus custeios separados no navegador. Para levar custeios de um para outro:
> 1. No endereço antigo, use **Meus custeios → Exportar cópia**.
> 2. No novo, use **Meus custeios → Importar cópia**.

## Como fazer um custeio

1. Preencha cliente, obra e contato, para saber depois a que orçamento o custeio se refere.
2. Na busca, digite o código (ex.: `F900FDGF`) ou parte da descrição (ex.: `calefator mendoza`), ajuste a **Qtd** e tecle **Enter**.
3. Clique em **▸** para ver as matérias-primas de cada produto: quantidade por unidade, quantidade total, valor da última compra e IPI.
4. A aba **Matéria-prima total** soma as matérias-primas de todos os produtos.
5. O **Resumo do custeio** mostra o custo s/ IPI, o IPI e o custo c/ IPI. Em "Custo considerado", escolha qual deles vale como **custo total**.
6. **Referência para o orçamento**: com um markup, o app sugere um preço e mostra a margem. Para testar outro preço, digite o valor direto na coluna "Preço sug. unit.".
7. **Itens que nunca foram comprados** (e por isso não estão na planilha de custos): cadastre na planilha de cotações (veja [Itens cotados](#itens-cotados)). Eles aparecem na busca com a etiqueta **Cotado**.
8. **+ Item avulso** serve para custos fora das planilhas: frete, instalação, mão de obra etc. Ele pode ser usado de dois jeitos:
   - **Custo direto:** digite o custo unitário na linha do item.
   - **Montado com matérias-primas:** clique em **▸** no item avulso e use a busca que aparece embaixo para acrescentar matérias-primas e itens cotados, com a quantidade por unidade do item. O custo unitário passa a ser a soma deles, como num produto. Dá para mudar a quantidade de cada um ou tirar com **✕**. Se tirar todos, volta a valer o custo digitado.
   - **Para reaproveitar um item montado** em outros custeios (e para a equipe toda), clique em **Salvar estrutura na planilha de cotações**. Veja [Itens montados](#itens-montados).
9. **Imprimir custeio / salvar PDF** gera o relatório interno. Marque "Detalhar matérias-primas de cada produto" para incluir a lista de cada produto.
10. **Exportar para Excel (modelo)** gera um .xlsx no formato do Modelo.xlsx, com um bloco por produto (e por item avulso montado com matérias-primas): REF, produto, quantidade, subtotal sem e com IPI e a tabela de matérias-primas. Detalhes:
   - **Peso Liq. Kg** e **L x A x P (mm)** saem em branco, porque a planilha de custos não tem esses dados. Preencha no Excel.
   - Os valores são fórmulas. Se você mudar uma quantidade ou um preço no Excel, os subtotais se recalculam.
   - Matérias-primas avulsas, itens cotados e itens avulsos de custo direto (frete etc.) entram num bloco final **OUTROS ITENS**.
   - No fim vem a linha **TOTAL**, que soma subtotal × quantidade de cada bloco.

Tudo é salvo sozinho no navegador. Os custeios ficam em **Meus custeios**.

## Atualizar os preços

### Direto do Google Planilhas (recomendado)

Em **Base de preços**, clique em **Atualizar da planilha do Google** e entre com a **conta da empresa** que tem acesso às planilhas. O app lê as abas BD_Estruturas, Aux e IR_Produção da planilha de custos e a planilha de cotações, direto do Google:

- para ler, o app pede só permissão de **leitura**;
- a planilha de custos nunca é alterada;
- o app só grava na aba **Estruturas** da planilha de cotações, quando alguém clica em **Salvar estrutura na planilha de cotações**. Nessa hora o Google pede permissão de **edição** de planilhas;
- as planilhas continuam privadas.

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

O arquivo .xlsx traz só a planilha de custos. Os itens cotados e montados continuam os da última vez que o app leu a planilha de cotações pelo Google.

Custeios antigos mantêm os preços de quando foram feitos. Ao abrir um deles, uma faixa amarela oferece **Atualizar preços**.

## Itens cotados

Itens que foram pesquisados, mas nunca comprados, não estão na planilha de custos. Eles ficam numa planilha separada no Google, a **planilha de cotações**. O app lê a **primeira aba** dela, com este cabeçalho. Ele pode estar em qualquer uma das 10 primeiras linhas (por exemplo, com um título acima), e os itens vêm **embaixo** dele; linhas acima do cabeçalho são ignoradas:

| Descricao | Unidade | Valor da ultima analise | Data da última analise |
|---|---|---|---|
| PARAFUSO SEXTAVADO MAQ RI | CT | R$ 20,50 | 19/11/2026 |

- **Para cadastrar ou mudar um preço:** edite a planilha de cotações e, no app, clique em **Atualizar da planilha do Google**.
- **Na busca do custeio**, eles aparecem com a etiqueta **Cotado** e a data da análise.
- **IPI:** o valor da cotação entra igual no custo sem e com IPI.
- **Mesma descrição em duas linhas:** vale a de data mais recente.
- **Quando o item for comprado** e entrar na planilha de custos, apague a linha da planilha de cotações, para não aparecer duas vezes na busca.
- O link da planilha fica gravado no app (`googleCotacoes` em `GOOGLE_PADRAO`, no `app.js`) e pode ser trocado em **Base de preços → Configuração do acesso ao Google**.

## Itens montados

Um item avulso montado com matérias-primas e itens cotados pode ser salvo para ser usado de novo:

1. No custeio, abra o item avulso com **▸**, monte a composição e confira a **descrição** do item. A descrição é o nome com que ele vai ser salvo e encontrado.
2. Clique em **Salvar estrutura na planilha de cotações** e, na primeira vez, permita a **edição** das planilhas na janela do Google.
3. O app grava a composição na aba **Estruturas** da planilha de cotações (e cria a aba, se ela não existir), uma linha por peça:

| Item | Código | Descrição | Unidade | Quantidade | Origem | Salvo em |
|---|---|---|---|---|---|---|
| SUPORTE ESPECIAL | 123 | CHAPA AÇO | KG | 3 | Matéria-prima | 19/11/2026 |
| SUPORTE ESPECIAL | | PARAFUSO SEXTAVADO MAQ RI | CT | 4 | Cotado | 19/11/2026 |

- **Na busca do custeio**, o item aparece com a etiqueta **Montado**. Ao escolher, ele entra como item avulso já com a composição.
- **Preços:** a aba guarda só as peças e as quantidades. O preço de cada peça vem da planilha de custos ou da de cotações, então o item montado sempre usa os preços mais recentes.
- **Salvar de novo com o mesmo nome** troca a composição antiga pela nova (o app pergunta antes).
- **Peça que sumiu das planilhas** aparece como "sem preço" no item montado.
- Dá para corrigir a aba **Estruturas** direto na planilha. Depois clique em **Atualizar da planilha do Google** no app.

## De onde vêm os números

- **Aba BD_Estruturas**: produto, código da matéria-prima, quantidade e valor da última compra.
- **Custo do produto**: soma de quantidade × valor (sem IPI). É o mesmo número da coluna "CUSTO" da planilha.
- **Planilha de cotações**: preço e data da última análise dos itens que ainda não foram comprados.
- **Só matéria-prima**: a planilha não traz mão de obra nem outros custos. Lance esses valores como item avulso.
- **Descrição dos produtos**: vem das abas Aux e IR_Produção. Os produtos sem descrição podem receber uma dentro do custeio.

## Cuidado

Os custeios ficam guardados **no navegador deste computador**. Use **Meus custeios → Exportar cópia** de vez em quando. Se limpar os dados do navegador ou trocar de computador, use **Importar cópia** para recuperar tudo.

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
| exportar.js | gera a planilha de custeio no formato do modelo |
| modelo.js | o Modelo.xlsx guardado dentro do app, só com a formatação |
| Modelo.xlsx | o modelo original da exportação |
| manifest.webmanifest | nome e ícone do app para o navegador |
| ICONE.png, img/ | ícone original e as versões geradas dele (logo sem fundo, ícone quadrado, icone.ico do atalho) |
| lib/ | bibliotecas SheetJS (ler Excel) e JSZip (montar o Excel exportado) |
| ferramentas/ | `limpar-modelo.js` (refaz o modelo.js quando o Modelo.xlsx mudar) e `gerar-icones.py` (refaz as imagens quando o ICONE.png mudar) |

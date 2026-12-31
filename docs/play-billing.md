# Cosmic Sky — vendas pelo Google Play (app)

> Situação (31/12/2026): produtos criados e ativos pela conta de serviço; versão 1.0.3 (com faturamento) no **teste interno**, testada com compra; o AAB é gerado e enviado pelo workflow **Android — gerar e enviar AAB** e movido entre faixas pelo **Play — publicar versão numa faixa** (internal → production).

No app da Play, as compras usam o faturamento do Google Play (regra da loja). O site continua com Mercado Pago e Stripe.
O Google fica com **15%** de cada venda. O código já está pronto; faltam os passos abaixo, na ordem.

## 1. Perfil de pagamentos (comerciante)
Play Console → **Configuração → Perfil de pagamentos** (ou **Monetizar → Configuração de monetização**).
Crie o **perfil de comerciante** com os dados bancários onde quer receber. Sem ele, a Play não deixa criar produtos.

## 2. Criar os 14 produtos
Play Console → app → **Monetizar com o Google Play → Produtos → Produtos únicos** (ou "Produtos no app") → **Criar produto**.
Todos são produtos **únicos** (não "assinaturas": os planos não renovam sozinhos, igual ao site).
Use **exatamente** estes IDs (não dá para mudar depois). Em cada um: nome, descrição, preço em BRL, depois **Ativar**.
Em preço, defina o valor em reais e deixe a Play converter para os outros países (ou ajuste os principais).

| ID do produto | Nome | Descrição | Preço (BRL) |
|---|---|---|---|
| `natal` | Análise completa do Mapa Natal | Análise profunda e personalizada do seu mapa. | 14,90 |
| `sinastria` | Sinastria completa | Todas as áreas, sobreposição de casas e análise completa do casal. | 14,90 |
| `revolucao` | Revolução Solar do ano | Mapa do ano completo, comparador de cidades e análise completa. | 19,90 |
| `previsao30` | Previsão de 30 dias | Trânsitos dos próximos 30 dias, dia a dia, e análise completa do período. | 9,90 |
| `previsao90` | Previsão de 3 meses | Trânsitos dos próximos 3 meses, meses-chave e análise completa do período. | 14,90 |
| `previsao12` | Previsão de 12 meses | Trânsitos de 1 ano, meses-chave e análise completa. | 24,90 |
| `retorno_lunar` | Retorno Lunar · 12 meses | Todas as posições e aspectos de cada mês, por 1 ano. | 9,90 |
| `progressoes` | Progressões completas | Aspectos progredidos, arcos solares e marcos dos próximos 3 anos. | 9,90 |
| `astrocarto` | Astrocartografia completa | Análise de qualquer cidade do mundo e o que cada linha traz. | 9,90 |
| `pacote` | Pacote Aniversário | Revolução Solar + comparador de cidades + previsão de 12 meses. | 34,90 |
| `estrela_mensal` | Plano Estrela · 1 mês | Acesso Estrela por 30 dias, sem renovação automática. | 29,90 |
| `estrela_anual` | Plano Estrela · 1 ano | Acesso Estrela por 365 dias, sem renovação automática. | 239,00 |
| `cosmos_mensal` | Plano Cosmos · 1 mês | Acesso Cosmos por 30 dias, sem renovação automática. | 49,90 |
| `cosmos_anual` | Plano Cosmos · 1 ano | Acesso Cosmos por 365 dias, sem renovação automática. | 399,00 |

Se o Console pedir "opção de compra", use uma só, do tipo **compra** (não aluguel), e marque o produto como **consumível**/"pode ser comprado várias vezes" quando houver a opção.

## 3. Conta de serviço (o servidor confere cada compra com o Google)
1. https://console.cloud.google.com → crie (ou escolha) um projeto → **APIs e serviços → Biblioteca** → ative **Google Play Android Developer API**.
2. **IAM e administrador → Contas de serviço → Criar conta de serviço** (nome: `cosmic-sky-play`). Não precisa dar papel no Cloud.
3. Abra a conta criada → **Chaves → Adicionar chave → JSON**. Baixa um arquivo `.json`. **Não mande esse arquivo para ninguém.**
4. Play Console (tela inicial, fora do app) → **Usuários e permissões → Convidar novos usuários** → cole o e-mail da conta de serviço (termina em `iam.gserviceaccount.com`) → na aba **Apps**, adicione o Cosmic Sky com as permissões **Ver informações do app**, **Ver dados financeiros** e **Gerenciar pedidos e assinaturas** → **Convidar**.
5. GitHub → repositório → **Settings → Secrets and variables → Actions → New repository secret**:
   nome `GOOGLE_PLAY_SERVICE_ACCOUNT`, valor = **todo o conteúdo** do arquivo `.json` (abra no Bloco de Notas, copie e cole).
6. Avise o Claude para publicar as funções (ou rode o workflow **Supabase Functions** em Actions → Run workflow).

## 4. Nova versão do app (AAB) com o faturamento ligado
O app atual não tem o faturamento ativado. No PWABuilder (https://www.pwabuilder.com) → endereço do site → **Package for stores → Android → Generate package → Options**:
- **Package ID:** `com.cosmicsky.astrology` (o mesmo)
- **Version code:** `2` · **Version name:** `1.0.1`
- **Host / URL:** `cosmicsky.app` (o domínio novo, opcional; o arquivo de verificação já está lá)
- Ative **Google Play Billing** (em "All settings" / "Play billing")
- **Signing key:** "Use mine" → o mesmo `signing.keystore`, mesmo alias e senhas da primeira versão
Envie o `.aab` em **Teste fechado (alpha)** primeiro, teste, e depois **promova para Produção**.

## 5. Testar sem pagar
Play Console (tela inicial) → **Configurações → Testes de licença** → adicione o seu Gmail e o dos testadores.
Com essas contas, a compra no app mostra "Cartão de teste, sempre aprova" e nada é cobrado.

## 6. Painel
Rode `supabase/migrations/0005_vendas_play.sql` no SQL Editor do Supabase: as vendas da Play fora do Brasil passam a contar em dólares em "Vendas por canal".

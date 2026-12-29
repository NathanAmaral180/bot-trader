# Bot trader de estudo (só demo)

Nada aqui usa dinheiro real nem se conecta a uma conta. Tudo usa preços públicos e saldo fictício.

## Arquivos

| Arquivo | O que é |
|---|---|
| `painel.html` | Mesa de Treino: backtest visual, otimizador e teste em todas as moedas |
| `estudo.mjs` | Estuda o passado, escolhe a regra de cada bot (uma vez por mês) e gera `progresso.json` e `evolucao.html` |
| `demo-diario.mjs` | Roda os 4 bots ao vivo com dinheiro fictício, usando as regras do estudo |
| `relatorio.html` / `index.html` | Diário da Demo, gerado pelo script |
| `carteira-demo.json` | Estado da carteira fictícia (não apague, ou a demo recomeça) |
| `.github/workflows/demo-diaria.yml` | Faz o GitHub rodar a demo sozinho todo dia |
| `bot.mjs` | Primeira versão, de terminal |

## Colocar online (grátis, sem depender do seu PC)

O GitHub roda `demo-diario.mjs` todo dia às 21h30 (horário de Brasília) e publica o relatório num link.

### 1. Criar o repositório

1. Entre em https://github.com (crie uma conta se não tiver).
2. Clique em **New repository**.
3. Nome: `bot-trader`. Deixe **Public**, porque o GitHub Pages é grátis só para repositórios públicos. Os dados são fictícios, então não há problema.
4. **Não** marque "Add a README". Clique em **Create repository**.

### 2. Enviar os arquivos

No PowerShell, dentro da pasta destes arquivos, rode (troque `SEU-USUARIO` pelo seu usuário do GitHub):

```
git init -b main
git add painel.html demo-diario.mjs relatorio.html index.html carteira-demo.json bot.mjs LEIA-ME.md .github
git commit -m "Bot trader de estudo"
git remote add origin https://github.com/SEU-USUARIO/bot-trader.git
git push -u origin main
```

No primeiro `push`, o Windows abre uma janela para você entrar na sua conta do GitHub.

### 3. Ligar o site

1. No repositório, vá em **Settings → Pages**.
2. Em **Source**, escolha **Deploy from a branch**, branch `main`, pasta `/ (root)`, e clique em **Save**.
3. Em 1 a 2 minutos o link aparece no topo da página: `https://SEU-USUARIO.github.io/bot-trader/`

- O relatório fica nesse link.
- A Mesa de Treino fica em `.../bot-trader/painel.html`.

### 4. Testar o robô

1. Vá na aba **Actions** e clique em **Demo diária do bot**.
2. Clique em **Run workflow**.
3. Se ficar verde ✅, está funcionando. A partir daí ele roda sozinho todo dia.
4. Se ficar vermelho ❌, abra o erro e me mande o texto.

## Observações

- Se o repositório ficar 60 dias sem nenhuma alteração, o GitHub pausa os agendamentos. Como o robô salva o resultado todo dia, isso não deve acontecer. Se acontecer, a aba Actions mostra um botão para reativar.
- Os servidores do GitHub ficam nos EUA. Se a Binance bloquear, o script usa automaticamente outra fonte de preços pública (Binance US), com preços quase iguais.

## Rodar no seu PC (opcional)

Rodar a demo uma vez:

```
node demo-diario.mjs
```

Rodar o backtest de terminal:

```
node bot.mjs backtest
```

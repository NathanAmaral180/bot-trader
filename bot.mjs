// Bot trader de ESTUDO — só backtest e conta demo (dinheiro fictício).
// Não envia ordens para nenhuma corretora. Usa só dados públicos da Binance.
//
// Uso:
//   node bot.mjs backtest            -> testa a estratégia no histórico
//   node bot.mjs demo                -> roda "ao vivo" com saldo fictício
//   Opções: --par=BTCUSDT --tempo=1h --rapida=9 --lenta=21 --saldo=1000 --velas=1000

const args = Object.fromEntries(
  process.argv.slice(3).map((a) => a.replace(/^--/, '').split('='))
);
const MODO = process.argv[2] || 'backtest';
const CFG = {
  par: (args.par || 'BTCUSDT').toUpperCase(),
  tempo: args.tempo || '1h',          // 1m, 5m, 15m, 1h, 4h, 1d
  rapida: Number(args.rapida || 9),   // média móvel rápida
  lenta: Number(args.lenta || 21),    // média móvel lenta
  rsiPeriodo: 14,
  rsiMax: 70,                         // não compra se RSI acima disso (muito "esticado")
  saldo: Number(args.saldo || 1000),  // saldo inicial fictício em USDT
  velas: Math.min(Number(args.velas || 1000), 1000),
  taxa: 0.001,                        // 0,1% por operação (taxa típica de corretora)
};

const API = 'https://data-api.binance.vision/api/v3/klines';

async function buscarVelas(limit = CFG.velas) {
  const url = `${API}?symbol=${CFG.par}&interval=${CFG.tempo}&limit=${limit}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Erro ao buscar dados (${r.status}): ${await r.text()}`);
  const dados = await r.json();
  return dados.map((k) => ({ tempo: k[0], fechamento: Number(k[4]), fechada: k[6] < Date.now() }));
}

// ---------- Indicadores ----------
function media(valores, periodo, i) {
  if (i < periodo - 1) return null;
  let s = 0;
  for (let j = i - periodo + 1; j <= i; j++) s += valores[j];
  return s / periodo;
}

function rsi(valores, periodo, i) {
  if (i < periodo) return null;
  let ganho = 0, perda = 0;
  for (let j = i - periodo + 1; j <= i; j++) {
    const d = valores[j] - valores[j - 1];
    if (d > 0) ganho += d; else perda -= d;
  }
  if (perda === 0) return 100;
  return 100 - 100 / (1 + ganho / perda);
}

// ---------- Estratégia: cruzamento de médias + filtro de RSI ----------
// COMPRA quando a média rápida cruza para cima da lenta (e o RSI não está alto demais)
// VENDE quando a média rápida cruza para baixo da lenta
function sinal(precos, i) {
  const r0 = media(precos, CFG.rapida, i - 1), l0 = media(precos, CFG.lenta, i - 1);
  const r1 = media(precos, CFG.rapida, i), l1 = media(precos, CFG.lenta, i);
  if ([r0, l0, r1, l1].includes(null)) return 'esperar';
  const valorRsi = rsi(precos, CFG.rsiPeriodo, i);
  if (r0 <= l0 && r1 > l1 && valorRsi !== null && valorRsi < CFG.rsiMax) return 'comprar';
  if (r0 >= l0 && r1 < l1) return 'vender';
  return 'esperar';
}

// ---------- Carteira fictícia ----------
function novaCarteira() {
  return { usdt: CFG.saldo, moeda: 0, operacoes: [], precoEntrada: 0 };
}

function executar(c, acao, preco, tempo) {
  if (acao === 'comprar' && c.usdt > 0) {
    c.moeda = (c.usdt * (1 - CFG.taxa)) / preco;
    c.precoEntrada = preco;
    c.usdt = 0;
    c.operacoes.push({ tipo: 'COMPRA', preco, tempo });
    return true;
  }
  if (acao === 'vender' && c.moeda > 0) {
    c.usdt = c.moeda * preco * (1 - CFG.taxa);
    const resultado = (preco / c.precoEntrada - 1) * 100;
    c.moeda = 0;
    c.operacoes.push({ tipo: 'VENDA', preco, tempo, resultado });
    return true;
  }
  return false;
}

const patrimonio = (c, preco) => c.usdt + c.moeda * preco;
const fmt = (n) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const data = (t) => new Date(t).toLocaleString('pt-BR');

// ---------- Backtest ----------
async function backtest() {
  console.log(`\n📊 BACKTEST — ${CFG.par} | velas de ${CFG.tempo} | médias ${CFG.rapida}/${CFG.lenta}`);
  const velas = (await buscarVelas()).filter((v) => v.fechada);
  const precos = velas.map((v) => v.fechamento);
  const c = novaCarteira();
  let pico = CFG.saldo, quedaMax = 0;

  for (let i = 1; i < precos.length; i++) {
    executar(c, sinal(precos, i), precos[i], velas[i].tempo);
    const p = patrimonio(c, precos[i]);
    pico = Math.max(pico, p);
    quedaMax = Math.max(quedaMax, (pico - p) / pico);
  }

  const ultimo = precos.at(-1);
  const final = patrimonio(c, ultimo);
  const holdFinal = (CFG.saldo * (1 - CFG.taxa)) / precos[0] * ultimo;
  const vendas = c.operacoes.filter((o) => o.tipo === 'VENDA');
  const ganhas = vendas.filter((o) => o.resultado > 0).length;

  console.log(`Período: ${data(velas[0].tempo)} → ${data(velas.at(-1).tempo)}`);
  console.log(`\nSaldo inicial (fictício):  US$ ${fmt(CFG.saldo)}`);
  console.log(`Saldo final do bot:        US$ ${fmt(final)}  (${fmt((final / CFG.saldo - 1) * 100)}%)`);
  console.log(`Só comprar e segurar:      US$ ${fmt(holdFinal)}  (${fmt((holdFinal / CFG.saldo - 1) * 100)}%)`);
  console.log(`Maior queda do patrimônio: ${fmt(quedaMax * 100)}%`);
  console.log(`Operações fechadas:        ${vendas.length} (${ganhas} com lucro, ${vendas.length - ganhas} com prejuízo)`);
  if (vendas.length) console.log(`Taxa de acerto:            ${fmt((ganhas / vendas.length) * 100)}%`);

  console.log('\nÚltimas operações:');
  for (const o of c.operacoes.slice(-6)) {
    const extra = o.tipo === 'VENDA' ? `  → ${o.resultado >= 0 ? '+' : ''}${fmt(o.resultado)}%` : '';
    console.log(`  ${data(o.tempo)}  ${o.tipo.padEnd(6)} a US$ ${fmt(o.preco)}${extra}`);
  }
  if (final < CFG.saldo) console.log('\n❌ O bot PERDEU dinheiro neste período.');
  console.log(final > holdFinal
    ? 'Ele foi melhor que "comprar e segurar". Teste outros períodos antes de confiar!'
    : '⚠️  Ele foi pior que simplesmente "comprar e segurar".');
  console.log('Lembrete: resultado passado não garante resultado futuro.\n');
}

// ---------- Demo ao vivo (dinheiro fictício) ----------
const MS = { '1m': 6e4, '5m': 3e5, '15m': 9e5, '1h': 36e5, '4h': 144e5, '1d': 864e5 };

async function demo() {
  console.log(`\n🧪 MODO DEMO — ${CFG.par} | velas de ${CFG.tempo} | saldo fictício US$ ${fmt(CFG.saldo)}`);
  console.log('Nenhuma ordem real é enviada. Ctrl+C para parar.\n');
  const c = novaCarteira();
  let ultimaVela = 0;

  const passo = async () => {
    try {
      const velas = (await buscarVelas(CFG.lenta + CFG.rsiPeriodo + 5)).filter((v) => v.fechada);
      const atual = velas.at(-1);
      if (atual.tempo === ultimaVela) return;
      ultimaVela = atual.tempo;
      const precos = velas.map((v) => v.fechamento);
      const acao = sinal(precos, precos.length - 1);
      const fez = executar(c, acao, atual.fechamento, atual.tempo);
      const p = patrimonio(c, atual.fechamento);
      console.log(
        `${new Date().toLocaleTimeString('pt-BR')}  preço US$ ${fmt(atual.fechamento)}  ` +
        `sinal: ${acao}${fez ? ' ✔ executado' : ''}  |  patrimônio US$ ${fmt(p)} (${fmt((p / CFG.saldo - 1) * 100)}%)`
      );
    } catch (e) {
      console.log('Falha ao buscar preço, tentando de novo no próximo ciclo:', e.message);
    }
  };

  await passo();
  setInterval(passo, Math.min(MS[CFG.tempo] || 6e4, 6e4));
}

if (MODO === 'demo') demo();
else if (MODO === 'backtest') backtest().catch((e) => console.error('Erro:', e.message));
else console.log('Use: node bot.mjs backtest   ou   node bot.mjs demo');

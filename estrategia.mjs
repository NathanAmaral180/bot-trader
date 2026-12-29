// Regras das estratégias, usadas pelo estudo (estudo.mjs) e pela demo (demo-diario.mjs).
// Cada "família" de regra vem de um método conhecido de livros e artigos (veja LIVROS).

export const TAXA = 0.001;               // 0,1% por operação
export const DIA = 86400000;             // um dia em milissegundos
export const MOEDAS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT'];

const FONTES = [
  'https://data-api.binance.vision/api/v3/klines',
  'https://api.binance.com/api/v3/klines',
  'https://api.binance.us/api/v3/klines',
];

// Busca velas diárias. Com `dias` > 1000 faz várias páginas.
export async function buscarVelas(par, dias = 300) {
  const agora = Date.now();
  let fim = agora, todas = [];
  while (todas.length < dias) {
    const limite = Math.min(1000, dias - todas.length);
    let r = null, erro;
    for (const f of FONTES) {
      try {
        const resp = await fetch(`${f}?symbol=${par}&interval=1d&limit=${limite}&endTime=${fim}`);
        if (resp.ok) { r = await resp.json(); break; }
        erro = `${f} respondeu ${resp.status}`;
      } catch (e) { erro = `${f}: ${e.message}`; }
    }
    if (!r) throw new Error(`${par}: nenhuma fonte de preço respondeu (${erro})`);
    if (!r.length) break;
    todas = r.concat(todas);
    fim = r[0][0] - 1;
    if (r.length < limite) break;
  }
  const velas = todas.map((k) => ({ t: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], fechada: k[6] < agora }));
  return { fechadas: velas.filter((v) => v.fechada), agora: velas.at(-1).close };
}

// Índice de Medo e Ganância (0 = medo extremo, 100 = ganância extrema), um valor por dia desde 2018.
// Fonte: alternative.me. Mede o humor das pessoas no mercado de cripto.
export async function buscarHumor() {
  const r = await fetch('https://api.alternative.me/fng/?limit=0&format=json');
  if (!r.ok) throw new Error(`Índice de Medo e Ganância respondeu ${r.status}`);
  const d = (await r.json()).data;
  return new Map(d.map((x) => [new Date(x.timestamp * 1000).toISOString().slice(0, 10), +x.value]));
}
// Grava o humor do dia em cada vela (v.fg)
export function anexarHumor(velas, humor) {
  for (const v of velas) v.fg = humor.get(new Date(v.t).toISOString().slice(0, 10)) ?? null;
  return velas;
}

// ---------- Indicadores (com cache por série de velas) ----------
function mediaMovel(v, p) {
  const out = Array(v.length).fill(null); let s = 0;
  for (let i = 0; i < v.length; i++) { s += v[i]; if (i >= p) s -= v[i - p]; if (i >= p - 1) out[i] = s / p; }
  return out;
}
function mediaExp(v, p) {
  const out = Array(v.length).fill(null), k = 2 / (p + 1); let e = null;
  for (let i = 0; i < v.length; i++) { if (v[i] == null) continue; e = e == null ? v[i] : v[i] * k + e * (1 - k); out[i] = e; }
  return out;
}
function desvio(v, p, med) {
  return v.map((_, i) => {
    if (med[i] == null) return null;
    let s = 0; for (let j = i - p + 1; j <= i; j++) s += (v[j] - med[i]) ** 2;
    return Math.sqrt(s / p);
  });
}
function rsi(v, p = 14) {
  const out = Array(v.length).fill(null);
  for (let i = p; i < v.length; i++) {
    let g = 0, l = 0;
    for (let j = i - p + 1; j <= i; j++) { const d = v[j] - v[j - 1]; d > 0 ? g += d : l -= d; }
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}
export function indicadores(velas) {
  if (velas._ind) return velas._ind;
  const precos = velas.map((v) => v.close);
  const cM = {}, cMax = {}, cMin = {}, cMacd = {}, cBol = {};
  const extremo = (n, campo, fn) => velas.map((_, i) => {
    if (i < n) return null;
    let x = velas[i - n][campo];
    for (let j = i - n + 1; j < i; j++) x = fn(x, velas[j][campo]);
    return x;
  });
  Object.defineProperty(velas, '_ind', { enumerable: false, value: {
    rsi: rsi(precos), m200: mediaMovel(precos, 200),
    media: (p) => cM[p] || (cM[p] = mediaMovel(precos, p)),
    maxima: (n) => cMax[n] || (cMax[n] = extremo(n, 'high', Math.max)),
    minima: (n) => cMin[n] || (cMin[n] = extremo(n, 'low', Math.min)),
    macd: (r, l, s) => cMacd[`${r}-${l}-${s}`] || (cMacd[`${r}-${l}-${s}`] = (() => {
      const er = mediaExp(precos, r), el = mediaExp(precos, l);
      const linha = precos.map((_, i) => (i >= l ? er[i] - el[i] : null));
      return { linha, sinal: mediaExp(linha, s) };
    })()),
    bollinger: (n, k) => cBol[`${n}-${k}`] || (cBol[`${n}-${k}`] = (() => {
      const m = mediaMovel(precos, n), d = desvio(precos, n, m);
      return { meio: m, baixo: m.map((x, i) => (x == null ? null : x - k * d[i])), alto: m.map((x, i) => (x == null ? null : x + k * d[i])) };
    })()),
  } });
  return velas._ind;
}

// Padrões de vela (Steve Nison, 1991)
function engolfoDeAlta(velas, i) {
  const a = velas[i - 1], b = velas[i];
  return a.close < a.open && b.close > b.open && b.close >= a.open && b.open <= a.close;
}
function martelo(velas, i) {
  const v = velas[i], corpo = Math.abs(v.close - v.open), baixo = Math.min(v.open, v.close) - v.low, alto = v.high - Math.max(v.open, v.close);
  return i >= 5 && corpo > 0 && baixo >= 2 * corpo && alto <= corpo * 0.6 && v.close < velas[i - 5].close;
}

// ---------- Uma vela de decisão ----------
// carteira: { usdt, moeda, entrada, topo, tEntrada, regra }. Chama aoOperar({ tipo, preco, res }) quando opera.
// Quem comprou com uma regra vende com a mesma regra: trocar de regra só vale para as compras novas.
// `regraAtual` pode ser null (bot parado): ele não compra, mas continua cuidando do que já tem.
export function passo(carteira, velas, i, regraAtual, aoOperar) {
  const c = carteira.moeda > 0 ? (carteira.regra || regraAtual) : regraAtual;
  if (!c) return;
  const ind = indicadores(velas), v = velas[i], p = v.close, r = ind.rsi, e = c.estrategia;
  const resultado = (saida) => ((saida / carteira.entrada) * (1 - TAXA) ** 2 - 1) * 100;
  const vender = (preco, tipo) => {
    carteira.usdt = carteira.moeda * preco * (1 - TAXA);
    aoOperar({ tipo, preco, res: resultado(preco) });
    carteira.moeda = 0; carteira.regra = null;
  };
  if (carteira.moeda > 0) {
    const nivelMovel = carteira.topo * (1 - c.movel);
    let sair = false;
    if (e === 'medias') { const mr = ind.media(c.rapida), ml = ind.media(c.lenta); sair = mr[i - 1] != null && mr[i - 1] >= ml[i - 1] && mr[i] < ml[i]; }
    else if (e === 'reversao') sair = r[i] != null && r[i] > c.rsiVenda;
    else if (e === 'rompimento') { const minN = ind.minima(Math.max(2, Math.floor(c.janela / 2))); sair = minN[i] != null && p < minN[i]; }
    else if (e === 'momentum') sair = i >= c.olhar && p < velas[i - c.olhar].close;
    else if (e === 'macd') { const m = ind.macd(c.mRap, c.mLen, 9); sair = m.linha[i] != null && m.linha[i] < m.sinal[i]; }
    else if (e === 'bollinger') { const b = ind.bollinger(20, c.bk); sair = (c.bSaida === 'meio' ? b.meio[i] : b.alto[i]) != null && p > (c.bSaida === 'meio' ? b.meio[i] : b.alto[i]); }
    else if (e === 'velas') sair = v.t - carteira.tEntrada >= c.segurar * DIA;
    else if (e === 'humor') sair = v.fg != null && v.fg >= c.fgVenda;
    if (c.stop > 0 && v.low <= carteira.entrada * (1 - c.stop)) vender(Math.min(v.open, carteira.entrada * (1 - c.stop)), 'STOP');
    else if (c.movel > 0 && v.low <= nivelMovel) vender(Math.min(v.open, nivelMovel), 'STOP');
    else if (c.alvo > 0 && v.high >= carteira.entrada * (1 + c.alvo)) vender(Math.max(v.open, carteira.entrada * (1 + c.alvo)), 'ALVO');
    else if (sair) vender(p, 'VENDA');
    else carteira.topo = Math.max(carteira.topo, v.high);
    return;
  }
  const aFavor = !c.tendencia || (ind.m200[i] != null && p > ind.m200[i]);
  if (!aFavor) return;
  let entrar = false;
  if (e === 'medias') {
    const mr = ind.media(c.rapida), ml = ind.media(c.lenta);
    entrar = mr[i - 1] != null && ml[i - 1] != null && mr[i - 1] <= ml[i - 1] && mr[i] > ml[i] && r[i] != null && r[i] < c.rsiMax;
  } else if (e === 'rompimento') { const maxN = ind.maxima(c.janela); entrar = maxN[i] != null && p > maxN[i]; }
  else if (e === 'reversao') entrar = r[i - 1] != null && r[i - 1] < c.rsiCompra && r[i] >= c.rsiCompra;
  else if (e === 'momentum') entrar = i > c.olhar && velas[i - 1].close <= velas[i - 1 - c.olhar].close && p > velas[i - c.olhar].close;
  else if (e === 'macd') { const m = ind.macd(c.mRap, c.mLen, 9); entrar = m.linha[i - 1] != null && m.sinal[i - 1] != null && m.linha[i - 1] <= m.sinal[i - 1] && m.linha[i] > m.sinal[i]; }
  else if (e === 'bollinger') { const b = ind.bollinger(20, c.bk); entrar = b.baixo[i - 1] != null && velas[i - 1].close < b.baixo[i - 1] && p > b.baixo[i]; }
  else if (e === 'velas') entrar = i >= 1 && (c.padrao === 'engolfo' ? engolfoDeAlta(velas, i) : martelo(velas, i));
  else if (e === 'humor') entrar = v.fg != null && v.fg <= c.fgCompra;
  if (entrar) {
    carteira.moeda = carteira.usdt * (1 - TAXA) / p; carteira.entrada = p; carteira.topo = p; carteira.tEntrada = v.t; carteira.regra = c; carteira.usdt = 0;
    aoOperar({ tipo: 'COMPRA', preco: p });
  }
}

// Simula de `de` até `ate` (exclusivo). Começa e termina sem posição aberta.
// Se `diario` for uma lista, cada venda é anotada nela ({ t, res }).
export function simular(velas, c, de, ate, diario) {
  const cart = { usdt: 1000, moeda: 0, entrada: 0, topo: 0, tEntrada: 0, regra: null };
  let pico = 1000, queda = 0, fechadas = 0, ganhas = 0;
  for (let i = Math.max(de, 1); i < ate; i++) {
    passo(cart, velas, i, c, (o) => {
      if (o.res == null) return;
      fechadas++; if (o.res > 0) ganhas++;
      if (diario) diario.push({ t: velas[i].t, res: o.res });
    });
    const total = cart.usdt + cart.moeda * velas[i].close;
    pico = Math.max(pico, total); queda = Math.max(queda, (pico - total) / pico);
  }
  const final = cart.usdt + cart.moeda * velas[ate - 1].close * (cart.moeda ? 1 - TAXA : 1);
  return { lucro: (final / 1000 - 1) * 100, fechadas, ganhas, acerto: fechadas ? ganhas / fechadas * 100 : null, queda: queda * 100 };
}

export const nota = (s) => s.lucro - s.queda * 0.5;   // lucro, penalizando quedas grandes

// ---------- Todas as regras que os bots podem testar ----------
export function combinacoes() {
  const lista = [], protecoes = [];
  for (const stop of [0, 0.02, 0.04]) for (const alvo of [0, 0.015, 0.03, 0.05])
    for (const movel of [0, 0.03, 0.06]) for (const tendencia of [false, true])
      protecoes.push({ stop, alvo, movel, tendencia });
  const base = { rapida: 9, lenta: 21, rsiMax: 70, rsiCompra: 30, rsiVenda: 60, janela: 10 };
  const add = (variacoes) => { for (const v of variacoes) for (const p of protecoes) lista.push({ ...base, ...p, ...v }); };
  add([[5, 20], [9, 21], [12, 26], [20, 50]].map(([rapida, lenta]) => ({ estrategia: 'medias', rapida, lenta })));
  add([25, 30, 35].flatMap((rsiCompra) => [50, 60, 70].map((rsiVenda) => ({ estrategia: 'reversao', rsiCompra, rsiVenda }))));
  add([10, 20, 40, 55].map((janela) => ({ estrategia: 'rompimento', janela })));
  // novas famílias, tiradas de livros e artigos
  add([30, 60, 90].map((olhar) => ({ estrategia: 'momentum', olhar })));
  add([[12, 26], [8, 17]].map(([mRap, mLen]) => ({ estrategia: 'macd', mRap, mLen })));
  add([2, 2.5].flatMap((bk) => ['meio', 'alto'].map((bSaida) => ({ estrategia: 'bollinger', bk, bSaida }))));
  add(['engolfo', 'martelo'].flatMap((padrao) => [5, 10].map((segurar) => ({ estrategia: 'velas', padrao, segurar }))));
  add([15, 20, 25, 30].flatMap((fgCompra) => [50, 60, 75].map((fgVenda) => ({ estrategia: 'humor', fgCompra, fgVenda }))));
  return lista;
}

// A estratégia fixa que o painel escolheu em 30/11/2026 (para comparação)
export const FIXA = { rapida: 9, lenta: 21, rsiMax: 70, rsiCompra: 30, rsiVenda: 60,
  estrategia: 'rompimento', janela: 10, stop: 0.02, alvo: 0, movel: 0, tendencia: true };

// De onde veio cada família de regra
export const LIVROS = {
  rompimento: { livro: 'Regra das Tartarugas', autor: 'Richard Dennis, 1983', ideia: 'comprar quando o preço rompe a máxima dos últimos dias e seguir a onda' },
  momentum: { livro: 'Momentum de série temporal', autor: 'Moskowitz, Ooi e Pedersen, 2012', ideia: 'ficar comprado enquanto o preço está acima de onde estava semanas atrás' },
  medias: { livro: 'Cruzamento de médias', autor: 'um dos métodos mais antigos da análise técnica', ideia: 'comprar quando a média curta do preço passa por cima da longa' },
  macd: { livro: 'MACD', autor: 'Gerald Appel, fim dos anos 1970', ideia: 'comprar quando a força da alta passa a crescer mais rápido que a média dela' },
  reversao: { livro: 'Índice de Força Relativa (RSI)', autor: 'J. Welles Wilder, 1978', ideia: 'medir se uma queda foi forte demais e comprar na volta' },
  bollinger: { livro: 'Bandas de Bollinger', autor: 'John Bollinger, anos 1980', ideia: 'comprar quando o preço sai muito abaixo do normal e volta para dentro da faixa' },
  velas: { livro: 'Padrões de velas japonesas', autor: 'Steve Nison, 1991', ideia: 'comprar quando aparece um desenho de vela que costuma marcar o fim de uma queda' },
  humor: { livro: 'Índice de Medo e Ganância', autor: 'a ideia de Warren Buffett de “ter medo quando os outros são gananciosos”', ideia: 'comprar quando a maioria das pessoas está com medo e vender quando fica eufórica' },
};

// Os bots da equipe: cada um pode usar só as famílias do seu caminho
export const BOTS = [
  { id: 'surfista', nome: 'Surfista', cor: '#ff8a4c', familias: ['rompimento', 'momentum'],
    ideia: 'Segue a tendência: compra quando o preço bate a máxima recente ou ganha força.' },
  { id: 'cruzador', nome: 'Cruzador', cor: '#4cc3ff', familias: ['medias', 'macd'],
    ideia: 'Usa médias do preço: compra quando a média curta passa por cima da longa.' },
  { id: 'pechincheiro', nome: 'Pechincheiro', cor: '#b78cff', familias: ['reversao', 'bollinger', 'velas'],
    ideia: 'Compra depois de quedas fortes, apostando que o preço volta.' },
  { id: 'leitor', nome: 'Leitor', cor: '#ff7eb6', familias: ['humor'],
    ideia: 'Estuda o humor das pessoas: compra no medo e vende na euforia.' },
];
// Fatia do dinheiro da equipe por posição no ranking dos últimos 3 meses
export const PESOS = [0.4, 0.3, 0.2, 0.1];

const pctTxt = (x) => String(+(x * 100).toFixed(1)).replace('.', ',') + '%';
// Descrição em português simples
export function descrever(c) {
  const e = c.estrategia;
  const regra = e === 'rompimento' ? `Compra quando o preço passa da máxima dos últimos ${c.janela} dias`
    : e === 'medias' ? `Compra quando a média de ${c.rapida} dias passa por cima da média de ${c.lenta} dias`
    : e === 'reversao' ? `Compra quando o preço para de cair (RSI volta acima de ${c.rsiCompra}) e vende quando ele se recupera (RSI acima de ${c.rsiVenda})`
    : e === 'momentum' ? `Compra quando o preço fica acima de onde estava ${c.olhar} dias atrás e vende quando cai abaixo`
    : e === 'macd' ? `Compra quando o MACD (${c.mRap}/${c.mLen}) cruza para cima da sua linha de sinal e vende no cruzamento para baixo`
    : e === 'bollinger' ? `Compra quando o preço volta para dentro da Banda de Bollinger de baixo (${String(c.bk).replace('.', ',')} desvios) e vende ao passar da ${c.bSaida === 'meio' ? 'linha do meio' : 'banda de cima'}`
    : e === 'velas' ? `Compra quando aparece um ${c.padrao === 'engolfo' ? 'engolfo de alta' : 'martelo depois de queda'} e vende ${c.segurar} dias depois`
    : `Compra quando o Índice de Medo e Ganância cai para ${c.fgCompra} ou menos (medo) e vende quando sobe para ${c.fgVenda} ou mais`;
  const prot = [];
  if (c.tendencia) prot.push('só compra se a moeda estiver subindo no longo prazo');
  if (c.stop) prot.push(`vende se cair ${pctTxt(c.stop)} do preço de compra`);
  if (c.movel) prot.push(`vende se cair ${pctTxt(c.movel)} do ponto mais alto`);
  if (c.alvo) prot.push(`embolsa o lucro em +${pctTxt(c.alvo)}`);
  return regra + (prot.length ? '; ' + prot.join('; ') : '') + '.';
}
export const chave = (c) => JSON.stringify([c.estrategia, c.rapida, c.lenta, c.rsiCompra, c.rsiVenda, c.janela, c.olhar, c.mRap, c.mLen,
  c.bk, c.bSaida, c.padrao, c.segurar, c.fgCompra, c.fgVenda, c.stop, c.alvo, c.movel, c.tendencia]);

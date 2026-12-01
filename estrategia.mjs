// Regras da estratégia, usadas pelo estudo (estudo.mjs) e pela demo (demo-diario.mjs).
// Mesma lógica da Mesa de Treino (painel.html).

export const TAXA = 0.001;               // 0,1% por operação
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

// ---------- Indicadores (com cache por série de velas) ----------
function mediaMovel(v, p) {
  const out = Array(v.length).fill(null); let s = 0;
  for (let i = 0; i < v.length; i++) { s += v[i]; if (i >= p) s -= v[i - p]; if (i >= p - 1) out[i] = s / p; }
  return out;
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
  const cM = {}, cMax = {}, cMin = {};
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
  } });
  return velas._ind;
}

// ---------- Uma vela de decisão ----------
// carteira: { usdt, moeda, entrada, topo }. Chama aoOperar({ tipo, preco, res }) quando opera.
export function passo(carteira, velas, i, c, aoOperar) {
  const ind = indicadores(velas), v = velas[i], p = v.close, r = ind.rsi;
  const resultado = (saida) => ((saida / carteira.entrada) * (1 - TAXA) ** 2 - 1) * 100;
  const vender = (preco, tipo) => {
    carteira.usdt = carteira.moeda * preco * (1 - TAXA);
    aoOperar({ tipo, preco, res: resultado(preco) });
    carteira.moeda = 0;
  };
  if (carteira.moeda > 0) {
    const mr = ind.media(c.rapida), ml = ind.media(c.lenta);
    const minN = c.estrategia === 'rompimento' ? ind.minima(Math.max(2, Math.floor(c.janela / 2))) : null;
    const nivelMovel = carteira.topo * (1 - c.movel);
    if (c.stop > 0 && v.low <= carteira.entrada * (1 - c.stop)) vender(Math.min(v.open, carteira.entrada * (1 - c.stop)), 'STOP');
    else if (c.movel > 0 && v.low <= nivelMovel) vender(Math.min(v.open, nivelMovel), 'STOP');
    else if (c.alvo > 0 && v.high >= carteira.entrada * (1 + c.alvo)) vender(Math.max(v.open, carteira.entrada * (1 + c.alvo)), 'ALVO');
    else if (c.estrategia === 'medias' && mr[i - 1] != null && mr[i - 1] >= ml[i - 1] && mr[i] < ml[i]) vender(p, 'VENDA');
    else if (c.estrategia === 'reversao' && r[i] != null && r[i] > c.rsiVenda) vender(p, 'VENDA');
    else if (minN && minN[i] != null && p < minN[i]) vender(p, 'VENDA');
    else carteira.topo = Math.max(carteira.topo, v.high);
    return;
  }
  const aFavor = !c.tendencia || (ind.m200[i] != null && p > ind.m200[i]);
  if (!aFavor) return;
  let entrar = false;
  if (c.estrategia === 'medias') {
    const mr = ind.media(c.rapida), ml = ind.media(c.lenta);
    entrar = mr[i - 1] != null && ml[i - 1] != null && mr[i - 1] <= ml[i - 1] && mr[i] > ml[i] && r[i] != null && r[i] < c.rsiMax;
  } else if (c.estrategia === 'rompimento') {
    const maxN = ind.maxima(c.janela);
    entrar = maxN[i] != null && p > maxN[i];
  } else entrar = r[i - 1] != null && r[i - 1] < c.rsiCompra && r[i] >= c.rsiCompra;
  if (entrar) {
    carteira.moeda = carteira.usdt * (1 - TAXA) / p; carteira.entrada = p; carteira.topo = p; carteira.usdt = 0;
    aoOperar({ tipo: 'COMPRA', preco: p });
  }
}

// Simula de `de` até `ate` (exclusivo). Começa e termina sem posição aberta.
// Se `diario` for uma lista, cada venda é anotada nela ({ t, res }).
export function simular(velas, c, de, ate, diario) {
  const cart = { usdt: 1000, moeda: 0, entrada: 0, topo: 0 };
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

export function combinacoes() {
  const lista = [], protecoes = [];
  for (const stop of [0, 0.02, 0.04]) for (const alvo of [0, 0.015, 0.03, 0.05])
    for (const movel of [0, 0.03, 0.06]) for (const tendencia of [false, true])
      protecoes.push({ stop, alvo, movel, tendencia });
  const base = { rapida: 9, lenta: 21, rsiMax: 70, rsiCompra: 30, rsiVenda: 60, janela: 10 };
  for (const [rapida, lenta] of [[5, 20], [9, 21], [12, 26], [20, 50]]) for (const p of protecoes)
    lista.push({ ...base, ...p, estrategia: 'medias', rapida, lenta });
  for (const rsiCompra of [25, 30, 35]) for (const rsiVenda of [50, 60, 70]) for (const p of protecoes)
    lista.push({ ...base, ...p, estrategia: 'reversao', rsiCompra, rsiVenda });
  for (const janela of [10, 20, 40, 55]) for (const p of protecoes)
    lista.push({ ...base, ...p, estrategia: 'rompimento', janela });
  return lista;
}

// A estratégia fixa que o painel escolheu em 30/11/2026 (para comparação)
export const FIXA = { rapida: 9, lenta: 21, rsiMax: 70, rsiCompra: 30, rsiVenda: 60,
  estrategia: 'rompimento', janela: 10, stop: 0.02, alvo: 0, movel: 0, tendencia: true };

// Os 3 bots da equipe: cada um só pode usar a sua família de estratégia
export const BOTS = [
  { id: 'surfista', nome: 'Surfista', cor: '#e0a84a', familia: 'rompimento',
    ideia: 'Compra quando o preço bate a máxima recente e vai junto com a alta.' },
  { id: 'cruzador', nome: 'Cruzador', cor: '#5b9bd5', familia: 'medias',
    ideia: 'Compra quando a média curta do preço passa por cima da média longa.' },
  { id: 'pechincheiro', nome: 'Pechincheiro', cor: '#c792ea', familia: 'reversao',
    ideia: 'Compra depois de uma queda forte, apostando que o preço volta.' },
];
// Fatia do dinheiro da equipe por posição no ranking dos últimos 3 meses
export const PESOS = [0.5, 0.3, 0.2];

const pctTxt = (x) => String(+(x * 100).toFixed(1)).replace('.', ',') + '%';
// Descrição em português simples
export function descrever(c) {
  const regra = c.estrategia === 'rompimento' ? `Compra quando o preço passa da máxima dos últimos ${c.janela} dias`
    : c.estrategia === 'medias' ? `Compra quando a média de ${c.rapida} dias passa por cima da média de ${c.lenta} dias`
    : `Compra quando o preço para de cair (RSI volta acima de ${c.rsiCompra}) e vende quando ele se recupera (RSI acima de ${c.rsiVenda})`;
  const prot = [];
  if (c.tendencia) prot.push('só compra se a moeda estiver subindo no longo prazo');
  if (c.stop) prot.push(`vende se cair ${pctTxt(c.stop)} do preço de compra`);
  if (c.movel) prot.push(`vende se cair ${pctTxt(c.movel)} do ponto mais alto`);
  if (c.alvo) prot.push(`embolsa o lucro em +${pctTxt(c.alvo)}`);
  return regra + (prot.length ? '; ' + prot.join('; ') : '') + '.';
}
export const chave = (c) => JSON.stringify([c.estrategia, c.rapida, c.lenta, c.rsiCompra, c.rsiVenda, c.janela, c.stop, c.alvo, c.movel, c.tendencia]);

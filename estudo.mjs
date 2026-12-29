// Estudo da equipe de bots (aprendizado contínuo, sem ver o futuro).
//
// São 4 bots, cada um com um caminho (família de estratégia) diferente. Todo mês:
//  1. Cada bot estuda os 365 dias anteriores e escolhe a melhor regra DENTRO do seu caminho.
//  2. A equipe divide o dinheiro: quem foi melhor nos últimos 3 meses recebe 40%, o 2º 30%, o 3º 20%, o 4º 10%.
//     Assim o caminho que está dando certo "puxa" mais dinheiro, mas nenhum bot para de explorar.
//  3. Todos operam o mês seguinte sem conhecer o futuro. Depois avança um mês e repete.
//
// O estudo funciona igual à demo ao vivo: as compras continuam abertas quando o mês vira, a regra só muda
// na virada do mês (de 30 dias, contados a partir de INICIO) e o dinheiro é conferido todos os dias.
//
// Gera progresso.json (usado pela demo) e evolucao.html.  Uso: node estudo.mjs

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOEDAS, BOTS, PESOS, TAXA, DIA, buscarVelas, buscarHumor, anexarHumor, passo, simular, nota, combinacoes, descrever, chave } from './estrategia.mjs';

const PASTA = dirname(fileURLToPath(import.meta.url));
const ARQ = join(PASTA, 'progresso.json');
const VERS = join(PASTA, 'versoes.json');
// Cada mudança grande nos bots vira uma "versão", para comparar se melhorou ou piorou
const VERSAO = { id: 'v4', nome: 'Estudo igual à vida real',
  descricao: 'Mesmos bots e mesmas regras da versão 3. Agora quem compra com uma regra vende com a mesma regra, a regra só muda uma vez por mês e o estudo funciona igual à demo ao vivo.' };
const SO_TESTE = !!process.env.TESTE;   // TESTE=1 só mostra o resultado, sem gravar nada
const PAG = join(PASTA, 'evolucao.html');
const JANELA = +(process.env.JANELA || 3);
const ESCOLHA = process.env.ESCOLHA || 'ano';           // testado: 'trimestres' piorou (veja versoes.json)
const MARGEM = +(process.env.MARGEM ?? 0);            // testado: 1 piorou um pouco
const SIMPLES = process.env.SIMPLES !== '0';          // versão 3: regras simples
const TREINO = 365, TESTE = 30, AQUEC = 200, INICIAL = 1000;
const INICIO = Date.parse('2022-07-08T00:00:00Z');    // data fixa: assim os meses do estudo não mudam de lugar a cada dia

const data = (t) => new Date(t).toISOString().slice(0, 10);

// Divide o dinheiro conforme o resultado somado dos últimos 3 meses
function calcularPesos(ultimos) {
  if (ultimos.length < JANELA) return Object.fromEntries(BOTS.map((b) => [b.id, 1 / BOTS.length]));
  const soma = (id) => ultimos.reduce((s, p) => s + p.bots[id].lucro, 0);
  const ordem = BOTS.map((b) => b.id).sort((a, b) => soma(b) - soma(a));
  return Object.fromEntries(ordem.map((id, i) => [id, PESOS[i]]));
}

async function main() {
  const t0 = Date.now();
  const series = {};
  const humor = await buscarHumor();
  const historico = Math.ceil((Date.now() - INICIO) / DIA) + TREINO + AQUEC + 5;
  for (const par of MOEDAS) series[par] = anexarHumor((await buscarVelas(par, historico)).fechadas, humor);
  const indice = Object.fromEntries(MOEDAS.map((p) => [p, new Map(series[p].map((v, i) => [v.t, i]))]));
  const btc = series.BTCUSDT;
  // SIMPLES=1: só a regra do livro + stop simples + filtro de tendência (sem alvo de lucro e sem stop móvel)
  const todas = combinacoes().filter((c) => !SIMPLES || (c.alvo === 0 && c.movel === 0));
  const listaDe = Object.fromEntries(BOTS.map((b) => [b.id, todas.filter((c) => b.familias.includes(c.estrategia))]));

  // velas de cada moeda entre `ini` e `fim` (sem incluir o dia `fim`)
  const moedasNo = (ini, fim) => MOEDAS.map((par) => {
    const a = indice[par].get(ini), u = indice[par].get(fim - DIA);
    return a != null && u != null && a >= AQUEC ? { par, a, b: u + 1 } : null;
  }).filter(Boolean);

  // Como cada regra é avaliada no ano de estudo:
  //  'ano'        → uma nota só para o ano inteiro (versões 1 e 2)
  //  'trimestres' → o ano é dividido em 4 trimestres; a nota é a média dos trimestres menos o quanto
  //                 ela varia entre eles. Premia regras que vão bem o ano todo, não só num trimestre de sorte.
  // MARGEM: o bot só troca a regra atual por outra se a nova for melhor por pelo menos essa diferença.
  function avaliar(c, moedas) {
    let ganhas = 0, fechadas = 0, lucroAno = 0;
    const notasQ = [0, 0, 0, 0];
    for (const m of moedas) {
      if (ESCOLHA === 'ano') {
        const s = simular(series[m.par], c, m.a, m.b);
        notasQ[0] += nota(s) / moedas.length; ganhas += s.ganhas; fechadas += s.fechadas; lucroAno += s.lucro / moedas.length;
        continue;
      }
      let fator = 1;
      for (let q = 0; q < 4; q++) {
        const qa = m.a + Math.round((m.b - m.a) * q / 4), qb = m.a + Math.round((m.b - m.a) * (q + 1) / 4);
        const s = simular(series[m.par], c, qa, qb);
        notasQ[q] += nota(s) / moedas.length; ganhas += s.ganhas; fechadas += s.fechadas; fator *= 1 + s.lucro / 100;
      }
      lucroAno += (fator - 1) * 100 / moedas.length;
    }
    let pontos = notasQ[0];
    if (ESCOLHA !== 'ano') {
      const media = notasQ.reduce((a, b) => a + b, 0) / 4;
      const desvio = Math.sqrt(notasQ.reduce((a, b) => a + (b - media) ** 2, 0) / 4);
      pontos = media - desvio;
    }
    return { pontos, lucro: lucroAno, ganhas, fechadas };
  }

  function aprender(lista, ini, fim, atual) {
    const moedas = moedasNo(ini, fim);
    let melhor = null, melhorNota = -Infinity, stats = null, vice = null, viceNota = -Infinity, viceLucro = 0;
    let notaAtual = null, statsAtual = null;
    const lucros = [];
    for (const c of lista) {
      const a = avaliar(c, moedas);
      lucros.push(a.lucro);
      if (a.fechadas < moedas.length * 2) continue;
      if (atual && chave(c) === chave(atual)) { notaAtual = a.pontos; statsAtual = a; }
      if (a.pontos > melhorNota) {
        if (melhor) { vice = melhor; viceNota = melhorNota; viceLucro = stats.lucro; }
        melhorNota = a.pontos; melhor = c; stats = a;
      } else if (a.pontos > viceNota) { vice = c; viceNota = a.pontos; viceLucro = a.lucro; }
    }
    // só troca se a nova regra for claramente melhor que a atual
    let manteve = false;
    if (notaAtual != null && melhor && chave(melhor) !== chave(atual) && melhorNota - notaAtual < MARGEM) {
      vice = melhor; viceLucro = stats.lucro; melhor = atual; stats = statsAtual; manteve = true;
    }
    // Para a sala: como foram todas as regras testadas e os piores erros da escolhida
    let extra = null;
    if (melhor) {
      const ops = [];
      for (const m of moedas) {
        const d = []; simular(series[m.par], melhor, m.a, m.b, d);
        for (const o of d) ops.push({ data: data(o.t), par: m.par.replace('USDT', ''), res: +o.res.toFixed(1) });
      }
      ops.sort((a, b) => a.data.localeCompare(b.data));
      let seq = 0, maxSeq = 0;
      for (const o of ops) { seq = o.res <= 0 ? seq + 1 : 0; maxSeq = Math.max(maxSeq, seq); }
      const lo = Math.min(...lucros), hi = Math.max(...lucros), N = 16;
      const hist = Array(N).fill(0);
      for (const l of lucros) hist[Math.min(N - 1, Math.floor((l - lo) / ((hi - lo) || 1) * N))]++;
      extra = {
        testadas: lucros.length, lucrativas: lucros.filter((l) => l > 0).length,
        hist, histMin: +lo.toFixed(1), histMax: +hi.toFixed(1),
        quase: vice ? { descricao: descrever(vice), lucro: +viceLucro.toFixed(1) } : null,
        piores: ops.filter((o) => o.res < 0).sort((a, b) => a.res - b.res).slice(0, 3),
        perdas: ops.filter((o) => o.res <= 0).length, operacoes: ops.length, seqPerdas: maxSeq, manteve,
      };
    }
    return { config: melhor, treino: stats, extra };
  }

  // ---------- Caminhada: mês a mês para estudar, dia a dia para operar ----------
  const ultimoDia = btc.at(-1).t;
  const preco = (par, t) => series[par][indice[par].get(t)].close;
  const novaCarteira = () => Object.fromEntries(MOEDAS.map((p) => [p, { usdt: INICIAL / MOEDAS.length, moeda: 0, entrada: 0, topo: 0, tEntrada: 0, regra: null }]));
  const carteiras = Object.fromEntries(BOTS.map((b) => [b.id, novaCarteira()]));
  const investido = (id, t) => MOEDAS.reduce((s, p) => s + carteiras[id][p].moeda * preco(p, t), 0);
  const valorBot = (id, t) => investido(id, t) + MOEDAS.reduce((s, p) => s + carteiras[id][p].usdt, 0);
  // "Só guardar": compra as 6 moedas em partes iguais no primeiro dia e nunca mais mexe
  const guardado = Object.fromEntries(MOEDAS.map((p) => [p, INICIAL / MOEDAS.length * (1 - TAXA) / preco(p, INICIO)]));
  const passos = [], serie = [];     // serie: quanto cada um tem no fechamento de cada dia
  const din = { equipe: INICIAL, mercado: INICIAL, ...Object.fromEntries(BOTS.map((b) => [b.id, INICIAL])), sozinhos: INICIAL };
  let fatias = null;                 // quanto do dinheiro da equipe está com cada bot
  const anterior = {};
  let atuais, pesosAtuais, desde;

  for (let inicio = INICIO; inicio <= ultimoDia + DIA; inicio += TESTE * DIA) {
    const fim = Math.min(inicio + (TESTE - 1) * DIA, ultimoDia);
    const pesos = calcularPesos(passos.slice(-JANELA));
    const estudos = Object.fromEntries(BOTS.map((b) => [b.id, aprender(listaDe[b.id], inicio - TREINO * DIA, inicio, anterior[b.id])]));
    const nomeRegra = (c) => (c ? descrever(c) : 'Ficou parado: nenhuma regra funcionou no último ano.');
    // o que cada bot usa a partir deste mês (no fim do laço, é o que vale hoje)
    desde = data(inicio); pesosAtuais = pesos;
    atuais = Object.fromEntries(BOTS.map((b) => [b.id, { config: estudos[b.id].config, descricao: nomeRegra(estudos[b.id].config) }]));
    if (inicio > ultimoDia) break;   // o mês começa amanhã: a regra já está escolhida, mas ainda não há dias para operar

    // A equipe redivide o dinheiro na virada do mês, pagando taxa sobre o que estava investido e mudou de mãos
    const antes = { ...din };
    const custo = fatias ? BOTS.reduce((s, b) => s + Math.abs(din.equipe * pesos[b.id] - fatias[b.id]) * investido(b.id, inicio - DIA) / din[b.id] * TAXA, 0) : 0;
    fatias = Object.fromEntries(BOTS.map((b) => [b.id, (din.equipe - custo) * pesos[b.id]]));

    const conta = Object.fromEntries(BOTS.map((b) => [b.id, { ganhas: 0, fechadas: 0 }]));
    for (let t = inicio; t <= fim; t += DIA) {
      for (const b of BOTS) {
        for (const par of MOEDAS) passo(carteiras[b.id][par], series[par], indice[par].get(t), estudos[b.id].config, (o) => {
          if (o.res == null) return;
          conta[b.id].fechadas++; if (o.res > 0) conta[b.id].ganhas++;
        });
        const agora = valorBot(b.id, t);
        fatias[b.id] *= agora / din[b.id]; din[b.id] = agora;
      }
      din.equipe = BOTS.reduce((s, b) => s + fatias[b.id], 0);
      // Cenário 2 "cada um por si": US$ 1.000 dividido igual no começo e nunca mais mexido
      din.sozinhos = BOTS.reduce((s, b) => s + din[b.id], 0) / BOTS.length;
      din.mercado = MOEDAS.reduce((s, p) => s + guardado[p] * preco(p, t), 0);
      serie.push({ d: data(t), ...din });
    }

    const variou = (k) => +((din[k] / antes[k] - 1) * 100).toFixed(2);
    const bots = {};
    for (const b of BOTS) {
      const ap = estudos[b.id];
      bots[b.id] = { config: ap.config, descricao: nomeRegra(ap.config),
        mudou: !!anterior[b.id] && !!ap.config && chave(anterior[b.id]) !== chave(ap.config),
        lucro: variou(b.id), ...conta[b.id],
        treino: ap.treino ? { lucro: +ap.treino.lucro.toFixed(1), acerto: ap.treino.fechadas ? Math.round(ap.treino.ganhas / ap.treino.fechadas * 100) : null } : null,
        estudo: ap.extra };
      if (ap.config) anterior[b.id] = ap.config;
    }
    const vencedor = BOTS.reduce((m, b) => (bots[b.id].lucro > bots[m.id].lucro ? b : m)).id;
    const lider = Object.entries(pesos).sort((a, b) => b[1] - a[1])[0][0];
    // humor das pessoas no ano estudado (Índice de Medo e Ganância)
    const fgAno = btc.filter((v) => v.t >= inicio - TREINO * DIA && v.t < inicio && v.fg != null).map((v) => v.fg);
    const humorAno = fgAno.length ? { media: Math.round(fgAno.reduce((a, b) => a + b, 0) / fgAno.length),
      medoExtremo: fgAno.filter((x) => x <= 25).length, euforia: fgAno.filter((x) => x >= 75).length, dias: fgAno.length } : null;
    // como cada moeda foi no ano estudado (para os pensamentos no arquivo de preços)
    const anoMercado = Object.fromEntries(moedasNo(inicio - TREINO * DIA, inicio).map((m) => {
      const de = series[m.par][m.a].close, ate = series[m.par][m.b - 1].close;
      return [m.par.replace('USDT', ''), { de, ate, pct: +((ate / de - 1) * 100).toFixed(1) }];
    }));
    passos.push({ inicio: data(inicio), fim: data(fim), parcial: fim < inicio + (TESTE - 1) * DIA, bots, pesos, anoMercado, humorAno,
      lider: pesos[lider] > 1 / BOTS.length ? lider : null, vencedor,
      equipe: variou('equipe'), ganhoEquipe: +(din.equipe - antes.equipe).toFixed(2), mercado: variou('mercado'),
      dinheiro: Object.fromEntries(Object.entries(din).map(([k, v]) => [k, +v.toFixed(2)])) });
  }
  const quedas = Object.fromEntries(['equipe', 'sozinhos', 'mercado', ...BOTS.map((b) => b.id)].map((k) => [k, piorQueda(serie, k)]));

  const antigo = existsSync(ARQ) ? JSON.parse(readFileSync(ARQ, 'utf8')) : {};
  const diario = (antigo.diario || []).filter((d) => d.data !== data(ultimoDia) && d.bots);
  diario.push({ data: data(ultimoDia), pesos: pesosAtuais, bots: Object.fromEntries(BOTS.map((b) => [b.id, atuais[b.id].descricao])) });

  const progresso = { geradoEm: new Date().toISOString(), combinacoesTestadas: todas.length,
    desde, atuais, pesosAtuais, passos, quedas, diario,
    // humor diário desde um ano antes do primeiro mês estudado (para o gráfico do Leitor no Escritório)
    humor: series.BTCUSDT.filter((v) => v.fg != null && v.t >= new Date(passos[0].inicio).getTime() - TREINO * DIA).map((v) => [data(v.t), v.fg]) };
  // registra o resultado desta versão
  if (SO_TESTE) { const d = passos.at(-1).dinheiro; console.log(`[teste ESCOLHA=${ESCOLHA} MARGEM=${MARGEM} SIMPLES=${SIMPLES} regras=${todas.length}] equipe ${d.equipe} (queda ${quedas.equipe.pct}%) | sozinhos ${d.sozinhos} (queda ${quedas.sozinhos.pct}%) | mercado ${d.mercado} (queda ${quedas.mercado.pct}%) | ` + BOTS.map((b) => `${b.nome} ${d[b.id]}`).join(' | ')); return; }
  const versoes = existsSync(VERS) ? JSON.parse(readFileSync(VERS, 'utf8')) : [];
  const dFim = passos.at(-1).dinheiro;
  const minha = { ...VERSAO, data: (versoes.find((v) => v.id === VERSAO.id)?.data) || data(Date.now()), regras: todas.length, meses: passos.length,
    dinheiro: { equipe: dFim.equipe, sozinhos: dFim.sozinhos, ...Object.fromEntries(BOTS.map((b) => [b.id, dFim[b.id]])) }, quedaEquipe: quedas.equipe.pct };
  const iv = versoes.findIndex((v) => v.id === VERSAO.id);
  if (iv >= 0) versoes[iv] = minha; else versoes.push(minha);
  writeFileSync(VERS, JSON.stringify(versoes, null, 1));
  progresso.versoes = versoes;
  writeFileSync(ARQ, JSON.stringify(progresso, null, 1));
  writeFileSync(PAG, pagina(progresso, serie));

  const d = passos.at(-1).dinheiro;
  console.log(`Estudo: ${passos.length} meses, ${((Date.now() - t0) / 1000).toFixed(0)}s. US$ 1.000 viraram:`);
  console.log(`  Equipe US$ ${d.equipe} | ${BOTS.map((b) => `${b.nome} US$ ${d[b.id]}`).join(' | ')} | Mercado US$ ${d.mercado}`);
}

// =====================================================================
// Página
// =====================================================================
const us = (n) => 'US$ ' + Math.round(n).toLocaleString('pt-BR');
const sinal = (n) => (n >= 0 ? '+' : '−') + 'US$ ' + Math.abs(Math.round(n)).toLocaleString('pt-BR');
const pct = (n) => (n >= 0 ? '+' : '−') + Math.abs(n).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
const cls = (n) => (n >= 0 ? 'pos' : 'neg');
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const mes = (d) => `${MESES[+d.slice(5, 7) - 1]}/${d.slice(2, 4)}`;
const BOT = Object.fromEntries(BOTS.map((b) => [b.id, b]));

// pior queda (em %) do maior valor até o menor valor depois dele, olhando todos os dias
function piorQueda(serie, k) {
  let topo = { v: INICIAL, d: serie[0].d }, pior = { de: topo, ate: topo, pct: 0 };
  for (const s of serie) {
    if (s[k] > topo.v) topo = { v: s[k], d: s.d };
    const pct = (1 - s[k] / topo.v) * 100;
    if (pct > pior.pct) pior = { de: topo, ate: { v: s[k], d: s.d }, pct };
  }
  return { ...pior, pct: +pior.pct.toFixed(1) };
}

// Uma linha por semana, tirada do valor diário
function grafico(serie) {
  const ps = serie.filter((_, i) => i % 7 === 6 || i === serie.length - 1);
  const W = 900, H = 320, m = { l: 78, r: 150, t: 16, b: 30 };
  const series = [
    { k: 'mercado', nome: 'Só guardar', cor: '#6b7785', larg: 1.5, tr: '5 4' },
    ...BOTS.map((b) => ({ k: b.id, nome: b.nome, cor: b.cor, larg: 1.6 })),
    { k: 'sozinhos', nome: 'Cada um por si', cor: '#9fd3c7', larg: 2.4, tr: '2 3' },
    { k: 'equipe', nome: 'Equipe', cor: '#f2f5f8', larg: 3.2 },
  ];
  const pts = [Object.fromEntries(series.map((s) => [s.k, INICIAL])), ...ps];
  const max = Math.max(...pts.flatMap((p) => series.map((s) => p[s.k])));
  const passo = max > 4000 ? 1000 : max > 2000 ? 500 : 250;
  const topo = Math.ceil(max / passo) * passo;
  const x = (i) => m.l + (i / (pts.length - 1)) * (W - m.l - m.r);
  const y = (v) => m.t + (1 - v / topo) * (H - m.t - m.b);
  const ticks = []; for (let t = 0; t <= topo; t += passo) ticks.push(t);
  const anos = []; ps.forEach((p, i) => { if (!i || p.d.slice(0, 4) !== ps[i - 1].d.slice(0, 4)) anos.push({ i: i + 1, a: p.d.slice(0, 4) }); });
  // rótulos no fim das linhas, sem sobrepor
  const rot = series.map((s) => ({ ...s, v: pts.at(-1)[s.k], y: y(pts.at(-1)[s.k]) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < rot.length; i++) if (rot[i].y - rot[i - 1].y < 16) rot[i].y = rot[i - 1].y + 16;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Quanto US$ 1.000 virou com cada bot">
  ${ticks.map((t) => `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" class="${t === INICIAL ? 'base' : 'grade'}"/><text x="${m.l - 8}" y="${y(t) + 4}" text-anchor="end" class="eixo">${us(t)}</text>`).join('')}
  ${anos.map((a) => `<text x="${x(a.i)}" y="${H - 8}" class="eixo">${a.a}</text>`).join('')}
  ${series.map((s) => `<path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[s.k]).toFixed(1)}`).join('')}" fill="none" stroke="${s.cor}" stroke-width="${s.larg}"${s.tr ? ` stroke-dasharray="${s.tr}"` : ''} stroke-linejoin="round"/>`).join('')}
  ${rot.map((r) => `<text x="${W - m.r + 8}" y="${r.y + 4}" class="rot" fill="${r.cor}">${r.nome} ${us(r.v)}</text>`).join('')}
  </svg>`;
}

function secaoVersoes(vs) {
  if (vs.length < 2) return '';
  const nomes = Object.fromEntries(BOTS.map((b) => [b.id, b.nome]));
  const melhor = (v) => Object.entries(v.dinheiro).filter(([k]) => nomes[k]).sort((a, b) => b[1] - a[1])[0];
  const linhas = vs.map((v) => { const m = melhor(v); return `<tr><td><strong>${v.nome}</strong><br><span class="mudo" style="white-space:normal">${v.descricao}</span></td>
    <td>${v.regras.toLocaleString('pt-BR')}</td><td class="${cls(v.dinheiro.equipe - INICIAL)}">${us(v.dinheiro.equipe)}</td>
    <td class="${cls(v.dinheiro.sozinhos - INICIAL)}">${us(v.dinheiro.sozinhos)}</td><td>${nomes[m[0]]} (${us(m[1])})</td><td class="neg">−${v.quedaEquipe.toLocaleString('pt-BR')}%</td></tr>`; }).join('');
  const [a, b] = vs.slice(-2), dif = b.dinheiro.equipe - a.dinheiro.equipe, perto = Math.abs(dif) < INICIAL * 0.05;
  return `<section class="b"><h2>As versões dos bots</h2>
  <p class="sub">Toda vez que os bots ganham coisas novas para estudar, o estudo inteiro roda de novo. Assim dá para ver se a mudança ajudou de verdade.</p>
  <div class="t"><table><thead><tr><th>Versão</th><th>Regras</th><th>Equipe</th><th>Cada um por si</th><th>Melhor bot</th><th>Pior queda da equipe</th></tr></thead><tbody>${linhas}</tbody></table></div>
  <p class="frase" style="margin-top:12px">${perto ? 'As duas últimas versões estão praticamente empatadas: a diferença é pequena demais para dizer que uma é melhor.' : dif >= 0 ? `A versão nova rendeu ${us(dif)} a mais para a equipe.` : `A versão nova rendeu ${us(-dif)} a menos para a equipe. `}</p>
  <p class="sub">As versões antigas foram medidas de novo em 28/12/2026, do mesmo jeito que a versão 4, para a comparação ser justa. Por isso os números delas são diferentes dos que apareciam antes. A versão 3 foi escolhida olhando estes mesmos anos, então o teste que mais vale daqui para a frente é a <a href="./" style="color:var(--ouro)">demo ao vivo</a>.</p></section>`;
}

function pagina(pr, serie) {
  const ps = pr.passos, ult = ps.at(-1), d = ult.dinheiro;
  const ganhoEquipe = d.equipe - INICIAL, ganhoMercado = d.mercado - INICIAL;
  const qEq = pr.quedas.equipe, qMe = pr.quedas.mercado;
  const maxEq = Math.max(...serie.map((s) => s.equipe));
  const cheios = ps.filter((p) => !p.parcial);   // meses completos, para as médias
  const anosTxt = (serie.length / 365.25).toLocaleString('pt-BR', { maximumFractionDigits: 1 });

  // Está evoluindo? ganho médio por mês (em US$ a cada US$ 1.000) no 1º ano x último ano
  const mediaMes = (xs) => xs.reduce((s, p) => s + p.equipe, 0) / xs.length * 10;
  const ini = mediaMes(cheios.slice(0, 12)), fim = mediaMes(cheios.slice(-12));
  const mercIni = cheios.slice(0, 12).reduce((s, p) => s + p.mercado, 0) / 12 * 10;
  const mercFim = cheios.slice(-12).reduce((s, p) => s + p.mercado, 0) / 12 * 10;
  const dif = fim - ini;
  const evol = dif > 2 ? { txt: 'SIM, EVOLUIU', c: 'pos' } : dif < -2 ? { txt: 'NÃO, PIOROU', c: 'neg' } : { txt: 'FICOU IGUAL', c: 'neutro' };
  const escala = Math.max(Math.abs(ini), Math.abs(fim), Math.abs(mercIni), Math.abs(mercFim), 1);
  const barra = (v, rot, cor) => `<div class="barra"><span class="br-rot">${rot}</span><span class="br-trilho"><span class="br-meio"></span><span class="br-val" style="${v >= 0 ? 'left:50%' : `right:50%`};width:${Math.abs(v) / escala * 50}%;background:${cor}"></span></span><span class="br-num ${cls(v)}">${sinal(v)}</span></div>`;

  // Ranking
  const meses = Object.fromEntries(BOTS.map((b) => [b.id, cheios.filter((p) => p.vencedor === b.id).length]));
  const ranking = BOTS.slice().sort((a, b) => d[b.id] - d[a.id]);
  const cards = ranking.map((b, i) => `<article class="bot" style="--c:${b.cor}">
    <div class="bot-topo"><span class="pos-n">${i + 1}º</span><h3>${b.nome}</h3><span class="peso">${Math.round(pr.pesosAtuais[b.id] * 100)}% do dinheiro hoje</span></div>
    <p class="ideia">${b.ideia}</p>
    <div class="bot-num"><span class="grande ${cls(d[b.id] - INICIAL)}">${us(d[b.id])}</span><span class="mudo">começou com ${us(INICIAL)} · ${sinal(d[b.id] - INICIAL)}</span></div>
    <p class="mudo pq">Foi o melhor do mês ${meses[b.id]} vezes em ${cheios.length}.</p>
    <p class="regra"><strong>Regra que está usando agora:</strong> ${pr.atuais[b.id].descricao}</p>
  </article>`).join('');

  const linhas = ps.slice().reverse().map((p, i, arr) => {
    const prox = arr[i + 1];
    const trocou = prox && p.lider && prox.lider && p.lider !== prox.lider;
    return `<tr><td>${mes(p.inicio)}${p.parcial ? ' <span class="mudo">(em andamento)</span>' : ''}</td>
    <td>${p.lider ? `<span class="dot" style="background:${BOT[p.lider].cor}"></span>${BOT[p.lider].nome}${trocou ? ' <span class="chip">NOVO LÍDER</span>' : ''}` : '<span class="mudo">dividido igual</span>'}</td>
    <td><span class="dot" style="background:${BOT[p.vencedor].cor}"></span>${BOT[p.vencedor].nome}</td>
    <td class="${cls(p.ganhoEquipe)}">${sinal(p.ganhoEquipe)}</td>
    <td class="${cls(p.mercado)}">${pct(p.mercado)}</td>
    <td>${us(p.dinheiro.equipe)}</td></tr>`;
  }).join('');

  // Os dois cenários de divisão do dinheiro
  const qSo = pr.quedas.sozinhos;
  const difCen = d.equipe - d.sozinhos;
  const ganhaCen = Math.abs(difCen) < INICIAL * 0.05 ? null : difCen > 0 ? 'equipe' : 'sozinhos';
  const cenario = (k, titulo, explica, q) => `<div class="cen${ganhaCen === k ? ' ganha' : ''}">
    ${ganhaCen === k ? '<span class="cen-selo">GANHANDO</span>' : ''}
    <h3>${titulo}</h3><p class="mudo">${explica}</p>
    <div class="lin"><span>Começou com</span><span>${us(INICIAL)}</span></div>
    <div class="lin"><span>Hoje tem</span><span class="${cls(d[k] - INICIAL)}">${us(d[k])}</span></div>
    <div class="lin"><span>Ganhou</span><span class="${cls(d[k] - INICIAL)}">${sinal(d[k] - INICIAL)}</span></div>
    <div class="lin"><span>Pior momento</span><span class="neg">−${us(q.de.v - q.ate.v)} (−${q.pct.toLocaleString('pt-BR')}%)</span></div></div>`;
  const textoCen = ganhaCen === null
    ? `Até agora os dois jeitos estão praticamente empatados (diferença de ${us(Math.abs(difCen))}).`
    : ganhaCen === 'equipe'
      ? `Até agora, dar mais dinheiro para quem vai melhor está ganhando por ${us(difCen)}.`
      : `Até agora, deixar cada um por si está ganhando por ${us(-difCen)}.`;

  const veredito = ganhoEquipe > ganhoMercado
    ? `A equipe ganhou mais do que simplesmente guardar as moedas.`
    : ganhoEquipe > 0
      ? `A equipe deu lucro, mas ganhou menos do que simplesmente guardar as moedas. ${qEq.pct < qMe.pct ? `Em compensação, a pior queda dela foi de ${qEq.pct.toLocaleString('pt-BR')}%, contra ${qMe.pct.toLocaleString('pt-BR')}% de quem só guardou.` : ''}`
      : `A equipe ainda não deu lucro.`;

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Evolução dos Bots</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;600&family=Sora:wght@600;700;800&family=Inter:wght@400;500;600&display=swap">
<style>
:root{--bg:#0f1419;--painel:#171e26;--linha:#26313d;--texto:#e6ebf0;--suave:#8b98a6;--ouro:#e0a84a;--alta:#3fb68b;--baixa:#e5605a;color-scheme:dark}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--texto);font:15px/1.55 Inter,'Segoe UI',sans-serif}
.w{max-width:1000px;margin:0 auto;padding:20px max(16px,env(safe-area-inset-right,0px)) 56px max(16px,env(safe-area-inset-left,0px));display:flex;flex-direction:column;gap:22px}
nav{display:flex;flex-wrap:wrap;gap:6px}nav a{color:var(--suave);text-decoration:none;padding:6px 12px;border:1px solid var(--linha);border-radius:6px;font-size:13px}
nav a.at{color:var(--ouro);border-color:var(--ouro)}nav a:hover{color:var(--texto)}
h1{font:800 26px Sora,sans-serif;margin:0;letter-spacing:-.01em}h2{font:700 18px Sora,sans-serif;margin:0}h3{font:700 17px Sora,sans-serif;margin:0}
.sub{color:var(--suave);margin:6px 0 0;max-width:68ch}.mudo{color:var(--suave)}.pos{color:var(--alta)}.neg{color:var(--baixa)}.neutro{color:var(--ouro)}
.b{background:var(--painel);border:1px solid var(--linha);border-radius:10px;padding:18px 20px;min-width:0}
/* resposta principal */
.resp{display:grid;grid-template-columns:repeat(3,1fr);gap:0;border:1px solid var(--linha);border-radius:10px;background:var(--painel);overflow:hidden}
@media(max-width:720px){.resp{grid-template-columns:1fr}}
.resp>div{padding:18px 20px;border-right:1px solid var(--linha)}.resp>div:last-child{border-right:0}
@media(max-width:720px){.resp>div{border-right:0;border-bottom:1px solid var(--linha)}}
.resp .r{font-size:13px;color:var(--suave)}.resp .v{font:700 30px Sora,sans-serif;font-variant-numeric:tabular-nums;margin:2px 0}
.frase{font:600 19px/1.45 Sora,sans-serif;margin:0;max-width:60ch}
.comp{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:14px}@media(max-width:720px){.comp{grid-template-columns:1fr}}
.comp>div{border:1px solid var(--linha);border-radius:8px;padding:12px 14px}.comp .r{font-size:13px;color:var(--suave)}.comp .v{font:600 20px 'IBM Plex Mono',monospace}
/* evoluiu? */
.selo{display:inline-block;font:800 14px Sora,sans-serif;letter-spacing:.04em;padding:4px 12px;border-radius:6px;border:2px solid currentColor;margin:10px 0 6px}
.barras{display:flex;flex-direction:column;gap:10px;margin-top:12px}
.barra{display:grid;grid-template-columns:210px 1fr 110px;gap:12px;align-items:center}@media(max-width:620px){.barra{grid-template-columns:1fr 90px}.br-trilho{grid-column:1/-1;order:3}}
.br-rot{font-size:14px}.br-num{font:600 15px 'IBM Plex Mono',monospace;text-align:right}
.br-trilho{position:relative;height:14px;background:#0f1419;border-radius:4px}.br-meio{position:absolute;left:50%;top:-3px;bottom:-3px;width:1px;background:#3a4654}
.br-val{position:absolute;top:0;bottom:0;border-radius:3px}
/* bots */
.bots{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}@media(max-width:1000px){.bots{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:620px){.bots{grid-template-columns:1fr}}
.bot{background:var(--painel);border:1px solid var(--linha);border-top:4px solid var(--c);border-radius:10px;padding:16px 18px;display:flex;flex-direction:column;gap:8px;min-width:0}
.bot-topo{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}.pos-n{font:800 15px Sora,sans-serif;color:var(--c)}
.peso{margin-left:auto;font:600 12px 'IBM Plex Mono',monospace;color:var(--c)}
.ideia{margin:0;font-size:14px}.bot-num{display:flex;flex-direction:column}.grande{font:700 26px Sora,sans-serif}
.pq{margin:0;font-size:13px}.regra{margin:0;font-size:13px;color:var(--suave);border-top:1px solid var(--linha);padding-top:8px}.regra strong{color:var(--texto);font-weight:600}
/* como funciona */
.passos3{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:12px}@media(max-width:720px){.passos3{grid-template-columns:1fr}}
.passos3 div{border:1px solid var(--linha);border-radius:8px;padding:12px 14px;font-size:14px}.passos3 b{display:block;font:700 13px Sora,sans-serif;color:var(--ouro);margin-bottom:4px}
svg{width:100%;height:auto;display:block}.grade{stroke:#1f2933}.base{stroke:#4a5664;stroke-dasharray:3 3}.eixo{fill:var(--suave);font:11px 'IBM Plex Mono',monospace}.rot{font:600 12px Inter,sans-serif}
.gwrap{overflow-x:auto}.gwrap svg{min-width:620px}
.t{overflow:auto;max-height:520px;margin-top:10px}table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}
th{position:sticky;top:0;background:var(--painel);text-align:left;font:500 12px Inter,sans-serif;color:var(--suave);padding:6px 8px;border-bottom:1px solid var(--linha)}
td{padding:8px;border-bottom:1px solid var(--linha);white-space:nowrap}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:7px}
.chip{font:700 10px 'IBM Plex Mono',monospace;padding:2px 6px;border-radius:4px;background:rgba(224,168,74,.15);color:var(--ouro);margin-left:4px}
.cens{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:14px}@media(max-width:720px){.cens{grid-template-columns:1fr}}
.cen{position:relative;border:1px solid var(--linha);border-radius:10px;padding:16px 18px}.cen h3{margin-bottom:2px}.cen p{margin:0 0 8px;font-size:14px}
.cen.ganha{border:2px solid var(--alta)}.cen-selo{position:absolute;top:-11px;right:14px;background:var(--alta);color:#0f1419;font:800 11px Sora,sans-serif;letter-spacing:.06em;padding:3px 9px;border-radius:4px}
.lin{display:flex;justify-content:space-between;gap:12px;font:15px 'IBM Plex Mono',monospace;font-variant-numeric:tabular-nums;margin-top:6px}.lin span:first-child{font-family:Inter,sans-serif;color:var(--suave)}
.aviso{font-size:13px;color:var(--suave);border:1px dashed var(--linha);border-radius:8px;padding:12px 16px;margin:0}
</style></head><body><div class="w">
<nav><a href="./">Diário da Demo</a><a href="sala.html">Escritório dos Bots</a><a class="at" href="evolucao.html">Evolução</a><a href="painel.html">Mesa de Treino</a></nav>

<header><h1>Evolução dos Bots</h1>
<p class="sub">Simulação com dinheiro de mentira, desde ${mes(ps[0].inicio)} (${anosTxt} anos), em 6 criptomoedas. Atualizada em ${pr.geradoEm.slice(8, 10)}/${pr.geradoEm.slice(5, 7)}/${pr.geradoEm.slice(0, 4)}.</p></header>

<section>
  <div class="resp">
    <div><div class="r">A equipe começou com</div><div class="v">${us(INICIAL)}</div><div class="mudo">em ${mes(ps[0].inicio)}</div></div>
    <div><div class="r">Hoje tem</div><div class="v ${cls(ganhoEquipe)}">${us(d.equipe)}</div><div class="${cls(ganhoEquipe)}">${ganhoEquipe >= 0 ? 'ganhou' : 'perdeu'} ${us(Math.abs(ganhoEquipe))} (${pct(ganhoEquipe / 10)})</div></div>
    <div><div class="r">Pior momento</div><div class="v neg">−${qEq.pct.toLocaleString('pt-BR')}%</div><div class="mudo">caiu de ${us(qEq.de.v)} para ${us(qEq.ate.v)} (${mes(qEq.de.d)} → ${mes(qEq.ate.d)})</div></div>
  </div>
</section>

<section class="b">
  <p class="frase">${veredito}</p>
  <div class="comp">
    <div><div class="r">Se tivesse só comprado e guardado as moedas</div><div class="v ${cls(ganhoMercado)}">${us(d.mercado)}</div><div class="mudo">${ganhoMercado >= 0 ? 'ganharia' : 'perderia'} ${us(Math.abs(ganhoMercado))}</div></div>
    <div><div class="r">Pior momento de quem só guardou</div><div class="v neg">−${qMe.pct.toLocaleString('pt-BR')}%</div><div class="mudo">caiu de ${us(qMe.de.v)} para ${us(qMe.ate.v)} (${mes(qMe.de.d)} → ${mes(qMe.ate.d)})</div></div>
  </div>
  <p class="sub">"Só guardar" é comprar as 6 moedas em partes iguais no primeiro dia e nunca mais mexer. Maior valor que a equipe já teve: ${us(maxEq)}.</p>
</section>

<section class="b">
  <h2>Qual é o melhor jeito de dividir o dinheiro?</h2>
  <p class="sub">Os mesmos ${BOTS.length} bots, com as mesmas regras, rodando em dois cenários ao mesmo tempo. Só muda quem fica com o dinheiro.</p>
  <div class="cens">
    ${cenario('equipe', 'Dar mais para quem vai melhor', 'Todo mês o melhor dos últimos 3 meses recebe 40%, o 2º 30%, o 3º 20% e o 4º 10%.', qEq)}
    ${cenario('sozinhos', 'Cada um por si', `Cada bot recebe ${us(INICIAL / BOTS.length)} no começo e se vira com isso, sem nunca trocar dinheiro.`, qSo)}
  </div>
  <p class="frase" style="margin-top:14px">${textoCen}</p>
  <p class="sub">Esse placar não tem fim: todo mês entram mais dias no estudo e os dois cenários continuam correndo.</p>
</section>

${secaoVersoes(pr.versoes || [])}

<section class="b">
  <h2>Ele está evoluindo?</h2>
  <div class="selo ${evol.c}">${evol.txt}</div>
  <p class="sub" style="margin-top:0">Quanto a equipe ganhava por mês, em média, a cada US$ 1.000. Comparando o primeiro ano com o último ano.</p>
  <div class="barras">
    ${barra(ini, `Equipe no 1º ano`, '#8b98a6')}
    ${barra(fim, `Equipe no último ano`, '#f2f5f8')}
    ${barra(mercIni, `<span class="mudo">Mercado no 1º ano</span>`, '#3a4654')}
    ${barra(mercFim, `<span class="mudo">Mercado no último ano</span>`, '#3a4654')}
  </div>
  <p class="sub">${dif > 2 ? `No último ano a equipe ganha ${sinal(dif)} a mais por mês do que no começo.` : dif < -2 ? `No último ano a equipe ganha ${sinal(dif).replace('−', '')} a menos por mês do que no começo.` : 'O resultado por mês praticamente não mudou entre o começo e agora.'} ${fim > mercFim ? 'No último ano ela foi melhor que o mercado, que caiu.' : ''}</p>
</section>

<section>
  <h2>A corrida dos bots</h2>
  <p class="sub">Cada bot segue um caminho diferente e estuda sozinho para melhorar nele. Todo mês, quem foi melhor nos últimos 3 meses recebe 40% do dinheiro da equipe, o 2º 30%, o 3º 20% e o 4º 10%. Assim o caminho que está dando certo puxa os outros, mas ninguém para de tentar.</p>
  <div class="bots" style="margin-top:14px">${cards}</div>
</section>

<section class="b">
  <h2>Quanto US$ 1.000 virou</h2>
  <p class="sub">A linha branca grossa é a equipe. A tracejada cinza é quem só comprou e guardou.</p>
  <div class="gwrap">${grafico(serie)}</div>
</section>

<section class="b">
  <h2>Mês a mês</h2>
  <p class="sub">Líder é quem recebeu mais dinheiro naquele mês. Melhor do mês é quem mais ganhou no fim.</p>
  <div class="t"><table><thead><tr><th>Mês</th><th>Líder (mais dinheiro)</th><th>Melhor do mês</th><th>Equipe ganhou</th><th>Mercado</th><th>Dinheiro da equipe</th></tr></thead><tbody>${linhas}</tbody></table></div>
</section>

<section class="b">
  <h2>Como o estudo funciona</h2>
  <div class="passos3">
    <div><b>1. Estuda o passado</b>Todo mês, cada bot olha o último ano e testa centenas de regras do seu caminho para achar a melhor.</div>
    <div><b>2. Opera sem ver o futuro</b>Usa essa regra no mês seguinte, que ele nunca viu. É isso que torna o teste honesto.</div>
    <div><b>3. A equipe se ajusta</b>Quem foi melhor nos últimos 3 meses recebe mais dinheiro. Depois avança um mês e repete. As compras continuam abertas na virada, como na demo ao vivo.</div>
  </div>
</section>

<p class="aviso">Tudo aqui é simulação com dinheiro de mentira, já descontando as taxas da corretora (0,1% por operação). Resultado passado não garante resultado futuro. Os bots não preveem o futuro: eles escolhem a regra que funcionou melhor no último ano.</p>
</div></body></html>`;
}

main().catch((e) => { console.error('Erro:', e.message); process.exit(1); });

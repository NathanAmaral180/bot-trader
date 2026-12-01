// Estudo de aprendizado contínuo (walk-forward).
// O bot volta ao passado e, mês a mês: aprende com os 365 dias anteriores, escolhe a melhor
// combinação, e opera o mês seguinte SEM conhecer o futuro. Depois avança um mês e reaprende.
// Gera progresso.json (usado pela demo) e evolucao.html (página de evolução).
//
// Uso: node estudo.mjs

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOEDAS, buscarVelas, simular, nota, combinacoes, FIXA, descrever, chave } from './estrategia.mjs';

const PASTA = dirname(fileURLToPath(import.meta.url));
const ARQ = join(PASTA, 'progresso.json');
const PAG = join(PASTA, 'evolucao.html');
const DIA = 86400000, TREINO = 365, TESTE = 30, AQUEC = 200, HISTORICO = 2200;

const data = (t) => new Date(t).toISOString().slice(0, 10);

async function main() {
  const t0 = Date.now();
  const series = {};
  for (const par of MOEDAS) series[par] = (await buscarVelas(par, HISTORICO)).fechadas;
  const indice = Object.fromEntries(MOEDAS.map((p) => [p, new Map(series[p].map((v, i) => [v.t, i]))]));
  const btc = series.BTCUSDT;
  const lista = combinacoes();

  // Escolhe a melhor combinação num período de treino [ini, fim) (datas em ms)
  function aprender(ini, fim) {
    const moedas = MOEDAS.map((par) => {
      const a = indice[par].get(ini), b = indice[par].get(fim);
      return a != null && b != null && a >= AQUEC ? { par, a, b } : null;
    }).filter(Boolean);
    let melhor = null, melhorNota = -Infinity, melhorStats = null;
    for (const c of lista) {
      let soma = 0, lucro = 0, ganhas = 0, fechadas = 0;
      for (const m of moedas) {
        const s = simular(series[m.par], c, m.a, m.b);
        soma += nota(s); lucro += s.lucro; ganhas += s.ganhas; fechadas += s.fechadas;
      }
      if (fechadas < moedas.length * 2) continue;
      if (soma > melhorNota) {
        melhorNota = soma; melhor = c;
        melhorStats = { lucro: lucro / moedas.length, acerto: fechadas ? ganhas / fechadas * 100 : null, operacoes: fechadas };
      }
    }
    return { config: melhor, treino: melhorStats, moedas: moedas.length };
  }

  // Resultado de uma configuração num período de teste, média das moedas
  function operar(c, ini, fim) {
    let lucro = 0, hold = 0, ganhas = 0, fechadas = 0, n = 0;
    for (const par of MOEDAS) {
      const a = indice[par].get(ini), b = indice[par].get(fim);
      if (a == null || b == null || a < AQUEC) continue;
      const s = simular(series[par], c, a, b + 1);
      lucro += s.lucro; ganhas += s.ganhas; fechadas += s.fechadas; n++;
      hold += (series[par][b].close / series[par][a].close - 1) * 100;
    }
    return { lucro: lucro / n, hold: hold / n, ganhas, fechadas, moedas: n };
  }

  // ---------- Caminhada mês a mês ----------
  const passos = [];
  let eqBot = 100, eqHold = 100, eqFixa = 100, anterior = null;
  for (let inicio = btc[AQUEC + TREINO].t; inicio + TESTE * DIA <= btc.at(-1).t; inicio += TESTE * DIA) {
    const fim = inicio + (TESTE - 1) * DIA;
    const ap = aprender(inicio - TREINO * DIA, inicio);
    if (!ap.config) continue;
    const r = operar(ap.config, inicio, fim);
    const f = operar(FIXA, inicio, fim);
    eqBot *= 1 + r.lucro / 100; eqHold *= 1 + r.hold / 100; eqFixa *= 1 + f.lucro / 100;
    passos.push({
      inicio: data(inicio), fim: data(fim), config: ap.config, descricao: descrever(ap.config),
      mudou: anterior != null && chave(anterior) !== chave(ap.config), treino: ap.treino,
      teste: { lucro: +r.lucro.toFixed(2), ganhas: r.ganhas, fechadas: r.fechadas }, hold: +r.hold.toFixed(2),
      fixa: +f.lucro.toFixed(2), moedas: r.moedas,
      curva: { bot: +eqBot.toFixed(2), hold: +eqHold.toFixed(2), fixa: +eqFixa.toFixed(2) },
    });
    anterior = ap.config;
  }

  // ---------- O que ele usa a partir de hoje ----------
  const hoje = btc.at(-1).t;
  const atual = aprender(hoje - TREINO * DIA, hoje);

  const antigo = existsSync(ARQ) ? JSON.parse(readFileSync(ARQ, 'utf8')) : {};
  const diario = (antigo.diario || []).filter((d) => d.data !== data(hoje));
  const ultimoDiario = diario.at(-1);
  diario.push({ data: data(hoje), descricao: descrever(atual.config), config: atual.config,
    mudou: ultimoDiario ? chave(ultimoDiario.config) !== chave(atual.config) : false,
    lucroAno: +atual.treino.lucro.toFixed(2), acertoAno: atual.treino.acerto == null ? null : +atual.treino.acerto.toFixed(1) });

  const progresso = { geradoEm: new Date().toISOString(), combinacoesTestadas: lista.length,
    configAtual: atual.config, descricaoAtual: descrever(atual.config), passos, diario };
  writeFileSync(ARQ, JSON.stringify(progresso, null, 1));
  writeFileSync(PAG, pagina(progresso));

  const u = passos.at(-1).curva;
  console.log(`Estudo: ${passos.length} meses, ${lista.length} combinações, ${((Date.now() - t0) / 1000).toFixed(0)}s.`);
  console.log(`Aprendendo: ${(u.bot - 100).toFixed(1)}% | Comprar e segurar: ${(u.hold - 100).toFixed(1)}% | Estratégia fixa: ${(u.fixa - 100).toFixed(1)}%`);
  console.log(`Estratégia de hoje: ${progresso.descricaoAtual}`);
}

// ---------- Página ----------
const fmt = (n, d = 1) => n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (n) => (n >= 0 ? '+' : '') + fmt(n) + '%';
const cls = (n) => (n >= 0 ? 'pos' : 'neg');
const mesBR = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }).replace('. de ', ' ').replace(' de ', ' ');

function grafico(passos) {
  const W = 860, H = 280, m = { l: 52, r: 14, t: 14, b: 28 };
  const pts = [{ bot: 100, hold: 100, fixa: 100 }, ...passos.map((p) => p.curva)];
  const vals = pts.flatMap((p) => [p.bot, p.hold, p.fixa]);
  const lo = Math.log(Math.min(...vals) * 0.95), hi = Math.log(Math.max(...vals) * 1.05);
  const x = (i) => m.l + (i / (pts.length - 1)) * (W - m.l - m.r);
  const y = (v) => m.t + (1 - (Math.log(v) - lo) / (hi - lo)) * (H - m.t - m.b);
  const linha = (k) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join('');
  const ticks = [25, 50, 100, 200, 400, 800, 1600].filter((t) => Math.log(t) >= lo && Math.log(t) <= hi);
  const anos = [];
  passos.forEach((p, i) => { if (i === 0 || p.inicio.slice(0, 4) !== passos[i - 1].inicio.slice(0, 4)) anos.push({ i: i + 1, a: p.inicio.slice(0, 4) }); });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Quanto US$ 100 virariam em cada caminho">
  ${ticks.map((t) => `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" class="${t === 100 ? 'base' : 'grade'}"/><text x="${m.l - 6}" y="${y(t) + 4}" text-anchor="end" class="eixo">${t}</text>`).join('')}
  ${anos.map((a) => `<text x="${x(a.i)}" y="${H - 8}" class="eixo">${a.a}</text>`).join('')}
  <path d="${linha('hold')}" class="l-hold"/><path d="${linha('fixa')}" class="l-fixa"/><path d="${linha('bot')}" class="l-bot"/>
  <circle cx="${x(pts.length - 1)}" cy="${y(pts.at(-1).bot)}" r="4" class="p-bot"/></svg>`;
}

function blocoPeriodo(ps) {
  const lucroMedio = ps.reduce((s, p) => s + p.teste.lucro, 0) / ps.length;
  const holdMedio = ps.reduce((s, p) => s + p.hold, 0) / ps.length;
  const g = ps.reduce((s, p) => s + p.teste.ganhas, 0), f = ps.reduce((s, p) => s + p.teste.fechadas, 0);
  const positivos = ps.filter((p) => p.teste.lucro > 0).length;
  return { lucroMedio, holdMedio, acerto: f ? g / f * 100 : 0, positivos, n: ps.length };
}

function pagina(pr) {
  const ps = pr.passos, u = ps.at(-1).curva;
  const ini = blocoPeriodo(ps.slice(0, 12)), fim = blocoPeriodo(ps.slice(-12));
  const tot = blocoPeriodo(ps);
  const trocas = ps.filter((p) => p.mudou).length;
  const quedaMax = (k) => { let pico = 100, q = 0; for (const p of ps) { pico = Math.max(pico, p.curva[k]); q = Math.max(q, 1 - p.curva[k] / pico); } return q * 100; };
  const qBot = quedaMax('bot'), qHold = quedaMax('hold');
  const anos = [...new Set(ps.map((p) => p.inicio.slice(0, 4)))].map((a) => {
    const xs = ps.filter((p) => p.inicio.startsWith(a));
    const comp = (f) => (xs.reduce((m, p) => m * (1 + f(p) / 100), 1) - 1) * 100;
    return { a, n: xs.length, bot: comp((p) => p.teste.lucro), hold: comp((p) => p.hold) };
  });
  const linhasAno = anos.map((x) => `<tr><td>${x.a}${x.n < 12 ? ` <span class="mudo">(${x.n} meses)</span>` : ''}</td>
    <td class="${cls(x.bot)}">${pct(x.bot)}</td><td class="${cls(x.hold)}">${pct(x.hold)}</td>
    <td>${x.bot > x.hold ? '<span class="pos">bot</span>' : '<span class="mudo">mercado</span>'}</td></tr>`).join('');
  const evoluiu = fim.lucroMedio - ini.lucroMedio;
  const linhaPeriodo = (t, b) => `<div class="cmp-col"><div class="rot">${t}</div>
    <div class="lin"><span>Resultado médio por mês</span><span class="${cls(b.lucroMedio)}">${pct(b.lucroMedio)}</span></div>
    <div class="lin"><span>Mercado no mesmo período</span><span class="${cls(b.holdMedio)}">${pct(b.holdMedio)}</span></div>
    <div class="lin"><span>Taxa de acerto</span><span>${fmt(b.acerto, 0)}%</span></div>
    <div class="lin"><span>Meses com lucro</span><span>${b.positivos} de ${b.n}</span></div></div>`;
  const linhas = ps.slice().reverse().map((p) => `<tr>
    <td>${mesBR(p.inicio)}</td>
    <td class="desc">${p.mudou ? '<span class="chip s">MUDOU</span> ' : ''}${p.descricao}</td>
    <td class="${cls(p.teste.lucro)}">${pct(p.teste.lucro)}</td><td class="${cls(p.hold)}">${pct(p.hold)}</td>
    <td>${p.teste.fechadas ? fmt(p.teste.ganhas / p.teste.fechadas * 100, 0) + '%' : '—'}</td></tr>`).join('');
  const diario = pr.diario.slice().reverse().map((d) => `<tr><td>${d.data}</td>
    <td class="desc">${d.mudou ? '<span class="chip s">MUDOU</span> ' : ''}${d.descricao}</td>
    <td class="${cls(d.lucroAno)}">${pct(d.lucroAno)}</td><td>${d.acertoAno == null ? '—' : fmt(d.acertoAno, 0) + '%'}</td></tr>`).join('');

  const veredito = u.bot > u.hold && u.bot > 100
    ? `Aprendendo sozinho, mês a mês e sem ver o futuro, o bot transformou US$ 100 em US$ ${fmt(u.bot, 0)}. Comprar e segurar virou US$ ${fmt(u.hold, 0)}.`
    : u.bot > u.hold
    ? `O bot perdeu menos que o mercado (US$ 100 virou US$ ${fmt(u.bot, 0)} contra US$ ${fmt(u.hold, 0)} de comprar e segurar), mas ainda não deu lucro no total.`
    : `Aprender todo mês não bastou: US$ 100 virou US$ ${fmt(u.bot, 0)}, contra US$ ${fmt(u.hold, 0)} de comprar e segurar.`;

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Evolução do Bot</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;600&family=Sora:wght@600;700&family=Inter:wght@400;500;600&display=swap">
<style>
:root{--bg:#0f1419;--painel:#171e26;--linha:#26313d;--texto:#e6ebf0;--suave:#8b98a6;--ouro:#e0a84a;--azul:#5b9bd5;--alta:#3fb68b;--baixa:#e5605a;color-scheme:dark}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--texto);font:14px/1.5 Inter,'Segoe UI',sans-serif}
.w{max-width:1040px;margin:0 auto;padding:20px max(16px,env(safe-area-inset-right,0px)) 48px max(16px,env(safe-area-inset-left,0px));display:flex;flex-direction:column;gap:20px}
nav{display:flex;flex-wrap:wrap;gap:6px}nav a{color:var(--suave);text-decoration:none;padding:6px 12px;border:1px solid var(--linha);border-radius:6px;font-size:13px}
nav a.at{color:var(--ouro);border-color:var(--ouro)}nav a:hover{color:var(--texto)}
h1{font:700 24px Sora,sans-serif;margin:0}h2{font:600 16px Sora,sans-serif;margin:0 0 4px}
.sub{color:var(--suave);margin:4px 0 0;max-width:70ch}
.nums{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}@media(max-width:760px){.nums{grid-template-columns:repeat(2,1fr)}}
.n,.b{background:var(--painel);border:1px solid var(--linha);border-radius:8px;padding:14px 16px;min-width:0}
.n.d{border-color:var(--ouro)}.n .r{font-size:12px;color:var(--suave)}.n .v{font:600 24px 'IBM Plex Mono',monospace;font-variant-numeric:tabular-nums}
.pos{color:var(--alta)}.neg{color:var(--baixa)}.mudo{color:var(--suave)}
.vered{padding:14px 16px;border-radius:8px;background:var(--painel);border-left:4px solid var(--ouro);font-size:15px}
.cmp{display:grid;grid-template-columns:1fr auto 1fr;gap:12px;align-items:center;margin-top:12px}
@media(max-width:700px){.cmp{grid-template-columns:1fr}.seta{transform:rotate(90deg);justify-self:center}}
.cmp-col{border:1px solid var(--linha);border-radius:6px;padding:12px 14px}.cmp-col .rot{font:600 11px 'IBM Plex Mono',monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--suave)}
.lin{display:flex;justify-content:space-between;gap:12px;font:14px 'IBM Plex Mono',monospace;font-variant-numeric:tabular-nums;margin-top:6px}
.lin span:first-child{font-family:Inter,sans-serif;color:var(--suave)}
.seta{font:600 22px Sora,sans-serif;color:var(--ouro)}
.leg{display:flex;flex-wrap:wrap;gap:16px;font-size:12px;color:var(--suave);margin:6px 0 8px}.leg i{display:inline-block;width:14px;height:3px;vertical-align:middle;margin-right:5px}
svg{width:100%;height:auto;display:block}.grade{stroke:#1f2933}.base{stroke:#3a4654;stroke-dasharray:3 3}.eixo{fill:var(--suave);font:11px 'IBM Plex Mono',monospace}
.l-bot{fill:none;stroke:var(--ouro);stroke-width:2.2}.l-hold{fill:none;stroke:var(--suave);stroke-width:1.4;stroke-dasharray:4 3}.l-fixa{fill:none;stroke:var(--azul);stroke-width:1.4}.p-bot{fill:var(--ouro)}
.t{overflow:auto;max-height:520px}table{width:100%;border-collapse:collapse;font:13px 'IBM Plex Mono',monospace;font-variant-numeric:tabular-nums}
th{position:sticky;top:0;background:var(--painel);text-align:left;font:500 12px Inter,sans-serif;color:var(--suave);padding:6px 8px;border-bottom:1px solid var(--linha)}
td{padding:7px 8px;border-bottom:1px solid var(--linha);white-space:nowrap;vertical-align:top}td.desc{white-space:normal;font-family:Inter,sans-serif;min-width:260px}
.chip{font:600 10px 'IBM Plex Mono',monospace;padding:2px 6px;border-radius:4px}.chip.s{background:rgba(224,168,74,.15);color:var(--ouro)}
.aviso{font-size:13px;color:var(--suave);border:1px dashed var(--linha);border-radius:8px;padding:12px 16px;margin:0}
</style></head><body><div class="w">
<nav><a href="./">Diário da Demo</a><a class="at" href="evolucao.html">Evolução</a><a href="painel.html">Mesa de Treino</a></nav>
<header><h1>Evolução do Bot</h1>
<p class="sub">Todo mês, o bot estuda o ano anterior, testa ${pr.combinacoesTestadas.toLocaleString('pt-BR')} combinações em 6 moedas, escolhe a melhor e opera o mês seguinte sem conhecer o futuro. Depois avança e reaprende. São ${ps.length} meses de estudo, de ${mesBR(ps[0].inicio)} a ${mesBR(ps.at(-1).inicio)}. Atualizado em ${pr.geradoEm.slice(0, 10)}.</p></header>

<div class="nums">
  <div class="n d"><div class="r">Bot aprendendo</div><div class="v ${cls(u.bot - 100)}">${pct(u.bot - 100)}</div><div class="mudo">maior queda: −${fmt(qBot, 0)}%</div></div>
  <div class="n"><div class="r">Comprar e segurar</div><div class="v ${cls(u.hold - 100)}">${pct(u.hold - 100)}</div><div class="mudo">maior queda: −${fmt(qHold, 0)}%</div></div>
  <div class="n"><div class="r">Estratégia fixa de 30/11</div><div class="v ${cls(u.fixa - 100)}">${pct(u.fixa - 100)}</div><div class="mudo">sem reaprender</div></div>
  <div class="n"><div class="r">Meses com lucro</div><div class="v">${tot.positivos}/${tot.n}</div><div class="mudo">mudou de estratégia ${trocas} vezes</div></div>
</div>

<div class="vered">${veredito}</div>

<section class="b"><h2>Quanto ele era e quanto evoluiu</h2>
<p class="sub">Primeiros 12 meses de estudo comparados com os últimos 12. ${evoluiu >= 0 ? `O resultado médio por mês melhorou ${fmt(evoluiu)} pontos.` : `O resultado médio por mês piorou ${fmt(-evoluiu)} pontos. O mercado mudou mais rápido do que ele aprendeu.`}</p>
<div class="cmp">${linhaPeriodo(`Início · ${mesBR(ps[0].inicio)}`, ini)}<div class="seta">→</div>${linhaPeriodo(`Agora · últimos 12 meses`, fim)}</div></section>

<section class="b"><h2>Quanto US$ 100 virariam</h2>
<div class="leg"><span><i style="background:var(--ouro)"></i>Bot aprendendo</span><span><i style="background:var(--azul)"></i>Estratégia fixa</span><span><i style="background:var(--suave)"></i>Comprar e segurar</span></div>
${grafico(ps)}<p class="sub">Escala logarítmica: a mesma distância vertical significa a mesma porcentagem.</p></section>

<section class="b"><h2>Ano a ano</h2>
<p class="sub">O bot fica de fora quando o mercado cai. Por isso ganha menos nos anos de alta e perde bem menos nos de queda.</p>
<div class="t"><table><thead><tr><th>Ano</th><th>Bot aprendendo</th><th>Mercado (média das 6)</th><th>Melhor</th></tr></thead><tbody>${linhasAno}</tbody></table></div></section>

<section class="b"><h2>O que ele aprendeu, mês a mês</h2>
<p class="sub">Estratégia que ele escolheu estudando o ano anterior, e o que aconteceu no mês seguinte.</p>
<div class="t"><table><thead><tr><th>Mês</th><th>Estratégia escolhida</th><th>Bot</th><th>Mercado</th><th>Acerto</th></tr></thead><tbody>${linhas}</tbody></table></div></section>

<section class="b"><h2>Estudo diário</h2>
<p class="sub">Todo dia ele reestuda o último ano. Esta é a estratégia que a demo usa agora: <strong>${pr.descricaoAtual}</strong>.</p>
<div class="t"><table><thead><tr><th>Dia</th><th>Estratégia aprendida</th><th>Lucro no último ano</th><th>Acerto</th></tr></thead><tbody>${diario}</tbody></table></div></section>

<p class="aviso">Isto é uma simulação com dinheiro fictício, usando taxas de 0,1% por operação. Resultado passado não garante resultado futuro. "Aprender" aqui significa escolher a melhor regra dentre ${pr.combinacoesTestadas.toLocaleString('pt-BR')} com base no ano anterior; o bot não prevê o futuro.</p>
</div></body></html>`;
}

main().catch((e) => { console.error('Erro:', e.message); process.exit(1); });

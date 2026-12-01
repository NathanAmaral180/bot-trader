// Demo ao vivo (dinheiro fictício): US$ 1.000 em cada uma das 6 moedas.
// Usa a estratégia que o estudo (estudo.mjs) aprendeu por último, guardada em progresso.json.
// Pode rodar a qualquer hora: decisões só acontecem em velas diárias fechadas,
// mas o valor da carteira é atualizado com o preço do momento.
// Nenhuma ordem real é enviada.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOEDAS, TAXA, FIXA, buscarVelas, passo, descrever } from './estrategia.mjs';

const PASTA = dirname(fileURLToPath(import.meta.url));
const ARQ = join(PASTA, 'carteira-demo.json');
const REL = join(PASTA, 'relatorio.html');
const PROG = join(PASTA, 'progresso.json');
const SALDO = 1000;

const dia = (t) => new Date(t).toISOString().slice(0, 10);
const fmt = (n, d = 2) => n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (n) => (n >= 0 ? '+' : '') + fmt(n) + '%';

async function main() {
  const cfg = existsSync(PROG) ? JSON.parse(readFileSync(PROG, 'utf8')).configAtual : FIXA;
  const estado = existsSync(ARQ)
    ? JSON.parse(readFileSync(ARQ, 'utf8'))
    : { inicio: null, moedas: {}, operacoes: [], historico: [] };
  const novas = [], agora = {};

  for (const par of MOEDAS) {
    const { fechadas: v, agora: precoAgora } = await buscarVelas(par, 300);
    agora[par] = precoAgora;
    let c = estado.moedas[par];
    if (!c) {   // primeiro dia: começa do zero a partir da vela mais recente
      c = estado.moedas[par] = { usdt: SALDO, moeda: 0, entrada: 0, topo: 0, precoInicial: v.at(-1).close, ultimaVela: v.at(-1).t };
      estado.inicio ??= dia(v.at(-1).t);
      continue;
    }
    c.topo ??= c.entrada;
    for (let i = 1; i < v.length; i++) {
      if (v[i].t <= c.ultimaVela) continue;
      passo(c, v, i, cfg, (o) => {
        const reg = { data: dia(v[i].t), par, ...o, estrategia: descrever(cfg) };
        estado.operacoes.push(reg); novas.push(reg);
      });
      c.ultimaVela = v[i].t;
    }
  }

  // patrimônio com o preço deste momento
  let bot = 0, hold = 0;
  for (const par of MOEDAS) {
    const c = estado.moedas[par];
    bot += c.usdt + c.moeda * agora[par];
    hold += SALDO * (1 - TAXA) / c.precoInicial * agora[par];
  }
  const hoje = new Date().toISOString().slice(0, 10);
  estado.historico = estado.historico.filter((h) => h.data !== hoje);
  estado.historico.push({ data: hoje, bot: +bot.toFixed(2), hold: +hold.toFixed(2) });
  estado.atualizadoEm = new Date().toISOString();
  estado.estrategia = descrever(cfg);

  writeFileSync(ARQ, JSON.stringify(estado, null, 2));
  writeFileSync(REL, relatorio(estado, agora));

  const total = SALDO * MOEDAS.length;
  console.log(`Demo: bot US$ ${fmt(bot)} (${pct((bot / total - 1) * 100)}) | comprar e segurar ${pct((hold / total - 1) * 100)}`);
  console.log(`Estratégia: ${estado.estrategia}`);
  for (const o of novas) console.log(`  ${o.data} ${o.par} ${o.tipo} a ${o.preco}${o.res != null ? ` (${pct(o.res)})` : ''}`);
}

function grafico(hist) {
  if (hist.length < 2) return '<p class="vazio">O gráfico aparece a partir do segundo dia de acompanhamento.</p>';
  const W = 760, H = 220, m = { l: 56, r: 12, t: 12, b: 26 };
  const vals = hist.flatMap((h) => [h.bot, h.hold]);
  const min = Math.min(...vals) * 0.98, max = Math.max(...vals) * 1.02;
  const x = (i) => m.l + (i / (hist.length - 1)) * (W - m.l - m.r);
  const y = (val) => m.t + (1 - (val - min) / (max - min)) * (H - m.t - m.b);
  const linha = (k) => hist.map((h, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(h[k]).toFixed(1)}`).join('');
  const ticks = [0, 0.5, 1].map((f) => min + f * (max - min));
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Patrimônio do bot comparado com comprar e segurar">
    ${ticks.map((t) => `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" class="grade"/>
      <text x="${m.l - 6}" y="${y(t) + 4}" text-anchor="end" class="eixo">${fmt(t, 0)}</text>`).join('')}
    <text x="${m.l}" y="${H - 6}" class="eixo">${hist[0].data}</text>
    <text x="${W - m.r}" y="${H - 6}" text-anchor="end" class="eixo">${hist.at(-1).data}</text>
    <path d="${linha('hold')}" class="l-hold"/><path d="${linha('bot')}" class="l-bot"/>
  </svg>`;
}

function relatorio(e, agora) {
  const total = SALDO * MOEDAS.length;
  const h = e.historico.at(-1);
  const rBot = (h.bot / total - 1) * 100, rHold = (h.hold / total - 1) * 100;
  const cls = (n) => (n >= 0 ? 'pos' : 'neg');
  const horario = new Date(e.atualizadoEm).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
  const linhas = MOEDAS.map((par) => {
    const c = e.moedas[par], p = agora[par];
    const val = c.usdt + c.moeda * p;
    const r = (val / SALDO - 1) * 100;
    const rh = (p / c.precoInicial * (1 - TAXA) - 1) * 100;
    const ops = e.operacoes.filter((o) => o.par === par && o.res != null);
    return `<tr><td>${par.replace('USDT', '')}</td>
      <td>${c.moeda > 0 ? '<span class="chip c">COMPRADO</span>' : '<span class="chip">FORA</span>'}</td>
      <td>${fmt(p, p < 1 ? 5 : 2)}</td><td>US$ ${fmt(val)}</td><td class="${cls(r)}">${pct(r)}</td><td class="${cls(rh)}">${pct(rh)}</td>
      <td>${ops.length}</td></tr>`;
  }).join('');
  const ops = e.operacoes.slice().reverse().map((o) => `<tr><td>${o.data}</td><td>${o.par.replace('USDT', '')}</td>
    <td><span class="chip ${o.tipo === 'COMPRA' || o.tipo === 'ALVO' ? 'c' : o.tipo === 'STOP' ? 's' : 'v'}">${o.tipo}</span></td>
    <td>${fmt(o.preco, o.preco < 1 ? 5 : 2)}</td><td class="${o.res == null ? '' : cls(o.res)}">${o.res == null ? '' : pct(o.res)}</td></tr>`).join('')
    || '<tr><td colspan="5" class="mudo">Nenhuma operação ainda. O bot só entra quando a estratégia dá sinal numa vela diária fechada, o que pode levar dias ou semanas.</td></tr>';

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Diário da Demo</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;600&family=Sora:wght@600;700&family=Inter:wght@400;500&display=swap">
<style>
:root{--bg:#0f1419;--painel:#171e26;--linha:#26313d;--texto:#e6ebf0;--suave:#8b98a6;--ouro:#e0a84a;--alta:#3fb68b;--baixa:#e5605a;color-scheme:dark}
body{margin:0;background:var(--bg);color:var(--texto);font:14px/1.5 Inter,'Segoe UI',sans-serif}
.w{max-width:960px;margin:0 auto;padding:20px max(16px,env(safe-area-inset-right,0px)) 48px max(16px,env(safe-area-inset-left,0px));display:flex;flex-direction:column;gap:20px}
nav{display:flex;flex-wrap:wrap;gap:6px}nav a{color:var(--suave);text-decoration:none;padding:6px 12px;border:1px solid var(--linha);border-radius:6px;font-size:13px}
nav a.at{color:var(--ouro);border-color:var(--ouro)}nav a:hover{color:var(--texto)}
h1{font:700 22px Sora,sans-serif;margin:0} h2{font:600 15px Sora,sans-serif;margin:0 0 10px}
.sub{color:var(--suave);margin:4px 0 0}
.nums{display:grid;grid-template-columns:repeat(3,1fr);gap:12px} @media(max-width:620px){.nums{grid-template-columns:1fr}}
.n,.b{background:var(--painel);border:1px solid var(--linha);border-radius:8px;padding:14px 16px;min-width:0}
.n.d{border-color:var(--ouro)} .n .r{font-size:12px;color:var(--suave)} .n .v{font:600 24px 'IBM Plex Mono',monospace}
.pos{color:var(--alta)} .neg{color:var(--baixa)} .mudo{color:var(--suave)}
.t{overflow-x:auto} table{width:100%;border-collapse:collapse;font:13px 'IBM Plex Mono',monospace;font-variant-numeric:tabular-nums}
th{text-align:left;font:500 12px Inter,sans-serif;color:var(--suave);padding:6px 8px;border-bottom:1px solid var(--linha)}
td{padding:7px 8px;border-bottom:1px solid var(--linha);white-space:nowrap}
.chip{font:600 11px 'IBM Plex Mono',monospace;padding:2px 7px;border-radius:4px;background:rgba(139,152,166,.15);color:var(--suave)}
.chip.c{background:rgba(63,182,139,.15);color:var(--alta)} .chip.v{background:rgba(229,96,90,.15);color:var(--baixa)} .chip.s{background:rgba(224,168,74,.15);color:var(--ouro)}
svg{width:100%;height:auto;display:block} .grade{stroke:#1f2933} .eixo{fill:var(--suave);font:11px 'IBM Plex Mono',monospace}
.l-bot{fill:none;stroke:var(--ouro);stroke-width:2} .l-hold{fill:none;stroke:var(--suave);stroke-width:1.5;stroke-dasharray:4 3}
.leg{display:flex;gap:16px;font-size:12px;color:var(--suave);margin-bottom:8px} .leg i{display:inline-block;width:14px;height:3px;vertical-align:middle;margin-right:5px}
.vazio{color:var(--suave);margin:0} .estr{color:var(--ouro)}
</style></head><body><div class="w">
<nav><a class="at" href="./">Diário da Demo</a><a href="evolucao.html">Evolução</a><a href="painel.html">Mesa de Treino</a></nav>
<header><h1>Diário da Demo</h1><p class="sub">Dinheiro fictício: US$ 1.000 em cada uma das 6 moedas, desde ${e.inicio}. Atualizado a cada hora, última vez em ${horario} (Brasília).</p>
<p class="sub">Estratégia aprendida hoje: <span class="estr">${e.estrategia}</span>. <a href="evolucao.html" style="color:var(--ouro)">Ver como ele chegou nela</a></p></header>
<div class="nums">
  <div class="n d"><div class="r">Bot (total)</div><div class="v ${cls(rBot)}">${pct(rBot)}</div><div class="mudo">US$ ${fmt(h.bot)}</div></div>
  <div class="n"><div class="r">Comprar e segurar</div><div class="v ${cls(rHold)}">${pct(rHold)}</div><div class="mudo">US$ ${fmt(h.hold)}</div></div>
  <div class="n"><div class="r">Dias acompanhados</div><div class="v">${e.historico.length}</div><div class="mudo">${e.operacoes.length} operações</div></div>
</div>
<section class="b"><h2>Patrimônio total</h2><div class="leg"><span><i style="background:var(--ouro)"></i>Bot</span><span><i style="background:var(--suave)"></i>Comprar e segurar</span></div>${grafico(e.historico)}</section>
<section class="b"><h2>Por moeda</h2><div class="t"><table><thead><tr><th>Moeda</th><th>Agora</th><th>Preço</th><th>Saldo</th><th>Bot</th><th>Comprar e segurar</th><th>Vendas</th></tr></thead><tbody>${linhas}</tbody></table></div></section>
<section class="b"><h2>Operações</h2><div class="t"><table><thead><tr><th>Data</th><th>Moeda</th><th>Tipo</th><th>Preço</th><th>Resultado</th></tr></thead><tbody>${ops}</tbody></table></div></section>
</div></body></html>`;
}

main().catch((e) => { console.error('Erro:', e.message); process.exit(1); });

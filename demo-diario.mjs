// Demo ao vivo (dinheiro de mentira) dos bots da equipe.
// Cada bot começa com US$ 1.000, divididos igualmente entre as 6 moedas,
// e usa a regra que aprendeu por último no estudo (progresso.json).
// Pode rodar a qualquer hora: decisões só acontecem em velas diárias fechadas,
// mas o valor é atualizado com o preço do momento. Nenhuma ordem real é enviada.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOEDAS, BOTS, TAXA, FIXA, buscarVelas, buscarHumor, anexarHumor, passo, descrever } from './estrategia.mjs';

const PASTA = dirname(fileURLToPath(import.meta.url));
const ARQ = join(PASTA, 'carteira-demo.json');
const REL = join(PASTA, 'relatorio.html');
const PROG = join(PASTA, 'progresso.json');
const POR_BOT = 1000, POR_MOEDA = POR_BOT / MOEDAS.length;

const dia = (t) => new Date(t).toISOString().slice(0, 10);
const us = (n, d = 0) => 'US$ ' + n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const sinal = (n) => (n >= 0 ? '+' : '−') + us(Math.abs(n), 2);
const cls = (n) => (n >= 0 ? 'pos' : 'neg');

async function main() {
  const prog = existsSync(PROG) ? JSON.parse(readFileSync(PROG, 'utf8')) : null;
  const regra = (id) => prog?.atuais?.[id]?.config || FIXA;
  let estado = existsSync(ARQ) ? JSON.parse(readFileSync(ARQ, 'utf8')) : null;
  if (!estado?.bots || Object.keys(estado.bots).length !== BOTS.length || !BOTS.every((b) => estado.bots[b.id]))
    estado = { inicio: null, bots: {}, operacoes: [], historico: [], precoInicial: {} };   // começa de novo quando a equipe muda
  let humor = new Map();
  try { humor = await buscarHumor(); } catch (e) { console.log('Sem Índice de Medo e Ganância hoje:', e.message); }
  const novas = [], agora = {};

  for (const par of MOEDAS) {
    const { fechadas: v, agora: preco } = await buscarVelas(par, 300);
    anexarHumor(v, humor);
    agora[par] = preco;
    estado.precoInicial[par] ??= v.at(-1).close;
    estado.inicio ??= dia(v.at(-1).t);
    for (const b of BOTS) {
      const bot = (estado.bots[b.id] ??= { moedas: {} });
      let c = bot.moedas[par];
      if (!c) { bot.moedas[par] = { usdt: POR_MOEDA, moeda: 0, entrada: 0, topo: 0, ultimaVela: v.at(-1).t }; continue; }
      const cfg = regra(b.id);
      for (let i = 1; i < v.length; i++) {
        if (v[i].t <= c.ultimaVela) continue;
        passo(c, v, i, cfg, (o) => {
          const reg = { data: dia(v[i].t), bot: b.id, par, ...o };
          estado.operacoes.push(reg); novas.push(reg);
        });
        c.ultimaVela = v[i].t;
      }
    }
  }

  const valor = (id) => MOEDAS.reduce((s, par) => { const c = estado.bots[id].moedas[par]; return s + c.usdt + c.moeda * agora[par]; }, 0);
  const valores = Object.fromEntries(BOTS.map((b) => [b.id, +valor(b.id).toFixed(2)]));
  const guardar = MOEDAS.reduce((s, par) => s + POR_MOEDA * (1 - TAXA) / estado.precoInicial[par] * agora[par], 0);
  // Dois cenários ao vivo, os dois começando com US$ 1.000 por bot:
  //  "sozinhos" = cada bot com seus US$ 1.000, sem trocar dinheiro (é a soma dos 3)
  //  "equipe"   = o dinheiro acompanha os pesos do estudo (50/30/20 para o melhor dos últimos 3 meses)
  const inicialTotal = POR_BOT * BOTS.length;
  const pesos = prog?.pesosAtuais || Object.fromEntries(BOTS.map((b) => [b.id, 1 / BOTS.length]));
  estado.cenarios ??= { equipe: inicialTotal };
  if (estado.ultimoValor) {
    const fator = BOTS.reduce((s, b) => s + pesos[b.id] * (valores[b.id] / (estado.ultimoValor[b.id] || valores[b.id])), 0);
    estado.cenarios.equipe = +(estado.cenarios.equipe * fator).toFixed(2);
  }
  estado.ultimoValor = valores;
  estado.cenarios.sozinhos = +BOTS.reduce((s, b) => s + valores[b.id], 0).toFixed(2);
  const hoje = new Date().toISOString().slice(0, 10);
  estado.historico = estado.historico.filter((h) => h.data !== hoje);
  estado.historico.push({ data: hoje, ...valores, guardar: +guardar.toFixed(2), ...estado.cenarios });
  estado.atualizadoEm = new Date().toISOString();

  writeFileSync(ARQ, JSON.stringify(estado, null, 2));
  writeFileSync(REL, relatorio(estado, agora, valores, guardar, prog));

  console.log(`Demo: ${BOTS.map((b) => `${b.nome} US$ ${valores[b.id]}`).join(' | ')} | Só guardar US$ ${guardar.toFixed(2)}`);
  for (const o of novas) console.log(`  ${o.data} ${o.bot} ${o.par} ${o.tipo} a ${o.preco}`);
}

function relatorio(e, agora, valores, guardar, prog) {
  const horario = new Date(e.atualizadoEm).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
  const BOT = Object.fromEntries(BOTS.map((b) => [b.id, b]));
  const ranking = BOTS.slice().sort((a, b) => valores[b.id] - valores[a.id]);
  const comprado = (id) => MOEDAS.filter((par) => e.bots[id].moedas[par].moeda > 0).map((p) => p.replace('USDT', ''));
  const cards = ranking.map((b, i) => {
    const g = valores[b.id] - POR_BOT, cmp = comprado(b.id);
    return `<article class="bot" style="--c:${b.cor}">
      <div class="topo"><span class="pos-n">${i + 1}º</span><h3>${b.nome}</h3>${prog ? `<span class="peso">${Math.round(prog.pesosAtuais[b.id] * 100)}% na equipe</span>` : ''}</div>
      <div class="grande ${cls(g)}">${us(valores[b.id], 2)}</div>
      <div class="${cls(g)}">${g >= 0 ? 'ganhou' : 'perdeu'} ${us(Math.abs(g), 2)}</div>
      <p class="estado">${cmp.length ? `Comprado em: <strong>${cmp.join(', ')}</strong>` : 'Esperando: está sem nenhuma moeda agora.'}</p>
      <p class="regra">${prog?.atuais?.[b.id]?.descricao || ''}</p></article>`;
  }).join('');
  const total = BOTS.reduce((s, b) => s + valores[b.id], 0), total0 = POR_BOT * BOTS.length;
  const ops = e.operacoes.slice().reverse().map((o) => `<tr><td>${o.data}</td>
    <td><span class="dot" style="background:${BOT[o.bot].cor}"></span>${BOT[o.bot].nome}</td><td>${o.par.replace('USDT', '')}</td>
    <td>${o.tipo === 'COMPRA' ? '<span class="pos">comprou</span>' : '<span class="neg">vendeu</span>'}</td>
    <td>${o.preco.toLocaleString('pt-BR', { maximumFractionDigits: o.preco < 1 ? 5 : 2 })}</td>
    <td class="${o.res == null ? '' : cls(o.res)}">${o.res == null ? '' : (o.res >= 0 ? '+' : '') + o.res.toFixed(1).replace('.', ',') + '%'}</td></tr>`).join('')
    || '<tr><td colspan="6" class="mudo">Nenhuma compra ainda. Os bots só entram quando a regra deles dá sinal no fechamento do dia, o que pode levar dias ou semanas.</td></tr>';

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Diário da Demo</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;600&family=Sora:wght@600;700;800&family=Inter:wght@400;500;600&display=swap">
<style>
:root{--bg:#0f1419;--painel:#171e26;--linha:#26313d;--texto:#e6ebf0;--suave:#8b98a6;--ouro:#e0a84a;--alta:#3fb68b;--baixa:#e5605a;color-scheme:dark}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--texto);font:15px/1.55 Inter,'Segoe UI',sans-serif}
.w{max-width:1000px;margin:0 auto;padding:20px max(16px,env(safe-area-inset-right,0px)) 56px max(16px,env(safe-area-inset-left,0px));display:flex;flex-direction:column;gap:22px}
nav{display:flex;flex-wrap:wrap;gap:6px}nav a{color:var(--suave);text-decoration:none;padding:6px 12px;border:1px solid var(--linha);border-radius:6px;font-size:13px}
nav a.at{color:var(--ouro);border-color:var(--ouro)}nav a:hover{color:var(--texto)}
h1{font:800 26px Sora,sans-serif;margin:0}h2{font:700 18px Sora,sans-serif;margin:0}h3{font:700 17px Sora,sans-serif;margin:0}
.sub{color:var(--suave);margin:6px 0 0;max-width:68ch}.mudo{color:var(--suave)}.pos{color:var(--alta)}.neg{color:var(--baixa)}
.b{background:var(--painel);border:1px solid var(--linha);border-radius:10px;padding:18px 20px;min-width:0}
.resp{display:grid;grid-template-columns:repeat(3,1fr);border:1px solid var(--linha);border-radius:10px;background:var(--painel);overflow:hidden}
.resp>div{padding:18px 20px;border-right:1px solid var(--linha)}.resp>div:last-child{border-right:0}
@media(max-width:720px){.resp{grid-template-columns:1fr}.resp>div{border-right:0;border-bottom:1px solid var(--linha)}}
.resp .r{font-size:13px;color:var(--suave)}.resp .v{font:700 28px Sora,sans-serif;font-variant-numeric:tabular-nums}
.bots{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}@media(max-width:1000px){.bots{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:620px){.bots{grid-template-columns:1fr}}
.bot{background:var(--painel);border:1px solid var(--linha);border-top:4px solid var(--c);border-radius:10px;padding:16px 18px;display:flex;flex-direction:column;gap:6px;min-width:0}
.topo{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}.pos-n{font:800 15px Sora,sans-serif;color:var(--c)}.peso{margin-left:auto;font:600 12px 'IBM Plex Mono',monospace;color:var(--c)}
.grande{font:700 26px Sora,sans-serif;font-variant-numeric:tabular-nums}.estado{margin:4px 0 0;font-size:14px}.regra{margin:0;font-size:13px;color:var(--suave);border-top:1px solid var(--linha);padding-top:8px}
.t{overflow-x:auto;margin-top:10px}table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}
th{text-align:left;font:500 12px Inter,sans-serif;color:var(--suave);padding:6px 8px;border-bottom:1px solid var(--linha)}td{padding:8px;border-bottom:1px solid var(--linha);white-space:nowrap}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:7px}
</style></head><body><div class="w">
<nav><a class="at" href="./">Diário da Demo</a><a href="sala.html">Escritório dos Bots</a><a href="evolucao.html">Evolução</a><a href="painel.html">Mesa de Treino</a></nav>
<header><h1>Diário da Demo</h1><p class="sub">Os ${BOTS.length} bots operando ao vivo com dinheiro de mentira desde ${e.inicio.split('-').reverse().join('/')}. Cada um começou com US$ 1.000. Atualizado a cada hora, última vez em ${horario} (Brasília).</p></header>
<section><h2>Os dois cenários, ao vivo</h2><p class="sub">Os mesmos ${BOTS.length} bots, começando com ${us(total0)} nos dois cenários. Só muda quem fica com o dinheiro.</p></section>
<div class="resp">
  <div><div class="r">Dar mais para quem vai melhor<br><span class="mudo" style="font-size:12px">40% / 30% / 20% / 10% conforme os últimos 3 meses</span></div><div class="v ${cls(e.cenarios.equipe - total0)}">${us(e.cenarios.equipe, 2)}</div><div class="${cls(e.cenarios.equipe - total0)}">${sinal(e.cenarios.equipe - total0)}</div></div>
  <div><div class="r">Cada um por si<br><span class="mudo" style="font-size:12px">cada bot com seus US$ 1.000</span></div><div class="v ${cls(total - total0)}">${us(total, 2)}</div><div class="${cls(total - total0)}">${sinal(total - total0)}</div></div>
  <div><div class="r">Só guardar as moedas<br><span class="mudo" style="font-size:12px">para comparar</span></div><div class="v ${cls(guardar - POR_BOT)}">${us(guardar * BOTS.length, 2)}</div><div class="${cls(guardar - POR_BOT)}">${sinal((guardar - POR_BOT) * BOTS.length)}</div></div>
</div>
<p class="sub" style="margin-top:-8px">${Math.abs(e.cenarios.equipe - total) < 1 ? 'Por enquanto os dois cenários estão empatados.' : e.cenarios.equipe > total ? `Por enquanto, dar mais para quem vai melhor está ganhando por ${us(e.cenarios.equipe - total, 2)}.` : `Por enquanto, cada um por si está ganhando por ${us(total - e.cenarios.equipe, 2)}.`} No estudo dos últimos 4,5 anos eles ficaram quase empatados. Veja na <a href="evolucao.html" style="color:var(--ouro)">Evolução</a>.</p>
<section><h2>Como cada bot está</h2><div class="bots" style="margin-top:12px">${cards}</div></section>
<section class="b"><h2>Compras e vendas</h2><div class="t"><table><thead><tr><th>Dia</th><th>Bot</th><th>Moeda</th><th>O que fez</th><th>Preço (US$)</th><th>Resultado</th></tr></thead><tbody>${ops}</tbody></table></div></section>
</div></body></html>`;
}

main().catch((e) => { console.error('Erro:', e.message); process.exit(1); });

// Demo ao vivo (dinheiro de mentira) dos bots da equipe.
// Cada bot começa com US$ 1.000, divididos igualmente entre as 6 moedas,
// e usa a regra que o estudo escolheu para o mês (progresso.json). O que ele já comprou
// continua seguindo a regra com que foi comprado, até ser vendido.
// Pode rodar a qualquer hora: decisões só acontecem em velas diárias fechadas,
// mas o valor é atualizado com o preço do momento. Nenhuma ordem real é enviada.

import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOEDAS, BOTS, TAXA, buscarVelas, buscarHumor, anexarHumor, passo, descrever } from './estrategia.mjs';

const PASTA = dirname(fileURLToPath(import.meta.url));
const ARQ = join(PASTA, 'carteira-demo.json');
const REL = join(PASTA, 'relatorio.html');
const PROG = join(PASTA, 'progresso.json');
const AVISO = join(PASTA, 'resumo-pendente.md'), AVISO_TITULO = join(PASTA, 'resumo-titulo.txt');
const SITE = 'https://nathanamaral180.github.io/bot-trader/';
const POR_BOT = 1000, POR_MOEDA = POR_BOT / MOEDAS.length;

const dia = (t) => new Date(t).toISOString().slice(0, 10);
const us = (n, d = 0) => 'US$ ' + n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const sinal = (n) => (n >= 0 ? '+' : '−') + us(Math.abs(n), 2);
const cls = (n) => (n >= 0 ? 'pos' : 'neg');

async function main() {
  if (!existsSync(PROG)) throw new Error('Falta o progresso.json. Rode antes: node estudo.mjs');
  const prog = JSON.parse(readFileSync(PROG, 'utf8'));
  // Regra do bot no dia `t`: muda só na virada do mês do estudo. null = parado (não compra nada novo).
  const regra = (id, t) => {
    const D = dia(t);
    if (D >= prog.desde) return prog.atuais[id].config;
    return prog.passos.findLast((p) => p.inicio <= D)?.bots[id].config ?? null;
  };
  let estado = existsSync(ARQ) ? JSON.parse(readFileSync(ARQ, 'utf8')) : null;
  if (!estado?.bots || Object.keys(estado.bots).length !== BOTS.length || !BOTS.every((b) => estado.bots[b.id]))
    estado = { inicio: null, bots: {}, operacoes: [], historico: [], precoInicial: {} };   // começa de novo quando a equipe muda
  // Registro dia a dia. Se ainda não existe, refaz a demo desde o primeiro dia para preencher.
  if (estado.inicio && !estado.dias) {
    for (const b of Object.values(estado.bots)) for (const c of Object.values(b.moedas)) {
      Object.assign(c, { usdt: POR_MOEDA, moeda: 0, entrada: 0, topo: 0, tEntrada: 0, regra: null, ultimaVela: Date.parse(estado.inicio + 'T00:00:00Z') });
    }
    estado.operacoes = [];
  }
  estado.dias ??= {};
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
      if (!c) { bot.moedas[par] = { usdt: POR_MOEDA, moeda: 0, entrada: 0, topo: 0, tEntrada: 0, regra: null, ultimaVela: v.at(-1).t }; continue; }
      for (let i = 1; i < v.length; i++) {
        if (v[i].t <= c.ultimaVela) continue;
        const cfg = regra(b.id, v[i].t);
        passo(c, v, i, cfg, (o) => {
          const reg = { data: dia(v[i].t), bot: b.id, par, ...o };
          estado.operacoes.push(reg); novas.push(reg);
        });
        c.ultimaVela = v[i].t;
        // fotografia do fechamento do dia
        const D = dia(v[i].t), reg = (estado.dias[D] ??= { data: D, valores: {}, guardar: {}, regras: {}, humor: null });
        (reg.valores[b.id] ??= {})[par] = +(c.usdt + c.moeda * v[i].close).toFixed(2);
        reg.regras[b.id] = cfg ? descrever(cfg) : 'Parado: nenhuma regra funcionou no último ano.';
        reg.guardar[par] = +(POR_MOEDA * (1 - TAXA) / estado.precoInicial[par] * v[i].close).toFixed(2);
        if (par === 'BTCUSDT' && v[i].fg != null) reg.humor = v[i].fg;
      }
    }
  }

  const valor = (id) => MOEDAS.reduce((s, par) => { const c = estado.bots[id].moedas[par]; return s + c.usdt + c.moeda * agora[par]; }, 0);
  const valores = Object.fromEntries(BOTS.map((b) => [b.id, +valor(b.id).toFixed(2)]));
  const guardar = MOEDAS.reduce((s, par) => s + POR_MOEDA * (1 - TAXA) / estado.precoInicial[par] * agora[par], 0);
  // Dois cenários ao vivo, os dois começando com US$ 1.000 por bot:
  //  "sozinhos" = cada bot com seus US$ 1.000, sem trocar dinheiro (é a soma dos 4)
  //  "equipe"   = na virada do mês o dinheiro é redividido (40/30/20/10 para o melhor dos últimos 3 meses),
  //               com taxa sobre a parte investida que muda de mãos; durante o mês cada fatia segue o seu bot
  const inicialTotal = POR_BOT * BOTS.length;
  estado.cenarios ??= { equipe: inicialTotal };
  const eq = estado.cenarios, pesos = prog.pesosAtuais;
  const antes = eq.fatias || Object.fromEntries(BOTS.map((b) => [b.id, eq.equipe * pesos[b.id]]));
  let fatias = Object.fromEntries(BOTS.map((b) => [b.id, antes[b.id] * valores[b.id] / (estado.ultimoValor?.[b.id] || valores[b.id])]));
  let totalEquipe = BOTS.reduce((s, b) => s + fatias[b.id], 0);
  if (eq.desde && eq.desde !== prog.desde) {
    const parteInvestida = (id) => 1 - MOEDAS.reduce((s, par) => s + estado.bots[id].moedas[par].usdt, 0) / valores[id];
    totalEquipe -= BOTS.reduce((s, b) => s + Math.abs(totalEquipe * pesos[b.id] - fatias[b.id]) * parteInvestida(b.id) * TAXA, 0);
    fatias = Object.fromEntries(BOTS.map((b) => [b.id, totalEquipe * pesos[b.id]]));
  }
  estado.cenarios = { equipe: +totalEquipe.toFixed(2), fatias, desde: prog.desde };
  estado.ultimoValor = valores;
  estado.cenarios.sozinhos = +BOTS.reduce((s, b) => s + valores[b.id], 0).toFixed(2);
  const hoje = new Date().toISOString().slice(0, 10);
  estado.historico = estado.historico.filter((h) => h.data !== hoje);
  estado.historico.push({ data: hoje, ...valores, guardar: +guardar.toFixed(2), equipe: estado.cenarios.equipe, sozinhos: estado.cenarios.sozinhos });
  estado.atualizadoEm = new Date().toISOString();

  // Aviso diário (só quando roda no GitHub): resume os dias fechados que ainda não foram avisados
  const completos = diasCompletos(estado);
  if (process.env.GITHUB_ACTIONS && completos.length) {
    const pendentes = completos.filter((d) => !estado.ultimoAviso || d.data > estado.ultimoAviso);
    const enviar = estado.ultimoAviso ? pendentes.slice(-3) : completos.slice(-1);
    if (enviar.length) {
      const ultimo = enviar.at(-1);
      writeFileSync(AVISO_TITULO, tituloDia(ultimo));
      writeFileSync(AVISO, enviar.slice().reverse().map((d) => markdownDia(d)).join('\n\n---\n\n') + `\n\n[Abrir o Diário da Demo](${SITE}) · [Escritório dos Bots](${SITE}sala.html)\n\n_Simulação com dinheiro de mentira. Nenhuma ordem real foi enviada._`);
      estado.ultimoAviso = ultimo.data;
    }
  } else { rmSync(AVISO, { force: true }); rmSync(AVISO_TITULO, { force: true }); }

  writeFileSync(ARQ, JSON.stringify(estado, null, 2));
  writeFileSync(REL, relatorio(estado, agora, valores, guardar, prog));

  console.log(`Demo: ${BOTS.map((b) => `${b.nome} US$ ${valores[b.id]}`).join(' | ')} | Só guardar US$ ${guardar.toFixed(2)}`);
  for (const o of novas) console.log(`  ${o.data} ${o.bot} ${o.par} ${o.tipo} a ${o.preco}`);
}

// ---------- Resumo de cada dia ----------
const EMOJI = { surfista: '🟠', cruzador: '🔵', pechincheiro: '🟣', leitor: '🩷' };
const rotuloHumor = (v) => v <= 25 ? 'medo extremo' : v < 45 ? 'medo' : v <= 55 ? 'neutro' : v < 75 ? 'ganância' : 'euforia';
const dataBR = (d) => d.split('-').reverse().join('/');
const pctTxt = (n) => (n >= 0 ? '+' : '−') + Math.abs(n).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%';

// Dias em que todos os bots já fecharam todas as moedas, com a variação em relação ao dia anterior
function diasCompletos(e) {
  const out = [];
  let anterior = null;
  for (const D of Object.keys(e.dias).sort()) {
    const r = e.dias[D];
    if (!BOTS.every((b) => r.valores[b.id] && MOEDAS.every((p) => r.valores[b.id][p] != null))) continue;
    const total = Object.fromEntries(BOTS.map((b) => [b.id, MOEDAS.reduce((s, p) => s + r.valores[b.id][p], 0)]));
    const antes = anterior ? anterior.total : Object.fromEntries(BOTS.map((b) => [b.id, POR_BOT]));
    const equipe = BOTS.reduce((s, b) => s + total[b.id], 0), equipeAntes = BOTS.reduce((s, b) => s + antes[b.id], 0);
    const guardar = MOEDAS.reduce((s, p) => s + (r.guardar[p] || 0), 0) * BOTS.length;
    const bots = BOTS.map((b) => {
      const ops = e.operacoes.filter((o) => o.data === D && o.bot === b.id);
      const mudou = anterior && anterior.regras[b.id] && anterior.regras[b.id] !== r.regras[b.id];
      return { ...b, valor: total[b.id], antes: antes[b.id], ops, regra: r.regras[b.id], mudou };
    });
    const d = { data: D, bots, total, equipe, equipeAntes, guardar, humor: r.humor, regras: r.regras };
    out.push(d); anterior = d;
  }
  return out;
}
function oQueFez(b) {
  if (!b.ops.length) return 'Não comprou nem vendeu: a regra não deu sinal.';
  return b.ops.map((o) => o.tipo === 'COMPRA'
    ? `Comprou ${o.par.replace('USDT', '')} a ${us(o.preco, o.preco < 1 ? 4 : 2)}.`
    : `Vendeu ${o.par.replace('USDT', '')} (${o.tipo === 'STOP' ? 'stop de proteção' : o.tipo === 'ALVO' ? 'bateu o alvo' : 'sinal de venda'}): ${pctTxt(o.res)}.`).join(' ');
}
function tituloDia(d) {
  const v = (d.equipe / d.equipeAntes - 1) * 100;
  return `Resumo do dia ${dataBR(d.data)}: equipe com ${us(d.equipe)} (${pctTxt(v)} no dia)`;
}
function markdownDia(d) {
  const linhas = d.bots.map((b) => `- ${EMOJI[b.id] || '•'} **${b.nome}**: ${us(b.valor, 2)} (${pctTxt((b.valor / b.antes - 1) * 100)} no dia). ${oQueFez(b)}${b.mudou ? ` **Trocou de regra:** ${b.regra}` : ''}`);
  const total0 = POR_BOT * BOTS.length;
  return [
    `### Dia ${dataBR(d.data)} (fechamento às 21h de Brasília)`,
    `**Equipe:** ${us(d.equipe, 2)} · no dia ${pctTxt((d.equipe / d.equipeAntes - 1) * 100)} · desde o início ${pctTxt((d.equipe / total0 - 1) * 100)}`,
    `**Se só tivesse guardado as moedas:** ${us(d.guardar, 2)} (${pctTxt((d.guardar / total0 - 1) * 100)} desde o início)`,
    d.humor != null ? `**Humor do mercado:** ${d.humor} (${rotuloHumor(d.humor)})` : '',
    '', ...linhas,
  ].filter((x) => x !== null).join('\n');
}
function htmlDia(d, aberto) {
  const total0 = POR_BOT * BOTS.length, vDia = (d.equipe / d.equipeAntes - 1) * 100;
  const itens = d.bots.map((b) => {
    const v = (b.valor / b.antes - 1) * 100;
    return `<li style="--c:${b.cor}"><b>${b.nome}</b><span class="${cls(v)}">${us(b.valor, 2)} · ${pctTxt(v)}</span><p>${oQueFez(b)}${b.mudou ? ` <strong class="troca">Trocou de regra:</strong> ${b.regra}` : ''}</p></li>`;
  }).join('');
  return `<details class="dia"${aberto ? ' open' : ''}><summary><span class="dia-data">${dataBR(d.data)}</span><span>Equipe ${us(d.equipe, 2)}</span><span class="${cls(vDia)}">${pctTxt(vDia)} no dia</span>${d.humor != null ? `<span class="mudo">humor ${d.humor} · ${rotuloHumor(d.humor)}</span>` : ''}</summary>
    <ul class="dia-bots">${itens}</ul>
    <p class="mudo dia-rodape">Desde o início: equipe ${pctTxt((d.equipe / total0 - 1) * 100)} · só guardar ${pctTxt((d.guardar / total0 - 1) * 100)}</p></details>`;
}

function relatorio(e, agora, valores, guardar, prog) {
  const dias = diasCompletos(e);
  const horario = new Date(e.atualizadoEm).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
  const BOT = Object.fromEntries(BOTS.map((b) => [b.id, b]));
  const ranking = BOTS.slice().sort((a, b) => valores[b.id] - valores[a.id]);
  const comprado = (id) => MOEDAS.filter((par) => e.bots[id].moedas[par].moeda > 0).map((p) => p.replace('USDT', ''));
  const cards = ranking.map((b, i) => {
    const g = valores[b.id] - POR_BOT, cmp = comprado(b.id);
    const antiga = MOEDAS.filter((p) => { const c = e.bots[b.id].moedas[p]; return c.moeda > 0 && c.regra && descrever(c.regra) !== prog.atuais[b.id].descricao; }).map((p) => p.replace('USDT', ''));
    return `<article class="bot" style="--c:${b.cor}">
      <div class="topo"><span class="pos-n">${i + 1}º</span><h3>${b.nome}</h3><span class="peso">${Math.round(e.cenarios.fatias[b.id] / e.cenarios.equipe * 100)}% na equipe</span></div>
      <div class="grande ${cls(g)}">${us(valores[b.id], 2)}</div>
      <div class="${cls(g)}">${g >= 0 ? 'ganhou' : 'perdeu'} ${us(Math.abs(g), 2)}</div>
      <p class="estado">${cmp.length ? `Comprado em: <strong>${cmp.join(', ')}</strong>` : 'Esperando: está sem nenhuma moeda agora.'}</p>
      <p class="regra">${prog.atuais[b.id].descricao}</p>${antiga.length ? `<p class="regra">${antiga.join(', ')}: comprado com a regra anterior, e só sai por ela.</p>` : ''}</article>`;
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
.dias{display:flex;flex-direction:column;gap:8px;margin-top:12px}
.dia{border:1px solid var(--linha);border-radius:10px;background:#131a24}
.dia summary{cursor:pointer;display:flex;flex-wrap:wrap;gap:6px 16px;align-items:baseline;padding:12px 14px;font-variant-numeric:tabular-nums}
.dia-data{font:700 16px Sora,sans-serif}.dia[open] summary{border-bottom:1px solid var(--linha)}
.dia-bots{list-style:none;margin:0;padding:10px 14px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}@media(max-width:700px){.dia-bots{grid-template-columns:1fr}}
.dia-bots li{border-left:3px solid var(--c);padding:2px 0 2px 10px}.dia-bots li b{color:var(--c);margin-right:8px}.dia-bots li span{font:600 13px 'IBM Plex Mono',monospace}
.dia-bots li p{margin:4px 0 0;font-size:14px}.troca{color:var(--ouro)}.dia-rodape{margin:0;padding:0 14px 12px;font-size:13px}
</style></head><body><div class="w">
<nav><a class="at" href="./">Diário da Demo</a><a href="sala.html">Escritório dos Bots</a><a href="evolucao.html">Evolução</a><a href="painel.html">Mesa de Treino</a></nav>
<header><h1>Diário da Demo</h1><p class="sub">Os ${BOTS.length} bots operando ao vivo com dinheiro de mentira desde ${e.inicio.split('-').reverse().join('/')}. Cada um começou com US$ 1.000. Atualizado a cada hora, última vez em ${horario} (Brasília).</p></header>
<section class="b"><h2>O que eles fizeram, dia a dia</h2>
<p class="sub">Cada dia fecha às 21h (horário de Brasília), quando os bots tomam as decisões. Toque num dia para ver os detalhes.</p>
<div class="dias">${dias.length ? dias.slice().reverse().slice(0, 90).map((d, i) => htmlDia(d, i === 0)).join('') : '<p class="mudo">O primeiro dia completo aparece depois do próximo fechamento, às 21h.</p>'}</div></section>
<section><h2>Os dois cenários, ao vivo</h2><p class="sub">Os mesmos ${BOTS.length} bots, começando com ${us(total0)} nos dois cenários. Só muda quem fica com o dinheiro.</p></section>
<div class="resp">
  <div><div class="r">Dar mais para quem vai melhor<br><span class="mudo" style="font-size:12px">40% / 30% / 20% / 10% conforme os últimos 3 meses, redividido uma vez por mês</span></div><div class="v ${cls(e.cenarios.equipe - total0)}">${us(e.cenarios.equipe, 2)}</div><div class="${cls(e.cenarios.equipe - total0)}">${sinal(e.cenarios.equipe - total0)}</div></div>
  <div><div class="r">Cada um por si<br><span class="mudo" style="font-size:12px">cada bot com seus US$ 1.000</span></div><div class="v ${cls(total - total0)}">${us(total, 2)}</div><div class="${cls(total - total0)}">${sinal(total - total0)}</div></div>
  <div><div class="r">Só guardar as moedas<br><span class="mudo" style="font-size:12px">para comparar</span></div><div class="v ${cls(guardar - POR_BOT)}">${us(guardar * BOTS.length, 2)}</div><div class="${cls(guardar - POR_BOT)}">${sinal((guardar - POR_BOT) * BOTS.length)}</div></div>
</div>
<p class="sub" style="margin-top:-8px">${Math.abs(e.cenarios.equipe - total) < 1 ? 'Por enquanto os dois cenários estão empatados.' : e.cenarios.equipe > total ? `Por enquanto, dar mais para quem vai melhor está ganhando por ${us(e.cenarios.equipe - total, 2)}.` : `Por enquanto, cada um por si está ganhando por ${us(total - e.cenarios.equipe, 2)}.`} No estudo desde 2022, US$ 1.000 viraram ${us(prog.passos.at(-1).dinheiro.equipe)} dando mais para quem vai melhor e ${us(prog.passos.at(-1).dinheiro.sozinhos)} com cada um por si. Veja na <a href="evolucao.html" style="color:var(--ouro)">Evolução</a>.</p>
<section><h2>Como cada bot está</h2><div class="bots" style="margin-top:12px">${cards}</div></section>
<section class="b"><h2>Compras e vendas</h2><div class="t"><table><thead><tr><th>Dia</th><th>Bot</th><th>Moeda</th><th>O que fez</th><th>Preço (US$)</th><th>Resultado</th></tr></thead><tbody>${ops}</tbody></table></div></section>
</div></body></html>`;
}

main().catch((e) => { console.error('Erro:', e.message); process.exit(1); });

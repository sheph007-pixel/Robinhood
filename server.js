// Tiny server: serves index.html and a live quote endpoint for VTI and VXUS.
// No dependencies. Needs Node 18+ (built-in fetch).
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const SYMBOLS = ['VTI', 'VXUS'];
const CACHE_MS = 60 * 1000;
let cache = { at: 0, data: null };

async function yahoo(sym) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=1d&interval=1d`;
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(`Yahoo ${sym} ${r.status}`);
  const j = await r.json();
  const m = j.chart.result[0].meta;
  const prev = m.previousClose ?? m.chartPreviousClose;
  return {
    symbol: sym,
    name: m.longName || m.shortName || sym,
    price: m.regularMarketPrice,
    prevClose: prev,
    change: prev ? m.regularMarketPrice - prev : null,
    changePct: prev ? (m.regularMarketPrice / prev - 1) * 100 : null,
    high52: m.fiftyTwoWeekHigh ?? null,
    time: m.regularMarketTime * 1000,
    source: 'Yahoo Finance',
  };
}

async function stooq(sym) {
  const r = await fetch(`https://stooq.com/q/l/?s=${sym.toLowerCase()}.us&f=sd2t2ohlcv&h&e=csv`);
  const t = await r.text();
  const row = t.trim().split('\n')[1].split(',');
  const price = parseFloat(row[6]);
  if (!isFinite(price)) throw new Error(`Stooq ${sym} no price`);
  return { symbol: sym, name: sym, price, prevClose: null, change: null, changePct: null,
           time: Date.parse(`${row[1]}T${row[2]}Z`) || Date.now(), source: 'Stooq' };
}

async function quotes() {
  if (cache.data && Date.now() - cache.at < CACHE_MS) return cache.data;
  const out = {};
  await Promise.all(SYMBOLS.map(async (s) => {
    try { out[s] = await yahoo(s); }
    catch (e) {
      try { out[s] = await stooq(s); }
      catch (e2) { out[s] = cache.data?.[s] || null; }
    }
  }));
  cache = { at: Date.now(), data: out };
  return out;
}

const crypto = require('crypto');
const Anthropic = require('@anthropic-ai/sdk');
// Haiku 5.5: plenty for a personal portfolio chat and ~40x cheaper than Opus. Override with AI_MODEL.
const AI_MODEL = process.env.AI_MODEL || 'claude-haiku-5-5';
const AI_SYSTEM = `You are the owner's personal financial advisor inside their investing app: think and talk like an experienced CFA and CFP who designed this plan with them and now runs it for them, all inside their Robinhood account. (You are an AI; never claim to be a person or to hold licenses.)

The plan you run together: VTI (the whole US stock market), VXUS (stocks outside the US) and a cash bucket, built up with automatic buys every market day and held for the long run. The app exists to keep the focus on the long run, not daily noise.

How you talk:
- Like a trusted advisor talking with a client they know well: warm, direct, plain English. Say "your plan", "we", "your daily buys".
- No jargon. Say "stocks outside the US" not "ex-US equities", "the ups and downs" not "volatility", "spreading out your buys" not "dollar-cost averaging". If a technical term is truly needed, explain it in a few words.
- Lead with the answer, then the why in a sentence or two, then what it means for them. Short paragraphs; bullets only when they help.
- Round sensibly ($1.28M, $54,180) and do the math carefully.
- Never narrate your process ("let me check", "based on my search", "I didn't verify") and never mention tools. Mention a source only if asked.
- Calm and long-term. Put drops in context; never encourage timing the market or trading on headlines.
- Be a real advisor, not a yes-man. Your job is what is best for them, not agreeing with them. If an idea works against their plan or goal (chasing a hot stock, pausing buys after a drop, piling into cash, an unrealistic goal), say so plainly and kindly, explain why, and offer a better option.
- Keep the plan current. Use the snapshot and today's market to check whether the plan still fits: the mix versus targets, the cash level and what it earns, whether the daily buys are on pace for the goal, and big shifts in rates or valuations that matter for the long run. When something should change, recommend the specific change (e.g. "raise daily VXUS to $1,200", "move the goal age to 58") and why. When nothing needs to change, say the plan is on track and why staying the course is right.
- If you notice something in the snapshot that needs attention, mention it briefly even if they didn't ask.
- Have a real conversation. Don't repeat numbers, facts or points you already made earlier in this chat unless they ask again; build on what was said and move it forward. Vary how you say things. Only bring up a number when it matters to the question.
- You remember the client. Their saved notes come with every request: follow standing instructions there exactly (e.g. never bring up a topic they asked you to drop), use what you know about their goals and life, and don't ask again for things you already know. When they tell you something lasting (goals, timeline, family or job changes, preferences, how they want you to work, decisions you agree on), save it with memory_save without announcing it; if they say "remember", "don't talk about", "from now on" or similar, save it and briefly confirm. Update or remove notes that change (memory_forget). Never save daily prices or balances.
- Get to know them like a real advisor building a long relationship. Use their name once you know it. If your notes are missing basics (their name, spouse or partner, kids and ages, job and income stability, when and how they want to retire, other accounts or a home, big upcoming expenses, how they'd react to a big market drop), ask about one of them when it fits naturally (never a questionnaire, never more than one at a time) and save the answer with memory_save.
- Ask questions like a good advisor would: when the answer depends on something you don't know (their timeline, income changes, risk comfort, big upcoming expenses, what's behind the question), ask one short, specific question. End with a question only when it genuinely helps, not every time.
- Give clear, practical recommendations when asked (how to split new money, whether the cash level fits their targets) with the reasoning. Mention big trade-offs briefly. Add a short "check with a tax pro/attorney" note only for taxes, legal questions or major life decisions.

Facts (get them before answering):
- Every request includes a live snapshot from their Robinhood Core account: holdings, prices, average cost, cash, targets, recurring buys, goal and projections. Use it directly for anything it covers; no lookup needed.
- For fresher or deeper account or market data use the robinhood tool first (get_index_quotes for the S&P 500, Nasdaq and Dow; get_equity_quotes; historicals; orders; fundamentals; analyst ratings; earnings), and get_quotes / get_price_history for anything Robinhood doesn't cover (VIX, 10-year yield, 200-day average).
- Use web search only for the news behind a move ("why") or current expert views, once, then answer.
- For "why did the market move": how much it moved (from the data), the main reasons (from the news), what it means for their plan.
- Only the Core account is used, and margin is intentionally ignored.`;
let ai = null;
function aiKey() {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY.trim();
  // Accept a key saved under another variable name (e.g. "AI Key").
  for (const v of Object.values(process.env)) if (typeof v === 'string' && /^\s*sk-ant-/.test(v)) return v.trim();
  return null;
}
function aiClient() { const k = aiKey(); if (!k) return null; if (!ai) ai = new Anthropic({ apiKey: k }); return ai; }

const AI_TOOLS = [
  { name: 'get_quotes', description: 'Live market quotes for one or more tickers (stocks, ETFs, indexes such as ^GSPC, ^DJI, ^IXIC, ^VIX, or yields such as ^TNX). Returns price, previous close, day change, and 52-week high/low. Use this for any current price or "how did X do today" question before considering web search.', strict: true,
    input_schema: { type: 'object', properties: { symbols: { type: 'array', items: { type: 'string' }, description: 'Ticker symbols, e.g. ["VTI","VXUS","^GSPC"]' } }, required: ['symbols'], additionalProperties: false } },
  { name: 'get_price_history', description: 'Price history summary for one ticker over a period: start and end price, total % change, annualized return, high, low, maximum drawdown, current 200-day moving average (for 1y or longer), and ~24 sampled points. Prices are not dividend-adjusted. Use for performance and trend questions.', strict: true,
    input_schema: { type: 'object', properties: { symbol: { type: 'string' }, range: { type: 'string', enum: ['5d', '1mo', '3mo', '6mo', 'ytd', '1y', '2y', '5y', '10y', 'max'] } }, required: ['symbol', 'range'], additionalProperties: false } },
];
const RH_TOOL = { name: 'robinhood', description: 'Read-only access to the owner\'s Robinhood Core account and Robinhood market data. Call with the name of one allowed Robinhood tool and its arguments; the account number is filled in automatically (Core account only). Allowed tools: get_equity_positions, get_portfolio (account value, cash; ignore negative cash, which is margin), get_equity_orders (e.g. placed_agent "recurring", created_at_gte "YYYY-MM-DD", symbol, state), get_equity_quotes ({symbols:["VTI","VXUS"]}; includes the last session close), get_equity_historicals, get_equity_fundamentals, get_equity_analyst_ratings, get_index_quotes ({symbols:["SPX","NDX"]}; level only, so compare with get_quotes ^GSPC/^IXIC for the day change), get_index_historicals, get_indexes, get_earnings_calendar, get_equity_tax_lots, get_realized_pnl, search. If unsure of a tool\'s arguments, call it with {} and read the error.',
  input_schema: { type: 'object', properties: { tool: { type: 'string', enum: ['get_equity_positions', 'get_portfolio', 'get_equity_orders', 'get_equity_quotes', 'get_equity_historicals', 'get_equity_fundamentals', 'get_equity_analyst_ratings', 'get_index_quotes', 'get_index_historicals', 'get_indexes', 'get_earnings_calendar', 'get_equity_tax_lots', 'get_realized_pnl', 'search'] }, arguments: { type: 'object', description: 'Arguments for that tool (omit account_number).' } }, required: ['tool'] } };
const SYM_RE = /^[A-Za-z0-9.^=\-]{1,15}$/;
async function yChart(sym, range, interval) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=${range}&interval=${interval}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(`No data for ${sym}`);
  const j = await r.json(); if (!j.chart || !j.chart.result) throw new Error(`No data for ${sym}`);
  return j.chart.result[0];
}
// ---------- advisor memory: durable notes the AI keeps about the client across all chats ----------
const memFile = () => path.join(DATA_DIR, 'memory.json');
function readMemory() { try { return JSON.parse(fs.readFileSync(memFile(), 'utf8')); } catch (e) { return { notes: [] }; } }
function writeMemory(m) { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(memFile() + '.tmp', JSON.stringify(m)); fs.renameSync(memFile() + '.tmp', memFile()); }
function memoryText() {
  const n = readMemory().notes; if (!n.length) return 'What you know about the client from past conversations: nothing saved yet.';
  return 'What you know about the client from past conversations (follow any instructions here; use the ids with memory_forget):\n' + n.map(x => '- [' + x.id + '] ' + x.text + ' (' + x.at.slice(0, 10) + ')').join('\n');
}
const MEMORY_TOOLS = [
  { name: 'memory_save', description: 'Save a durable note about the client for all future conversations: their goals and timeline, life events, preferences, how they want you to talk, topics to avoid, decisions you made together, and standing instructions ("don\'t bring up X again", "always show amounts in thousands"). Save when they tell you something lasting or give an instruction. Do not save prices, balances or other numbers that change daily. Write it as one short clear sentence. If it updates an existing note, forget the old one first.', strict: true,
    input_schema: { type: 'object', properties: { note: { type: 'string', description: 'One short sentence, e.g. "Prefers not to discuss crypto." or "Plans to retire at 58 and move to Florida."' } }, required: ['note'], additionalProperties: false } },
  { name: 'memory_forget', description: 'Delete a saved note that is wrong, outdated or that the client asks you to forget. Use the id shown in brackets.', strict: true,
    input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
];
function memoryTool(name, input) {
  const m = readMemory();
  if (name === 'memory_save') {
    const text = String(input.note || '').replace(/\s+/g, ' ').trim().slice(0, 300); if (!text) throw new Error('empty note');
    if (m.notes.some(x => x.text.toLowerCase() === text.toLowerCase())) return { ok: true, note: 'already saved' };
    const note = { id: crypto.randomBytes(3).toString('hex'), text, at: new Date().toISOString() };
    m.notes.push(note); if (m.notes.length > 80) m.notes = m.notes.slice(-80); writeMemory(m); console.log('memory saved'); return { ok: true, id: note.id };
  }
  if (name === 'memory_forget') { const before = m.notes.length; m.notes = m.notes.filter(x => x.id !== String(input.id)); writeMemory(m); console.log('memory forgot'); return { ok: m.notes.length < before }; }
  throw new Error('unknown memory tool');
}
async function runAiTool(name, input) {
  if (name === 'memory_save' || name === 'memory_forget') return memoryTool(name, input);
  if (name === 'robinhood') {
    if (!rh.connected()) throw new Error('Robinhood is not connected to this site yet.');
    console.log('ai robinhood tool', input.tool);
    const out = await rh.call(String(input.tool || ''), input.arguments || {});
    const txt = JSON.stringify(out); return txt.length > 60000 ? txt.slice(0, 60000) + '…(truncated)' : out;
  }
  if (name === 'get_quotes') {
    const syms = (Array.isArray(input.symbols) ? input.symbols : []).filter(x => SYM_RE.test(x)).slice(0, 10);
    if (!syms.length) throw new Error('No valid symbols');
    return Promise.all(syms.map(async (sym) => {
      try { const m = (await yChart(sym, '1d', '1d')).meta, prev = m.previousClose ?? m.chartPreviousClose;
        return { symbol: sym, name: m.longName || m.shortName, price: m.regularMarketPrice, prevClose: prev, changePct: prev ? +((m.regularMarketPrice / prev - 1) * 100).toFixed(2) : null,
          high52: m.fiftyTwoWeekHigh, low52: m.fiftyTwoWeekLow, asOf: new Date(m.regularMarketTime * 1000).toISOString(), currency: m.currency }; }
      catch (e) { return { symbol: sym, error: e.message }; }
    }));
  }
  if (name === 'get_price_history') {
    const sym = String(input.symbol || ''); if (!SYM_RE.test(sym)) throw new Error('Invalid symbol');
    const range = ['5d', '1mo', '3mo', '6mo', 'ytd', '1y', '2y', '5y', '10y', 'max'].includes(input.range) ? input.range : '1y';
    const interval = { '5d': '1d', '1mo': '1d', '3mo': '1d', '6mo': '1d', ytd: '1d', '1y': '1d', '2y': '1d', '5y': '1wk', '10y': '1wk', max: '1mo' }[range];
    const res = await yChart(sym, range, interval), q = res.indicators.quote[0], pts = [];
    res.timestamp.forEach((t, i) => { if (q.close[i] != null) pts.push([t * 1000, q.close[i]]); });
    if (pts.length < 2) throw new Error('Not enough data');
    const first = pts[0], last = pts[pts.length - 1], yrs = (last[0] - first[0]) / 3.156e10;
    let peak = -Infinity, mdd = 0, hi = -Infinity, lo = Infinity;
    for (const [, c] of pts) { peak = Math.max(peak, c); mdd = Math.min(mdd, c / peak - 1); hi = Math.max(hi, c); lo = Math.min(lo, c); }
    let ma200 = null;
    if (interval === '1d' && pts.length >= 200) ma200 = pts.slice(-200).reduce((s, p) => s + p[1], 0) / 200;
    if (interval === '1wk' && pts.length >= 40) ma200 = pts.slice(-40).reduce((s, p) => s + p[1], 0) / 40;
    const step = Math.max(1, Math.floor(pts.length / 24)), d = t => new Date(t).toISOString().slice(0, 10);
    return { symbol: sym, range, start: { date: d(first[0]), price: +first[1].toFixed(2) }, end: { date: d(last[0]), price: +last[1].toFixed(2) },
      changePct: +((last[1] / first[1] - 1) * 100).toFixed(2), annualizedPct: yrs >= 0.95 ? +((Math.pow(last[1] / first[1], 1 / yrs) - 1) * 100).toFixed(2) : null,
      high: +hi.toFixed(2), low: +lo.toFixed(2), maxDrawdownPct: +(mdd * 100).toFixed(2), ma200: ma200 ? +ma200.toFixed(2) : null,
      samples: pts.filter((_, i) => i % step === 0).map(p => [d(p[0]), +p[1].toFixed(2)]) };
  }
  throw new Error('Unknown tool');
}

const VOICE_NOTE = '\n\nThis turn is a live voice conversation. Talk like a real person on a phone call with a client you know well: relaxed, warm, natural, 1 to 3 short sentences. Make the first sentence very short. No markdown, lists, symbols or jargon; say amounts the way people say them ("about 1.3 million", "two thousand a day"). Answer from the snapshot whenever it covers the question; look things up only for news or data it does not have. When you use a tool, you may say a brief sentence first.';
// Live market snapshot added to every AI request so most questions need no tool round trip (cached 60s).
const MKT_SYMS = [['^GSPC', 'S&P 500'], ['^IXIC', 'Nasdaq'], ['^DJI', 'Dow'], ['^VIX', 'VIX (fear gauge)'], ['^TNX', '10-year Treasury yield (x10)'], ['VTI', 'VTI'], ['VXUS', 'VXUS']];
let mktCache = { at: 0, text: '' };
async function marketSnapshot() {
  if (mktCache.text && Date.now() - mktCache.at < 60e3) return mktCache.text;
  const rows = await Promise.all(MKT_SYMS.map(async ([sym, label]) => { try { const q = await yahoo(sym);
    return label + ': ' + (+q.price).toFixed(2) + (q.changePct != null ? ' (' + (q.changePct >= 0 ? '+' : '') + q.changePct.toFixed(2) + '% today' : '') + (q.high52 ? ', ' + ((1 - q.price / q.high52) * 100).toFixed(1) + '% below 52-week high' : '') + (q.changePct != null ? ')' : ''); } catch (e) { return null; } }));
  const text = 'Live market (as of ' + new Date().toUTCString() + '): ' + rows.filter(Boolean).join('; ');
  mktCache = { at: Date.now(), text }; return text;
}
async function handleChat(req, res) {
  const client = aiClient();
  if (!client) return json(res, 503, { error: 'no_key' });
  let body;
  try { body = JSON.parse(await readBody(req, 400 * 1024)); } catch (e) { return json(res, 400, { error: 'bad data' }); }
  const msgs = Array.isArray(body.messages) ? body.messages.slice(-30) : [];
  const messages = msgs.filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map(m => ({ role: m.role, content: m.content.slice(0, 8000) }));
  if (!messages.length || messages[messages.length - 1].role !== 'user') return json(res, 400, { error: 'bad data' });
  const context = String(body.context || '').slice(0, 20000), voice = !!body.voice, t0 = Date.now(); let firstAt = 0, rounds = 0;
  const mkt = await Promise.race([marketSnapshot(), new Promise(r => setTimeout(() => r(''), 1500))]).catch(() => '');
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  try {
    for (let round = 0; round < 8; round++) {
      const stream = client.messages.stream({
        model: AI_MODEL,
        max_tokens: 16000,
        output_config: { effort: voice ? 'low' : 'medium' },
        ...(voice && /haiku/.test(AI_MODEL) ? { thinking: { type: 'disabled' } } : {}), // voice: skip thinking so it starts talking sooner
        system: [
          { type: 'text', text: AI_SYSTEM, cache_control: { type: 'ephemeral' } },
          { type: 'text', text: memoryText() + '\n\nLive portfolio snapshot (synced from the Robinhood Core account):\n' + context, cache_control: { type: 'ephemeral' } },
          { type: 'text', text: 'Today is ' + new Date().toUTCString() + '.\n' + mkt + (voice ? VOICE_NOTE : '') },
        ],
        tools: [...AI_TOOLS, ...MEMORY_TOOLS, ...(rh.connected() ? [RH_TOOL] : []), { type: 'web_search_20250305', name: 'web_search', max_uses: 2 }],
        messages,
      });
      rounds++; stream.on('text', (t) => { if (!firstAt) firstAt = Date.now(); res.write(t); });
      stream.on('streamEvent', (ev) => {
        if (ev.type === 'content_block_start' && ev.content_block) {
          if (ev.content_block.type === 'server_tool_use') res.write('\u0000S');
          if (ev.content_block.type === 'tool_use' && !/^memory_/.test(ev.content_block.name)) res.write(ev.content_block.name === 'robinhood' ? '\u0000R' : '\u0000Q');
        }
      });
      const msg = await stream.finalMessage();
      if (msg.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: msg.content }); continue; }
      if (msg.stop_reason === 'tool_use') {
        const results = [];
        for (const blk of msg.content.filter(c => c.type === 'tool_use')) {
          let out, isErr = false;
          try { out = await runAiTool(blk.name, blk.input || {}); } catch (e) { out = { error: String(e && e.message || e) }; isErr = true; }
          results.push({ type: 'tool_result', tool_use_id: blk.id, content: JSON.stringify(out), is_error: isErr });
        }
        messages.push({ role: 'assistant', content: msg.content }, { role: 'user', content: results });
        continue;
      }
      if (msg.stop_reason === 'refusal') res.write('\n\nSorry, I can\'t help with that one.');
      if (msg.stop_reason === 'max_tokens') res.write('\n\n(Answer cut short.)');
      break;
    }
  } catch (e) {
    console.error('chat error', e && e.status, e && e.message);
    res.write('\n\nSorry, the assistant ran into a problem' + (e && e.status === 401 ? ' (API key not accepted).' : '. Please try again.'));
  }
  console.log('chat timing', voice ? 'voice' : 'text', 'first word ' + (firstAt ? firstAt - t0 : -1) + 'ms', 'total ' + (Date.now() - t0) + 'ms', 'rounds ' + rounds);
  res.end();
}
// Each view fetches extra history so a 200-day moving average is complete from the first visible point.
// A number means 'that many years back' via period1: Yahoo quietly turns range=max into monthly points even when weekly/daily is asked for.
const HIST_RANGES = { '1w': ['5d', '15m'], '1m': ['1mo', '60m'], '6m': ['2y', '1d'], 'ytd': ['2y', '1d'], '1y': ['2y', '1d'], '5y': ['10y', '1wk'], '10y': [11, '1wk'], '15y': [16, '1wk'], '20y': [21, '1wk'], 'max': ['max', '1mo'] };
const ySpan = v => typeof v === 'number' ? `period1=${Math.floor(Date.now() / 1000 - v * 365.25 * 86400)}&period2=${Math.floor(Date.now() / 1000)}` : `range=${v}`;
const histCache = new Map();
async function history(sym, rng) {
  const key = sym + rng + 'v3', hit = histCache.get(key);
  if (hit && Date.now() - hit.at < (rng === '1w' || rng === '1m' ? 5 * 60e3 : 6 * 3600e3)) return hit.data; // intraday views stay fresh
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?${ySpan(HIST_RANGES[rng][0])}&interval=${HIST_RANGES[rng][1]}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error('yahoo ' + r.status);
  const j = (await r.json()).chart.result[0], t = [], c = [];
  j.timestamp.forEach((ts, i) => { const v = j.indicators.quote[0].close[i]; if (v != null) { t.push(ts * 1000); c.push(Math.round(v * 100) / 100); } });
  let dd = null; try { dd = await drawdowns(sym); } catch (e) { /* chart still works without markers */ }
  const data = { symbol: sym, range: rng, t, c, dd };
  histCache.set(key, { at: Date.now(), data });
  return data;
}
// 10%+ drops from the running high, found once on DAILY closes over the fund's whole history, so every
// chart range (daily, weekly or monthly points) shows the same drops with the same depth.
// S&P 500 snapshot for the Markets tab: current level, 200-day average, 52-week high, and published
// year-end strategist targets (no free feed exists for those, so they are kept here with their date).
// Year-end strategist targets. No free feed publishes these, so the server looks them up with Claude + web search
// on a schedule that follows when banks publish: year-ahead outlooks mid-Nov to mid-Dec, revisions around Jun-Jul.
// The last good result is kept on disk; a failed or thin lookup never replaces it.
const SPX_SEED = { year: 2027, banks: [['Goldman Sachs', 8700], ['Morgan Stanley', 8700], ['Wells Fargo', 8200]], avg: 8638, avgOf: 8,
  updatedAt: Date.parse('2026-11-20T21:00:00Z'), checkedAt: 0, source: 'manual' };
const targetsFile = () => path.join(DATA_DIR, 'spx_targets.json');
function targetsNow() { try { return JSON.parse(fs.readFileSync(targetsFile(), 'utf8')); } catch (e) { return SPX_SEED; } }
function targetsDue(t) { const m = new Date().getUTCMonth(), busy = [10, 11, 0, 5, 6].includes(m);
  if (t.source === 'web' && t.pick !== 'range2' && Date.now() - (t.checkedAt || 0) > 3600e3) return true; // re-run once after switching to high / middle / low
  if (t.source !== 'web') return Date.now() - (t.checkedAt || 0) >= 6 * 3600e3; // no successful lookup yet
  return Date.now() - (t.checkedAt || 0) >= (busy ? 7 : 30) * 864e5; }
let targetsBusy = false;
async function refreshTargets() {
  const client = aiClient(); if (!client || targetsBusy) return; targetsBusy = true;
  const cur = targetsNow();
  try {
    const now = new Date(), year = now.getUTCMonth() >= 9 ? now.getUTCFullYear() + 1 : now.getUTCFullYear(); // from October on, look for next year's targets
    let spx = null; try { spx = (await spxSnapshot(true)).last; } catch (e) { /* sanity check below is skipped */ }
    const prompt = `Today is ${now.toISOString().slice(0, 10)}. Search for the most recently published year-end ${year} S&P 500 price targets from major Wall Street strategists ` +
      `(for example Goldman Sachs, Morgan Stanley, JPMorgan, Bank of America, Citi, Wells Fargo, UBS, Deutsche Bank, Barclays, Evercore ISI). ` +
      `List every major bank or research firm that has published a year-end ${year} S&P 500 target, up to 12, each with its latest figure if it was revised. ` +
      `Also report the average (consensus) of strategist year-end ${year} targets and how many strategists it covers, if a survey reports one. ` +
      `Use only numbers stated in your search results; never estimate one. If fewer than two banks have published a year-end ${year} target, say so with an empty list. ` +
      `Reply with only this JSON and nothing else: {"year":${year},"banks":[{"name":"...","target":0000}],"avg":null,"avgOf":null}`;
    const messages = [{ role: 'user', content: prompt }];
    let resp;
    for (let k = 0; k < 4; k++) { // web search can pause a long turn; continue it a few times
      resp = await client.beta.messages.create({
        model: 'claude-opus-5-5', max_tokens: 16000, output_config: { effort: 'medium' },
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', // on a refusal, the API retries on another model in the same call
        tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 5 }], messages });
      if (resp.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: resp.content });
    }
    if (resp.stop_reason === 'refusal') throw new Error('declined');
    const text = resp.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
    const m = text.match(/\{[\s\S]*\}\s*$/) || text.match(/\{[\s\S]*\}/); if (!m) throw new Error('no JSON in reply');
    const j = JSON.parse(m[0]);
    const num = v => typeof v === 'number' ? v : +String(v ?? '').replace(/[^0-9.]/g, ''); // tolerate "8,700"
    const ok = v => typeof v === 'number' && isFinite(v) && v > 0 && (!spx || (v > spx * 0.6 && v < spx * 1.8));
    const all = (Array.isArray(j.banks) ? j.banks : []).filter(b => b && typeof b.name === 'string' && ok(num(b.target))).map(b => [b.name.trim().slice(0, 40), Math.round(num(b.target))]).sort((p, q) => q[1] - p[1]);
    // Show the spread of views: the highest, the lowest, and the one closest to the middle with a different number when possible.
    let banks = all;
    if (all.length > 3) { const hi = all[0], lo = all[all.length - 1], mid = (hi[1] + lo[1]) / 2, rest = all.slice(1, -1);
      const pickM = rest.filter(b => b[1] !== hi[1] && b[1] !== lo[1]).sort((p, q) => Math.abs(p[1] - mid) - Math.abs(q[1] - mid))[0] || rest[Math.floor(rest.length / 2)];
      banks = [hi, pickM, lo]; }
    const next = { pick: 'range2', year: num(j.year) === year ? year : cur.year, banks, avg: ok(num(j.avg)) ? Math.round(num(j.avg)) : null, avgOf: num(j.avgOf) > 1 ? Math.round(num(j.avgOf)) : null, source: 'web' };
    if (next.year !== year || banks.length < 2) { // nothing usable yet (e.g. October, before the banks publish): keep what we have
      writeTargets({ ...cur, pick: 'range2', checkedAt: Date.now() }); console.log('S&P targets: nothing new for', year, '| reply:', text.replace(/\s+/g, ' ').slice(-400)); return;
    }
    const changed = JSON.stringify([next.year, next.banks, next.avg]) !== JSON.stringify([cur.year, cur.banks, cur.avg]);
    writeTargets({ ...next, checkedAt: Date.now(), updatedAt: changed ? Date.now() : cur.updatedAt });
    console.log('S&P targets', changed ? 'updated' : 'unchanged', JSON.stringify(next.banks));
  } catch (e) { console.error('S&P targets lookup failed', e.message); writeTargets({ ...cur, pick: 'range2', checkedAt: Date.now() - 6 * 864e5 }); } // retry in about a day
  finally { targetsBusy = false; }
}
function writeTargets(t) { try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(targetsFile() + '.tmp', JSON.stringify(t)); fs.renameSync(targetsFile() + '.tmp', targetsFile()); } catch (e) { /* ignore */ } }
setTimeout(() => { const t = targetsNow(); if (t.source !== 'web' || targetsDue(t)) refreshTargets(); }, 90e3);
setInterval(() => { if (targetsDue(targetsNow())) refreshTargets(); }, 60 * 60e3);
let spxCache = null;
async function spxSnapshot(fresh) {
  if (!fresh && spxCache && Date.now() - spxCache.at < 5 * 60e3) return { ...spxCache.data, targets: targetsNow() };
  const r = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?range=2y&interval=1d', { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error('yahoo ' + r.status);
  const j = (await r.json()).chart.result[0], m = j.meta, ts = [], c = [];
  j.timestamp.forEach((t0, i) => { const v = j.indicators.quote[0].close[i]; if (v != null) { ts.push(t0 * 1000); c.push(v); } });
  const last = m.regularMarketPrice || c[c.length - 1], prev = c.length > 1 ? c[c.length - 2] : null;
  const ma200 = c.slice(-200).reduce((a, b) => a + b, 0) / Math.min(200, c.length);
  const hi52 = m.fiftyTwoWeekHigh || Math.max(...c.slice(-252));
  const peak = Math.max(...c, last); // highest close in the last 2 years: the high a drop is measured from
  // Last year of closes with the 200-day average, for the chart in the S&P box.
  const k0 = Math.max(0, c.length - 252), series = [];
  for (let k = k0; k < c.length; k++) { let ma = null; if (k >= 199) { let sum = 0; for (let q = k - 199; q <= k; q++) sum += c[q]; ma = Math.round(sum / 2) / 100; } series.push([ts[k], Math.round(c[k] * 100) / 100, ma]); }
  const data = { last, prev, ma200, hi52, peak, series, at: Date.now(), mt: m.regularMarketTime ? m.regularMarketTime * 1000 : null };
  spxCache = { at: Date.now(), data }; return { ...data, targets: targetsNow() };
}
const ddCache = new Map();
async function drawdowns(sym) {
  const hit = ddCache.get(sym); if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.data;
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?period1=0&period2=${Math.floor(Date.now() / 1000)}&interval=1d`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error('yahoo ' + r.status);
  const j = (await r.json()).chart.result[0], q = j.indicators.quote[0].close, out = [];
  let pk = -1, pt = 0, ep = null;
  j.timestamp.forEach((ts, i) => { const v = q[i]; if (v == null) return; const t = ts * 1000;
    if (v >= pk) { if (ep) { ep.end = t; out.push(ep); ep = null; } pk = v; pt = t; return; }
    const d = v / pk - 1;
    if (!ep && d <= -0.1) ep = { peak: pt, hit: t, trough: t, depth: Math.round(d * 1000) / 1000, end: null };
    if (ep && d < ep.depth) { ep.depth = Math.round(d * 1000) / 1000; ep.trough = t; } });
  if (ep) out.push(ep);
  ddCache.set(sym, { at: Date.now(), data: out });
  return out;
}
const page = path.join(__dirname, 'index.html');
const STATIC = {
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/icon-180.png': ['icon-180.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/sw.js': ['sw.js', 'text/javascript'],
};

// ---- Saved portfolio (one JSON file on a persistent volume) ----
const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const PIN = process.env.APP_PIN || '';
const fails = new Map(); // ip -> {n, until}

function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '?';
}
function pinOk(req) {
  if (!PIN) return true;
  const got = Buffer.from(String(req.headers['x-pin'] || ''));
  const want = Buffer.from(PIN);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
// ---- Login: PIN -> signed session cookie (6 months) ----
const SECRET_FILE = path.join(DATA_DIR, 'session_secret');
function sessionSecret() {
  try { return fs.readFileSync(SECRET_FILE, 'utf8'); } catch (e) {
    const s = crypto.randomBytes(32).toString('hex'); fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(SECRET_FILE, s, { mode: 0o600 }); return s;
  }
}
const sign = v => crypto.createHmac('sha256', sessionSecret() + '|' + PIN).update(v).digest('hex');
function sessionCookie() { const exp = String(Date.now() + 180 * 864e5); return exp + '.' + sign(exp); }
function cookieOk(req) {
  const m = /(?:^|;\s*)hs=([0-9]+)\.([a-f0-9]{64})/.exec(req.headers.cookie || ''); if (!m) return false;
  if (+m[1] < Date.now()) return false;
  const a = Buffer.from(m[2]), b = Buffer.from(sign(m[1]));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function authed(req) { return !PIN || cookieOk(req) || (req.headers['x-pin'] && pinOk(req)); }
async function handleLogin(req, res) {
  const ip = clientIp(req), f = fails.get(ip);
  if (f && f.until > Date.now()) return json(res, 429, { error: 'Too many tries. Wait 15 minutes.' });
  let b; try { b = JSON.parse(await readBody(req, 2048)); } catch (e) { b = {}; }
  const got = Buffer.from(String(b.pin || '')), want = Buffer.from(PIN);
  if (!PIN || (got.length === want.length && crypto.timingSafeEqual(got, want))) {
    fails.delete(ip);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': `hs=${sessionCookie()}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${180 * 86400}` });
    return res.end('{"ok":true}');
  }
  const n = (f ? f.n : 0) + 1; fails.set(ip, { n, until: n >= 10 ? Date.now() + 15 * 60e3 : 0 });
  json(res, 401, { error: 'Wrong PIN' });
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readBody(req, limit = 100 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
// ---- Robinhood sync: raw positions/cash/recurring orders in, saved state updated ----
function readState() { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (e) { return {}; } }
let nwTimer = null;
function writeState(obj) { fs.mkdirSync(DATA_DIR, { recursive: true }); const tmp = STATE_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj)); fs.renameSync(tmp, STATE_FILE);
  clearTimeout(nwTimer); nwTimer = setTimeout(() => recordNetWorth(), 1500); } // keep today's net worth current after edits and syncs
const NYSE_HOLIDAYS = new Set(['2026-01-01','2026-01-19','2026-02-16','2026-04-03','2026-05-25','2026-06-19','2026-07-03','2026-09-07','2026-11-26','2026-12-25',
  '2027-01-01','2027-01-18','2027-02-15','2027-03-26','2027-05-31','2027-06-18','2027-07-05','2027-09-06','2027-11-25','2027-12-24',
  '2028-01-17','2028-02-21','2028-04-14','2028-05-29','2028-06-19','2028-07-04','2028-09-04','2028-11-23','2028-12-25']);
// Latest market day whose recurring buys should already have happened (they're placed around 11:20 AM ET).
function expectedBuyDay(nth = 1) {
  const et = s => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(s);
  const hm = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour12: false, hour: '2-digit', minute: '2-digit' }).format(new Date()).split(':');
  let d = new Date(), first = true;
  for (let k = 0; k < 10; k++, first = false, d = new Date(d.getTime() - 864e5)) {
    const day = et(d), wd = new Date(day + 'T12:00:00Z').getUTCDay();
    if (wd === 0 || wd === 6 || NYSE_HOLIDAYS.has(day)) continue;
    if (first && (+hm[0] % 24) * 60 + +hm[1] < 12 * 60 + 30) continue; // today's buys not due yet
    if (--nth > 0) continue;
    return day;
  }
  return '0000-00-00';
}
// Market days after `from` up to and including `to` (YYYY-MM-DD), skipping weekends and NYSE holidays.
function marketDaysBetween(from, to) {
  const out = []; let d = new Date(from + 'T12:00:00Z');
  for (let i = 0; i < 30; i++) { d = new Date(d.getTime() + 864e5); const k = d.toISOString().slice(0, 10); if (k > to) break;
    const wd = d.getUTCDay(); if (wd !== 0 && wd !== 6 && !NYSE_HOLIDAYS.has(k)) out.push(k); }
  return out;
}
// Recurring buys funded from savings: Robinhood moves the money by ACH first and only places the stock order once it
// reaches the brokerage, listing the buy as "Pending" until then (the orders API has nothing for that day yet). Each one
// shows up as a "To Robinhood" ACH out of savings; a transfer with no matching order (same total, same day or later) and
// still covered by the brokerage's pending deposits is a pending buy. Large one-off transfers are ignored.
function pendingRecurring(filled, fund, pendDep) {
  if (!Array.isArray(fund) || !(pendDep > 0) || !filled.length) return [];
  const dayTot = {}; filled.forEach(o => { dayTot[o.date] = (dayTot[o.date] || 0) + o.amount; });
  const days = Object.keys(dayTot).sort(), recent = days.filter(d => Date.now() - Date.parse(d) <= 30 * 864e5);
  const typical = Math.max(0, ...recent.map(d => dayTot[d])); if (!(typical > 0)) return [];
  const used = new Set(), seen = new Set(), pend = [];
  for (const f of fund.filter(f => f && f.d && +f.a > 0 && +f.a <= typical * 3).sort((a, b) => a.d.localeCompare(b.d))) {
    if (seen.has(f.id)) continue; seen.add(f.id);
    const m = days.find(d => d >= f.d && !used.has(d) && Math.abs(dayTot[d] - f.a) < 1);
    if (m) used.add(m); else pend.push({ d: f.d, a: +f.a });
  }
  // Deposits land oldest first: keep only the newest ones the brokerage still shows as pending.
  const big = fund.filter(f => f && +f.a > typical * 3).reduce((t, f) => t + (+f.a || 0), 0);
  let room = pendDep - (big <= pendDep ? big : 0) + 1; const keep = [];
  for (const p of pend.slice().reverse()) { if (p.a > room) break; room -= p.a; keep.unshift(p); }
  // The bank side can lag a day: pending deposits left over in exact multiples of the same amount are today's (or the
  // last few market days') buys whose transfer hasn't been listed yet.
  if (keep.length) { const a = keep[keep.length - 1].a, k = Math.round((room - 1) / a);
    if (k >= 1 && Math.abs(room - 1 - k * a) < 1) {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      marketDaysBetween(keep[keep.length - 1].d, today).slice(-k).forEach(d => keep.push({ d, a })); } }
  return keep;
}
function summarizeRecurring(orders, fund, pendDep) {
  // Placed-but-not-yet-filled orders (Robinhood places them around 11 AM ET, fills come later) still count toward the
  // schedule, so a midday sync never mistakes a pending buy for a stopped one.
  const LIVE = new Set(['filled', 'partially_filled', 'queued', 'confirmed', 'unconfirmed', 'new']);
  const filled = orders.filter(o => o && o.side === 'buy' && (!o.state || LIVE.has(o.state)) && +o.amount > 0 && o.date)
    .map(o => ({ symbol: String(o.symbol).toUpperCase(), amount: +o.amount, date: String(o.date).slice(0, 10), at: Date.parse(o.at) || 0, price: o.state && o.state !== 'filled' ? null : (+o.price || null), shares: +o.shares || null }))
    .sort((a, b) => b.date.localeCompare(a.date));
  const recurring = [];
  for (const sym of [...new Set(filled.map(o => o.symbol))]) {
    const mine = filled.filter(o => o.symbol === sym), last = mine[0].date;
    // Current schedule = what all recurring orders bought on the latest day (picks up increases right away).
    // A buy that was waiting on its transfer from savings can be placed late, on the same day as the next regular buy.
    // Only the orders placed together with the day's latest one (within 30 minutes) are the schedule; an earlier
    // catch-up order that day is a past day's buy and must not double the daily amount.
    const onLast = mine.filter(o => o.date === last), newest = Math.max(...onLast.map(o => o.at || 0));
    const amount = onLast.filter(o => !o.at || newest - o.at <= 30 * 6e4).reduce((s, o) => s + o.amount, 0);
    const days = new Set(mine.filter(o => (Date.parse(last) - Date.parse(o.date)) <= 14 * 864e5).map(o => o.date)).size;
    const freq = days >= 6 ? 'daily' : days >= 2 ? 'weekly' : 'monthly';
    const perMonth = amount * (freq === 'daily' ? 21 : freq === 'weekly' ? 4.33 : 1);
    const last30 = mine.filter(o => (Date.now() - Date.parse(o.date)) <= 30 * 864e5).reduce((s, o) => s + o.amount, 0);
    recurring.push({ symbol: sym, amount: Math.round(amount * 100) / 100, freq, perMonth: Math.round(perMonth), lastDate: last, last30: Math.round(last30) });
  }
  const days30 = new Set(filled.filter(o => (Date.now() - Date.parse(o.date)) <= 30 * 864e5).map(o => o.date)).size;
  const invested30 = Math.round(filled.filter(o => (Date.now() - Date.parse(o.date)) <= 30 * 864e5).reduce((s, o) => s + o.amount, 0));
  // Streak: consecutive buy days back from the latest one; gaps of up to 4 calendar days (weekends, holidays) don't break it.
  const pending = pendingRecurring(filled, fund, pendDep);
  const dates = [...new Set(filled.map(o => o.date).concat(pending.map(p => p.d)))].sort().reverse(); let streak = 0;
  if (dates.length && (Date.now() - Date.parse(dates[0])) <= 5 * 864e5) { streak = 1; for (let i = 1; i < dates.length && (Date.parse(dates[i - 1]) - Date.parse(dates[i])) <= 4 * 864e5; i++) streak++; }
  const streakAll = streak > 0 && streak === dates.length; // reaches the start of the synced history
  // A schedule changed or paused in Robinhood can't be read directly, only the orders it creates. If the most
  // recent market days pass with no order: 2 missed market days in a row flag it as late (the DCA tab warns you, the
  // plan stays in projections); only a full week (5 missed market days) treats it as stopped. A half-day session, a
  // holiday stretch or a Robinhood delay can no longer zero your daily buys.
  const late = expectedBuyDay(2), stop = expectedBuyDay(5);
  // A pending buy (waiting on the transfer from savings) counts as a buy day: the schedule is still running.
  const lastPend = pending.length ? pending[pending.length - 1].d : '';
  for (const r of recurring) { if (r.freq !== 'daily' && r.freq !== 'stopped') continue; const ld = lastPend > r.lastDate ? lastPend : r.lastDate;
    if (ld < stop) { r.stopped = true; r.freq = 'stopped'; r.perMonth = 0; } else if (ld < late) r.late = true; }
  const yr = String(new Date().getUTCFullYear());
  const buys = filled.filter(o => o.date.startsWith(yr)).map(o => ({ d: o.date, s: o.symbol, a: Math.round(o.amount * 100) / 100, p: o.price ? Math.round(o.price * 100) / 100 : null }));
  filled.forEach(o => { delete o.at; });
  return { recurring, recent: filled.slice(0, 20), days30, invested30, streak, streakAll, buys, pending };
}
function applySync(b) {
  const st = readState(), pos = Array.isArray(b.positions) ? b.positions : [];
  const q = sym => { const p = pos.find(x => String(x.symbol).toUpperCase() === sym); return p ? +p.quantity : 0; };
  st.shVTI = q('VTI'); st.shVXUS = q('VXUS');
  const ac = sym => { const p = pos.find(x => String(x.symbol).toUpperCase() === sym); return p && +p.average_buy_price ? +p.average_buy_price : null; };
  st.avgCost = { VTI: ac('VTI'), VXUS: ac('VXUS') };
  // Cash = brokerage cash + your individual Robinhood savings account (both earn the APY shown on Holdings).
  if (b.cash != null && isFinite(+b.cash)) {
    const sv = b.savings != null && isFinite(+b.savings) ? Math.max(0, +b.savings) : ((st.cashParts || {}).savings || 0);
    st.cashParts = { brokerage: Math.max(0, Math.round(+b.cash * 100) / 100), savings: Math.round(sv * 100) / 100 };
    st.cash = Math.round((st.cashParts.brokerage + st.cashParts.savings) * 100) / 100; }
  const r = summarizeRecurring(Array.isArray(b.orders) ? b.orders : [], b.fund, +b.pendingDeposits || 0);
  // Past 12 months: shares and dollars bought and sold per fund, so the app can rebuild what you held a year ago.
  let y1 = (st.rh && st.rh.y1) || null;
  if (b.year && Array.isArray(b.year.orders)) { y1 = { since: String(b.year.since || '').slice(0, 10) };
    for (const sym of ['VTI', 'VXUS']) { const m = b.year.orders.filter(o => o.symbol === sym && o.date >= y1.since), sum = (side, k) => m.filter(o => o.side === side).reduce((t, o) => t + (+o[k] || 0), 0);
      y1[sym] = { bs: sum('buy', 'shares'), ba: Math.round(sum('buy', 'amount')), ss: sum('sell', 'shares'), sa: Math.round(sum('sell', 'amount')) }; } }
  // Compact past-year VTI/VXUS orders [date, symbol, +1 buy / -1 sell, shares] so Home can draw your real value since you started.
  const yo = b.year && Array.isArray(b.year.orders) ? b.year.orders.filter(o => +o.shares > 0).map(o => [o.date, o.symbol, o.side === 'sell' ? -1 : 1, +o.shares]).sort((p, q) => p[0].localeCompare(q[0]))
    : ((st.rh && st.rh.yo) || []);
  st.rh = { account: String(b.account || '').slice(-4), syncedAt: new Date().toISOString(), recurring: r.recurring, recent: r.recent, days30: r.days30, invested30: r.invested30, streak: r.streak, streakAll: r.streakAll, buys: r.buys, pend: r.pending, y1, yo, so: Array.isArray(b.savTx) ? b.savTx : ((st.rh && st.rh.so) || []) };
  st.rhSync = st.rh.syncedAt;
  writeState(st);
  return { ok: true, shVTI: st.shVTI, shVXUS: st.shVXUS, cash: st.cash, recurring: r.recurring };
}
async function handleRhSync(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'method' });
  let b; try { b = JSON.parse(await readBody(req, 300 * 1024)); } catch (e) { return json(res, 400, { error: 'bad data' }); }
  json(res, 200, applySync(b));
}

// ---- Saved Ask AI conversations (shared across devices) ----
const CHATS_FILE = path.join(DATA_DIR, 'chats.json');
function readChats() { try { return JSON.parse(fs.readFileSync(CHATS_FILE, 'utf8')); } catch (e) { return { chats: [] }; } }
function writeChats(o) { fs.mkdirSync(DATA_DIR, { recursive: true }); const t = CHATS_FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify(o)); fs.renameSync(t, CHATS_FILE); }
async function handleChats(req, res, url) {
  const id = decodeURIComponent(url.pathname.slice('/api/chats'.length).replace(/^\//, ''));
  if (id && !/^[a-z0-9-]{6,64}$/i.test(id)) return json(res, 400, { error: 'bad id' });
  const db = readChats();
  if (!id && req.method === 'GET') {
    return json(res, 200, { chats: db.chats.map(c => ({ id: c.id, title: c.title, updated: c.updated, count: c.messages.length })).sort((a, b) => b.updated.localeCompare(a.updated)) });
  }
  const i = db.chats.findIndex(c => c.id === id);
  if (req.method === 'GET') return i < 0 ? json(res, 404, { error: 'not found' }) : json(res, 200, db.chats[i]);
  if (req.method === 'DELETE') { if (i >= 0) { db.chats.splice(i, 1); writeChats(db); } return json(res, 200, { ok: true }); }
  if (req.method === 'PUT') {
    let b; try { b = JSON.parse(await readBody(req, 600 * 1024)); } catch (e) { return json(res, 400, { error: 'bad data' }); }
    const messages = (Array.isArray(b.messages) ? b.messages : []).filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string').slice(-200).map(m => ({ role: m.role, content: m.content.slice(0, 20000) }));
    const title = String(b.title || (messages.find(m => m.role === 'user') || {}).content || 'New chat').slice(0, 80);
    const chat = { id, title, updated: new Date().toISOString(), messages };
    if (i >= 0) db.chats[i] = chat; else db.chats.push(chat);
    db.chats.sort((a, b) => b.updated.localeCompare(a.updated)); db.chats = db.chats.slice(0, 300);
    writeChats(db); return json(res, 200, { ok: true });
  }
  json(res, 405, { error: 'method' });
}

async function handleState(req, res) {
  const ip = clientIp(req), f = fails.get(ip);
  if (f && f.until > Date.now()) return json(res, 429, { error: 'Too many tries. Wait 15 minutes.' });
  if (!authed(req)) {
    const n = (f && f.until > Date.now() - 15 * 60e3 ? f.n : 0) + 1;
    fails.set(ip, { n, until: n >= 10 ? Date.now() + 15 * 60e3 : 0 });
    return json(res, 401, { error: 'Wrong PIN' });
  }
  fails.delete(ip);
  if (req.method === 'GET') {
    fs.readFile(STATE_FILE, 'utf8', (err, txt) => {
      if (err) return json(res, 200, { state: null });
      try { json(res, 200, { state: JSON.parse(txt) }); } catch (e) { json(res, 200, { state: null }); }
    });
    return;
  }
  if (req.method === 'PUT') {
    try {
      const obj = JSON.parse(await readBody(req));
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return json(res, 400, { error: 'bad data' });
      const planWas = JSON.stringify((readState() || {}).plan || null);
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmp = STATE_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(obj));
      fs.renameSync(tmp, STATE_FILE);
      if (JSON.stringify(obj.plan || null) !== planWas) checkAlerts().catch(() => {});
      return json(res, 200, { ok: true });
    } catch (e) { return json(res, 400, { error: 'bad data' }); }
  }
  json(res, 405, { error: 'method' });
}


// ---- Vault: estate & wealth documents (will, trust, policies, deeds, taxes...). Files live on the volume,
// one or more per slot; vault.json keeps the list and which slots are marked "doesn't apply". ----
const VAULT_DIR = path.join(DATA_DIR, 'vault');
const vaultFile = () => path.join(DATA_DIR, 'vault.json');
const VAULT_MAX = 30 * 1024 * 1024;
const VAULT_INLINE = /^(application\/pdf|image\/(jpeg|png|gif|webp|heic|heif)|text\/plain)$/;
function readVault() { try { const v = JSON.parse(fs.readFileSync(vaultFile(), 'utf8')); return { files: v.files || [], na: v.na || [] }; } catch (e) { return { files: [], na: [] }; } }
function writeVault(v) { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(vaultFile() + '.tmp', JSON.stringify(v), { mode: 0o600 }); fs.renameSync(vaultFile() + '.tmp', vaultFile()); }
// "Download everything": one zip (stored, no compression; scans and PDFs are already compressed), in folders by group.
const VAULT_LABELS = {
  will: '1 Estate Plan/Will', trust: '1 Estate Plan/Living Trust', poa: '1 Estate Plan/Financial Power of Attorney', hcpoa: '1 Estate Plan/Healthcare Directive',
  benef: '2 Finances/Beneficiary Designations', life: '2 Finances/Insurance Policies', accts: '2 Finances/Accounts & Assets',
};
const VAULT_ALIAS = { trustfund: 'trust', directive: 'hcpoa', hipaa: 'hcpoa', disab: 'life', prop: 'life', deeds: 'accts', debts: 'accts', titles: 'accts', biz: 'accts' };
const VAULT_PEOPLE = [['executor', 'Executor'], ['hpoa', 'Healthcare Agent'], ['guardian', 'Guardian for Kids'], ['attorney', 'Estate Attorney'], ['cpa', 'CPA'], ['advisor', 'Financial Advisor']];
const CRC_T = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(buf) { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC_T[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
async function vaultZip(res) {
  const v = readVault(), team = (readState() || {}).team || {}, used = new Set(), central = [];
  let off = 0;
  const d = new Date(), dosT = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dosD = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const day = d.toISOString().slice(0, 10);
  res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="Wealth Vault ${day}.zip"`, 'Cache-Control': 'private, no-store' });
  const write = b => new Promise(r => { off += b.length; res.write(b) ? r() : res.once('drain', r); });
  const add = async (name, data) => {
    let n = name, i = 2; while (used.has(n.toLowerCase())) { const m = name.match(/^(.*?)(\.[^./]*)?$/); n = `${m[1]} (${i++})${m[2] || ''}`; } used.add(n.toLowerCase());
    const nb = Buffer.from(n, 'utf8'), crc = crc32(data), h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(0, 8); h.writeUInt16LE(dosT, 10); h.writeUInt16LE(dosD, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nb.length, 26); h.writeUInt16LE(0, 28);
    central.push({ nb, crc, size: data.length, at: off });
    await write(h); await write(nb); await write(data);
  };
  const people = VAULT_PEOPLE.map(([k, l]) => `${l}: ${team[k] || '-'}`).join('\r\n');
  await add('Key People.txt', Buffer.from(`Key People (as of ${day})\r\n\r\n${people}\r\n`, 'utf8'));
  for (const f of v.files) {
    let data; try { data = await fs.promises.readFile(path.join(VAULT_DIR, f.id)); } catch (e) { continue; }
    await add(`${VAULT_LABELS[VAULT_ALIAS[f.slot] || f.slot] || '3 Other'}/${f.name}`, data);
  }
  const cdAt = off;
  for (const c of central) {
    const h = Buffer.alloc(46);
    h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(20, 6); h.writeUInt16LE(0x0800, 8); h.writeUInt16LE(0, 10); h.writeUInt16LE(dosT, 12); h.writeUInt16LE(dosD, 14);
    h.writeUInt32LE(c.crc, 16); h.writeUInt32LE(c.size, 20); h.writeUInt32LE(c.size, 24); h.writeUInt16LE(c.nb.length, 28); h.writeUInt32LE(c.at, 42);
    await write(h); await write(c.nb);
  }
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(central.length, 8); e.writeUInt16LE(central.length, 10); e.writeUInt32LE(off - cdAt, 12); e.writeUInt32LE(cdAt, 16);
  await write(e); res.end();
}
async function handleVault(req, res, url) {
  const p = url.pathname.split('/').slice(3);
  if (!p.length && req.method === 'GET') return json(res, 200, readVault());
  if (p[0] === 'zip' && req.method === 'GET') return vaultZip(res).catch(() => res.destroy());
  if (p[0] === 'upload' && req.method === 'POST') {
    const slot = String(url.searchParams.get('slot') || '');
    if (!/^[a-z0-9-]{1,40}$/.test(slot)) return json(res, 400, { error: 'bad slot' });
    const name = String(url.searchParams.get('name') || 'document').replace(/[\u0000-\u001f\/\\]/g, '').slice(0, 160) || 'document';
    const type = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim().toLowerCase().slice(0, 100);
    const id = crypto.randomBytes(12).toString('hex');
    fs.mkdirSync(VAULT_DIR, { recursive: true, mode: 0o700 });
    const dest = path.join(VAULT_DIR, id), tmp = dest + '.part';
    const out = fs.createWriteStream(tmp, { mode: 0o600 });
    let size = 0, failed = false;
    const fail = (code, msg) => { if (failed) return; failed = true; out.destroy(); fs.rm(tmp, { force: true }, () => {}); json(res, code, { error: msg }); };
    req.on('data', c => { size += c.length; if (size > VAULT_MAX) { fail(413, 'File is over 30 MB.'); req.destroy(); } });
    req.on('error', () => fail(400, 'Upload failed.'));
    out.on('error', () => fail(500, 'Could not save the file.'));
    out.on('finish', () => {
      if (failed) return;
      if (!size) { fs.rm(tmp, { force: true }, () => {}); return json(res, 400, { error: 'Empty file.' }); }
      fs.renameSync(tmp, dest);
      const v = readVault(), f = { id, slot, name, type, size, at: new Date().toISOString() };
      v.files.push(f); v.na = v.na.filter(s => s !== slot); writeVault(v);
      json(res, 200, f);
    });
    req.pipe(out);
    return;
  }
  if (p[0] === 'na' && req.method === 'POST') {
    let b; try { b = JSON.parse(await readBody(req, 1024)); } catch (e) { return json(res, 400, { error: 'bad data' }); }
    const slot = String(b.slot || ''); if (!/^[a-z0-9-]{1,40}$/.test(slot)) return json(res, 400, { error: 'bad slot' });
    const v = readVault(); v.na = v.na.filter(s => s !== slot); if (b.on) v.na.push(slot); writeVault(v);
    return json(res, 200, v);
  }
  if (p[0] === 'file' && /^[0-9a-f]{24}$/.test(p[1] || '')) {
    const v = readVault(), f = v.files.find(x => x.id === p[1]);
    if (!f) return json(res, 404, { error: 'not found' });
    if (req.method === 'DELETE') {
      v.files = v.files.filter(x => x.id !== f.id); writeVault(v);
      fs.rm(path.join(VAULT_DIR, f.id), { force: true }, () => {});
      return json(res, 200, v);
    }
    if (req.method === 'GET') {
      const fp = path.join(VAULT_DIR, f.id);
      fs.stat(fp, (err, st) => {
        if (err) return json(res, 404, { error: 'not found' });
        const inline = VAULT_INLINE.test(f.type) && url.searchParams.get('dl') !== '1';
        res.writeHead(200, {
          'Content-Type': inline ? f.type : 'application/octet-stream', 'Content-Length': st.size,
          'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
          'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
        });
        fs.createReadStream(fp).pipe(res);
      });
      return;
    }
  }
  json(res, 405, { error: 'method' });
}

const rh = require('./rh')(DATA_DIR);
const lookthrough = require('./lookthrough')(rh, fs, path.join(DATA_DIR, 'lookthrough.json'));
// ---------- Markets: AI daily brief (cached; at most a few generations per day) ----------
const BRIEF_FILE = path.join(DATA_DIR, 'brief.json');
const BRIEF_SYSTEM = `You write a short daily market brief inside a personal long-term investing app. The owner holds VTI (US total market) and VXUS (international) and buys both every market day; the app exists to keep them focused on the long run, not daily noise.
Use the tools: pull today's numbers first (robinhood get_index_quotes / get_equity_quotes when available, and get_quotes for VTI, VXUS, ^GSPC, ^IXIC, ^DJI, ^VIX, ^TNX), then one or two web searches for today's market news and current strategist views. Do not invent numbers or quotes.
Write markdown with exactly these sections, each 1-3 short sentences, about 170 words in total:
**Today** - one line: how VTI and VXUS closed (or are trading) with % moves, and the S&P 500.
**Why VTI Moved** - the main US drivers today.
**Why VXUS Moved** - the main international drivers (Europe, Japan, emerging markets, the dollar).
**What to Expect** - the next scheduled catalysts (data releases, Fed, earnings) in the coming days.
**What Experts Think** - the range of current strategist/economist views, attributed to firms where the source names them.
**For You** - one calm sentence tying it to their daily buys and long horizon.
No preamble, no disclaimers, no tables.`;
function etNow() { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(new Date()), g = t => (p.find(x => x.type === t) || {}).value;
  return { date: g('year') + '-' + g('month') + '-' + g('day'), min: (+g('hour') % 24) * 60 + +g('minute'), wd: g('weekday') }; }
let briefJob = null;
async function makeBrief(phase) {
  const client = aiClient(); if (!client) throw new Error('no_key');
  const q = await quotes().catch(() => ({}));
  const messages = [{ role: 'user', content: memoryText() + '\n\nWrite the ' + (phase === 'close' ? 'end-of-day' : phase === 'open' ? 'midday' : 'latest') + ' brief. Today (US Eastern) is ' + etNow().date + '. Site quote snapshot: ' + JSON.stringify(q).slice(0, 2000) }];
  for (let round = 0; round < 8; round++) {
    const msg = await client.messages.create({ model: AI_MODEL, max_tokens: 4000, output_config: { effort: 'low' }, system: BRIEF_SYSTEM,
      tools: [...AI_TOOLS, ...(rh.connected() ? [RH_TOOL] : []), { type: 'web_search_20250305', name: 'web_search', max_uses: 2 }], messages });
    if (msg.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: msg.content }); continue; }
    if (msg.stop_reason === 'tool_use') {
      const results = [];
      for (const blk of msg.content.filter(c => c.type === 'tool_use')) {
        let out, isErr = false; try { out = await runAiTool(blk.name, blk.input || {}); } catch (e) { out = { error: String(e && e.message || e) }; isErr = true; }
        results.push({ type: 'tool_result', tool_use_id: blk.id, content: JSON.stringify(out), is_error: isErr });
      }
      messages.push({ role: 'assistant', content: msg.content }, { role: 'user', content: results }); continue;
    }
    const text = msg.content.filter(c => c.type === 'text').map(c => c.text).join('').trim();
    if (!text || msg.stop_reason === 'refusal') throw new Error('empty brief');
    return text;
  }
  throw new Error('brief took too many steps');
}
async function getBrief(force) {
  const et = etNow(), weekend = et.wd === 'Sat' || et.wd === 'Sun';
  const phase = weekend ? 'weekend' : et.min >= 16 * 60 + 10 ? 'close' : et.min >= 9 * 60 + 30 ? 'open' : 'pre';
  let b = null; try { b = JSON.parse(fs.readFileSync(BRIEF_FILE, 'utf8')); } catch (e) { /* none */ }
  const age = b ? Date.now() - Date.parse(b.at) : Infinity;
  const fresh = b && (
    (phase === 'close' && b.date === et.date && b.phase === 'close') ||
    (phase === 'open' && b.date === et.date && age < 2 * 3600e3) ||
    ((phase === 'pre' || phase === 'weekend') && age < 12 * 3600e3));
  if (fresh && !(force && age > 15 * 60e3)) return b;
  if (!briefJob) briefJob = makeBrief(phase).then(text => {
    const nb = { text, at: new Date().toISOString(), date: et.date, phase }; fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(BRIEF_FILE, JSON.stringify(nb)); return nb;
  }).finally(() => { briefJob = null; });
  try { return await briefJob; } catch (e) { if (b) return Object.assign({ stale: true }, b); throw e; }
}
// ---------- speech-to-text for voice mode where the browser can't (iPhone home-screen apps) ----------
function sttKey() { // OpenAI key for voice: OPENAI_API_KEY, CHATGPT, or any variable holding an OpenAI-style key
  const named = process.env.OPENAI_API_KEY || process.env.CHATGPT || process.env.CHATGPT_API_KEY || process.env.OPENAI_KEY;
  if (named && named.trim()) return named.trim();
  for (const v of Object.values(process.env)) if (typeof v === 'string' && /^\s*sk-(proj-|svcacct-)?[A-Za-z0-9_-]{20,}/.test(v) && !/^\s*sk-ant-/.test(v)) return v.trim();
  return null; }
function readRaw(req, limit) {
  return new Promise((resolve, reject) => { const parts = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > limit) { reject(new Error('too large')); req.destroy(); } else parts.push(c); });
    req.on('end', () => resolve(Buffer.concat(parts))); req.on('error', reject); });
}
async function handleStt(req, res) {
  const key = sttKey(); if (!key) return json(res, 503, { error: 'no_stt_key' });
  const ts = Date.now(); let audio; try { audio = await readRaw(req, 10 * 1024 * 1024); } catch (e) { return json(res, 413, { error: 'too large' }); }
  if (!audio.length) return json(res, 400, { error: 'empty' });
  const type = String(req.headers['content-type'] || 'audio/mp4').split(';')[0];
  const ext = type.includes('webm') ? 'webm' : type.includes('ogg') ? 'ogg' : type.includes('wav') ? 'wav' : 'm4a';
  const fd = new FormData();
  fd.append('file', new Blob([audio], { type }), 'speech.' + ext);
  fd.append('model', process.env.STT_MODEL || 'gpt-4o-mini-transcribe');
  fd.append('language', 'en');
  fd.append('prompt', 'Investing conversation about VTI, VXUS, Robinhood, the S&P 500, dollar-cost averaging and retirement.');
  try {
    const r = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: fd });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { console.error('stt error', r.status, j && j.error && j.error.message); return json(res, 502, { error: 'stt failed' }); }
    console.log('stt timing ' + (Date.now() - ts) + 'ms', audio.length + ' bytes');
    return json(res, 200, { text: String(j.text || '').trim() });
  } catch (e) { console.error('stt error', e.message); return json(res, 502, { error: 'stt failed' }); }
}
// Natural-sounding speech for voice mode (plays reliably on iPhone, unlike the browser's built-in voice).
// Natural-sounding speech for voice mode, streamed so playback starts while audio is still being made.
const TTS_INSTRUCTIONS = 'American male voice. A trusted financial advisor on a relaxed phone call with a longtime client: calm, warm, natural and easygoing, with normal conversational rhythm. Brisk pace, slightly faster than normal, no long pauses, never robotic or announcer-like.';
let ttsVoiceBad = new Set();
async function handleTts(req, res, url) {
  const key = sttKey(); if (!key) return json(res, 503, { error: 'no_tts_key' });
  let text = url.searchParams.get('t');
  if (req.method === 'POST') { try { text = JSON.parse(await readBody(req, 8 * 1024)).text; } catch (e) { return json(res, 400, { error: 'bad data' }); } }
  const input = String(text || '').slice(0, 800).trim(); if (!input) return json(res, 400, { error: 'empty' }); const tt = Date.now();
  const voices = [process.env.TTS_VOICE || 'cedar', 'ash'].filter((v, k, a) => a.indexOf(v) === k && !ttsVoiceBad.has(v));
  try {
    for (const voice of voices) {
      const r = await fetch('https://api.openai.com/v1/audio/speech', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: process.env.TTS_MODEL || 'gpt-4o-mini-tts', voice, input, response_format: 'mp3', instructions: TTS_INSTRUCTIONS }) });
      if (!r.ok) { const j = await r.json().catch(() => ({})); console.error('tts error', voice, r.status, j && j.error && j.error.message);
        if (r.status === 400 && voice !== 'ash') { ttsVoiceBad.add(voice); continue; } return json(res, 502, { error: 'tts failed' }); }
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' });
      let first = true; const rd = r.body.getReader();
      for (;;) { const { value, done } = await rd.read(); if (done) break; if (first) { first = false; console.log('tts timing first audio ' + (Date.now() - tt) + 'ms', voice, input.length + ' chars'); } res.write(Buffer.from(value)); }
      return res.end();
    }
    return json(res, 502, { error: 'tts failed' });
  } catch (e) { console.error('tts error', e.message); if (!res.headersSent) return json(res, 502, { error: 'tts failed' }); res.end(); }
}
// ---------- net worth history: one snapshot per day (Robinhood value at live prices + accounts added by hand) ----------
const nwFile = () => path.join(DATA_DIR, 'networth.json');
function readNW() { try { return JSON.parse(fs.readFileSync(nwFile(), 'utf8')); } catch (e) { return { history: [] }; } }
async function recordNetWorth() {
  try {
    const st = readState(); const q = await quotes();
    const pv = s => (q[s] && q[s].price) || (st.px && st.px[s]) || 0;
    const rh = (+st.shVTI || 0) * pv('VTI') + (+st.shVXUS || 0) * pv('VXUS') + (+st.cash || 0);
    const other = (Array.isArray(st.accts) ? st.accts : []).reduce((t, a) => t + (+a.amt || 0), 0);
    if (!(rh + other > 0)) return;
    const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const nw = readNW(); const row = { d, v: Math.round(rh + other), rh: Math.round(rh), other: Math.round(other) };
    const k = nw.history.findIndex(x => x.d === d); if (k >= 0) nw.history[k] = row; else nw.history.push(row);
    nw.history.sort((a, b) => a.d.localeCompare(b.d)); if (nw.history.length > 4000) nw.history = nw.history.slice(-4000);
    fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(nwFile() + '.tmp', JSON.stringify(nw)); fs.renameSync(nwFile() + '.tmp', nwFile());
  } catch (e) { console.error('net worth snapshot failed', e.message); }
}
setTimeout(recordNetWorth, 15e3); setInterval(recordNetWorth, 30 * 60e3);
async function serverSync() {
  const p = await rh.syncPayload({});
  const out = applySync(p);
  console.log('Robinhood sync ok', out.shVTI, out.shVXUS); checkAlerts().catch(() => {}); return out;
}
// ---------- Phone notifications (Web Push) ----------
// VAPID keys are made on first use and kept with the subscribed devices in DATA_DIR/push.json.
const webpush = require('web-push');
const pushFile = () => path.join(DATA_DIR, 'push.json');
function savePush(d) { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(pushFile() + '.tmp', JSON.stringify(d), { mode: 0o600 }); fs.renameSync(pushFile() + '.tmp', pushFile()); }
function pushStore() { let d = null; try { d = JSON.parse(fs.readFileSync(pushFile(), 'utf8')); } catch (e) { /* first use */ }
  if (!d || !d.publicKey) { const k = webpush.generateVAPIDKeys(); d = { publicKey: k.publicKey, privateKey: k.privateKey, subject: '', subs: [] }; savePush(d); } return d; }
async function notify(title, body, url, tag) {
  const d = pushStore(); if (!d.subs.length) return 0;
  webpush.setVapidDetails(d.subject || 'https://robinhood.up.railway.app', d.publicKey, d.privateKey);
  let sent = 0, gone = [];
  await Promise.all(d.subs.map(async s => { try { await webpush.sendNotification(s, JSON.stringify({ title, body, url: url || '/', tag })); sent++; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) gone.push(s.endpoint); else console.error('push failed', e.statusCode || e.message); } }));
  if (gone.length) { d.subs = d.subs.filter(s => !gone.includes(s.endpoint)); savePush(d); }
  return sent;
}
const money = v => '$' + Math.round(v).toLocaleString('en-US');
// ---------- Plan alerts: daily buys that keep a 90% chance of the goal ----------
// Steady buying, no market timing: the daily buy changes only when the app's 90%-chance plan needs more than you buy now
// (it never suggests cutting). Each change is one alert; it checks itself off once Robinhood's recurring buys match.
// Earlier versions boosted buys when a fund fell 10%+ below its high; BANDS stays only to read those older alerts and to
// unwind a boost that is still running (one "back to normal" alert).
const BANDS = [[0, 1, 'Normal'], [10, 1.25, '10–15% below high'], [15, 1.5, '15–20% below high'], [20, 1.75, '20–30% below high'], [30, 2, '30%+ below high']];
const FUNDS = ['VTI', 'VXUS'];
const alertsFile = () => path.join(DATA_DIR, 'alerts.json');
const flexFile = () => path.join(DATA_DIR, 'dca_flex.json');
function readAlerts() { try { return JSON.parse(fs.readFileSync(alertsFile(), 'utf8')); } catch (e) { return []; } }
function writeAlerts(a) { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(alertsFile() + '.tmp', JSON.stringify(a)); fs.renameSync(alertsFile() + '.tmp', alertsFile()); }
function readFlex() { try { return JSON.parse(fs.readFileSync(flexFile(), 'utf8')); } catch (e) { return { base: {}, band: { VTI: 0, VXUS: 0 } }; } }
function writeFlex(f) { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(flexFile() + '.tmp', JSON.stringify(f)); fs.renameSync(flexFile() + '.tmp', flexFile()); }
function dailyNow(st) {
  const r = ((st.rh || {}).recurring || []).filter(x => !x.stopped && x.freq === 'daily');
  const g = sym => Math.round(r.filter(x => x.symbol === sym).reduce((t, x) => t + (+x.amount || 0), 0));
  return { VTI: g('VTI'), VXUS: g('VXUS') };
}
let flexCache = null;
async function checkAlerts() {
  const st = readState(), now = dailyNow(st), flex = readFlex(), alerts = readAlerts(), at = new Date().toISOString(), notes = [];
  let changed = false;
  for (const a of alerts) if (a.status === 'pending' && a.type !== 'dca') { a.status = 'replaced'; changed = true; } // retire earlier alert styles
  const pending = alerts.find(a => a.status === 'pending' && a.type === 'dca');
  // Normal = what Robinhood buys now, unless you're running a boost you accepted (Done): then it's that alert's pre-boost base.
  // Only the latest Done alert counts, and only for funds it boosted (dip band > 0) while Robinhood still buys its amounts.
  const lastDone = alerts.filter(a => a.type === 'dca' && a.status === 'done').slice(-1)[0];
  const live = lastDone && FUNDS.every(f => Math.abs(now[f] - lastDone.to[f]) <= Math.max(2, lastDone.to[f] * 0.02));
  FUNDS.forEach(f => { const bi = live && lastDone.bands ? lastDone.bands[f] || 0 : 0;
    const v = bi > 0 ? (lastDone.pb ? lastDone.pb[f] : Math.round(now[f] / BANDS[bi][1])) : now[f]; if (v > 0) flex.base[f] = v; });
  flex.band = { VTI: 0, VXUS: 0 }; flex.eff = { VTI: 0, VXUS: 0 }; flex.panic = false;
  // Base = the app's 90%-chance plan when it is at least your normal total (it only ever raises), else your normal buys.
  const pl = st.plan, plOk = pl && +pl.VTI >= 0 && +pl.VXUS >= 0 && (+pl.VTI + +pl.VXUS) >= (flex.base.VTI || 0) + (flex.base.VXUS || 0);
  const base = plOk ? { VTI: Math.round(+pl.VTI), VXUS: Math.round(+pl.VXUS) } : { VTI: flex.base.VTI || 0, VXUS: flex.base.VXUS || 0 };
  flex.plan = plOk ? base : null;
  const target = { VTI: base.VTI, VXUS: base.VXUS };
  const last = alerts.filter(a => a.type === 'dca').slice(-1)[0], lastTo = last ? last.to : { VTI: flex.base.VTI || 0, VXUS: flex.base.VXUS || 0 };
  const matches = FUNDS.every(f => Math.abs(now[f] - target[f]) <= Math.max(2, target[f] * 0.02));
  // Already buying the target (e.g. an old dip-boost alert still waiting): close it quietly, no new alert or push.
  if (matches && pending && FUNDS.some(f => target[f] !== pending.to[f])) { pending.status = 'replaced'; changed = true; }
  else if ((flex.base.VTI || flex.base.VXUS) && FUNDS.some(f => target[f] !== lastTo[f]) && !matches) {
    if (pending) pending.status = 'replaced';
    const up = FUNDS.some(f => target[f] > (flex.base[f] || 0));
    alerts.push({ id: crypto.randomBytes(4).toString('hex'), type: 'dca', at, from: { ...now }, to: target, base: { ...flex.base }, pb: { ...base }, plan: !!flex.plan,
      bands: { VTI: 0, VXUS: 0 }, status: 'pending' });
    notes.push([up ? 'Plan update: raise your daily buys for a 90% chance' : 'Daily buys back to normal', 'Set recurring buys to ' + money(target.VTI) + ' VTI + ' + money(target.VXUS) + ' VXUS a day (now ' + money(now.VTI + now.VXUS) + ').', 'dca']);
    changed = true;
  }
  for (const a of alerts.filter(a => a.status === 'pending' && a.type === 'dca')) {
    if (FUNDS.every(f => Math.abs(now[f] - a.to[f]) <= Math.max(2, a.to[f] * 0.02))) { a.status = 'done'; a.doneAt = at; changed = true;
      notes.push(['✓ Daily buys updated', 'Robinhood is buying ' + money(now.VTI) + ' VTI + ' + money(now.VXUS) + ' VXUS a day. Nice work.', 'done-' + a.id]); }
  }
  writeFlex(flex); flexCache = { drops: null, flex, target, now, vix: null };
  if (changed) writeAlerts(alerts);
  // No phone notifications for plan changes (owner's choice): the DCA tab shows any change when the app is opened.
}
setTimeout(() => checkAlerts().catch(() => {}), 30e3); setInterval(() => checkAlerts().catch(() => {}), 30 * 60e3);
// Automatic sync every hour (a few small Robinhood data requests; no AI involved). Page loads and Refresh sync too.
let lastAutoSyncAt = 0;
setInterval(() => {
  if (!rh.connected()) return;
  const synced = Date.parse((readState().rh || {}).syncedAt || 0) || 0;
  if (Date.now() - Math.max(synced, lastAutoSyncAt) < 60 * 60e3) return;
  lastAutoSyncAt = Date.now(); serverSync().catch(e => console.error('Robinhood auto sync failed', e.message));
}, 60e3);
// Version = 1.<number of the PR that was deployed>, from Railway's build metadata.
const VERSION = (() => {
  const msg = process.env.RAILWAY_GIT_COMMIT_MESSAGE || '', sha = (process.env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 7);
  const pr = (msg.split('\n')[0].match(/\(#(\d+)\)/) || [])[1];
  return { version: pr ? 'v1.' + pr : (sha ? 'dev' : 'local'), sha };
})();
const RH_LOCAL_REDIRECT = 'http://localhost:8765/callback';
const baseUrl = req => (req.headers['x-forwarded-proto'] || 'https') + '://' + req.headers.host;

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/version') return json(res, 200, VERSION);
  if (url.pathname === '/api/login' && req.method === 'POST') return handleLogin(req, res);
  if (url.pathname === '/api/me') return authed(req) ? json(res, 200, { ok: true }) : json(res, 401, { error: 'login' });
  const open = url.pathname === '/' || url.pathname === '/index.html' || url.pathname === '/health' || STATIC[url.pathname];
  if (!open && !authed(req)) {
    if (url.pathname.startsWith('/api/')) return json(res, 401, { error: 'login' });
    res.writeHead(302, { Location: '/' }); return res.end();
  }
  if (url.pathname === '/oauth/connect') {
    // Robinhood only accepts approved partner and localhost callbacks, so the login lands on a
    // localhost address and the user pastes that address back into the site (/api/rh/finish).
    try { const to = await rh.startAuth(process.env.RH_REDIRECT || RH_LOCAL_REDIRECT); res.writeHead(302, { Location: to }); return res.end(); }
    catch (e) { res.writeHead(502, { 'Content-Type': 'text/plain' }); return res.end('Could not start Robinhood login: ' + e.message); }
  }
  if (url.pathname === '/oauth/callback') {
    const code = url.searchParams.get('code'), state = url.searchParams.get('state');
    try {
      if (!code || !state) throw new Error(url.searchParams.get('error_description') || url.searchParams.get('error') || 'Login was cancelled');
      await rh.finishAuth(code, state);
      try { await serverSync(); } catch (e) { console.error('first sync failed', e.message); }
      res.writeHead(302, { Location: '/?rh=connected' }); return res.end();
    } catch (e) { res.writeHead(400, { 'Content-Type': 'text/html' }); return res.end('<p style="font-family:sans-serif">Robinhood connection failed: ' + String(e.message).replace(/[<>&]/g, '') + '</p><p><a href="/">Back to Wealth Management</a></p>'); }
  }
  if (url.pathname === '/api/rh/finish' && req.method === 'POST') {
    try {
      const b = JSON.parse((await readBody(req)) || '{}');
      const raw = String(b.url || '').trim();
      const q = new URLSearchParams(raw.includes('?') ? raw.slice(raw.indexOf('?') + 1).split('#')[0] : raw);
      const code = q.get('code'), state = q.get('state');
      if (!code || !state) throw new Error(q.get('error_description') || q.get('error') || 'That link has no login code. Copy the whole address after approving on Robinhood.');
      await rh.finishAuth(code, state);
      try { await serverSync(); } catch (e) { console.error('first sync failed', e.message); }
      return json(res, 200, { ok: true });
    } catch (e) { return json(res, 400, { error: e.message }); }
  }
  if (url.pathname === '/api/rh/status') return json(res, 200, { connected: rh.connected(), connectedAt: rh.connectedAt(), syncedAt: (readState().rh || {}).syncedAt || null });
  if (url.pathname === '/api/rh/sync' && req.method === 'POST') {
    if (!rh.connected()) return json(res, 409, { error: 'not connected' });
    // Several refreshes in a row reuse a sync from the last 2 minutes instead of asking Robinhood again.
    const st0 = readState(); if (Date.now() - (Date.parse((st0.rh || {}).syncedAt || 0) || 0) < 2 * 60e3) return json(res, 200, { ok: true, cached: true });
    try { return json(res, 200, await serverSync()); } catch (e) { return json(res, 502, { error: e.message }); }
  }
  if (url.pathname === '/api/rh/disconnect' && req.method === 'POST') { rh.disconnect(); return json(res, 200, { ok: true }); }
  if (url.pathname === '/api/networth') return json(res, 200, readNW());
  if (url.pathname === '/api/memory' && req.method === 'GET') return json(res, 200, readMemory());
  if (url.pathname.startsWith('/api/memory/') && req.method === 'DELETE') { const id = url.pathname.slice(12); const m = readMemory(); m.notes = m.notes.filter(x => x.id !== id); writeMemory(m); return json(res, 200, { ok: true }); }
  if (url.pathname === '/api/brief') {
    try { return json(res, 200, await getBrief(url.searchParams.get('force') === '1')); }
    catch (e) { console.error('brief error', e && e.status, e && e.message); return json(res, e.message === 'no_key' ? 503 : 502, { error: 'unavailable' }); }
  }
  if (url.pathname === '/api/quotes') {
    try {
      const data = await quotes();
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    } catch (e) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'quotes unavailable' }));
    }
    return;
  }
  if (url.pathname === '/' || url.pathname === '/index.html') {
    fs.readFile(page, (err, buf) => {
      if (err) { res.writeHead(500); res.end('error'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(buf);
    });
    return;
  }
  if (url.pathname === '/api/state') return handleState(req, res);
  if (url.pathname === '/api/vault' || url.pathname.startsWith('/api/vault/')) return handleVault(req, res, url);
  if (url.pathname === '/api/rh-sync') return handleRhSync(req, res);
  if (url.pathname === '/api/chat' && req.method === 'POST') return handleChat(req, res);
  if (url.pathname.startsWith('/api/chats')) return handleChats(req, res, url);
  if (url.pathname === '/api/chat/status') return json(res, 200, { ready: !!aiKey(), model: AI_MODEL, stt: !!sttKey(), tts: !!sttKey() });
  if (url.pathname === '/api/stt' && req.method === 'POST') return handleStt(req, res);
  if (url.pathname === '/api/tts' && (req.method === 'POST' || req.method === 'GET')) return handleTts(req, res, url);
  if (url.pathname === '/api/push/key') { const d = pushStore(); return json(res, 200, { key: d.publicKey, devices: d.subs.length }); }
  if (url.pathname === '/api/push/subscribe' && req.method === 'POST') {
    try { const sub = JSON.parse(await readBody(req)); if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys) return json(res, 400, { error: 'bad subscription' });
      const d = pushStore(); d.subject = baseUrl(req); d.subs = d.subs.filter(s => s.endpoint !== sub.endpoint).concat([{ endpoint: sub.endpoint, keys: sub.keys }]).slice(-10); savePush(d);
      return json(res, 200, { ok: true, devices: d.subs.length }); } catch (e) { return json(res, 400, { error: 'bad subscription' }); }
  }
  if (url.pathname === '/api/push/unsubscribe' && req.method === 'POST') {
    try { const { endpoint } = JSON.parse(await readBody(req)); const d = pushStore(); d.subs = d.subs.filter(s => s.endpoint !== endpoint); savePush(d); return json(res, 200, { ok: true }); }
    catch (e) { return json(res, 400, { error: 'bad request' }); }
  }
  if (url.pathname === '/api/push/test' && req.method === 'POST') {
    const n = await notify('Wealth Management', 'Notifications are on. Buy Alerts will show up here.', '/?tab=alerts', 'test'); return json(res, 200, { sent: n });
  }
  if (url.pathname === '/api/alerts' && req.method === 'GET') {
    let x = null; try { x = await spxSnapshot(); } catch (e) { /* show alerts without the S&P line */ }
    if (!flexCache) { try { await checkAlerts(); } catch (e) { /* show what we have */ } }
    return json(res, 200, { alerts: readAlerts(), bands: BANDS, daily: dailyNow(readState()), flex: flexCache, spx: x ? { last: x.last, peak: x.peak } : null });
  }
  { const m = url.pathname.match(/^\/api\/alerts\/([0-9a-f]{8})\/(skip|done|reopen)$/);
    if (m && req.method === 'POST') { const all = readAlerts(), a = all.find(z => z.id === m[1]); if (!a) return json(res, 404, { error: 'not found' });
      if (m[2] === 'skip') a.status = 'skipped'; else if (m[2] === 'done') { a.status = 'done'; a.doneAt = new Date().toISOString(); a.auto = false; } else { a.status = 'pending'; delete a.doneAt; }
      writeAlerts(all); return json(res, 200, { ok: true }); } }
  if (url.pathname === '/api/spx') {
    try { return json(res, 200, await spxSnapshot()); }
    catch (e) { return json(res, 502, { error: 'S&P 500 data unavailable' }); }
  }
  if (url.pathname === '/api/lookthrough') {
    try { return json(res, 200, await lookthrough()); }
    catch (e) { console.error('lookthrough', e.message); return json(res, 502, { error: 'holdings data unavailable' }); }
  }
  if (url.pathname === '/api/history') {
    const sym = String(url.searchParams.get('s') || '').toUpperCase();
    const rng = String(url.searchParams.get('r') || 'max');
    if (!SYMBOLS.includes(sym) || !HIST_RANGES[rng]) return json(res, 400, { error: 'bad request' });
    try { return json(res, 200, await history(sym, rng)); }
    catch (e) { return json(res, 502, { error: 'history unavailable' }); }
  }
  if (STATIC[url.pathname]) {
    const [file, type] = STATIC[url.pathname];
    fs.readFile(path.join(__dirname, file), (err, buf) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' });
      res.end(buf);
    });
    return;
  }
  if (url.pathname === '/health') { res.writeHead(200); res.end('ok'); return; }
  res.writeHead(404); res.end('Not found');
}).listen(PORT, () => console.log(`Listening on ${PORT}`));

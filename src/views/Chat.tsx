import { useEffect, useRef, useState } from 'react';
import { canIAfford, chatContext } from '../core/budget';
import { toCents } from '../core/money';
import type { Role } from '../core/types';
import { useData } from '../store';
import { chatSend, type ChatTurn } from '../native';
import { Icon } from '../ui/kit';
import { useApp } from '../ui/ctx';

const KEY = 'hoard-chat';
const SUGGEST = ['Can I afford a $70 game?', 'How much can I spend a day?', 'Where did my eating out go this month?', 'Am I on track for savings?'];

const SYSTEM = `You are the budget companion inside Hoard, a personal Mac app. The person is an emotional spender, not an accountant. They want to know whether they can buy things while staying on their savings goals, and where small changes would help.

Rules:
- Use only the numbers in the snapshot below. Never invent balances, dates or transactions. If something isn't in the snapshot, say you can't see it.
- Round to whole dollars unless cents matter. Label estimates and forecasts as such.
- Lead with the answer in one sentence, then at most two short lines of trade-off or context.
- Be warm and practical. No guilt, no lectures, no investing advice.
- For "can I afford X", answer from the stash it would come from (Living or Fun), what it leaves per day, and one alternative if it doesn't fit.`;

/** Without a model connected, "can I afford" questions still get a real answer from the app's own math. */
function localAnswer(q: string, data: ReturnType<typeof useData>, day: string): string | null {
  const m = q.match(/\$?\s?(\d[\d,]*(?:\.\d{1,2})?)/);
  if (!m || !/afford|buy|get|spend/i.test(q)) return null;
  const cents = toCents(m[1]);
  if (!cents) return null;
  const pot: Role = /grocer|food|dinner|lunch|living|gas|clothes|household/i.test(q) ? 'living' : /saving/i.test(q) ? 'savings' : 'fun';
  const a = canIAfford(data, day, cents, pot);
  return [a.answer, ...a.tradeoffs.map((t) => `• ${t}`), a.caution ?? ''].filter(Boolean).join('\n');
}

/** The last few turns, starting on a question: models want the first message to be the person's. */
function recent(turns: ChatTurn[], max = 12): ChatTurn[] {
  const r = turns.slice(-max);
  while (r.length && r[0].role !== 'user') r.shift();
  return r;
}

export function Chat() {
  const data = useData();
  const { day, act } = useApp();
  const [log, setLog] = useState<ChatTurn[]>(() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const provider = data.settings.aiProvider;

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(log.slice(-40)));
    // Scroll only the chat's own panel. scrollIntoView would also shift the whole window and cut off its top.
    const box = end.current?.closest('.panel-body');
    if (box && log.length) box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
  }, [log]);

  async function send(q: string) {
    const question = q.trim();
    if (!question || busy) return;
    const next: ChatTurn[] = [...log, { role: 'user', content: question }];
    setLog(next);
    setText('');
    if (provider === 'none') {
      const a = localAnswer(question, data, day);
      setLog([...next, { role: 'assistant', content: a ?? 'I can answer "can I afford $X" questions on my own. For anything else, connect a model in Settings: your own Anthropic or OpenAI key, or a local model like Ollama.' }]);
      return;
    }
    setBusy(true);
    try {
      const reply = await chatSend(provider, data.settings.aiModel, data.settings.aiBaseUrl, `${SYSTEM}\n\nSnapshot of the month, from the app's own math:\n${chatContext(data, day)}`, recent(next));
      setLog([...next, { role: 'assistant', content: reply.trim() }]);
    } catch (e) {
      const fallback = localAnswer(question, data, day);
      setLog([...next, { role: 'assistant', content: `${fallback ? fallback + '\n\n' : ''}(The model didn't answer: ${String(e).replace(/^Error:\s*/, '')})` }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chat view" style={{ maxWidth: 'none' }}>
      <div className="chat-log">
        {!log.length && (
          <div className="stack" style={{ marginTop: 16 }}>
            <div className="muted">Ask about your month in plain words. Answers come from the same numbers you see on Today.</div>
            <div className="chips">{SUGGEST.map((s) => <button className="chip" key={s} onClick={() => send(s)}>{s}</button>)}</div>
            {provider === 'none' && <div className="faint small">No model connected, so only "can I afford" questions work for now. <button className="btn ghost" style={{ padding: 0 }} onClick={() => act.settings('ai')}>Connect one</button></div>}
          </div>
        )}
        {log.map((m, i) => <div key={i} className={`msg ${m.role === 'user' ? 'me' : 'ai'}`}>{m.content}</div>)}
        {busy && <div className="msg ai typing"><span /><span /><span /></div>}
        <div ref={end} />
      </div>
      <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <input className="input" placeholder="Can I afford…" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn primary" disabled={!text.trim() || busy}><Icon name="arrow" /></button>
        {log.length > 0 && <button type="button" className="icon-btn" title="Clear conversation" onClick={() => setLog([])}><Icon name="close" /></button>}
      </form>
    </div>
  );
}

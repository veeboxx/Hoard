import { useMemo } from 'react';
import { insights, spendingByCategory } from '../core/budget';
import { fmt } from '../core/money';
import { addMonths, monthName, monthOf } from '../core/dates';
import { useData } from '../store';
import { Bar, Money } from '../ui/kit';
import { useApp } from '../ui/ctx';

export function Insights() {
  const data = useData();
  const { day } = useApp();
  const month = monthOf(day);
  const list = useMemo(() => insights(data, day), [data, day]);
  const now = useMemo(() => [...spendingByCategory(data, month)].sort((a, b) => b[1] - a[1]), [data, month]);
  const months = [3, 2, 1].map((i) => addMonths(month, -i));
  const hist = months.map((m) => [...spendingByCategory(data, m).values()].reduce((a, b) => a + b, 0));
  const max = Math.max(1, ...hist, now.reduce((a, [, v]) => a + v, 0));
  return (
    <div className="view stack" style={{ paddingTop: 10 }}>
      {list.length === 0 && <div className="card muted">Insights show up after a month or so of spending. Nothing to flag yet.</div>}
      {list.map((i) => (
        <div className="card lift" key={i.id}>
          <b>{i.title}</b>
          <div className="muted" style={{ marginTop: 4 }}>{i.body}</div>
          {i.yearlyCents ? <div style={{ marginTop: 10 }}><Money cents={i.yearlyCents} className="big" /> <span className="muted">a year</span></div> : null}
        </div>
      ))}
      <div className="cols">
        <div className="card">
          <h3>{monthName(month)} so far, by category</h3>
          {now.map(([c, v]) => (
            <div key={c} style={{ margin: '10px 0' }}>
              <div className="row"><span>{c}</span><span className="spacer" /><span className="num">{fmt(v)}</span></div>
              <div style={{ marginTop: 5 }}><Bar share={v / Math.max(1, now[0][1])} color="var(--accent)" grow /></div>
            </div>
          ))}
          {!now.length && <div className="muted">No spending yet this month.</div>}
        </div>
        <div className="card">
          <h3>Everyday spending, last three months</h3>
          {months.map((m, i) => (
            <div key={m} style={{ margin: '10px 0' }}>
              <div className="row"><span>{monthName(m)}</span><span className="spacer" /><span className="num">{fmt(hist[i])}</span></div>
              <div style={{ marginTop: 5 }}><Bar share={hist[i] / max} color="var(--text-3)" grow /></div>
            </div>
          ))}
          <div className="faint small">Bills and savings are left out, so this is the part you choose day to day.</div>
        </div>
      </div>
    </div>
  );
}

import { useMemo, useState } from 'react';
import { buildClose, closePreview, closeTotal, type ClosePot, type PotAction } from '../core/close';
import { fmt } from '../core/money';
import { type Month, monthName, shortDay } from '../core/dates';
import { store, useData } from '../store';
import { Money, Seg, Sheet } from '../ui/kit';
import { useApp } from '../ui/ctx';

/** Close out a month: what moves to savings, and whether each pot's leftover rolls over or moves too. */
export function CloseSheet({ month, onClose }: { month: Month; onClose: () => void }) {
  const data = useData();
  const { act } = useApp();
  const p = useMemo(() => closePreview(data, month), [data, month]);
  const dflt: PotAction = data.settings.rollover ? 'rollover' : 'sweep';
  const [living, setLiving] = useState<PotAction>(dflt);
  const [fun, setFun] = useState<PotAction>(dflt);
  const total = closeTotal(p, living, fun);
  const name = monthName(month);
  const finish = async () => {
    const { close, transfers } = buildClose(p, living, fun);
    await store.closeMonth(close, transfers);
    onClose();
    act.toast(total > 0 ? `${name} closed. Move ${fmt(total)} to Savings in your bank.` : `${name} closed`, true);
  };
  return (
    <Sheet
      title={`Close out ${name}`}
      sub={`Everything is dated ${shortDay(p.date)}. Hoard records the moves; you make them in your bank.`}
      onClose={onClose}
      foot={<>
        <button className="btn" onClick={onClose}>Not yet</button>
        <span className="spacer" />
        <button className="btn primary" disabled={!p.savingsAccountId} onClick={finish}>Close {name}</button>
      </>}
    >
      <div className="close-total">
        <div className="muted small">To Savings</div>
        <Money cents={total} className="big" />
        {p.main.planSavingsCents > 0 && <div className="faint small">Your plan says {fmt(p.main.planSavingsCents)}</div>}
      </div>
      <div className="list">
        <div className="li">
          <div><div>From Main checking</div><div className="faint small">What's left above the {fmt(p.main.bufferCents)} buffer{p.main.basis === 'estimated' && ', estimated'}</div></div>
          <div className="amt num">{fmt(p.main.sweepCents)}</div>
        </div>
        <PotLine pot={p.living} action={living} onChange={setLiving} />
        <PotLine pot={p.fun} action={fun} onChange={setFun} />
      </div>
      {p.notes.length > 0 && <ul className="close-notes">{p.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </Sheet>
  );
}

function PotLine({ pot, action, onChange }: { pot: ClosePot; action: PotAction; onChange: (a: PotAction) => void }) {
  const over = pot.leftoverCents < 0;
  return (
    <div className="li">
      <div>
        <div className="row"><span className={`dot ${pot.role}`} />{pot.name} leftover</div>
        <div className="faint small">{over ? `${fmt(-pot.leftoverCents)} over. It comes off next month's ${pot.name}.` : action === 'rollover' ? `Stays in ${pot.name} on top of next month's allowance` : 'Moves to Savings'}</div>
      </div>
      {!over && pot.leftoverCents > 0 && <Seg value={action} onChange={onChange} options={[['rollover', 'Roll over'], ['sweep', 'To savings']]} />}
      <div className="amt num">{fmt(pot.leftoverCents)}</div>
    </div>
  );
}

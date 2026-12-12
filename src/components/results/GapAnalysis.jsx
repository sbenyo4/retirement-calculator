import { useState } from 'react';
import { ChartNoAxesCombined } from 'lucide-react';
import { DraggableWindow } from '../common/DraggableWindow';
import { usePlanImpact } from '../../hooks/usePlanImpact';

const labels = {
    ages: ['גילים ומשך התוכנית', 'Ages and duration'],
    currentSavings: ['הון התחלתי ופטור ממס', 'Savings and tax exemption'],
    monthlyNetIncomeDesired: ['יעדי הכנסה', 'Income targets'],
    withdrawalStrategy: ['שיטת משיכה ויעד יתרה', 'Strategy and end target'],
    pension: ['פנסיה וביטוח לאומי', 'Pension and National Insurance'],
    additional: ['הכנסות נוספות', 'Other income'],
    events: ['אירועי חיים', 'Life events'],
    rates: ['תשואות לפי שנה', 'Yearly returns'],
    inflationRate: ['אינפלציה ומודל חישוב', 'Inflation and model'],
    buckets: ['חלוקה לדליים', 'Bucket settings'],
    scenario: ['תרחיש משבר', 'Crash scenario'],
    other: ['שינויים נוספים', 'Other differences'],
};

function Waterfall({ result, he, t, from, to, colors }) {
    const { steps, start, end, total } = result;
    const money = new Intl.NumberFormat(he ? 'he-IL' : 'en-US', {
        style: 'currency', currency: he ? 'ILS' : 'USD', maximumFractionDigits: 0,
    });
    const max = Math.max(1, start, end, ...steps.map(s => s.after));
    const min = Math.min(0, start, end, ...steps.map(s => s.after));
    const biggest = Math.max(0, ...steps.map(s => Math.abs(s.delta)));
    const rows = [
        { key: 'from', label: from, before: 0, after: start },
        ...steps,
        { key: 'to', label: to, before: 0, after: end },
    ];
    return <>
        <div className="my-3 overflow-x-auto">
            <table className={`w-full text-start tabular-nums text-sm ${colors.proposed}`}>
                <thead className={`text-xs [&_th]:font-normal ${colors.saved}`}><tr>
                    <th className="text-start">{he ? 'שלב' : 'Step'}</th>
                    <th className="w-1/3 min-w-20">{he ? 'יתרה בסיום' : 'End balance'}</th>
                    <th>{he ? 'שינוי' : 'Change'}</th>
                    <th>{he ? 'יתרה' : 'Balance'}</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-400/15">{rows.map(({ key, label, before, after, delta }) => (
                    <tr key={key} className={biggest && Math.abs(delta) === biggest ? 'bg-slate-400/10' : ''}>
                        <th className={`py-2 pe-2 text-start font-normal ${delta == null ? colors.proposed : colors.saved}`}>{label ?? labels[key]?.[he ? 0 : 1] ?? t(key)}</th>
                        <td><div dir="ltr" className="relative h-2 rounded bg-slate-400/10" aria-hidden="true">
                            <div className={`absolute h-full rounded-sm ${delta == null ? 'bg-slate-400/70' : delta > 0 ? 'bg-emerald-500/70' : 'bg-rose-500/70'}`}
                                style={{ left: ((Math.min(before, after) - min) * 100 / (max - min)) + '%',
                                    width: (Math.abs(after - before) * 100 / (max - min)) + '%' }} />
                        </div></td>
                        <td className={`px-2 text-center whitespace-nowrap ${colors.delta(delta)}`} dir="ltr">
                            {delta == null ? '—' : (delta > 0 ? '+' : '') + money.format(delta)}
                        </td>
                        <td className={`text-center whitespace-nowrap ${colors.balance}`} dir="ltr">{money.format(after)}</td>
                    </tr>
                ))}</tbody>
            </table>
        </div>
        <p className="flex flex-wrap justify-between border-t border-slate-400/30 pt-2 text-sm">{he ? 'פער כולל ביתרה הסופית' : 'Total difference in end balance'} <bdi className={`font-medium ${colors.delta(total)}`} dir="ltr">{total > 0 ? '+' : ''}{money.format(total)}</bdi></p>
        <p className={`mt-2 text-xs leading-relaxed ${colors.saved}`}>{he
            ? 'כל שורה מחליפה קבוצת נתונים אחת ומחשבת מחדש את היתרה. השינוי הגדול ביותר מודגש. השפעות משולבות תלויות בסדר המוצג. יתרה זהה אינה מבטיחה הכנסה זהה.'
            : 'Each step replaces one set of inputs and recalculates the end balance. The largest impact is highlighted. Interactions depend on the order shown. Equal balances can hide different incomes.'}</p>
    </>;
}

const id = plan => plan.type === 'math' ? 'math' : 'profile-' + plan.id;

export function GapAnalysis({ plans, inputs, he, t, colors, from, to, setPair, light }) {
    const [open, setOpen] = useState(false);
    const job = usePlanImpact('gap', open ? from.profileData ?? inputs : null, to.profileData ?? inputs);
    const title = he ? 'הסבר את הפער' : 'Explain gap';
    return <>
        <button type="button" className={`inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-1.5 font-normal ${light ? 'hover:bg-slate-100 text-sky-800' : 'hover:bg-white/5 text-sky-200'}`}
            aria-haspopup="dialog" onClick={() => setOpen(true)}>
            <ChartNoAxesCombined size={14} />{title}
        </button>
        {open && <DraggableWindow title={title} subtitle={he ? 'השפעת השינויים על היתרה הסופית' : 'How changes affect the end balance'}
            icon={ChartNoAxesCombined} isLight={light} dir={he ? 'rtl' : 'ltr'} maxWidthClass="max-w-3xl"
            onClose={() => setOpen(false)} closeLabel={he ? 'סגור' : 'Close'}>
        <div className="text-sm">
        <div className="flex flex-wrap items-end gap-2">
            {[from, to].map((plan, i) => <label className={`flex-1 min-w-28 text-xs font-normal ${colors.saved}`} key={i}>
                <span className="inline-block h-2 w-2 rounded-full me-1.5" style={{ backgroundColor: plan.color }} />
                {i ? (he ? 'להשוואה' : 'Compare with') : (he ? 'בסיס' : 'Baseline')}
                <select className={`mt-1 block w-full rounded-lg border p-2 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none ${light
                    ? 'bg-white border-slate-400 text-gray-900' : 'bg-black/20 border-white/50 text-white [color-scheme:dark]'}`}
                    value={id(plan)} onChange={event => {
                        const choice = event.target.value;
                        const other = id(i ? from : to);
                        const next = [choice, choice === other ? id(plan) : other];
                        setPair(i ? next.reverse() : next);
                    }}>
                    {plans.map(p => <option className={light ? 'bg-white text-gray-900' : 'bg-slate-800 text-white'} key={id(p)} value={id(p)}>{p.name}</option>)}
                </select>
            </label>)}
        </div>
        {job.error ? <p role="alert">{he ? 'לא ניתן לחשב את הפער. בדוק את נתוני התוכניות.' : 'Could not calculate the gap. Check both plans.'}</p>
            : job.result ? <Waterfall result={job.result} he={he} t={t} from={from.name} to={to.name} colors={colors} />
                : <progress className="mt-2 w-full" />}
        </div>
        </DraggableWindow>}
    </>;
}

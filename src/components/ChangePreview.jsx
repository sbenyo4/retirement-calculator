import { useMemo, useState } from 'react';
import { FlaskConical } from 'lucide-react';
import { DraggableWindow } from './common/DraggableWindow';
import { savedProjectionInputs } from '../utils/projectionInputs';
import { validateInputs } from '../utils/calculators/validators';
import { usePlanImpact } from '../hooks/usePlanImpact';
import { deepEqual } from '../hooks/useDeepCompare';
import { impactColors } from './results/impactColors';

const fields = ['monthlyNetIncomeDesired', 'retirementStartAge', 'retirementEndAge', 'monthlyContribution',
    'currentSavings', 'annualReturnRate', 'inflationRate', 'taxRate'];

function Outcome({ result: [before, after], he, light }) {
    const colors = impactColors(light);
    const column = (i, delta) => [colors.saved, colors.proposed, colors.delta(delta)][i];
    const metrics = [
        ['retirement', he ? 'הון בפרישה' : 'At retirement'],
        ['net', he ? 'משיכה חודשית נטו ממוצעת' : 'Average monthly net withdrawal'],
        ['end', he ? 'יתרה בסיום' : 'End balance'],
        ['success', he ? 'הישרדות התיק' : 'Portfolio survival'],
        ['coverage', he ? 'עמידה ביעד ההכנסה' : 'Income target met'],
    ];
    const money = new Intl.NumberFormat(he ? 'he-IL' : 'en-US', {
        style: 'currency', currency: he ? 'ILS' : 'USD', maximumFractionDigits: 0,
    });
    return <>
        <div className="overflow-x-auto rounded-xl border border-slate-400/30"><table className="w-full text-center text-sm tabular-nums">
            <thead><tr>{(he ? ['מדד', 'שמור', 'מוצע', 'הפרש'] : ['Metric', 'Saved', 'Proposed', 'Change'])
                .map((text, i) => <th className={`p-2 ${i ? column(i - 1, 0) : 'text-start'}`} key={text}>{text}</th>)}</tr></thead>
            <tbody>{metrics.map(([key, label]) => {
                const pct = key === 'success' || key === 'coverage';
                const a = before[key], b = after[key];
                if (a == null && b == null) return null;
                const diff = a == null || b == null ? null : b - a;
                return <tr key={key} className="border-t border-slate-400/30">
                    <th className="p-2 text-start">{label}</th>
                    {[a, b, diff].map((v, i) => <td key={i} className={`p-2 whitespace-nowrap ${column(i, diff)} ${i === 2 ? 'font-bold' : 'font-medium'}`} dir="ltr">
                        {v == null ? '—' : <>{i === 2 && v > 0 ? '+' : ''}{pct ? v + (i === 2 ? (he ? ' נק׳ אחוז' : ' pp') : '%') : money.format(v)}</>}
                    </td>)}
                </tr>;
            })}</tbody>
        </table></div>
        <p className="text-xs opacity-80">{he
            ? `הסכומים לפי התחזית המתמטית. האחוזים מבוססים על ${before.iterations} סימולציות לכל תוכנית ומעוגלים לאחוז שלם.`
            : `Amounts use the mathematical projection. Percentages use ${before.iterations} simulations per plan, rounded to whole percentages.`}</p>
    </>;
}

export default function ChangePreview({ profile, active, context, language, t, light, dirty, onApply, onSave, onClose }) {
    const he = language === 'he';
    const [key, setKey] = useState(fields[0]);
    const [raw, setRaw] = useState('');
    const [run, setRun] = useState(false);
    const [saving, setSaving] = useState(false);
    const [failed, setFailed] = useState(false);
    const from = useMemo(() => savedProjectionInputs(profile.data, context), [profile, context]);
    const value = Number(raw);
    const to = { ...from, [key]: value };
    const stale = !deepEqual(profile.data, active.data);
    const error = validateInputs(to, t)[0];
    const valid = !stale && !error && raw.trim() !== '' && Number.isFinite(value) && value !== Number(from[key]);
    const job = usePlanImpact('preview', valid && run ? from : null, to);
    const label = field => t(({ retirementStartAge: 'retirementAge', retirementEndAge: 'endAge' })[field] || field);
    async function finish(save) {
        if (!job.result || saving || !valid) return;
        if (save) {
            setSaving(true);
            try { await onSave(key, value); }
            catch { setFailed(true); setSaving(false); return; }
        }
        onApply(key, value);
        onClose();
    }
    const inputStyle = `mt-1 w-full p-2 rounded-lg border focus:ring-2 focus:ring-blue-500 focus:outline-none ${light
        ? 'bg-white border-slate-400 text-gray-900' : 'bg-black/20 border-white/50 text-white [color-scheme:dark]'}`;
    return <DraggableWindow title={he ? 'בדיקת שינוי' : 'Test a change'} subtitle={profile.name}
        icon={FlaskConical} iconClass={light ? 'bg-teal-100 text-teal-700' : 'bg-teal-500/20 text-teal-300'}
        isLight={light} dir={he ? 'rtl' : 'ltr'} maxWidthClass="max-w-2xl"
        closeLabel={he ? 'סגור' : 'Close'} onClose={() => { if (!saving) onClose(); }}>
        <div className="space-y-4 text-sm" aria-busy={saving}>
            <p className={light ? 'text-slate-600' : 'text-gray-300'}>{he ? 'הבדיקה מתחילה מהפרופיל השמור ומשתמשת בהגדרות הפנסיה המשותפות.' : 'Based on the saved plan and shared pension settings.'}</p>
            {dirty && <p className={`rounded-lg p-2 ${light ? 'bg-amber-50 text-amber-900' : 'bg-amber-500/15 text-amber-200'}`}>{he
                ? 'שינויים שלא נשמרו אינם חלק מהבדיקה. החלה או שמירה תחליף רק את השדה שנבחר. שאר העריכות יישארו ללא שמירה.'
                : 'Unsaved edits are excluded. Applying or saving replaces only this field. Other edits stay unsaved.'}</p>}
            <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2">
                <label>{he ? 'נתון לבדיקה' : 'Field'}
                    <select className={inputStyle} value={key} onChange={e => { setKey(e.target.value); setRaw(''); setRun(false); setFailed(false); }}>
                        {fields.map(field => <option key={field} className={light ? 'bg-white' : 'bg-slate-900'} value={field}>{label(field)}</option>)}
                    </select>
                </label>
                <label>{he ? 'ערך חדש' : 'New value'} · {he ? 'שמור' : 'Saved'} {from[key]}
                    <input dir="ltr" className={inputStyle} type="number" step="any" value={raw}
                        onChange={e => { setRaw(e.target.value); setRun(false); setFailed(false); }} />
                </label>
            </fieldset>
            {stale && !saving ? <p role="alert">{he ? 'הפרופיל השתנה. יש לפתוח את הבדיקה מחדש.' : 'Saved plan changed. Reopen the preview.'}</p>
                : raw && error && <p role="alert">{error}</p>}
            {key === 'monthlyNetIncomeDesired' && parseFloat(from.targetEndBalance) >= 0 && <p>{he
                ? 'מוגדר יעד יתרה. המנוע עשוי לחשב את המשיכה מחדש לפי היעד.' : 'An end balance target may override this withdrawal.'}</p>}
            {valid && run && !job.result && !job.error && <progress className="w-full" value={job.progress ?? 0} max="100" />}
            {job.error && <p role="alert">{he ? 'חישוב הרקע נכשל. אפשר לנסות שוב.' : 'Background calculation failed. Try again.'}</p>}
            {failed && <p role="alert">{he ? 'לא ניתן לשמור. בדוק את החיבור ונסה שוב.' : 'Save failed. Check your connection and retry.'}</p>}
            {job.result && <Outcome result={job.result} he={he} light={light} />}
            <div className="flex flex-wrap gap-2">
                {!job.result ? <button className="rounded-lg bg-blue-600 text-white px-3 py-2 disabled:opacity-40"
                    disabled={!valid || (run && !job.error)} onClick={() => setRun(!run)}>
                    {job.error ? (he ? 'איפוס' : 'Reset') : (he ? 'חשב השפעה' : 'Calculate impact')}</button> : <>
                    <button disabled={saving} className="rounded-lg bg-blue-600 text-white px-3 py-2" onClick={() => finish(false)}>
                        {he ? 'החל ללא שמירה' : 'Apply without saving'}</button>
                    <button disabled={saving} className="rounded-lg bg-emerald-700 text-white px-3 py-2" onClick={() => finish(true)}>
                        {saving ? (he ? 'שומר…' : 'Saving…') : he ? 'שמור רק שינוי זה בפרופיל' : 'Save only this change to profile'}</button>
                </>}
                <button className="rounded-lg border border-slate-400/50 px-3 py-2" disabled={saving} onClick={onClose}>{he ? 'ביטול' : 'Cancel'}</button>
            </div>
        </div>
    </DraggableWindow>;
}

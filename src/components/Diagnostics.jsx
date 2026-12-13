import { useSyncExternalStore } from 'react';
import { Activity } from 'lucide-react';
import { DraggableWindow } from './common/DraggableWindow';
import { clearFailures, getFailures, subscribeFailures } from '../utils/logger';

const labels = {
    database: ['גישה לנתונים', 'Database access'],
    render: ['הצגת המסך', 'Screen rendering'],
    chunk: ['טעינת רכיב', 'Component loading'],
    worker: ['חישוב ברקע', 'Background calculation'],
    promise: ['פעולה שלא הושלמה', 'Unhandled rejection'],
    runtime: ['שגיאת ריצה', 'Runtime error'],
};

export default function Diagnostics({ language, light, onClose }) {
    const he = language === 'he';
    const rows = useSyncExternalStore(subscribeFailures, getFailures);
    const muted = light ? 'text-slate-600' : 'text-slate-300';
    const date = new Intl.DateTimeFormat(he ? 'he-IL' : 'en-GB', { dateStyle: 'short', timeStyle: 'medium' });
    return <DraggableWindow title={he ? 'אבחון תקלות' : 'Diagnostics'} icon={Activity}
        dir={he ? 'rtl' : 'ltr'} isLight={light} onClose={onClose} closeLabel={he ? 'סגור' : 'Close'}>
        <div className="p-4 space-y-4 text-sm">
            {rows.length ? <table className="w-full text-start tabular-nums">
                <thead className={muted}><tr>
                    <th className="text-start font-medium">{he ? 'סוג תקלה' : 'Category'}</th>
                    <th className="font-medium">{he ? 'מופעים' : 'Count'}</th>
                    <th className="text-end font-medium">{he ? 'מופע אחרון' : 'Last seen'}</th>
                </tr></thead>
                <tbody>{rows.map(({ key, count, last }) => <tr key={key}
                    className={light ? 'border-t border-slate-200' : 'border-t border-white/10'}>
                    <td className="py-2">{labels[key][he ? 0 : 1]}</td>
                    <td className={`text-center ${light ? 'text-amber-700' : 'text-amber-300'}`}>{count}</td>
                    <td className="text-end"><bdi dir="ltr">{date.format(last)}</bdi></td>
                </tr>)}</tbody>
            </table> : <p>{he ? 'לא נרשמו תקלות בלשונית הזו.' : 'No errors recorded in this tab.'}</p>}
            <p className={muted}>{he ? 'הסיכום נשמר בלשונית הזו בלבד, גם לאחר רענון. הוא אינו כולל נתוני פרופיל או תוכן הודעות שגיאה.'
                : 'This summary stays in this tab across reloads. It excludes profile data and error messages.'}</p>
            {!!rows.length && <button type="button" onClick={clearFailures}
                className="rounded-lg bg-blue-600 hover:bg-blue-700 px-3 py-2 text-white">
                {he ? 'ניקוי סיכום התקלות' : 'Clear diagnostics'}
            </button>}
        </div>
    </DraggableWindow>;
}

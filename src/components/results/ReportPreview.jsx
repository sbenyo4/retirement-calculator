import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileText, Printer, ZoomIn, ZoomOut } from 'lucide-react';
import { DraggableWindow } from '../common/DraggableWindow';
import { RetirementReport } from './RetirementReport';
import styles from './retirementReport.css?inline';

export default function ReportPreview({ light, onClose, ...report }) {
    const he = report.language === 'he';
    const [doc, setDoc] = useState(null);
    const [zoom, setZoom] = useState(100);
    const title = he ? 'דוח תוכנית הפרישה' : 'Retirement plan report';
    const pending = report.analytics.isLoading || !report.results?.history?.length;
    useEffect(() => {
        if (!doc) return;
        const win = doc.defaultView;
        const resize = () => {
            const root = doc.documentElement;
            const scale = (root.clientWidth - 16) / (210 * 96 / 25.4) * zoom / 100;
            root.style.setProperty('--scale', scale);
            root.scrollLeft = (root.scrollWidth - root.clientWidth) / 2;
        };
        resize();
        win.addEventListener('resize', resize);
        const esc = event => { if (event.key === 'Escape') onClose(); };
        win.addEventListener('keydown', esc);
        return () => {
            win.removeEventListener('resize', resize);
            win.removeEventListener('keydown', esc);
        };
    }, [doc, onClose, zoom]);
    useEffect(() => {
        if (doc && !pending) doc.defaultView.scrollTo(0, 0);
    }, [doc, pending]);
    const control = `rounded-md p-1.5 disabled:opacity-40 ${light ? 'hover:bg-slate-200' : 'hover:bg-white/10'}`;
    return (
        <DraggableWindow title={title} icon={FileText} isLight={light} onClose={onClose}
            closeLabel={he ? 'סגור' : 'Close'} dir={he ? 'rtl' : 'ltr'} maxWidthClass="max-w-5xl"
            height="90dvh" bodyClassName="flex flex-col flex-1 min-h-0">
            <div className="flex shrink-0 justify-between items-center gap-2 px-2 sm:px-4 py-1.5 text-xs">
                <div dir="ltr" className="flex items-center">
                    <button type="button" className={control} disabled={zoom <= 60} onClick={() => setZoom(z => z - 20)} aria-label={he ? 'הקטנה' : 'Zoom out'}><ZoomOut size={16} /></button>
                    <button type="button" className={`${control} w-12 tabular-nums`} onClick={() => setZoom(100)} title={he ? 'התאמה לרוחב' : 'Fit width'}>{zoom}%</button>
                    <button type="button" className={control} disabled={zoom >= 240} onClick={() => setZoom(z => z + 20)} aria-label={he ? 'הגדלה' : 'Zoom in'}><ZoomIn size={16} /></button>
                </div>
                <span className="hidden sm:inline">{pending ? (he ? 'מעדכן את החישוב…' : 'Updating calculations…') : he
                    ? 'ליצירת קובץ בחרו „שמירה כ-PDF” בחלון ההדפסה.'
                    : 'Choose Save as PDF in the print dialog.'}</span>
                <button type="button" disabled={!doc || pending} onClick={() => doc.defaultView.print()}
                    className="flex items-center shrink-0 gap-2 px-3 py-2 bg-blue-600 hover:bg-blue-700 rounded-lg text-white disabled:opacity-50">
                    <Printer size={15} />{he ? 'הדפסה / PDF' : 'Print / PDF'}
                </button>
            </div>
            <iframe className="w-full min-h-0 flex-1 border-0" style={{ height: '100%' }} title={title}
                srcDoc={`<!doctype html><html lang="${he ? 'he' : 'en'}"><head><title>${title}</title></head><body></body></html>`}
                onLoad={event => setDoc(event.currentTarget.contentDocument)} />
            {doc && createPortal(<><style>{styles}</style>{!pending && <RetirementReport {...report} />}</>, doc.body)}
        </DraggableWindow>
    );
}

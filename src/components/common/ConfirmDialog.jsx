import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Trash2, Info, X } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';

/**
 * Theme-aware, RTL/LTR-aware confirmation dialog replacing ugly browser window.confirm popups.
 */
export function ConfirmDialog({
    isOpen,
    title,
    message,
    confirmLabel,
    cancelLabel,
    variant = 'warning', // 'warning' | 'danger' | 'primary'
    language = 'he',
    onConfirm,
    onCancel,
}) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const isHe = language === 'he';

    useEffect(() => {
        if (!isOpen) return;
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onCancel?.();
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [isOpen, onCancel]);

    if (!isOpen) return null;

    const Icon = variant === 'danger' ? Trash2 : variant === 'primary' ? Info : AlertTriangle;
    const iconBoxCls = variant === 'danger'
        ? (isLight ? 'bg-rose-100 text-rose-600' : 'bg-rose-500/20 text-rose-400')
        : variant === 'primary'
            ? (isLight ? 'bg-blue-100 text-blue-600' : 'bg-blue-500/20 text-blue-400')
            : (isLight ? 'bg-amber-100 text-amber-600' : 'bg-amber-500/20 text-amber-400');

    const confirmBtnCls = variant === 'danger'
        ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-sm shadow-rose-500/20'
        : variant === 'primary'
            ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-sm shadow-blue-500/20'
            : 'bg-amber-600 hover:bg-amber-500 text-white shadow-sm shadow-amber-500/20';

    return createPortal(
        <div
            className="fixed inset-0 z-[150000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150"
            onClick={onCancel}
        >
            <div
                role="dialog"
                aria-modal="true"
                dir={isHe ? 'rtl' : 'ltr'}
                onClick={(e) => e.stopPropagation()}
                className={`relative w-full max-w-sm rounded-2xl border shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150 ${
                    isLight
                        ? 'bg-white border-slate-200 text-slate-900'
                        : 'bg-gradient-to-br from-slate-900 to-slate-950 border-white/15 text-white'
                }`}
            >
                <div className="p-5 space-y-4">
                    <div className="flex items-start gap-3">
                        <div className={`p-2 rounded-xl shrink-0 ${iconBoxCls}`}>
                            <Icon size={18} />
                        </div>
                        <div className="flex-1 min-w-0">
                            {title && (
                                <h3 className={`text-sm font-bold leading-snug ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                    {title}
                                </h3>
                            )}
                            <p className={`text-xs leading-relaxed mt-1 ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                                {message}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={onCancel}
                            aria-label={isHe ? 'סגור' : 'Close'}
                            className={`p-1 rounded-lg transition-colors shrink-0 ${
                                isLight ? 'text-slate-400 hover:bg-slate-100 hover:text-slate-600' : 'text-gray-500 hover:bg-white/10 hover:text-gray-200'
                            }`}
                        >
                            <X size={16} />
                        </button>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                            type="button"
                            onClick={onCancel}
                            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                                isLight
                                    ? 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                                    : 'bg-white/5 border-white/15 text-gray-300 hover:bg-white/10 hover:text-white'
                            }`}
                        >
                            {cancelLabel || (isHe ? 'ביטול' : 'Cancel')}
                        </button>
                        <button
                            type="button"
                            autoFocus
                            onClick={onConfirm}
                            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${confirmBtnCls}`}
                        >
                            {confirmLabel || (isHe ? 'אישור' : 'Confirm')}
                        </button>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
}

import React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useDraggable } from '../../hooks/useDraggable';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';

/**
 * The app's standard window frame: dimmed backdrop, centred, draggable by the header, Esc (top window only),
 * ✕ or a click outside closes it. Same look as the other modals (e.g. AgeHorizonModal).
 */
export function DraggableWindow({ title, subtitle, icon: Icon, iconClass, isLight, dir = 'rtl', maxWidthClass = 'max-w-lg', height, bodyClassName, onClose, closeLabel = 'סגור', testId, children }) {
    useBodyScrollLock(true);
    const { dragStyle, overlayStyle, onDragMouseDown, bringToFront } = useDraggable(true, {
        constrainToViewport: true,
        viewportMargin: 16,
        onEscape: onClose,
    });
    return createPortal(
        <div
            className="fixed inset-0 z-[100000] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150"
            style={overlayStyle}
            onMouseDown={bringToFront}
            onClick={onClose}
            data-testid={testId}
        >
            <div
                data-draggable-modal
                role="dialog"
                aria-label={typeof title === 'string' ? title : undefined}
                aria-modal="true"
                style={height ? { ...dragStyle, height } : dragStyle}
                dir={dir}
                onClick={(e) => e.stopPropagation()}
                className={`relative w-full ${maxWidthClass} max-h-[90vh] rounded-2xl shadow-2xl flex flex-col overflow-hidden ${isLight
                    ? 'bg-white ring-1 ring-slate-200 text-slate-900'
                    : 'bg-slate-900 ring-1 ring-white/15 text-white'}`}
            >
                {/* Header (drag handle) */}
                <div
                    onMouseDown={onDragMouseDown}
                    className={`flex items-center justify-between gap-2 px-5 py-3 border-b cursor-grab active:cursor-grabbing select-none ${isLight
                        ? 'bg-slate-50 border-slate-200'
                        : 'bg-white/5 border-white/10'}`}
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        {Icon && (
                            <div className={`p-2 rounded-xl ${iconClass || (isLight ? 'bg-blue-100 text-blue-700' : 'bg-blue-500/20 text-blue-300')}`}>
                                <Icon size={18} />
                            </div>
                        )}
                        <div className="min-w-0">
                            <h2 className="text-sm sm:text-base font-bold">{title}</h2>
                            {subtitle && <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{subtitle}</p>}
                        </div>
                    </div>
                    <button
                        type="button"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={onClose}
                        aria-label={closeLabel}
                        className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-200 text-slate-500' : 'hover:bg-white/10 text-gray-400'}`}
                    >
                        <X size={18} />
                    </button>
                </div>

                {/* Body */}
                <div className={bodyClassName || 'flex-1 overflow-y-auto custom-scrollbar scrollbar-right p-3 sm:p-4'}>
                    {children}
                </div>
            </div>
        </div>,
        document.body
    );
}

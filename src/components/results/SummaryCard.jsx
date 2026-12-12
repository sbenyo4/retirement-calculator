import { useTheme } from '../../contexts/ThemeContext';
import { Info } from 'lucide-react';

export function SummaryCard({ label, value, subtext, color, extraContent, onInfoClick, assumptions }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';

    return (
        <div className={`relative ${isLight ? 'bg-white border-slate-200 shadow-sm' : 'bg-white/10 border-white/40'} backdrop-blur-md border rounded-xl p-2 md:p-3`}>
            {onInfoClick && (
                <button
                    onClick={onInfoClick}
                    className={`absolute top-1.5 end-1.5 p-1 rounded-md transition-colors ${isLight ? 'text-slate-300 hover:text-purple-500 hover:bg-purple-50' : 'text-white/20 hover:text-purple-400 hover:bg-purple-500/15'}`}
                >
                    <Info size={13} />
                </button>
            )}
            {assumptions && <div className="absolute top-2 end-2">{assumptions}</div>}
            <p className={`${isLight ? 'text-slate-500' : 'text-gray-400'} ${assumptions ? 'pe-5' : ''} text-xs md:text-sm truncate`}>{label}</p>
            <p className={`text-lg md:text-2xl font-bold ${color} my-0.5 md:my-1 truncate`}>{value}</p>
            <p className={`${isLight ? 'text-slate-400' : 'text-gray-500'} text-[10px] md:text-xs truncate`}>{subtext}</p>
            {extraContent}
        </div>
    );
}

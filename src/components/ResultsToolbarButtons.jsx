import React from 'react';
import { Table, BarChart3, Flame, Rocket } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';

export function AmortizationTableButton({ onClick, t }) {
    return (
        <button
            onClick={onClick}
            className="px-3 py-1.5 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white text-xs font-medium rounded-lg transition-all flex items-center gap-1.5 shadow-lg"
            title={t('showYearlyProgress') || 'Year-by-Year Progress'}
        >
            <Table size={14} />
        </button>
    );
}

export function SensitivityRangeButton({ onClick, t }) {
    return (
        <button
            onClick={onClick}
            title={t('sensitivityRangeBtn') || 'Range'}
            className="px-2 md:px-3 py-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-medium rounded-lg transition-all flex items-center gap-1 md:gap-1.5 shadow-lg"
        >
            <BarChart3 size={14} />
            <span className="hidden md:inline">{t('sensitivityRangeBtn') || 'Range'}</span>
        </button>
    );
}

export function SensitivityHeatmapButton({ onClick, t }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';

    return (
        <button
            onClick={onClick}
            title={t('sensitivityHeatmapBtn') || 'Heatmap'}
            className={`flex items-center gap-1 md:gap-1.5 px-2 md:px-3 py-1.5 rounded-lg text-xs font-medium transition-colors border ${isLight ? 'bg-orange-100 border-orange-300 text-orange-800 hover:bg-orange-200' : 'bg-gradient-to-r from-orange-500/20 to-red-500/20 border-orange-500/30 text-orange-200 hover:from-orange-500/30 hover:to-red-500/30'}`}
        >
            <Flame size={14} className="text-orange-500" />
            <span className="hidden md:inline">{t('sensitivityHeatmapBtn') || 'Heatmap'}</span>
        </button>
    );
}

export function InflationButton({ onClick, t }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';

    return (
        <button
            onClick={onClick}
            title={t('inflationRealityCheckTitle')}
            className={`flex items-center gap-1 md:gap-1.5 px-2 md:px-3 py-1.5 rounded-lg text-xs font-medium transition-colors border ${isLight ? 'bg-rose-100 border-rose-300 text-rose-800 hover:bg-rose-200' : 'bg-gradient-to-r from-rose-500/20 to-pink-500/20 border-rose-500/30 text-rose-200 hover:from-rose-500/30 hover:to-pink-500/30'}`}
        >
            <Rocket size={14} />
            <span className="hidden md:inline">{t('inflationBtn')}</span>
        </button>
    );
}

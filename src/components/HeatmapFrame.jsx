import React from 'react';
import { ChevronLeft, ChevronRight, ChevronUp, ChevronDown, RotateCcw } from 'lucide-react';

export function HeatmapFrame({
    isLight, isRTL, xAxis, yAxis, currentXVal, currentYVal, gridData,
    onMoveX, onMoveY, isModified, onReset, resetTitle, children, status,
}) {
    const xSteps = gridData.xValues.length;
    return (
        <div className="flex flex-col items-center w-full">
            {/* 1. Top Controls for Y-Axis - Unified Bar */}
            <div className="flex items-center justify-between w-full mb-2 px-1">
                <span className={`text-xs font-medium ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                    {yAxis.label}
                </span>
                {status}
                <div className="flex items-center gap-1 bg-white/5 rounded-lg border border-white/10 p-0.5">
                    <button
                        type="button"
                        onClick={() => onMoveY(-1)}
                        disabled={yAxis.lowerDisabled} aria-label={yAxis.lowerLabel}
                        className={`flex items-center gap-1 px-1.5 py-1 rounded-md disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-white/10 text-gray-300'}`}
                        title={yAxis.lowerLabel}
                    >
                        <ChevronDown size={14} />
                        <span className="hidden md:inline text-[10px] md:text-xs font-medium">{yAxis.lowerLabel}</span>
                    </button>
                    <div className={`w-px h-3 ${isLight ? 'bg-slate-200' : 'bg-white/10'}`}></div>
                    <button
                        type="button"
                        onClick={() => onMoveY(1)}
                        disabled={yAxis.higherDisabled} aria-label={yAxis.higherLabel}
                        className={`flex items-center gap-1 px-1.5 py-1 rounded-md disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-white/10 text-gray-300'}`}
                        title={yAxis.higherLabel}
                    >
                        <span className="hidden md:inline text-[10px] md:text-xs font-medium">{yAxis.higherLabel}</span>
                        <ChevronUp size={14} />
                    </button>
                </div>
            </div>

            {/* 2. Split Layout Container (Fixed Left Col + Right Grid) */}
            <div className={`flex flex-row w-full overflow-hidden border rounded-xl ${isLight ? 'border-slate-200 bg-white' : 'border-white/10 bg-slate-900/50'}`}>

                {/* Left Column: Fixed Y-Axis Headers */}
                <div className={`flex flex-col shrink-0 z-20 border-e ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-900 border-white/10'}`}>
                    {/* Corner Spacer */}
                    <div className="h-8 flex items-center justify-center border-b border-transparent">
                        {isModified && (
                            <button
                                type="button"
                                onClick={onReset}
                                className={`p-1 rounded-full disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${isLight ? 'text-blue-500 hover:bg-blue-50' : 'text-blue-400 hover:bg-white/10'}`}
                                title={resetTitle} aria-label={resetTitle}
                            >
                                <RotateCcw size={12} />
                            </button>
                        )}
                    </div>

                    {/* Y-Axis Labels Loop */}
                    {gridData.yValues.map((yVal, i) => (
                        <div key={`y-head-${i}`} className="h-9 md:h-12 flex items-center justify-center px-1 border-b border-transparent">
                            <span
                                dir={yAxis.isLtr ? 'ltr' : undefined}
                                className={`whitespace-nowrap text-[9px] md:text-xs font-semibold px-1.5 py-0.5 rounded-md tabular-nums ${Math.abs(yVal - currentYVal) <= yAxis.tolerance ? (isLight ? 'bg-blue-100 text-blue-800' : 'bg-blue-900/50 text-blue-100') : (isLight ? 'text-slate-500' : 'text-gray-400')}`}
                            >
                                {yAxis.format(yVal)}
                            </span>
                        </div>
                    ))}
                </div>

                {/* Right Area: Grid (No Scroll - Forced Fit) */}
                <div className="flex-1 min-w-0">
                    <div className="grid w-full" style={{ gridTemplateColumns: `repeat(${xSteps}, minmax(0, 1fr))` }}>
                        {/* X-Axis Headers Row */}
                        {gridData.xValues.map((xVal, i) => {
                            const isSelected = Math.abs(xVal - currentXVal) <= xAxis.tolerance;
                            return (
                                <div key={`x-head-${i}`} className={`h-8 flex items-center justify-center border-b ${isLight ? 'border-slate-200' : 'border-white/5'}`}>
                                    <span
                                        dir={xAxis.isLtr ? 'ltr' : undefined}
                                        className={`px-1 py-0.5 rounded text-[9px] md:text-xs tabular-nums ${isSelected ? (isLight ? 'bg-blue-100 text-blue-800 font-bold' : 'bg-blue-900/50 text-blue-100 font-bold') : (isLight ? 'text-slate-600 font-medium' : 'text-gray-400 font-medium')}`}
                                    >
                                        {xAxis.format(xVal)}
                                    </span>
                                </div>
                            );
                        })}

                        {children}
                    </div>
                </div>
            </div>

            {/* 3. X-Axis Controls */}
            <div className="flex items-center justify-center gap-4 mt-2">
                <button
                    type="button"
                    onClick={() => onMoveX(-1)}
                        disabled={xAxis.lowerDisabled} aria-label={xAxis.lowerLabel}
                    className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-white/10 text-gray-300'}`}
                    title={xAxis.lowerLabel}
                >
                    {isRTL ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
                    <span className="hidden md:inline text-[10px] md:text-xs font-medium">{xAxis.lowerLabel}</span>
                </button>
                <span className={`text-[10px] md:text-xs font-medium ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                    {xAxis.label}
                </span>
                <button
                    type="button"
                    onClick={() => onMoveX(1)}
                        disabled={xAxis.higherDisabled} aria-label={xAxis.higherLabel}
                    className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-white/10 text-gray-300'}`}
                    title={xAxis.higherLabel}
                >
                    <span className="hidden md:inline text-[10px] md:text-xs font-medium">{xAxis.higherLabel}</span>
                    {isRTL ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
                </button>
            </div>
        </div>
    );
}

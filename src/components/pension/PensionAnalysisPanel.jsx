import { X, Sparkles, Loader2, AlertCircle, WifiOff, KeyRound, CreditCard, FileX } from 'lucide-react';

export function PensionAnalysisPanel({
    isLight, language, setAiPanelVisible, setActiveTab, isLoadingAI, aiError, setAiError, aiInsight,
}) {
    const pensionAICardClass = isLight
        ? 'bg-white border-slate-300 shadow-md'
        : 'bg-white/5 border-white/10';
    const pensionAISectionClass = isLight
        ? 'bg-white border-slate-200'
        : 'bg-white/5 border-white/10';

    return (
        <div className={`rounded-xl border transition-all duration-300 ${pensionAICardClass}`}>
            <div
                className={`flex items-center justify-between gap-3 p-3 ${isLight ? 'border-b border-slate-200' : 'border-b border-white/10'}`}
            >
                <div className="flex min-w-0 items-center gap-2">
                    <div className={`p-1 rounded ${isLight ? 'bg-purple-100 text-purple-600' : 'bg-purple-500/20 text-purple-400'}`}>
                        <Sparkles size={14} />
                    </div>
                    <h3 className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        {language === 'he' ? 'ניתוח AI' : 'AI Analysis'}
                    </h3>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    <button onClick={() => { setAiPanelVisible(false); setActiveTab('milestones'); }} className={`p-1 rounded-full transition-colors ${isLight ? 'hover:bg-slate-200 text-slate-400 hover:text-slate-600' : 'hover:bg-white/10 text-gray-500 hover:text-gray-300'}`} title={language === 'he' ? 'סגור ניתוח' : 'Close analysis'}>
                        <X size={14} />
                    </button>
                </div>
            </div>
            <div className="p-4 space-y-3">
                    {isLoadingAI && (
                        <div className="flex items-center gap-2 py-1">
                            <Loader2 size={16} className="animate-spin text-purple-400" />
                            <span className={`text-sm ${isLight ? 'text-purple-600' : 'text-purple-300'}`}>{language === 'he' ? 'מנתח נתוני פנסיה...' : 'Analyzing pension data...'}</span>
                        </div>
                    )}
                    {aiError && (() => {
                        const isHe = language === 'he';
                        const cfg = {
                            balance: { Icon: CreditCard,  color: 'amber',  title: isHe ? 'אין קרדיט API'     : 'Insufficient API Credits', body: isHe ? 'יש להוסיף קרדיט לחשבון ספק ה-AI'            : 'Add credits to your AI provider account' },
                            quota:   { Icon: WifiOff,     color: 'orange', title: isHe ? 'חריגה ממכסת API'   : 'API Quota Exceeded',       body: isHe ? 'הגעת למגבלת הבקשות — נסה שוב בעוד כמה דקות' : 'Rate limit reached — try again in a few minutes' },
                            auth:    { Icon: KeyRound,    color: 'red',    title: isHe ? 'מפתח API שגוי'     : 'Invalid API Key',          body: isHe ? 'בדוק את מפתח ה-API בהגדרות'                  : 'Check your API key in Settings' },
                            context: { Icon: FileX,       color: 'purple', title: isHe ? 'הבקשה ארוכה מדי'   : 'Request Too Long',         body: isHe ? 'נסה להסיר מקורות הכנסה'                      : 'Try removing some income sources' },
                            network: { Icon: WifiOff,     color: 'red',    title: isHe ? 'שגיאת תקשורת'      : 'Network Error',            body: isHe ? 'בדוק את החיבור לאינטרנט'                     : 'Check your internet connection' },
                            unknown: { Icon: AlertCircle, color: 'red',    title: isHe ? 'שגיאה'             : 'Error',                    body: aiError.raw },
                        }[aiError.type] || { Icon: AlertCircle, color: 'red', title: 'Error', body: aiError.raw };
                        return (
                            <div className={`rounded-lg border px-3 py-2 flex items-start gap-2 bg-${cfg.color}-500/10 border-${cfg.color}-500/30`}>
                                <cfg.Icon size={14} className={`mt-0.5 shrink-0 text-${cfg.color}-400`} />
                                <div className="min-w-0 flex-1">
                                    <p className={`text-xs font-semibold text-${cfg.color}-300`}>{cfg.title}</p>
                                    <p className={`text-[11px] text-${cfg.color}-400 mt-0.5 break-words`}>{cfg.body}</p>
                                </div>
                                <button onClick={() => setAiError(null)} className={`shrink-0 text-${cfg.color}-500 hover:text-${cfg.color}-300`}><X size={12} /></button>
                            </div>
                        );
                    })()}
                    {aiInsight && (
                        <div className="space-y-3 text-sm leading-relaxed" dir={language === 'he' ? 'rtl' : 'ltr'}>
                    {/* Period Scores */}
                    {aiInsight.periodScores?.length > 0 && (
                        <div className={`rounded-xl border-l-4 border-l-purple-500 border p-4 space-y-3 ${pensionAISectionClass}`}>
                            <p className={`text-base font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>{language === 'he' ? 'ציון לפי תקופה:' : 'Score by Period:'}</p>
                            <div className="flex flex-col gap-3">
                                {aiInsight.periodScores.map((p, i) => {
                                    const score = Math.min(100, Math.max(0, Math.round(p.score)));
                                    const circumference = 2 * Math.PI * 40;
                                    const offset = circumference - (score / 100) * circumference;
                                    const ringColor = score >= 80 ? 'text-emerald-500' : score >= 60 ? 'text-amber-500' : 'text-red-500';
                                    const labelColor = score >= 80 ? (isLight ? 'text-emerald-600' : 'text-emerald-400') : score >= 60 ? (isLight ? 'text-amber-600' : 'text-amber-400') : (isLight ? 'text-red-600' : 'text-red-400');
                                    return (
                                        <div key={i} className="flex items-center gap-3" title={p.note}>
                                            <div className="relative flex-shrink-0">
                                                <svg className="w-14 h-14 transform -rotate-90" viewBox="0 0 96 96">
                                                    <circle cx="48" cy="48" r="40" stroke="currentColor" strokeWidth="8" fill="transparent" className={isLight ? 'text-gray-200' : 'text-white/10'} />
                                                    <circle cx="48" cy="48" r="40" stroke="currentColor" strokeWidth="8" fill="transparent"
                                                        strokeDasharray={circumference}
                                                        strokeDashoffset={offset}
                                                        strokeLinecap="round"
                                                        className={`${ringColor} transition-all duration-700 ease-out`}
                                                    />
                                                </svg>
                                                <div className="absolute inset-0 flex items-center justify-center">
                                                    <span className={`text-sm font-bold ${isLight ? 'text-slate-700' : 'text-white'}`}>{score}</span>
                                                </div>
                                            </div>
                                            <div className="min-w-0">
                                                <div className={`text-xs font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                                                    {language === 'he' ? `גיל ${p.fromAge}–${p.toAge ?? '∞'}` : `Age ${p.fromAge}–${p.toAge ?? '∞'}`}
                                                </div>
                                                {p.label && <div className={`text-xs ${labelColor}`}>{p.label}</div>}
                                                {p.note && <div className={`text-xs mt-0.5 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{p.note}</div>}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                    {aiInsight.summary && <p className={`rounded-xl border-l-4 border-l-purple-500 border p-4 ${pensionAISectionClass} ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>{aiInsight.summary}</p>}
                    {aiInsight.incomeAnalysis && (
                        <div className={`rounded-xl border-l-4 border-l-blue-500 border p-4 ${pensionAISectionClass}`}>
                            <p className={`text-base font-semibold mb-1 ${isLight ? 'text-slate-900' : 'text-white'}`}>{language === 'he' ? 'ניתוח הכנסות:' : 'Income Analysis:'}</p>
                            <p className={isLight ? 'text-slate-600' : 'text-gray-300'}>{aiInsight.incomeAnalysis}</p>
                        </div>
                    )}
                    {aiInsight.taxOptimization && (
                        <div className={`rounded-xl border-l-4 border-l-emerald-500 border p-4 ${pensionAISectionClass}`}>
                            <p className={`text-base font-semibold mb-1 ${isLight ? 'text-slate-900' : 'text-white'}`}>{language === 'he' ? 'אופטימיזציית מס:' : 'Tax Optimization:'}</p>
                            <p className={isLight ? 'text-slate-600' : 'text-gray-300'}>{aiInsight.taxOptimization}</p>
                        </div>
                    )}
                    {aiInsight.gaps && (
                        <div className={`rounded-xl border-l-4 border-l-red-500 border p-4 ${pensionAISectionClass}`}>
                            <p className={`text-base font-semibold mb-1 ${isLight ? 'text-slate-900' : 'text-white'}`}>{language === 'he' ? 'פערים:' : 'Gaps:'}</p>
                            <p className={isLight ? 'text-slate-600' : 'text-gray-300'}>{aiInsight.gaps}</p>
                        </div>
                    )}
                    {aiInsight.recommendations?.length > 0 && (
                        <div>
                            <p className={`text-base font-semibold mb-2 ${isLight ? 'text-slate-900' : 'text-white'}`}>{language === 'he' ? 'המלצות:' : 'Recommendations:'}</p>
                            <ul className="space-y-2">
                                {aiInsight.recommendations.map((r, i) => (
                                    <li key={i} className={`p-4 rounded-xl border ${pensionAISectionClass}`}>
                                        <span className={`text-base font-semibold ${isLight ? 'text-purple-700' : 'text-purple-300'}`}>{r.title}</span>
                                        {r.description && <p className={`mt-0.5 ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>{r.description}</p>}
                                        {r.impact && <p className={`mt-0.5 font-medium ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`}>{r.impact}</p>}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {aiInsight.conclusion && <p className={`italic ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{aiInsight.conclusion}</p>}
                        </div>
                    )}
                </div>
        </div>
    );
}

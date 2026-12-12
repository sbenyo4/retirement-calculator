export const getNowYM = () => { const d = new Date(); return d.getFullYear() * 12 + d.getMonth(); };

export const trackActive = (track) => {
    if (!track.endDate) return true;
    const [y, m] = track.endDate.split('-').map(Number);
    return y * 12 + (m - 1) >= getNowYM();
};

export const toMonthly = (item) => {
    if (item.type === 'loan') {
        return (item.tracks || []).filter(trackActive).reduce((s, tr) => s + (Number(tr.amount) || 0), 0);
    }
    return (Number(item.amount) || 0) / (item.frequency === 'annual' ? 12 : 1);
};

export const isBudgetItemPaused = (item) => item?.status === 'paused' || item?.enabled === false;

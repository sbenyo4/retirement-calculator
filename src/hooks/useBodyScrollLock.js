import { useEffect } from 'react';

let lockCount = 0;
let prevOverflow = '';

export function useBodyScrollLock(isLocked) {
    useEffect(() => {
        if (!isLocked) return;
        const scrollEl = document.querySelector('.app-scroll') || document.body;
        if (lockCount === 0) {
            prevOverflow = scrollEl.style.overflowY;
            scrollEl.style.overflowY = 'hidden';
        }
        lockCount += 1;
        return () => {
            lockCount = Math.max(0, lockCount - 1);
            if (lockCount === 0) {
                const el = document.querySelector('.app-scroll') || document.body;
                el.style.overflowY = prevOverflow;
            }
        };
    }, [isLocked]);
}

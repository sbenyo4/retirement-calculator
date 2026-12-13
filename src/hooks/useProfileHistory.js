import { useEffect, useState } from 'react';
import { getProfileHistory } from '../utils/db';

const empty = { entries: [], fetchedAt: 0 };
const pending = { ...empty, loading: true };

// The chart and the summary must use the same timeline, even during a switch.
export function useProfileHistory(uid, profileId) {
    const [loaded, setLoaded] = useState(null);
    useEffect(() => {
        if (!uid || !profileId) {
            setLoaded(null);
            return;
        }
        let request = 0;
        const load = async event => {
            if (event?.detail && event.detail !== profileId) return;
            const token = ++request;
            setLoaded(null);
            try {
                const entries = await getProfileHistory(uid, profileId);
                if (request === token) setLoaded({ uid, profileId, entries, fetchedAt: Date.now() });
            } catch {
                if (request === token) setLoaded({ ...empty, uid, profileId, failed: true });
            }
        };
        window.addEventListener('rc-profile-history-updated', load);
        load();
        return () => {
            request++;
            window.removeEventListener('rc-profile-history-updated', load);
        };
    }, [uid, profileId]);
    if (!uid || !profileId) return empty;
    return loaded?.uid === uid && loaded.profileId === profileId ? loaded : pending;
}

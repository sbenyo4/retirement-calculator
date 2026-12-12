import { useState, useEffect } from 'react';
import { getCompanyLogoUrl } from '../../utils/maslekaParser';

const AVATAR_COLORS = ['#1D4ED8','#0891B2','#059669','#B91C1C','#D97706','#7C3AED','#BE185D','#0369A1','#047857','#92400E'];
function companyAvatarColor(name) {
    if (!name) return AVATAR_COLORS[0];
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) & 0xFFFF;
    return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export function CompanyLogo({ company, className = 'w-6 h-6' }) {
    const logoUrl = getCompanyLogoUrl(company);
    const initial = company ? company.trim().charAt(0) : '?';
    const color = companyAvatarColor(company);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        setFailed(false);
    }, [logoUrl]);

    if (logoUrl && !failed) {
        return (
            <span
                className={`${className} inline-flex shrink-0 items-center justify-center overflow-hidden rounded bg-white p-[2px] ring-1 ring-black/5`}
                title={company}
            >
                <img
                    src={logoUrl}
                    alt=""
                    className="block h-full w-full object-contain"
                    onError={() => setFailed(true)}
                />
            </span>
        );
    }
    return (
        <span
            className={`${className} inline-flex items-center justify-center rounded font-bold text-white text-[10px] shrink-0`}
            style={{ backgroundColor: color }}
            title={company}
        >
            {initial}
        </span>
    );
}

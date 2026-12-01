/** @type {import('tailwindcss').Config} */
export default {
    darkMode: 'class',
    content: [
        "./index.html",
        "./src/**/*.{js,ts,jsx,tsx}",
    ],
    theme: {
        extend: {
            keyframes: {
                wiggle: {
                    '0%, 100%': { transform: 'rotate(-8deg)' },
                    '50%': { transform: 'rotate(8deg)' },
                },
                fadeIn: {
                    '0%': { opacity: '0', transform: 'translateY(-4px)' },
                    '100%': { opacity: '1', transform: 'translateY(0)' },
                },
            },
            animation: {
                wiggle: 'wiggle 1s ease-in-out infinite',
                'fade-in': 'fadeIn 0.2s ease-out',
            },
        },
    },
    plugins: [],
}

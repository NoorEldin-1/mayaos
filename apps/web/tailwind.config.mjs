/** @type {import('tailwindcss').Config} */
// The colours of the MayaOS identity: ink, plum, pink, orange, amber and cream, and mixes of them.
// The neutral `carbon-*` scale, the states and the semantic tokens read CSS variables
// (src/styles/app.scss). Their values change under `html.dark`, so the same classes work
// in light and dark mode.
//
// The older tokens (newBgColor, btnPrimary, customColorN, ...) are kept so nothing breaks.
// Their variables now point at the new palette.
import rtl from 'tailwindcss-rtl';
import scrollbar from 'tailwind-scrollbar';
import animate from 'tailwindcss-animate';

const carbon = (n) => `rgb(var(--carbon-${n}) / <alpha-value>)`;
const hsl = (name) => `hsl(var(--${name}) / <alpha-value>)`;

export default {
    content: [
        
        './src/**/*.{js,ts,jsx,tsx}',
    ],
    darkMode: 'class',
    theme: {
        extend: {
            // The public pages: a laptop sees them as they were, a wider window or a zoomed-out one is still filled.
            maxWidth: { site: 'max(80rem, 82vw)' },
            fontFamily: {
                // Every stack lists IBM Plex Sans Arabic right after the Latin face, so
                // Arabic glyphs use the design system's Arabic font in any class.
                sans:    ['Inter', '"IBM Plex Sans Arabic"', 'system-ui', 'sans-serif'],
                display: ['"Inter Tight"', 'Inter', '"IBM Plex Sans Arabic"', 'system-ui', 'sans-serif'],
                mono:    ['"JetBrains Mono"', '"IBM Plex Sans Arabic"', 'ui-monospace', 'monospace'],
                // Legacy alias: `font-inter` was Manrope. It now means the design-system body face.
                inter:   ['Inter', '"IBM Plex Sans Arabic"', 'system-ui', 'sans-serif'],
            },
            colors: {
                /* ── Design system ─────────────────────────────────────────── */
                blaze: {
                    50: '#FFF4DE', 100: '#FFEAC2', 200: '#FFDA96', 300: '#FFCB6B', 400: '#FFB42D',
                    500: '#FF6424', 600: '#D94A10', 700: '#B03A0C', 800: '#8A4712', 900: '#5E3014', 950: '#37201A',
                },
                pulse: {
                    50: '#F9EAF1', 100: '#F3D3E1', 200: '#E5B4CD', 300: '#FA9CC1', 400: '#F7649F',
                    500: '#F72278', 600: '#B51C68', 700: '#8F1552', 800: '#6D1841', 900: '#4B1733', 950: '#311526',
                },
                // The same in both themes: for words on a light accent, and for words on the ink.
                ink: '#141318',
                cream: '#FFFAF5',
                glass: 'var(--glass)',
                brand: 'rgb(var(--state-info) / <alpha-value>)',
                carbon: {
                    0: carbon(0), 50: carbon(50), 100: carbon(100), 200: carbon(200), 300: carbon(300),
                    400: carbon(400), 500: carbon(500), 600: carbon(600), 700: carbon(700), 800: carbon(800),
                    900: carbon(900), 950: carbon(950),
                },
                success: { DEFAULT: 'rgb(var(--state-success) / <alpha-value>)', bg: 'rgb(var(--success-bg) / <alpha-value>)', border: 'rgb(var(--success-border) / <alpha-value>)' },
                warning: { DEFAULT: 'rgb(var(--state-warning) / <alpha-value>)', bg: 'rgb(var(--warning-bg) / <alpha-value>)', border: 'rgb(var(--warning-border) / <alpha-value>)' },
                error: { DEFAULT: 'rgb(var(--state-error) / <alpha-value>)', bg: 'rgb(var(--error-bg) / <alpha-value>)',   border: 'rgb(var(--error-border) / <alpha-value>)' },
                info: { DEFAULT: 'rgb(var(--state-info) / <alpha-value>)', bg: 'rgb(var(--info-bg) / <alpha-value>)',    border: 'rgb(var(--info-border) / <alpha-value>)' },

                // shadcn-style semantic tokens (HSL triples in app.scss) — support /NN opacity.
                background: hsl('background'),
                foreground: hsl('foreground'),
                card:      { DEFAULT: hsl('card'), foreground: hsl('card-foreground') },
                popover:   { DEFAULT: hsl('popover'), foreground: hsl('popover-foreground') },
                primary:   { DEFAULT: hsl('primary'), foreground: hsl('primary-foreground') },
                secondary: { DEFAULT: hsl('secondary'), foreground: hsl('secondary-foreground') },
                muted:     { DEFAULT: hsl('muted'), foreground: hsl('muted-foreground') },
                accent:    { DEFAULT: hsl('accent'), foreground: hsl('accent-foreground') },
                destructive: { DEFAULT: hsl('destructive'), foreground: hsl('destructive-foreground') },
                border: hsl('border'),
                input:  hsl('input'),
                'input-background': hsl('input-background'),
                ring:   hsl('ring'),

                /* ── Legacy tokens (variables remapped to the new palette) ─── */
                customColor1:  'var(--color-1)',
                customColor2:  'var(--color-2)',
                customColor3:  'var(--color-3)',
                customColor4:  'var(--color-4)',
                customColor5:  'var(--color-5)',
                customColor6:  'var(--color-6)',
                customColor7:  'var(--color-7)',
                customColor8:  'var(--color-8)',
                customColor9:  'var(--color-9)',
                customColor10: 'var(--color-10)',
                customColor11: 'var(--color-11)',
                customColor12: 'var(--color-12)',
                customColor13: 'var(--color-13)',
                customColor14: 'var(--color-14)',
                customColor15: 'var(--color-15)',
                newBgColor:          'var(--new-bgColor)',
                newBgColorInner:     'var(--new-bgColorInner)',
                newBorder:           'var(--new-border)',
                newSep:              'var(--new-sep)',
                newBgLineColor:      'var(--new-bgLineColor)',
                textItemBlur:        'var(--new-textItemBlur)',
                btnPrimary:          '#B51C68',
                btnText:             'var(--new-btn-text)',
                btnSimple:           'var(--new-btn-simple)',
                ai:                  '#B51C68',
                boxHover:            'var(--new-box-hover)',
                newTableBorder:      'var(--new-table-border)',
                newTableHeader:      'var(--new-table-header)',
                newTableTextFocused: 'var(--new-table-text-focused)',
                newTextColor:        'rgb(var(--new-textColor) / <alpha-value>)',
                newTextItemBlur:     'var(--new-textItemBlur)',
                textItemFocused:     'var(--new-textItemFocused)',
                boxFocused:          'var(--new-boxFocused)',
                blockSeparator:      'var(--new-blockSeparator)',
                third:               'var(--color-5)',
                forth:               'var(--color-9)',
            },
            fontSize: {
                display:   ['6rem', { lineHeight: '1.05', letterSpacing: '-4px', fontWeight: '700' }],
                h1:        ['3rem', { lineHeight: '1.1', letterSpacing: '-1.5px', fontWeight: '700' }],
                h2:        ['2.25rem', { lineHeight: '1.15', letterSpacing: '-1px', fontWeight: '700' }],
                h3:        ['1.5rem', { lineHeight: '1.3', fontWeight: '700' }],
                h4:        ['1.25rem', { lineHeight: '1.3', fontWeight: '700' }],
                'body-lg': ['1.125rem', { lineHeight: '1.6' }],
                body:      ['0.9375rem', { lineHeight: '1.6' }],
                'body-sm': ['0.875rem', { lineHeight: '1.5' }],
                caption:   ['0.75rem', { lineHeight: '1.4', letterSpacing: '0.2px' }],
            },
            borderRadius: {
                DEFAULT: '8px',
                sm:  'calc(var(--radius) - 4px)',
                md:  'calc(var(--radius) - 2px)',
                lg:  'var(--radius)',
                xl:  'calc(var(--radius) + 4px)',
                '2xl': '20px',
                '3xl': '24px',
            },
            boxShadow: {
                card:           '0 1px 3px rgb(20 19 24 / .06)',
                'card-hover':   '0 6px 20px rgb(20 19 24 / .12)',
                modal:          '0 24px 60px rgb(20 19 24 / .28)',
                cta:            '0 6px 18px rgb(20 19 24 / .12)',
                navbar:         '0 8px 30px rgb(20 19 24 / .12)',
                'sidebar-card': '0 2px 8px rgb(20 19 24 / .08)',
                // legacy names
                'brand-glow':   '0 6px 18px rgb(20 19 24 / .12)',
                'pink-glow':    '0 6px 18px rgb(20 19 24 / .12)',
                'btn-primary':  '0 6px 18px rgb(20 19 24 / .12)',
            },
            backgroundImage: {
                'brand-gradient':      'linear-gradient(135deg, #FF6424, #F72278)',
                'brand-gradient-tint': 'linear-gradient(135deg, rgb(255 100 36 / .14), rgb(181 28 104 / .16))',
                'brand-radial':        'radial-gradient(circle at top, rgb(181 28 104 / .12), transparent 60%)',
            },
            keyframes: {
                // Seamless marquee: the track holds two identical groups, so moving it by half
                // its width loops invisibly. RTL tracks overflow the other way, hence two keyframes.
                marquee:       { from: { transform: 'translateX(0)' }, to: { transform: 'translateX(-50%)' } },
                'marquee-rtl': { from: { transform: 'translateX(0)' }, to: { transform: 'translateX(50%)' } },
                float: {
                    '0%, 100%': { transform: 'translateY(0)' },
                    '50%':      { transform: 'translateY(-7px)' },
                },
            },
            animation: {
                marquee:       'marquee 28s linear infinite',
                'marquee-rtl': 'marquee-rtl 28s linear infinite',
                float:         'float 6s ease-in-out infinite',
                // legacy
                'marquee-up':   'marquee-up 100s linear infinite',
                'marquee-down': 'marquee-down 100s linear infinite',
                'fade-bloom':   'fade-bloom 6s ease-in-out infinite',
            },
            screens: {
                xs: '480px',
            },
        },
    },
    plugins: [rtl, scrollbar({ nocompatible: true }), animate],
};

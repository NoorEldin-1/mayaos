/** @type {import('tailwindcss').Config} */
// Design tokens follow "MayaOS Design System" v1.0 (Blaze / Pulse / Carbon, Inter Tight + Inter).
// The neutral `carbon-*` scale and the semantic tokens (background, card, primary, ...)
// read CSS variables (resources/scss/app.scss). Their values change under `html.dark`,
// so the same classes work in light and dark mode. Brand accents (blaze/pulse) and
// semantic hues are the same in both themes.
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
        './resources/views/**/*.blade.php',
        './resources/js/**/*.{js,ts,jsx,tsx}',
    ],
    darkMode: 'class',
    theme: {
        extend: {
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
                    50: '#FEF7EC', 100: '#FDEBD0', 200: '#FBD79E', 300: '#F9BE66', 400: '#F7A63C',
                    500: '#F5921E', 600: '#D67510', 700: '#AC5A0E', 800: '#8A4712', 900: '#713B14', 950: '#3E1F08',
                },
                pulse: {
                    50: '#FDF0F7', 100: '#FBDCEE', 200: '#F8B7DC', 300: '#F383C2', 400: '#EE4BA6',
                    500: '#E81C8C', 600: '#C90E75', 700: '#A30D5F', 800: '#86114F', 900: '#701244', 950: '#430522',
                },
                carbon: {
                    0: carbon(0), 50: carbon(50), 100: carbon(100), 200: carbon(200), 300: carbon(300),
                    400: carbon(400), 500: carbon(500), 600: carbon(600), 700: carbon(700), 800: carbon(800),
                    900: carbon(900), 950: carbon(950),
                },
                success: { DEFAULT: '#16A34A', bg: 'rgb(var(--success-bg) / <alpha-value>)', border: 'rgb(var(--success-border) / <alpha-value>)' },
                warning: { DEFAULT: '#EA6E0A', bg: 'rgb(var(--warning-bg) / <alpha-value>)', border: 'rgb(var(--warning-border) / <alpha-value>)' },
                error:   { DEFAULT: '#E5484D', bg: 'rgb(var(--error-bg) / <alpha-value>)',   border: 'rgb(var(--error-border) / <alpha-value>)' },
                info:    { DEFAULT: '#0C8CE9', bg: 'rgb(var(--info-bg) / <alpha-value>)',    border: 'rgb(var(--info-border) / <alpha-value>)' },
                aqua: '#0EA5A5',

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
                btnPrimary:          '#E81C8C',   // pulse-500 (was violet #5939ee)
                btnText:             'var(--new-btn-text)',
                btnSimple:           'var(--new-btn-simple)',
                ai:                  '#C90E75',   // pulse-600 (was #7454ed)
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
                display:   ['96px', { lineHeight: '1.05', letterSpacing: '-4px', fontWeight: '700' }],
                h1:        ['48px', { lineHeight: '1.1', letterSpacing: '-1.5px', fontWeight: '700' }],
                h2:        ['36px', { lineHeight: '1.15', letterSpacing: '-1px', fontWeight: '700' }],
                h3:        ['24px', { lineHeight: '1.3', fontWeight: '700' }],
                h4:        ['20px', { lineHeight: '1.3', fontWeight: '700' }],
                'body-lg': ['18px', { lineHeight: '1.6' }],
                body:      ['15px', { lineHeight: '1.6' }],
                'body-sm': ['14px', { lineHeight: '1.5' }],
                caption:   ['12px', { lineHeight: '1.4', letterSpacing: '0.2px' }],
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
                card:           '0 1px 3px rgba(0,0,0,.06), 0 1px 2px rgba(0,0,0,.04)',
                'card-hover':   '0 4px 14px rgba(0,0,0,.08)',
                modal:          '0 20px 50px rgba(0,0,0,.12)',
                cta:            '0 10px 34px rgba(232,28,140,.40)',
                navbar:         '0 8px 30px rgba(0,0,0,.08)',
                'sidebar-card': '0 2px 8px rgba(0,0,0,.05)',
                // legacy names, re-pointed at the brand
                'brand-glow':   '0 8px 32px -8px rgba(232,28,140,.45)',
                'pink-glow':    '0 0 60px -10px rgba(232,28,140,.40)',
                'btn-primary':  '0 6px 22px -8px rgba(232,28,140,.55)',
            },
            backgroundImage: {
                'brand-gradient':      'linear-gradient(135deg, #F5921E, #E81C8C)',
                'brand-gradient-v':    'linear-gradient(180deg, #F5921E, #E81C8C)',
                'brand-gradient-tint': 'linear-gradient(135deg, rgba(245,146,30,.12), rgba(232,28,140,.12))',
                'brand-radial':        'radial-gradient(circle at top, rgba(232,28,140,0.10), transparent 60%)',
            },
            keyframes: {
                glow: {
                    '0%, 100%': { boxShadow: '0 10px 34px rgba(232,28,140,.40)' },
                    '50%':      { boxShadow: '0 14px 44px rgba(232,28,140,.60)' },
                },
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
                glow:          'glow 2s ease-in-out infinite',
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

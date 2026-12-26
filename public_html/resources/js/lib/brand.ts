/**
 * The product's display name and logo for the React layer.
 *
 * resources/views/app.blade.php emits the name as <meta name="brand">; this reads it
 * synchronously at import time, so module-level constants can use it too.
 */
export const BRAND: string =
    (typeof document !== 'undefined'
        ? document.querySelector('meta[name="brand"]')?.getAttribute('content')?.trim()
        : null) || 'MayaOS';

/** The MayaOS mark (served from public/images/). */
export const BRAND_LOGO_SRC = '/images/autoaimagix-mark.png';

/** Support address shown on the public site. */
export const SUPPORT_EMAIL = 'support@kha-marketing.maya-os.com';

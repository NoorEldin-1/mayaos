import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// Tell tailwind-merge about the design-system type scale (tailwind.config.js → fontSize),
// so `text-body-sm` counts as a font size and is not dropped next to a colour like `text-carbon-500`.
const twMerge = extendTailwindMerge({
    extend: {
        classGroups: {
            'font-size': [{ text: ['display', 'h1', 'h2', 'h3', 'h4', 'body-lg', 'body', 'body-sm', 'caption'] }],
        },
    },
});

/** Join class names and let later Tailwind classes override earlier ones. */
export function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}

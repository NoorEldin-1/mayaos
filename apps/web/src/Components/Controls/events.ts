/** What our controls hand to `onChange`: as much of a browser event as the pages read. */
export interface Changed<T = HTMLInputElement> {
    target: { value: string; checked: boolean; name: string; type: string };
    currentTarget: T | null;
    preventDefault: () => void;
    stopPropagation: () => void;
}
export const changed = <T = HTMLInputElement>(value: string, { checked = false, name = '', type = 'text', from = null }: { checked?: boolean; name?: string; type?: string; from?: T | null } = {}): Changed<T> =>
    ({ target: { value, checked, name, type }, currentTarget: from, preventDefault: () => undefined, stopPropagation: () => undefined });

/** Numbers as they are typed in Arabic, in the digits the API reads. */
export const latin = (text: string): string => text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0)).replace(/٫/g, '.').replace(/٬/g, '');

/** A field of several parts looks like one field: the frame takes the focus ring of what is inside. */
export const FRAME = 'inline-flex items-center text-start focus-within:border-carbon-400 focus-within:ring-2 focus-within:ring-ring/40 has-[input:disabled]:cursor-not-allowed has-[input:disabled]:opacity-60';
export const INNER = 'h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-inherit outline-none [font:inherit] [text-align:inherit] placeholder:text-carbon-400 disabled:cursor-not-allowed';

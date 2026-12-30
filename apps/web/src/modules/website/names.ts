import type { Option, Words } from '../kit';

/** The kinds of section, as people call them. */
export const SECTIONS: Record<string, Words> = {
    hero: ['Opening', 'الافتتاحية'], features: ['Services or features', 'الخدمات أو المزايا'], about: ['About', 'من نحن'], stats: ['Numbers', 'أرقام'], gallery: ['Pictures', 'معرض صور'], pricing: ['Prices', 'الأسعار'],
    testimonials: ['Customer quotes', 'آراء العملاء'], logos: ['Partners', 'الشركاء'], cta: ['Call to action', 'دعوة للتواصل'], contact: ['Contact form', 'نموذج التواصل'], products: ['Your products', 'منتجاتك'], faq: ['Questions', 'أسئلة شائعة'],
};
export const TIERS: Record<string, { name: Words; blurb: Words; cost: Words }> = {
    standard: { name: ['Standard', 'عادي'], blurb: ['Enough for most sites.', 'يكفي أغلب المواقع.'], cost: ['Uses the least', 'الأقل استهلاكًا'] },
    plus: { name: ['Better', 'أفضل'], blurb: ['Richer words and a more careful layout.', 'نصوص أغنى وترتيب أدق.'], cost: ['Uses more of your AI', 'يستهلك أكثر من رصيدك'] },
    best: { name: ['Best', 'الأقوى'], blurb: ['For a site that matters most.', 'للموقع الأهم عندك.'], cost: ['Uses the most of your AI', 'الأكثر استهلاكًا لرصيدك'] },
};

/* The wizard. The first of each pair goes to the AI, the second is what people read. */
export const INDUSTRIES: readonly Option[] = [
    ['Restaurant / Food', ['Restaurant or food', 'مطعم أو أغذية']], ['E-commerce / Retail', ['Shop', 'متجر']], ['SaaS / Software', ['Software', 'برمجيات']], ['Agency / Studio', ['Agency or studio', 'وكالة أو استوديو']],
    ['Health / Wellness', ['Health', 'صحة وعناية']], ['Real estate', ['Real estate', 'عقارات']], ['Education', ['Education', 'تعليم']], ['Professional services', ['Professional services', 'خدمات مهنية']],
    ['Portfolio / Personal', ['Personal', 'موقع شخصي']], ['Events', ['Events', 'فعاليات']], ['Nonprofit', ['Nonprofit', 'مؤسسة غير ربحية']], ['Other', ['Other', 'أخرى']],
];
export const GOALS: readonly Option[] = [
    ['Generate leads / enquiries', ['Get enquiries', 'استقبال طلبات']], ['Sell products online', ['Sell products', 'بيع منتجات']], ['Take bookings / appointments', ['Take bookings', 'استقبال حجوزات']],
    ['Showcase work / portfolio', ['Show our work', 'عرض أعمالنا']], ['Share information about the business', ['Tell people about us', 'التعريف بالنشاط']],
];
export const VIBES: readonly Option[] = [
    ['Bold & modern', ['Bold and modern', 'جريء وعصري']], ['Minimal & clean', ['Simple and clean', 'بسيط ونظيف']], ['Elegant & luxurious', ['Elegant', 'أنيق وفاخر']],
    ['Playful & vibrant', ['Playful', 'مرح وحيوي']], ['Corporate & trustworthy', ['Formal', 'رسمي وموثوق']], ['Editorial & sophisticated', ['Like a magazine', 'مثل المجلات']],
];
export const LETTERS: readonly Option[] = [
    ['Modern sans-serif', ['Modern', 'حديث']], ['Elegant serif', ['Elegant', 'أنيق']], ['Geometric & techy', ['Geometric', 'هندسي']], ['Editorial & classic', ['Classic', 'كلاسيكي']],
];
export const HOME: readonly Option[] = [
    ['Hero', SECTIONS.hero], ['About', SECTIONS.about], ['Features / Services', SECTIONS.features], ['Stats', SECTIONS.stats], ['Gallery', SECTIONS.gallery], ['Pricing', SECTIONS.pricing],
    ['Testimonials', SECTIONS.testimonials], ['Logos / Trusted by', SECTIONS.logos], ['Products', SECTIONS.products], ['FAQ', SECTIONS.faq], ['Contact', SECTIONS.contact],
];

export interface Answers { name: string; description: string; industry: string; goal: string; vibe: string; font_feel: string; color: string; sections: string[] }
export const NO_ANSWERS: Answers = { name: '', description: '', industry: '', goal: '', vibe: '', font_feel: '', color: '', sections: ['Hero', 'About', 'Features / Services', 'Contact'] };

export function composeBrief(a: Answers): string {
    return [
        `Business name: ${a.name.trim()}.`, `What they do: ${a.description.trim()}`, `Industry: ${a.industry}.`, `Primary goal of the site: ${a.goal}.`, `Visual style: ${a.vibe}.`,
        a.color && `Preferred brand color: ${a.color}. Use it as brand.primary and choose a clearly different accent that suits it.`,
        `Typography feel: ${a.font_feel}.`, a.sections.length > 0 && `Include these sections on the home page: ${a.sections.join(', ')}.`,
    ].filter(Boolean).join('\n');
}

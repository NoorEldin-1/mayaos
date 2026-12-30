import { isPillar, type Persona, rowsOf, strings, templateOf, text } from "./persona";

/** Every picture is square: one grid for all channels, and one place for the logo. */
export const ASPECT = "1:1";
/** Some models obey only the words of the request. */
export const SQUARE = "Square 1:1 aspect ratio — compose for a perfect square frame, full bleed, nothing important near the edges.";

const PHOTO = /\b(photo\w*|candid|lens|dslr|bokeh|cinematic|documentary|film\s*(?:still|photography)?|realistic|photoreal\w*|shot\s*(?:on|of)?|headshots?)\b/i;
const DRAWN = /\b(illustrat\w*|vector|hand-?drawn|drawing|sketch\w*|painterly|painted|flat\s*design|line\s*art|cartoon)\b/i;
const LIGHT = /\b(light(?:ing|s|ed)?|lit|backlit|illuminat\w*|golden\s*hour|key\s*light|rim\s*light|fill\s*light|side-?light\w*|window\s*light|studio\s*light\w*|diffus\w*|ambient|glow\w*|luminous|sunlit|overhead\s*light|dramatic\s*light)\b/i;
const COLOUR = /(#[0-9a-f]{3,8}\b|\b(amber|teal|navy|gold(?:en)?|crimson|scarlet|azure|indigo|violet|magenta|cyan|maroon|beige|cream|charcoal|sage|ochre|ocher|turquoise|lavender|coral|emerald|ruby|sapphire|mustard|burgundy|olive|taupe|mauve|electric\s*blue|off-?white)\b|\b(colou?r\s*palette|tones?|hues?|saturat\w*)\b)/i;
const SUBJECT = /\b(professionals?|students?|instructors?|graduates?|headshots?|portrait\s*of|persons?|people|figures?|man|woman|men|women|teams?|workers?|employees?|attendees?|faces?|unposed|coffee\s*shops?|streets?|offices?|desks?|co-?working|classrooms?|caf[eé]s?|environments?|flat-?lays?|certificates?|diplomas?|devices?)\b/i;
const WRITING = /\b(text|handwrit\w*|written|printed|lettering|typograph\w*|caption|words?|signage|slogan|label(?:l?ed)?)\b/i;
const SCENE = /\b(gritty|tones?|colou?r\s*temperature|top-?down|overhead|low\s*angle|high\s*angle|close-?ups?|wide[- ]angle|birds?-?eye|worms?-?eye|dutch\s*angle|backlit|side-?lit|golden\s*hour|amber|teal|navy|crimson|azure|indigo|magenta|cyan|maroon|sage|ochre|turquoise|coral|emerald|mustard|burgundy|taupe|mauve)\b/i;
const ROOM = /\b(safe\s*zone|reserved|clear\s*(?:space|area)|breathing\s*room|bottom\s*\d+%|lower)\b/i;
const BEFORE = /\b(before|uncertain|tired|anxious|struggl\w*|doubt\w*|hesitant|nervous|weary)\b/i;
const AFTER = /\b(aspiration\w*|confident|optimistic|success\w*|triumph\w*|accomplish\w*|proud|joy\w*|thriving)\b/i;
const NEVER = "logos, watermarks, embedded text";

const clauses = (s: string): string[] => s.split(/\s*[,;.]+\s*/u).map((c) => c.trim()).filter(Boolean);
const without = (s: string, ...rules: RegExp[]): string => clauses(s).filter((c) => !rules.some((r) => r.test(c))).join(", ");
const directionOf = (style: Record<string, unknown> | null): string => text(style?.photography_direction) || text(style?.description);

function medium(s: string): "photo" | "drawn" | null {
  const [photo, drawn] = [PHOTO.test(s), DRAWN.test(s)];
  return photo === drawn ? null : photo ? "photo" : "drawn";
}
const clash = (a: string, b: string): boolean => { const [x, y] = [medium(a), medium(b)]; return x !== null && y !== null && x !== y; };

/** One style: the one that was asked for, else one made for this pillar, and not a photograph for a brand that draws. */
function styleFor(persona: Persona, pillar: string | null, wanted: string | null) {
  const all = rowsOf(persona.visual_styles);
  const asked = wanted ? all.find((s) => [text(s.id), text(s.name)].some((k) => k.toLowerCase() === wanted.trim().toLowerCase())) : undefined;
  if (asked) return { style: asked, matched: true, medium_conflict: clash(text(persona.image_base_style), directionOf(asked)) };
  const made = pillar ? all.filter((s) => isPillar(persona, pillar, strings(s.best_for_pillars))) : [];
  const pool = made.length ? made : all;
  const base = text(persona.image_base_style);
  const fits = pool.find((s) => !clash(base, directionOf(s)));
  return { style: fits ?? pool[0] ?? null, matched: made.length > 0, medium_conflict: pool.length > 0 && !fits };
}

/** A subject in another alphabet spoils the picture, so the angle, which is in English, stands in for it. */
function about(topic: string, angle: string | null | undefined): string {
  const said = without(topic, WRITING);
  if (!said) return "";
  const letters = said.match(/\p{L}/gu)?.length ?? 0;
  const latin = said.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (letters > 0 && latin < letters / 2) return angle?.trim() ? `depicting ${angle.trim()}` : "";
  return `depicting ${said}`;
}

/**
 * The words for one picture: the subject first, because models hear the first words best, and what to avoid last.
 * Each property has one source. The style only says how it is made; the template of the channel owns the scene and the light, and the palette the colours.
 */
export function pictureRequest(persona: Persona, platform: string, topic: string, pillar: string | null, brandColor: string | null = null, angle: string | null = null, wanted: string | null = null) {
  const entry = templateOf(persona, "image_templates", platform);
  const field = (key: string): string => (typeof entry === "string" ? (key === "composition" ? entry : "") : text(entry?.[key]));
  const { style, matched, medium_conflict } = styleFor(persona, pillar, wanted);
  const [foreground, mood, layout] = [field("foreground"), field("mood"), field("text_overlay")];
  const palette = text(style?.color_palette) || (brandColor ? `anchored on ${brandColor}` : "");
  const room = ROOM.test(layout) ? "lower fifth of the frame kept simple and uncluttered" : "";
  const never = clauses(text(persona.image_negative_prompt) || `${NEVER}, baked-in text, low resolution`).filter((c) => !SCENE.test(c) && !/#[0-9a-f]{3,8}\b/i.test(c)).join(", ");
  const body = [
    without(foreground, WRITING), about(topic, angle), field("background"), text(persona.image_base_style), without(directionOf(style), LIGHT, COLOUR, ...(foreground ? [SUBJECT] : [])),
    field("lighting"), [field("composition"), room].filter(Boolean).join(", "), mood, palette && `Palette: ${palette}`,
  ].filter(Boolean).join(" ");
  return {
    prompt: `${body} Avoid: ${never || NEVER}`.trim(), aspect_ratio: ASPECT, visual_style: text(style?.name) || null, visual_style_id: text(style?.id) || null, style_fallback: style !== null && pillar !== null && !matched,
    medium_conflict, mood_conflict: style !== null && BEFORE.test(`${text(style.photography_direction)} ${text(style.description)}`) && AFTER.test(mood), template_matched: entry !== null,
    // What shaped it, for learning later which of these work.
    lighting: field("lighting") || null, color_palette: field("color_palette") || null, composition: field("composition") || null,
  };
}

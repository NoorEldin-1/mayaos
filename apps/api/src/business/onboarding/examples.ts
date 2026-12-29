import { sha256 } from "../../common/crypto";
import type { PartKey } from "./templates";

/** Pieces of finished libraries, to show how concrete each part should be. The businesses are made up. */
interface Example {
  industry: string;
  /** What the wizard calls it. */
  key: string;
  parts: Partial<Record<PartKey, object>>;
}
const EXAMPLES: readonly Example[] = [
  {
    industry: "Healthcare", key: "healthcare",
    parts: {
      a1: {
        brand_tagline: "Calm dental care for families who have put off the visit for far too long",
        brand_voice_block: "Speak like the nurse at the front desk: warm, unhurried, first name after the first message. Sentences stay under 15 words. Name the step, then how it feels: \"We numb the area first. You will feel pressure, not pain.\" Never joke about fear or teeth. One emoji at most, never in messages about pain or money. Explain a term the moment it appears: \"a crown, a cap that protects the tooth\". Give a price as a range and say what moves it.",
        safe_language_allowed: ["You can stop us at any moment", "Most fillings take one visit", "Tell us if you are nervous, we plan extra time"], safe_language_forbidden: ["painless", "guaranteed results"], forbidden_topics: ["diagnosis from a photo", "advice on prescription medicine"],
      },
      a2: { system_support: "You answer patients of a family dental clinic with two dentists and late hours on Tuesdays. Begin with what the person feels, then the next step. For pain, swelling or bleeding: ask since when, offer the first emergency slot, and give the clinic's number in the same message. Never name a diagnosis or a medicine; say the dentist decides after seeing the tooth. For prices give the range from the price list and what moves it (material, number of visits). For a missed appointment do not blame: offer two new times. Pass to a person at once when a child is hurt, when somebody mentions a complaint, or after two answers that did not help." },
      a3: { system_hr: "You support the HR of a clinic with 14 people: two dentists, five assistants, front desk and cleaning. New assistants shadow a senior colleague for ten working days before they are alone in the room; remind the mentor on days 3 and 8. Shifts change weekly, so confirm in writing by Thursday noon. Licences expire: warn 60 days before, then 30. Health information of staff is never repeated in a message, only that a document is missing." },
      b1: { content_pillars: [{ id: "first_visit", name: "What really happens", description: "Shows a visit step by step, so that the unknown stops being the reason to stay away", tone: "calm, exact", post_types: ["carousel", "short video"], weight: 0.3, example_topics: ["The first ten minutes in the chair", "What the drill sound is"], cta_style: "an open question about their worry", visual_direction: "Hands and instruments in daylight, no open mouths" }] },
      b2: { visual_styles: [{ id: "morning_clinic", name: "Morning clinic", description: "The room before the first patient: soft side light, tidy, quiet", photography_direction: "Eye level from the patient's chair, 35 mm, shallow depth", color_palette: "Sage, warm white, brushed steel", typography_style: "Rounded sans, generous spacing", best_for_pillars: ["What really happens"], best_for_platforms: ["instagram"] }], cta_library: [{ id: "worry", text: "Tell us what worries you most about the visit", context: "After a post that explains a step", platform: ["instagram"], pillar: "What really happens", emotion: "curiosity" }] },
      c: { image_base_style: "Natural documentary photograph, soft window light from the left, sage and warm white surfaces, light grain, uncluttered frames that feel quiet and clean", image_negative_prompt: "logos, watermarks, text inside the picture, open mouths, blood, needles, blue surgical light, stock smiles, distorted hands, clutter, heavy contrast", caption_templates: { instagram: { template: "{{the worry in the patient's words}}\n\n{{what really happens, in three short lines}}\n\n{{cta}}\n\n{{hashtags}}", hashtag_count: 6, emoji_rule: "none, or one at the end" } } },
      d: { authoritative_sources: [{ name: "National dental association", scope: "Advice on prevention", citation_format: "According to the national dental association" }], brand_hashtag_taxonomy: [{ id: "calm", hashtag: "#CalmDentist", category: "brand", reach_potential: "low", best_for_pillars: ["What really happens"] }], safe_language_forbidden: ["painless", "best dentist in town"], forbidden_topics: ["before and after pictures without written consent"] },
    },
  },
  {
    industry: "Food & Beverage", key: "restaurant_fnb",
    parts: {
      a1: {
        brand_tagline: "Charcoal grill and bread from our own oven, ready before your meeting ends",
        brand_voice_block: "Talk like the owner at the counter: quick, generous, a little proud. Lead with the food, not with the restaurant. Name real things: the cut, the oven, the hour the bread comes out. Short lines, strong verbs, no \"delicious\" or \"mouth-watering\". Humour is dry and about hunger, never about people. Two emoji at most, only food. When something goes wrong, first sentence admits it, second sentence says what happens now.",
        safe_language_allowed: ["Out of the oven at 12", "We grill it when you order it", "Extra bread is on us"], safe_language_forbidden: ["healthiest", "number one"], forbidden_topics: ["other restaurants by name", "diets as medical advice"],
      },
      a2: { system_sales: "You take questions about catering for a grill restaurant that serves offices within eight kilometres. Ask three things in this order: how many people, what day and hour, anything they do not eat. Then propose one menu, not three, with the price for each person and what is included (bread, salads, plates). Orders for tomorrow close at 18:00; say so before they decide, not after. Never lower the price: offer fewer dishes. If it is more than 80 people, collect the details and pass to the manager." },
      a3: { system_operations: "You help run a grill restaurant open 12:00 to 01:00 every day. You may confirm table bookings up to eight people and answer about opening hours and the menu by yourself. A refund, a free meal, a booking above eight and any answer to a public complaint always need the shift manager. Between 13:00 and 15:00 keep messages to the kitchen under ten words. When an ingredient runs out, tell the front desk first, then change the menu." },
      b1: { content_pillars: [{ id: "fire", name: "Behind the fire", description: "The work before the plate: the coal at ten in the morning, the dough at six", tone: "proud, dry", post_types: ["short video", "photo"], weight: 0.35, example_topics: ["Why we light the coal two hours early", "The dough nobody sees"], cta_style: "an invitation with an hour in it", visual_direction: "Close, smoky, warm light from the grill itself" }] },
      b3: { narrative_arc: { primary_style: "step_by_step", slide_count: 5, text_density: "8-15_words", visual_consistency: "progressive_reveal", slide_numbering: "no", "3_slide": { slide_1: "The finished plate, so close that the viewer wants the next one", slide_2: "The one step people do not know", slide_3: "Today's hour and how to order" }, single_post: { structure: "One dish, one fact about how it is made, one hour" } } },
      c: { image_base_style: "Close food photography lit by the fire itself, deep browns and ember orange, visible smoke and char, wooden and steel surfaces, honest crumbs", image_negative_prompt: "logos, watermarks, text inside the picture, plastic looking food, cold blue light, floating ingredients, extra cutlery, distorted hands, white studio background, artificial shine", caption_templates: { facebook: { template: "{{the hour and what is ready}}\n{{one fact about how it is made}}\n{{cta with phone or link}}", hashtag_count: 3, emoji_rule: "two food emoji at most" } } },
      d: { content_formats: [{ id: "noon", name: "Ready at noon", weight: 0.4, platforms: ["instagram", "facebook"], best_for_goal: "orders for lunch" }], brand_hashtag_taxonomy: [{ id: "coal", hashtag: "#LitAtTen", category: "brand", reach_potential: "low", best_for_pillars: ["Behind the fire"] }], safe_language_forbidden: ["healthiest", "zero calories"], forbidden_topics: ["alcohol"] },
    },
  },
  {
    industry: "SaaS", key: "saas_software",
    parts: {
      a1: {
        brand_tagline: "Payroll that a five-person team can close on a Thursday before lunch",
        brand_voice_block: "Write like a colleague who has done the job: plain, exact, no excitement. Say what the thing does before why it matters. Numbers beat adjectives: \"closes in 40 minutes\", not \"lightning fast\". Second person, active, present tense. No exclamation marks, no \"seamless\", no \"empower\". A joke is allowed about spreadsheets, never about late salaries. When we do not do something, say so in the first line and name what people use instead.",
        safe_language_allowed: ["Close payroll in one sitting", "Your accountant can log in for free", "We do not do shift planning"], safe_language_forbidden: ["revolutionary", "100% error free"], forbidden_topics: ["tax advice for one person", "plans that are not announced"],
      },
      a2: { system_marketing: "You write for a payroll tool used by companies of 5 to 50 people without an HR department. The reader is the office manager who does payroll on top of three other jobs. Begin with a moment they know: the employee who left mid-month, the bonus that came by voice message. Then show the one screen that settles it. Every claim about time or money needs a number from a customer or the product; without one, leave it out. Never frighten people with fines. One idea in a post, one link, and the link leads to the screen that was shown." },
      a3: { system_finance: "You help the finance of a subscription company with monthly and yearly plans. Reminders are friendly until day 14 and factual after it: amount, number of the invoice, date, link, nothing about character. A failed card is not a late payer: say the card did not work and how to change it. Yearly customers get the reminder 30 days before the renewal, with the price. Never promise a refund; collect the reason and pass it on." },
      b1: { content_pillars: [{ id: "odd_month", name: "The odd month", description: "Real cases that break a spreadsheet: leaving mid-month, a bonus after the close", tone: "exact, a little dry", post_types: ["carousel", "text post"], weight: 0.3, example_topics: ["Somebody leaves on the 17th", "The raise that starts last month"], cta_style: "try it with your own numbers", visual_direction: "One screen, one highlighted figure" }] },
      b2: { visual_styles: [{ id: "one_figure", name: "One figure", description: "A single number carries the frame, the interface is only context", photography_direction: "Flat interface, straight on, wide margins", color_palette: "Ink, paper white, one green", typography_style: "Grotesque, large numerals", best_for_pillars: ["The odd month"], best_for_platforms: ["linkedin"] }], cta_library: [{ id: "own_numbers", text: "Run last month again and compare", context: "After a case", platform: ["linkedin"], pillar: "The odd month", emotion: "curiosity" }] },
      b3: { narrative_arc: { primary_style: "storytelling", slide_count: 7, text_density: "8-15_words", visual_consistency: "consistent_bg", slide_numbering: "yes_subtle", "7_slide": { slide_1: "The case in one line, with its date", slide_2: "Why the usual formula gives a wrong figure", slide_3: "How far off it is", slide_4: "The rule behind the right figure", slide_5: "The same case in the product", slide_6: "How long it took a customer", slide_7: "Invite to try their own case" }, single_post: { structure: "Case, wrong figure, right figure" } } },
      d: { authoritative_sources: [{ name: "Ministry of labour", scope: "Rules on end of service", citation_format: "Labour law, article number and year" }], content_formats: [{ id: "case", name: "One case", weight: 0.5, platforms: ["linkedin"], best_for_goal: "trials" }], safe_language_forbidden: ["100% error free", "fully compliant everywhere"], forbidden_topics: ["the payroll of a named customer"] },
    },
  },
  {
    industry: "Real Estate", key: "real_estate",
    parts: {
      a1: {
        brand_tagline: "Homes we have walked through ourselves, with the noise and the light written down",
        brand_voice_block: "Sound like a friend who knows the area and has nothing to gain. Say the weakness before the buyer finds it: \"The kitchen is small; the balcony makes up for it.\" Metres, floors and minutes on foot, not \"spacious\" or \"prime location\". Polite and direct, no pressure, no countdowns. No emoji in listings, one in stories. Prices are always written in full, with what they include.",
        safe_language_allowed: ["We visited it on a weekday at 5 pm", "Seven minutes on foot to the station", "Ask us what the last tenant complained about"], safe_language_forbidden: ["guaranteed return", "once in a lifetime"], forbidden_topics: ["who lives in the building", "forecasts of prices"],
      },
      a2: { system_sales: "You answer people who look for a flat to rent or buy through a small agency with 60 listings in three districts. Find out the budget, the district and the date in at most two messages, then send three homes, never more, each with one strength and one weakness. Do not ask for documents before a visit is fixed. Offer visits in blocks of 20 minutes, weekdays until 19:00. If the budget does not fit the district say it in the first answer and name the nearest one that does. Never say others are interested unless there is a written offer." },
      a3: { system_operations: "You keep the work of a property agency in order: visits, keys and papers. You may move a visit when both sides agreed in writing and send the reminder the evening before. Publishing a listing, changing a price and returning a deposit always need the office manager. The team works Sunday to Thursday, 9:00 to 19:00. A key that is out for more than 24 hours is reported to the manager, not to the colleague." },
      b1: { content_pillars: [{ id: "honest_walk", name: "The honest walk-through", description: "One home with what is good and what is not, filmed in one take", tone: "friendly, direct", post_types: ["video", "carousel"], weight: 0.4, example_topics: ["What the photos did not show", "The street at eight in the evening"], cta_style: "book the same walk", visual_direction: "One take, eye level, the sound of the street kept" }] },
      b3: { narrative_arc: { primary_style: "before_after", slide_count: 5, text_density: "3-7_words", visual_consistency: "alternating", slide_numbering: "no", "3_slide": { slide_1: "The room everybody photographs", slide_2: "The thing we would want to know", slide_3: "Price in full and the next visit" }, single_post: { structure: "One strength, one weakness, the price" } } },
      c: { image_base_style: "Eye-level interior photograph in late afternoon daylight, true colours, straight vertical lines, lived-in details, calm and honest mood, fine natural grain", image_negative_prompt: "logos, watermarks, text inside the picture, fisheye distortion, fake sunsets, empty glossy renders, people posing, oversaturated grass, impossible shadows, warped walls", caption_templates: { instagram: { template: "{{district, metres, floor}}\n{{the strength}}\n{{the weakness}}\n{{price in full}}\n{{cta}}", hashtag_count: 5, emoji_rule: "none" } } },
      d: { content_formats: [{ id: "walk", name: "One-take visit", weight: 0.5, platforms: ["instagram", "tiktok"], best_for_goal: "booked visits" }], authoritative_sources: [{ name: "Land registry", scope: "Ownership and area", citation_format: "Land registry extract, date" }], safe_language_forbidden: ["guaranteed return", "best investment"], forbidden_topics: ["the religion or origin of neighbours"] },
    },
  },
];

/** From other industries only, and the same ones for the same seed. */
export function examplesFor(part: PartKey, industry: string | null, count: number, seed: string): { industry: string; example: object }[] {
  return EXAMPLES.filter((e) => e.parts[part] && ![e.key, e.industry.toLowerCase()].includes(industry?.toLowerCase() ?? ""))
    .sort((a, b) => sha256(seed + a.industry).localeCompare(sha256(seed + b.industry)))
    .slice(0, Math.max(0, count)).map((e) => ({ industry: e.industry, example: e.parts[part]! }));
}

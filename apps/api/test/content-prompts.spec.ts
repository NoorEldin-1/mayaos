import sharp from "sharp";
import { captionRequest } from "../src/marketing/content/caption";
import { fitsInstagram, squareJpeg, withLogo } from "../src/marketing/content/overlay";
import { captionTemplate, directives, findViolation, hashtagPool, type Persona, pickCtaId, pillarBlock, resolveCta, sanitizeTemplate } from "../src/marketing/content/persona";
import { ASPECT, pictureRequest } from "../src/marketing/content/picture";
import { cleanHashtags, withHashtags } from "../src/marketing/content/platforms";

describe("what a brand says about itself", () => {
  const persona: Persona = {
    languages: ["ar"], forbidden_topics: ["politics", "religion"], safe_language_forbidden: ["cheap"],
    content_pillars: [
      { id: "p1", name: "Career Development", tone: "Motivational", description: "Guiding professionals in their career advancement and upskilling over time with concrete steps", example_topics: ["CV tips", "interview prep", "extra"] },
      { id: "p2", name: "Industry News", tone: "Factual" },
    ],
    cta_library: [{ id: "cta_01", text: "Get Started", pillar: "p1", platform: ["instagram"] }, { text: "Learn More", platform: ["linkedin"] }],
    brand_hashtag_taxonomy: [
      { hashtag: "Upskilling", reach_potential: "low", best_for_pillars: ["p1"] }, { hashtag: "#Careers", reach_potential: "high", best_for_pillars: ["p1"] }, { hashtag: "#News", reach_potential: "medium", best_for_pillars: ["p2"] },
    ],
    caption_templates: { instagram: { template: "{{hook}}\n{{body}}\n{{cta}}", hashtag_count: 5, emoji_rule: "sparingly" } },
  };

  it("says the language and what is forbidden", () => {
    const said = directives(persona);
    for (const part of ["LANGUAGE: Write ALL output in ar", "natural Arabic", "politics", "cheap", "NEVER invent statistics"]) expect(said).toContain(part);
    expect(directives({})).toContain("NEVER invent statistics");
    expect(directives({})).not.toContain("LANGUAGE");
  });

  it("finds a forbidden word only where it stands alone, in Arabic too", () => {
    expect(findViolation("A post about Politics today", ["politics", "cheap"])).toBe("politics");
    expect(findViolation("therapeutics research", ["rape"])).toBeNull();
    expect(findViolation("all clean here", ["politics", "cheap"])).toBeNull();
    expect(findViolation("عرض رخيص جدا", ["رخيص"])).toBe("رخيص");
    expect(findViolation("الرخيصة", ["رخيص"])).toBeNull();
    expect(findViolation("costs $5 (now)", ["$5 (now)"])).toBe("$5 (now)");
  });

  it("gives one pillar in full, by its id or by its name", () => {
    const block = pillarBlock(persona, "p1");
    for (const part of ["PILLAR: Career Development", "TONE: Motivational", "ABOUT: Guiding professionals", "EXAMPLE TOPICS: CV tips · interview prep"]) expect(block).toContain(part);
    expect(block).not.toContain("extra");
    expect(pillarBlock(persona, "career development")).toBe(block);
    expect(pillarBlock(persona, "nope")).toBe("");
  });

  it("chooses one call to action, and lets those of a plan take turns", () => {
    expect(resolveCta(persona, "cta_01", "instagram", "p1")?.text).toBe("Get Started");
    expect(resolveCta(persona, null, "instagram", "p1")?.text).toBe("Get Started");
    expect(resolveCta(persona, null, "linkedin", null)?.text).toBe("Learn More");
    expect(resolveCta({ cta_library: [] }, null, "instagram", "p1")).toBeNull();
    const two = { cta_library: [{ id: "a", text: "A", platform: ["instagram"] }, { id: "b", text: "B", platform: ["instagram"] }] };
    expect([0, 1, 2].map((turn) => pickCtaId(two, "instagram", null, turn))).toEqual(["a", "b", "a"]);
    expect(pickCtaId({ cta_library: [] }, "instagram", null)).toBeNull();
  });

  it("takes the hashtags of the pillar, the far reaching first, and says when it had to take them all", () => {
    expect(hashtagPool(persona, "p1")).toEqual({ tags: ["Careers", "Upskilling"], fallback: false });
    const all = hashtagPool(persona, "unmapped");
    expect(all.fallback).toBe(true);
    expect(all.tags).toContain("News");
    expect(hashtagPool({}, "p1")).toEqual({ tags: [], fallback: false });
    expect(hashtagPool({ brand_hashtag_taxonomy: [{ hashtag: "تعلم_مجانًا", reach_potential: "high" }] }, null).tags).toEqual(["تعلم_مجانا"]);
  });

  it("keeps the places it knows in a template and the directions, and takes the rest out", () => {
    const [clean, stripped] = sanitizeTemplate("{{hook}} {{الموضوع}} {{pain_point}} {{ CTA }} {{the worry in the customer's words}}");
    expect(clean).toContain("{{hook}}");
    expect(clean).toContain("{{cta}}");
    expect(clean).toContain("<the worry in the customer's words>");
    expect(clean).not.toMatch(/الموضوع|pain_point/);
    expect(stripped).toEqual(["الموضوع", "pain_point"]);
    expect(sanitizeTemplate("")).toEqual(["", []]);
  });

  it("reads the template of a channel, and never borrows another's", () => {
    expect(captionTemplate(persona, "instagram")).toMatchObject({ hashtags: "5", emoji: "sparingly", matched: true });
    expect(captionTemplate(persona, "tiktok")).toMatchObject({ template: "", hashtags: null, emoji: null, matched: false });
    expect(captionTemplate(persona, "constructor").matched).toBe(false);
    expect(captionTemplate({ caption_templates: { x: "One line" } }, "x")).toMatchObject({ template: "One line", matched: true });
  });
});

describe("what is asked for a caption", () => {
  const persona: Persona = {
    content_pillars: [{ id: "p1", name: "Careers", tone: "Motivational" }], cta_library: [{ id: "c1", text: "Enroll now", platform: ["instagram", "linkedin", "x"] }],
    brand_hashtag_taxonomy: [{ hashtag: "#Careers", reach_potential: "high", best_for_pillars: ["p1"] }], caption_templates: { instagram: { template: "{{hook}}\n{{cta}}", hashtag_count: 6, emoji_rule: "light" } },
  };
  const ask = (platform: string) => captionRequest({ platform, topic: "A topic", pillar_id: "p1", cta_id: "c1" }, persona);

  it("follows the brand's template, with the limit of the network", () => {
    const req = ask("instagram");
    expect(req).toMatchObject({ template_matched: true, limit: 2200, cta_id: "c1", prompt_id: "mkt_caption_instagram_v1" });
    for (const part of ["HASHTAG COUNT: 6", "EMOJI: light", "PILLAR: Careers", "Enroll now", "Careers"]) expect(req.user).toContain(part);
  });

  it("falls back to the shape of the channel, not to another channel's template", () => {
    const req = ask("linkedin");
    expect(req).toMatchObject({ template_matched: false, limit: 3000 });
    expect(req.user).toContain("MAX CHARACTERS: 3000");
    expect(req.user).toContain("HASHTAG COUNT: 3-5");
    const x = ask("x").user;
    expect(x).toContain("MAX CHARACTERS: 280");
    expect(x).toContain("HASHTAG COUNT: 1-2");
    expect(ask("mastodon")).toMatchObject({ template_matched: false, limit: 2200 });
  });

  it("adds hashtags when a post goes out: whole ones, once, and within the limit", () => {
    expect(cleanHashtags("#one, two #two three")).toEqual(["one", "two", "three"]);
    expect(cleanHashtags(["##a", 5, null, "", "a"])).toEqual(["a", "5"]);
    expect(withHashtags("Hello #One", ["one", "big sale"])).toBe("Hello #One\n\n#big_sale");
    expect(withHashtags(null, ["one", "two"])).toBe("#one #two");
    expect(withHashtags("Hello", [])).toBe("Hello");
    expect(withHashtags("Hello", null)).toBe("Hello");
    expect(withHashtags("Hello", ["toolongforthis", "ok"], 11)).toBe("Hello\n\n#ok");
    expect(withHashtags("تعلم #مجانا", ["مجانا", "تعلم"])).toBe("تعلم #مجانا\n\n#تعلم");
  });
});

describe("what is asked for a picture", () => {
  const persona = (template: object | null = { composition: "rule of thirds", lighting: "soft", aspect_ratio: "4:5" }): Persona => ({
    image_base_style: "Warm editorial photography with soft natural light and muted earthy tones", image_negative_prompt: "logos, watermarks, embedded text, blurry",
    visual_styles: [
      { id: "v1", name: "Editorial", photography_direction: "shallow depth of field", color_palette: "earthy neutrals", best_for_pillars: ["p1"] }, { id: "v2", name: "Bold Graphic", color_palette: "high contrast", best_for_pillars: ["p2"] },
    ],
    ...(template ? { image_templates: { instagram: template } } : {}),
  });
  const drawn = (styles: object[], negative = "logos", template?: object): Persona => ({ image_base_style: "Clean editorial illustration with soft gradient washes", image_negative_prompt: negative, visual_styles: styles, ...(template ? { image_templates: { instagram: template } } : {}) });
  const ask = (p: Persona, topic = "T", pillar: string | null = "p1") => pictureRequest(p, "instagram", topic, pillar);

  it("takes the style of the pillar, and says when there was none", () => {
    expect(ask(persona())).toMatchObject({ visual_style: "Editorial", style_fallback: false });
    expect(ask(persona(), "T", "p2").visual_style).toBe("Bold Graphic");
    expect(ask(persona(), "T", "p_unknown")).toMatchObject({ visual_style: "Editorial", style_fallback: true });
    expect(ask(persona(), "T", null).style_fallback).toBe(false);
    expect(pictureRequest({}, "facebook", "T", "p1").style_fallback).toBe(false);
  });

  it("says the values and never the names of the fields, the subject first and what to avoid last", () => {
    const { prompt } = ask(persona(), "A launch");
    for (const part of ["A launch", "rule of thirds", "shallow depth of field", "Palette: earthy neutrals", "Avoid: logos"]) expect(prompt).toContain(part);
    const full = ask(persona({ foreground: "a young professional at a desk", background: "soft cream gradient", lighting: "warm key from upper left", composition: "centered on a vertical axis", mood: "aspirational and warm" })).prompt;
    for (const name of ["composition:", "lighting:", "mood:", "foreground:", "background:", "text_overlay:"]) expect(full).not.toContain(name);
    expect(full).toMatch(/^a young professional at a desk/);
    expect(full).toMatch(/blurry$/);
    expect(full).toContain("aspirational and warm");
  });

  it("asks for no writing in the picture, and turns a safe zone into something to draw", () => {
    const { prompt } = ask(persona({ foreground: "an open notebook with Arabic handwritten goals, a small plant" }));
    expect(prompt).not.toMatch(/handwritten/i);
    expect(prompt).toContain("a small plant");
    const zone = ask(persona({ composition: "centered subject", text_overlay: "Reserved safe zone at bottom 20% for platform-native caption; no text baked into image" })).prompt;
    expect(zone).not.toMatch(/safe zone|baked/i);
    expect(zone).toContain("lower fifth of the frame kept simple and uncluttered");
  });

  it("does not give a brand that draws a photographic style, unless it has no other", () => {
    const flat = { id: "clean", name: "Clean", photography_direction: "flat vector shapes, bold outlines", best_for_pillars: ["p1"] };
    for (const direction of ["candid shots, natural window light, slight grain", "Cinematic, documentary style. Controlled studio lighting, color-accurate and sharp"]) {
      const out = ask(drawn([{ id: "grit", name: "Grit", photography_direction: direction, best_for_pillars: ["p1"] }, flat], "photorealistic photography"));
      expect(out).toMatchObject({ visual_style_id: "clean", medium_conflict: false });
      expect(out.prompt).not.toMatch(/candid shots|cinematic|documentary/i);
    }
    expect(ask(drawn([{ id: "g1", name: "G1", photography_direction: "candid photo, shallow lens", best_for_pillars: ["p1"] }]))).toMatchObject({ visual_style_id: "g1", medium_conflict: true });
  });

  it("has one source for the subject, the light and the colours", () => {
    const style = (photography_direction: string, extra = {}) => [{ id: "s1", name: "S1", best_for_pillars: ["p1"], photography_direction, ...extra }];
    const subject = ask(drawn(style("Professional headshots of instructors in an Amman coffee shop, soft gradient washes and crisp geometric layout"), "logos", { foreground: "a single open book on a plain desk" })).prompt;
    expect(subject).toContain("a single open book on a plain desk");
    expect(subject).not.toMatch(/headshots|coffee shop/i);
    expect(subject).toContain("soft gradient washes");
    const light = ask(drawn(style("Natural window light with slight grain, clean vector treatment"), "logos", { lighting: "diffused key from the upper left" })).prompt;
    expect(light).not.toMatch(/window light/i);
    expect(light).toContain("diffused key from the upper left");
    expect(light).toContain("clean vector treatment");
    const colours = ask(drawn(style("amber to teal gradient, crisp geometric layout", { color_palette: "#0D2B55, #2563EB, #C9A84C" }))).prompt;
    expect(colours).not.toMatch(/amber to teal/i);
    expect(colours).toContain("Palette: #0D2B55, #2563EB, #C9A84C");
    expect(pictureRequest({}, "facebook", "T", null, "#112233").prompt).toContain("Palette: anchored on #112233");
  });

  it("avoids what the brand forbids, not what the scene is", () => {
    const { prompt } = ask(drawn([{ id: "s1", name: "S1", best_for_pillars: ["p1"], photography_direction: "clean vector" }], "logos, watermarks, embedded text, dark gritty tones, top-down angle, photorealistic photography, blurry"));
    expect(prompt).toContain("photorealistic photography");
    expect(prompt).not.toMatch(/gritty|top-down/i);
  });

  it("is always square, and works with no brand at all", () => {
    for (const platform of ["instagram", "facebook", "linkedin", "x", "tiktok"]) expect(pictureRequest(persona(), platform, "T", "p1").aspect_ratio).toBe(ASPECT);
    const bare = pictureRequest({}, "facebook", "Bare topic", null);
    expect(bare.prompt).toContain("Bare topic");
    expect(bare).toMatchObject({ aspect_ratio: "1:1", visual_style: null, template_matched: false });
    expect(ask(persona()).template_matched).toBe(true);
    expect(pictureRequest(persona(), "linkedin", "T", "p1").template_matched).toBe(false);
  });

  it("keeps Arabic out of the words for the picture", () => {
    const arabic = "خمس مهارات عملية لا تُدرَّس في الجامعة";
    const angled = pictureRequest(drawn([]), "instagram", arabic, "p1", null, "transformation").prompt;
    expect(angled).not.toContain("خمس");
    expect(angled).toContain("depicting transformation");
    const bare = pictureRequest(drawn([]), "instagram", arabic, "p1").prompt;
    expect(bare).not.toContain("خمس");
    expect(bare).not.toContain("depicting");
  });
});

describe("the logo on a picture", () => {
  const plain = (width: number, height: number, background: string | object) => sharp({ create: { width, height, channels: 4, background: background as string } }).png().toBuffer();
  const pixel = async (image: Buffer, x: number, y: number) => {
    const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    return [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
  };
  const [WHITE, BLUE] = [[255, 255, 255], [0, 0, 255]];

  it("lands in the top left corner, 12% of the width, whatever the size of the picture", async () => {
    const logo = await plain(100, 100, "#0000ff");
    for (const [w, height] of [[500, 500], [1024, 1024], [400, 800], [1600, 900]]) {
      const { bytes, applied } = await withLogo(await plain(w, height, "#ffffff"), logo);
      expect(applied).toBe(true);
      expect(await sharp(bytes).metadata()).toMatchObject({ width: w, height, format: "png" });
      const [pad, box] = [Math.round(w * 0.04), Math.round(w * 0.12)];
      expect(await pixel(bytes, pad + 3, pad + 3)).toEqual(BLUE);
      expect(await pixel(bytes, pad + box - 3, pad + box - 3)).toEqual(BLUE);
      for (const [x, y] of [[1, 1], [pad + box + 3, pad + 3], [w - 5, height - 5]]) expect(await pixel(bytes, x, y)).toEqual(WHITE);
    }
  });

  it("leaves no plate behind a transparent logo", async () => {
    const mark = await sharp(await plain(120, 120, { r: 0, g: 0, b: 0, alpha: 0 })).composite([{ input: await plain(60, 60, "#0000ff"), left: 30, top: 30 }]).png().toBuffer();
    const { bytes } = await withLogo(await plain(500, 500, "#ffffff"), mark);
    expect(await pixel(bytes, 50, 50)).toEqual(BLUE);
    for (const [x, y] of [[21, 21], [78, 21], [21, 78]]) expect(await pixel(bytes, x, y)).toEqual(WHITE);
  });

  it("fits a wide or a tall logo in the same box, in its middle", async () => {
    const wide = (await withLogo(await plain(500, 500, "#ffffff"), await plain(300, 100, "#0000ff"))).bytes;
    expect(await pixel(wide, 50, 50)).toEqual(BLUE);
    expect(await pixel(wide, 50, 24)).toEqual(WHITE);
    expect(await pixel(wide, 77, 50)).toEqual(BLUE);
    const tall = (await withLogo(await plain(500, 500, "#ffffff"), await plain(100, 300, "#0000ff"))).bytes;
    expect(await pixel(tall, 50, 77)).toEqual(BLUE);
    expect(await pixel(tall, 24, 50)).toEqual(WHITE);
  });

  it("gives the picture back as it was when there is no logo or one of the two is broken", async () => {
    const image = await plain(200, 200, "#ffffff");
    expect(await withLogo(image, null)).toEqual({ bytes: image, applied: false });
    expect(await withLogo(image, Buffer.from("not a picture"))).toEqual({ bytes: image, applied: false });
    const broken = Buffer.from("not a picture");
    expect(await withLogo(broken, await plain(10, 10, "#0000ff"))).toEqual({ bytes: broken, applied: false });
  });

  it("knows which pictures Instagram refuses, and puts those in a white square", async () => {
    const jpeg = async (w: number, height: number) => sharp(await plain(w, height, "#0000ff")).jpeg().toBuffer();
    for (const [w, height, ok] of [[1080, 1080, true], [1080, 1350, true], [1080, 566, true], [600, 1200, false], [1200, 400, false], [200, 200, false]] as const) expect([w, height, await fitsInstagram(await jpeg(w, height))]).toEqual([w, height, ok]);
    expect(await fitsInstagram(await plain(1080, 1080, "#ffffff"))).toBe(false);
    const square = (await squareJpeg(await jpeg(600, 1200)))!;
    expect(await sharp(square).metadata()).toMatchObject({ width: 1080, height: 1080, format: "jpeg" });
    expect((await pixel(square, 5, 500)).every((c) => c > 245)).toBe(true);
    expect((await pixel(square, 540, 540))[2]).toBeGreaterThan(200);
    expect(await sharp((await squareJpeg(await jpeg(200, 100)))!).metadata()).toMatchObject({ width: 320, height: 320 });
    expect(await fitsInstagram(square)).toBe(true);
    expect(await squareJpeg(Buffer.from("nope"))).toBeNull();
  });
});

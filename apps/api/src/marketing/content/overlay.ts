import sharp from "sharp";

const BOX = 0.12;
const PADDING = 0.04;
const LOGO_MAX = 2 * 1024 * 1024;
export const IMAGE_MAX = 12 * 1024 * 1024;
const SIDE = { min: 320, max: 1080 };
/** Instagram takes 4:5 to 1.91:1, and rounds. */
const RATIO = { min: 0.8 - 0.005, max: 1.91 + 0.005 };

/**
 * The logo in the top left corner, fitted into a square of 12% of the width with nothing behind it. When anything goes wrong
 * the picture comes back as it was: a post never waits for its logo.
 */
export async function withLogo(image: Buffer, logo: Buffer | null): Promise<{ bytes: Buffer; applied: boolean }> {
  const clean = { bytes: image, applied: false };
  if (!logo?.length || logo.length > LOGO_MAX || image.length > IMAGE_MAX) return clean;
  try {
    const { width } = await sharp(image).metadata();
    if (!width) return clean;
    const [box, pad] = [Math.max(1, Math.round(width * BOX)), Math.round(width * PADDING)];
    const mark = await sharp(logo).rotate().ensureAlpha().resize({ width: box, height: box, fit: "inside" }).png().toBuffer({ resolveWithObject: true });
    const [left, top] = [pad + Math.floor((box - mark.info.width) / 2), pad + Math.floor((box - mark.info.height) / 2)];
    return { bytes: await sharp(image).composite([{ input: mark.data, left, top }]).png().toBuffer(), applied: true };
  } catch {
    return clean;
  }
}

/** A white square JPEG with the whole picture inside. The picture is made smaller when it must be, and never larger. Null when it is no picture. */
export async function squareJpeg(image: Buffer): Promise<Buffer | null> {
  try {
    const { data, info } = await sharp(image).rotate().resize({ width: SIDE.max, height: SIDE.max, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).png().toBuffer({ resolveWithObject: true });
    const side = Math.max(SIDE.min, info.width, info.height);
    const [x, y] = [side - info.width, side - info.height];
    return await sharp(data).extend({ left: Math.floor(x / 2), right: Math.ceil(x / 2), top: Math.floor(y / 2), bottom: Math.ceil(y / 2), background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer();
  } catch {
    return null;
  }
}

/** Whether Instagram would take the picture as it is. */
export async function fitsInstagram(image: Buffer): Promise<boolean> {
  const { width = 0, height = 0, format, orientation = 1 } = await sharp(image).metadata();
  const ratio = orientation > 4 ? height / width : width / height;
  return format === "jpeg" && width >= SIDE.min && ratio >= RATIO.min && ratio <= RATIO.max;
}

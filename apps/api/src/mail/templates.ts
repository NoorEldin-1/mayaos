type Theme = "light" | "dark";

const palette = (theme: Theme) =>
  theme === "light"
    ? { bg: "#f2f2f4", card: "#ffffff", border: "#e6e6ea", heading: "#111111", body: "#3d3d46", muted: "#6b6b76" }
    : { bg: "#0e0e0e", card: "#1a1919", border: "#252525", heading: "#ffffff", body: "#cccccc", muted: "#999999" };

export const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const paragraph = (html: string, theme: Theme = "dark"): string =>
  `<p style="color:${palette(theme).body};line-height:1.6;font-size:15px;margin:0 0 16px;">${html}</p>`;

export const muted = (html: string): string => `<p style="color:#808089;font-size:13px;line-height:1.6;margin:24px 0 0;">${html}</p>`;

export const button = (label: string, url: string): string =>
  `<p style="margin:24px 0;"><a href="${escapeHtml(url)}" style="background:#2563eb;color:#ffffff;padding:14px 28px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:600;font-size:14px;">${label}</a></p>`;

export const rawUrl = (url: string): string =>
  `<p style="color:#808089;font-size:12px;line-height:1.5;margin:16px 0 0;word-break:break-all;">Button not working? Paste this URL into your browser:<br>${escapeHtml(url)}</p>`;

export function code(value: string, theme: Theme): string {
  const p = palette(theme);
  return `<p style="margin:24px 0;"><span style="background:${p.bg};border:1px solid ${p.border};color:${p.heading};padding:16px 32px;border-radius:8px;display:inline-block;font-weight:700;font-size:32px;letter-spacing:8px;font-family:monospace;">${value}</span></p>`;
}

/** `heading` and `parts` are HTML: escape user text before passing it. */
export function layout(heading: string, parts: string[], theme: Theme = "dark"): string {
  const p = palette(theme);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:${p.bg};color:${p.heading};font-family:'Manrope',Inter,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${p.bg};padding:40px 0;"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="background:${p.card};border-radius:12px;border:1px solid ${p.border};max-width:560px;width:100%;"><tr><td style="padding:32px;">
<div style="font-size:22px;font-weight:700;color:#2563eb;margin-bottom:24px;">Kha Marketing</div>
<h2 style="color:${p.heading};font-size:22px;font-weight:600;margin:0 0 12px;line-height:1.3;">${heading}</h2>
${parts.join("\n")}
<div style="margin-top:32px;padding-top:24px;border-top:1px solid ${p.border};color:${p.muted};font-size:12px;line-height:1.5;">© ${new Date().getFullYear()} Kha Marketing</div>
</td></tr></table></td></tr></table></body></html>`;
}

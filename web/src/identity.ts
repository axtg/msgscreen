export interface Identity {
  name: string;
  icon: string; // an emoji
  startUrl: string; // absolute URL the home-screen icon opens
}

/** A square PNG data URL of the emoji on a light background (180 is the size iOS wants for apple-touch-icon). */
function drawIcon(emoji: string, size: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = '#f8f4ee';
  ctx.fillRect(0, 0, size, size);
  ctx.font = `${Math.round(size * 0.61)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(emoji, size / 2, size * 0.54);
  return canvas.toDataURL('image/png');
}

function setLink(rel: string, href: string, extra: Record<string, string> = {}): void {
  document.head.querySelectorAll(`link[rel="${rel}"]`).forEach((n) => n.remove());
  const link = document.createElement('link');
  link.rel = rel;
  for (const [k, v] of Object.entries(extra)) link.setAttribute(k, v);
  link.href = href;
  document.head.appendChild(link);
}

function setMeta(name: string, content: string): void {
  document.head.querySelectorAll(`meta[name="${name}"]`).forEach((n) => n.remove());
  const meta = document.createElement('meta');
  meta.name = name;
  meta.content = content;
  document.head.appendChild(meta);
}

/** Draws the icon and sets the tags that make a home-screen icon look like this name. Replaces earlier ones. */
export function applyIdentity(id: Identity, opts: { manifestUrl?: string } = {}): void {
  const png = drawIcon(id.icon, 180);
  document.title = id.name;
  setMeta('apple-mobile-web-app-title', id.name);
  setLink('apple-touch-icon', png);
  if (opts.manifestUrl) {
    // The path variant: the server serves the manifest.
    setLink('manifest', opts.manifestUrl);
    return;
  }
  // The fragment variant: the server never sees the name, so the manifest is built here.
  const manifest = {
    name: id.name,
    short_name: id.name,
    display: 'standalone',
    start_url: id.startUrl,
    id: id.startUrl,
    // Chrome on Android wants 192 and 512 before it installs a page as an app.
    icons: [192, 512].map((n) => ({ src: drawIcon(id.icon, n), sizes: `${n}x${n}`, type: 'image/png', purpose: 'any' })),
  };
  setLink('manifest', `data:application/manifest+json,${encodeURIComponent(JSON.stringify(manifest))}`);
}

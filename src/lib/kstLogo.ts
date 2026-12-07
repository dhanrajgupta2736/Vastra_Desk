/**
 * VastraDesk Apparel — clean geometric emblem SVG for demo thermal receipts.
 */
export const KST_LOGO_EMBLEM_CROP_RATIO = 88 / 132;
export const KST_LOGO_EMBLEM_CROP = { x: 65 / 260, y: 10 / 132, w: 130 / 260, h: 72 / 132 } as const;

export const KST_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 132" width="260" height="132" role="img" aria-label="VastraDesk Apparel">
  <rect x="65" y="10" width="130" height="72" rx="14" fill="#141c2f" />
  <text x="130" y="61" text-anchor="middle" font-family="'Arial Black', 'Segoe UI', Arial, sans-serif" font-weight="900" font-size="42" letter-spacing="2" fill="#ffffff">VD</text>
  <line x1="88" y1="70" x2="172" y2="70" stroke="#e11d48" stroke-width="4" stroke-linecap="round" />
  <text x="130" y="114" text-anchor="middle" font-family="'Segoe UI', Arial, sans-serif" font-weight="800" font-size="22" letter-spacing="-0.2" fill="#111111">VastraDesk Apparel</text>
</svg>`;

export const KST_LOGO_DATA_URI = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(KST_LOGO_SVG)}`;

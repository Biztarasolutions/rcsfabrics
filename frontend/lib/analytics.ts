/**
 * Analytics helpers. Nothing is sent unless the IDs are set in Netlify:
 *   NEXT_PUBLIC_GA_ID       Google Analytics 4 (G-XXXXXXX)  — visits, sources, shop events
 *   NEXT_PUBLIC_CLARITY_ID  Microsoft Clarity               — heatmaps, clicks, session recordings
 */
declare global {
  interface Window { gtag?: (...args: any[]) => void; clarity?: (...args: any[]) => void; dataLayer?: any[] }
}

export const GA_ID = process.env.NEXT_PUBLIC_GA_ID || '';
export const CLARITY_ID = process.env.NEXT_PUBLIC_CLARITY_ID || '';

export function track(event: string, params: Record<string, any> = {}): void {
  if (typeof window === 'undefined') return;
  try {
    window.gtag?.('event', event, params);
    window.clarity?.('event', event);
  } catch { /* never break the shop for analytics */ }
}

/** GA4 ecommerce item from a product (price per metre, quantity in metres) */
export function gaItem(p: any, quantity = 1) {
  return {
    item_id: p?.rcsCode || p?.id,
    item_name: [p?.name, p?.color].filter(Boolean).join(' – '),
    item_category: p?.category?.name,
    item_variant: p?.color,
    price: Number(p?.discountPrice || p?.basePrice || 0),
    quantity,
  };
}

import type { Metadata } from 'next';
import { fetchApi, SITE_URL } from '@/lib/seo';
import { productDisplayName } from '@/lib/utils';

// Product pages are cached and refreshed hourly; all current products are pre-built at deploy time.
export const revalidate = 3600;

const IS_BUILD = process.env.NEXT_PHASE === 'phase-production-build';

export async function generateStaticParams() {
  const res = await fetchApi<{ data?: { products?: any[] } }>('products?limit=500', 60000);
  return (res?.data?.products || []).filter((p) => p?.slug).map((p) => ({ slug: p.slug }));
}

// "lachka-stretchable-p10002-pink" → "Lachka Stretchable Pink" (used if the API is slow)
function nameFromSlug(slug: string): string {
  return decodeURIComponent(slug)
    .split('-')
    .filter((w) => w && !/^p\d{3,}$/i.test(w))
    .filter((w, i, a) => a.indexOf(w) === i)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ') || 'Fabric';
}

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  // Short timeout: page titles must never hold up opening a product
  const res = await fetchApi<{ data?: any }>(`products/slug/${encodeURIComponent(params.slug)}`, IS_BUILD ? 60000 : 2500);
  const p = res?.data;
  if (!p) {
    return { title: `${nameFromSlug(params.slug)} — Fabric by the Metre`, alternates: { canonical: `/fabrics/${params.slug}` } };
  }
  const name = productDisplayName(p);
  const price = p.discountPrice || p.basePrice;
  const bits = [
    p.category?.name,
    p.width ? `${p.width}" wide` : null,
    p.pattern,
    Array.isArray(p.bestFor) && p.bestFor.length ? `ideal for ${p.bestFor.slice(0, 3).join(', ').toLowerCase()}` : null,
  ].filter(Boolean).join(' · ');
  const description = (p.description?.trim() ||
    `${name} fabric${price ? ` at ₹${price}/metre` : ''}. ${bits}. Sold by the metre in 0.5 m steps.`).slice(0, 160);
  const image = p.images?.find((i: any) => i.isMain)?.url || p.images?.[0]?.url;

  return {
    title: `${name} — ${p.category?.name ? `${p.category.name} ` : ''}Fabric by the Metre`,
    description,
    alternates: { canonical: `/fabrics/${p.slug}` },
    openGraph: {
      title: name,
      description,
      url: `${SITE_URL}/fabrics/${p.slug}`,
      type: 'website',
      ...(image ? { images: [{ url: image }] } : {}),
    },
  };
}

/** Product details for Google (price, stock, rating) so results can show them */
export default async function Layout({ children, params }: { children: React.ReactNode; params: { slug: string } }) {
  const res = await fetchApi<{ data?: any }>(`products/slug/${encodeURIComponent(params.slug)}`, IS_BUILD ? 60000 : 2500);
  const p = res?.data;
  const ld = p ? {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: productDisplayName(p),
    description: (p.description || '').slice(0, 500) || undefined,
    image: (p.images || []).filter((i: any) => !/\/raw[^/]*$/i.test(i.url || '')).slice(0, 4).map((i: any) => i.url),
    sku: p.rcsCode || p.id,
    brand: { '@type': 'Brand', name: 'RCS Fabrics' },
    category: p.category?.name,
    color: p.color,
    offers: {
      '@type': 'Offer',
      url: `${SITE_URL}/fabrics/${p.slug}`,
      priceCurrency: 'INR',
      price: Number(p.discountPrice || p.basePrice || 0),
      availability: (p.totalStock ?? 0) > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      itemCondition: 'https://schema.org/NewCondition',
      priceSpecification: { '@type': 'UnitPriceSpecification', price: Number(p.discountPrice || p.basePrice || 0), priceCurrency: 'INR', unitCode: 'MTR', unitText: 'metre' },
    },
    ...(p.ratingCount > 0 ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: Number(p.rating).toFixed(1), reviewCount: p.ratingCount } } : {}),
  } : null;
  return (
    <>
      {ld && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />}
      {children}
    </>
  );
}

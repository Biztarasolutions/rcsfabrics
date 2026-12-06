'use client';

import { onePerDesign } from '@/lib/utils';
import { track } from '@/lib/analytics';
import React, { Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { useQuery } from '@tanstack/react-query';
import { productApi } from '@/lib/api';
import ProductCard from '@/components/products/ProductCard';
import ProductFilters from '@/components/products/ProductFilters';
import { useHomepageData } from '@/hooks/useHomepageData';

const SORT_OPTIONS = [
  { value: 'featured', label: 'Featured' },
  { value: 'newest', label: 'Newest' },
  { value: 'price-asc', label: 'Price: Low to High' },
  { value: 'price-desc', label: 'Price: High to Low' },
];

function ProductsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [view, setView] = React.useState<'grid' | 'list'>('grid');

  const search = searchParams.get('search') || '';
  React.useEffect(() => { if (search) track('search', { search_term: search }); }, [search]);
  const category = searchParams.get('category') || '';
  const sort = searchParams.get('sort') || 'featured';
  const maxPrice = searchParams.get('maxPrice');
  const color = searchParams.get('color') || '';
  const pattern = searchParams.get('pattern') || '';
  const stretch = searchParams.get('stretch') || '';
  const inStock = searchParams.get('inStock') === '1';
  const page = searchParams.get('page') || '1';
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const { data: homepageData } = useHomepageData();
  const homepageCategories: any[] = homepageData?.categories || [];

  const { data, isLoading, isError } = useQuery({
    queryKey: ['products', { search, category, sort, maxPrice, color, pattern, stretch, inStock, page }],
    placeholderData: (prev: any) => prev, // keep showing results while a filter loads
    queryFn: () => productApi.getAll({
      search, category, sort,
      maxPrice: maxPrice ? Number(maxPrice) : undefined,
      color: color || undefined,
      pattern: pattern || undefined,
      stretch: stretch || undefined,
      inStock: inStock ? 1 : undefined,
      page: Number(page),
      limit: 12,
    }).then(res => res.data.data),
  });

  // one card per design (its other colours are dots on the card)
  const products = onePerDesign(data?.products || []);
  const pagination = data;

  // Update one or more URL filters at once (so they never overwrite each other)
  const updateParams = (patch: Record<string, string>) => {
    const params = new URLSearchParams(searchParams.toString());
    Object.entries(patch).forEach(([k, v]) => (v ? params.set(k, v) : params.delete(k)));
    if (!('page' in patch)) params.delete('page'); // reset page on filter change
    params.delete('minPrice');
    router.push(`/fabrics?${params.toString()}`, { scroll: false });
  };
  const updateParam = (key: string, value: string) => updateParams({ [key]: value });

  const split = (v: string) => (v ? v.split(',').filter(Boolean) : []);
  const filterValues = {
    category,
    color: split(color),
    pattern: split(pattern),
    stretch: split(stretch),
    maxPrice: maxPrice ? Number(maxPrice) : null,
    inStock,
  };
  const activeCount = (category ? 1 : 0) + filterValues.color.length + filterValues.pattern.length + filterValues.stretch.length + (maxPrice ? 1 : 0) + (inStock ? 1 : 0);

  // Selected filters, shown as removable chips above the grid
  const categoryName = (homepageCategories.find((c: any) => c.slug === category)?.name) || category;
  const without = (list: string[], v: string) => list.filter((x) => x !== v).join(',');
  const chips: { label: string; clear: Record<string, string> }[] = [
    ...(category ? [{ label: categoryName, clear: { category: '' } }] : []),
    ...filterValues.color.map((v) => ({ label: v, clear: { color: without(filterValues.color, v) } })),
    ...filterValues.pattern.map((v) => ({ label: v, clear: { pattern: without(filterValues.pattern, v) } })),
    ...filterValues.stretch.map((v) => ({ label: v, clear: { stretch: without(filterValues.stretch, v) } })),
    ...(maxPrice ? [{ label: `Up to ₹${maxPrice}/m`, clear: { maxPrice: '' } }] : []),
    ...(inStock ? [{ label: 'In stock', clear: { inStock: '' } }] : []),
  ];
  const clearAll = () => updateParams({ category: '', color: '', pattern: '', stretch: '', maxPrice: '', inStock: '' });
  const filters = <ProductFilters values={filterValues} facets={data?.facets} onChange={(p) => updateParams(p as Record<string, string>)} />;

  return (
    <div className="min-h-screen overflow-x-hidden bg-white dark:bg-dark-950">
      {/* Page Header */}
      <div className="border-b border-gray-100 bg-gradient-to-r from-gray-50 to-primary-50/30 dark:border-dark-800 dark:bg-dark-900">
        <div className="container-main py-8">
          <h1 className="font-display text-4xl font-bold text-gray-900 dark:text-white">
            {category ? category.charAt(0).toUpperCase() + category.slice(1) : 'All Fabrics'}
          </h1>
          {search && <p className="mt-1 text-gray-600 dark:text-gray-400">Results for "<strong>{search}</strong>"</p>}
          <p className="mt-1 text-sm text-gray-500">
            {isLoading ? 'Loading fabrics...' : `${pagination?.total || 0} fabrics available`}
          </p>
        </div>
      </div>

      <div className="container-main py-8">
        <div className="flex gap-8">
          {/* Sidebar Filters */}
          <aside className="hidden w-64 shrink-0 lg:block">{filters}</aside>

          {/* Mobile filter drawer */}
          {filtersOpen && (
            <div className="fixed inset-0 z-[90] lg:hidden" role="dialog" aria-modal="true" aria-label="Filters">
              <div className="absolute inset-0 bg-black/40" onClick={() => setFiltersOpen(false)} />
              <div className="absolute inset-x-0 bottom-0 flex max-h-[85vh] flex-col rounded-t-3xl bg-white shadow-2xl dark:bg-dark-900">
                <div className="mx-auto mt-2.5 h-1.5 w-10 rounded-full bg-gray-200 dark:bg-dark-600" aria-hidden="true" />
                <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3 dark:border-dark-700">
                  <p className="font-display text-xl text-gray-900 dark:text-white">Filters</p>
                  <button type="button" onClick={() => setFiltersOpen(false)} aria-label="Close filters" className="text-2xl leading-none text-gray-400">×</button>
                </div>
                <div className="flex-1 overflow-y-auto px-5 py-5">{filters}</div>
                <div className="flex gap-2 border-t border-gray-100 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] dark:border-dark-700">
                  {activeCount > 0 && <button type="button" onClick={clearAll} className="button-secondary px-4 py-3 text-sm">Clear all</button>}
                  <button type="button" onClick={() => setFiltersOpen(false)} className="button-primary flex-1 py-3">
                    Show {pagination?.total ?? 0} {pagination?.total === 1 ? 'fabric' : 'fabrics'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Main Content */}
          <div className="flex-1 min-w-0">
            {/* Toolbar */}
            <div className="mb-6 space-y-4">
              {/* Search */}
              <form onSubmit={(e) => { e.preventDefault(); const v = (e.currentTarget.elements.namedItem('q') as HTMLInputElement).value; updateParam('search', v); }}
                className="flex gap-2">
                <div className="relative flex-1">
                  <svg className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/>
                  </svg>
                  <input name="q" defaultValue={search} placeholder="Search fabrics..."
                    className="input-field !pl-10 py-2 text-sm w-full"/>
                </div>
                <button type="submit" className="button-primary px-5 py-2 text-sm">Search</button>
                {search && <button type="button" onClick={() => updateParam('search', '')} className="button-secondary px-4 py-2 text-sm">Clear</button>}
              </form>
              <div className="flex items-center justify-between gap-2 sm:gap-4">
              <p className="shrink-0 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">
                {isLoading ? '...' : products.length} {products.length === 1 ? 'fabric' : 'fabrics'}
                {category && <span className="ml-1">in <strong className="text-gray-700 dark:text-gray-300">{category}</strong></span>}
              </p>
              <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                <button type="button" onClick={() => setFiltersOpen(true)}
                  className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 lg:hidden dark:border-dark-700 dark:bg-dark-800 dark:text-gray-200">
                  Filters{activeCount > 0 && <span className="rounded-full bg-primary-700 px-1.5 text-xs text-white">{activeCount}</span>}
                </button>
                <select value={sort} onChange={(e) => updateParam('sort', e.target.value)} aria-label="Sort"
                  className="min-w-0 max-w-[9.5rem] rounded-xl sm:max-w-none border border-gray-200 bg-white px-3 py-2 text-sm dark:border-dark-700 dark:bg-dark-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500/20">
                  {SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                {/* Grid/list switch: tablets and up (phones always use the grid) */}
                <div className="hidden overflow-hidden rounded-xl border border-gray-200 dark:border-dark-700 sm:flex">
                  <button onClick={() => setView('grid')} className={`p-2 transition-colors ${view === 'grid' ? 'bg-primary-600 text-white' : 'bg-white text-gray-500 dark:bg-dark-800 dark:text-gray-400'}`} aria-label="Grid view">
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z"/></svg>
                  </button>
                  <button onClick={() => setView('list')} className={`p-2 transition-colors ${view === 'list' ? 'bg-primary-600 text-white' : 'bg-white text-gray-500 dark:bg-dark-800 dark:text-gray-400'}`} aria-label="List view">
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h16M4 18h16"/></svg>
                  </button>
                </div>
              </div>
              </div>
            </div>

            {chips.length > 0 && (
              <div className="-mt-2 mb-5 flex flex-wrap items-center gap-2">
                {chips.map((c) => (
                  <button key={c.label + JSON.stringify(c.clear)} type="button" onClick={() => updateParams(c.clear)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-primary-200 bg-primary-50 px-3 py-1.5 text-xs font-medium capitalize text-primary-800 hover:border-primary-400 dark:border-primary-900 dark:bg-primary-950/40 dark:text-primary-200"
                    aria-label={`Remove filter ${c.label}`}>
                    {c.label}<span aria-hidden="true" className="text-sm leading-none">×</span>
                  </button>
                ))}
                <button type="button" onClick={clearAll} className="px-2 py-1.5 text-xs font-semibold text-primary-700 underline-offset-2 hover:underline dark:text-primary-300">Clear all</button>
              </div>
            )}

            {/* Loading / Error States */}
            {isLoading && (
              <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 2xl:grid-cols-4">
                {[...Array(8)].map((_, i) => (
                  <div key={i} className="flex flex-col overflow-hidden rounded-2xl border border-gray-100 bg-white dark:border-dark-700 dark:bg-dark-800">
                    <div className="m-2 animate-pulse rounded-xl bg-gray-100 dark:bg-dark-700" style={{ aspectRatio: '4/3' }} />
                    <div className="p-4 space-y-3">
                      <div className="h-3 w-1/3 animate-pulse rounded bg-gray-200 dark:bg-dark-600" />
                      <div className="h-4 w-3/4 animate-pulse rounded bg-gray-200 dark:bg-dark-600" />
                      <div className="h-4 w-1/2 animate-pulse rounded bg-gray-200 dark:bg-dark-600" />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {isError && (
              <div className="py-24 text-center text-red-500">
                <p>Failed to load fabrics. Please try again later.</p>
              </div>
            )}

            {/* Products Grid */}
            {!isLoading && products.length === 0 ? (
              <>
                <div className="py-24 text-center">
                  <p className="text-6xl">🧵</p>
                  <h3 className="mt-4 text-xl font-semibold text-gray-900 dark:text-white">No fabrics found</h3>
                  <button onClick={() => router.push('/fabrics')} className="button-primary mt-6 px-6 py-3">Clear Filters</button>
                </div>
              </>
            ) : (
              <>
                <motion.div
                  className={view === 'grid' ? 'grid grid-cols-2 items-stretch gap-3 sm:gap-4 md:grid-cols-3 2xl:grid-cols-4' : 'flex flex-col gap-4'}
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
                  {products.map((product: any, i: number) => (
                    <motion.div key={product.id} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: i * 0.04 }} className="h-full">
                      <ProductCard product={product} priority={i < 4} />
                    </motion.div>
                  ))}
                </motion.div>

                {/* Pagination */}
                {pagination && pagination.pages > 1 && (
                  <div className="mt-12 flex justify-center gap-2">
                    {[...Array(pagination.pages)].map((_, i) => (
                      <button key={i} onClick={() => updateParam('page', String(i + 1))}
                        className={`h-10 w-10 rounded-xl font-semibold transition-colors ${Number(page) === i + 1 ? 'bg-primary-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50 dark:bg-dark-800 dark:text-gray-400 dark:hover:bg-dark-700 border border-gray-100 dark:border-dark-700'}`}>
                        {i + 1}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function ProductsPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-2 border-primary-600 border-t-transparent"/></div>}>
      <ProductsContent />
    </Suspense>
  );
}

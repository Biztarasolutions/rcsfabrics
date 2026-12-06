'use client';

import { onePerDesign } from '@/lib/utils';
import React from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { useHomepageData } from '@/hooks/useHomepageData';
import ProductCard from './ProductCard';

const container = { hidden: {}, show: { transition: { staggerChildren: 0.04 } } };
const item = { hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0, transition: { duration: 0.25 } } };

export default function FeaturedProducts({ header }: { header?: React.ReactNode }) {
  const { data: homepageData, isLoading, isError } = useHomepageData();
  const products = homepageData?.featured || [];

  // Hide the whole section when no product is marked featured (instead of an empty block)
  if (!isLoading && (isError || products.length === 0)) return null;

  return (
    <section className="py-16 lg:py-24">
      <div className="container-main">
        {header}
    <div className="mt-12">
      {isLoading ? (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="aspect-[4/5] animate-pulse rounded-2xl bg-gray-100 dark:bg-dark-800" />
          ))}
        </div>
      ) : (
        <motion.div variants={container} initial="hidden" whileInView="show" viewport={{ once: true }}
          className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {onePerDesign(products).map((product: any, i: number) => (
            <motion.div key={product.id} variants={item}>
              <ProductCard product={product} priority={i < 4} />
            </motion.div>
          ))}
        </motion.div>
      )}
      <div className="mt-10 text-center">
        <Link href="/fabrics" className="button-secondary inline-flex items-center gap-2 px-8 py-3">
          View All Fabrics
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 8l4 4m0 0l-4 4m4-4H3"/>
          </svg>
        </Link>
      </div>
    </div>
      </div>
    </section>
  );
}

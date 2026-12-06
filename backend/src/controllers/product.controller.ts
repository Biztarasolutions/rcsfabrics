import { Request, Response } from 'express';
import { prisma } from '@/index';
import { AuthRequest, ApiResponse } from '@/types';
import { parsePagination, createPaginationMeta } from '@/utils/pagination.util';
import { ApiError } from '@/middleware/errorHandler';
import { getDriveImageStream } from '@/utils/googleDrive.util';
import { notifyReview } from '@/services/reviewNotifications';

export const createReview = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { productId } = req.params;
    const { rating, title, comment } = req.body;
    const userId = req.userId!;

    if (!rating || rating < 1 || rating > 5) {
      res.status(400).json({ success: false, message: 'Rating must be between 1 and 5' });
      return;
    }

    const existed = await prisma.review.findUnique({ where: { productId_userId: { productId, userId } }, select: { id: true } });
    const review = await prisma.review.upsert({
      where: { productId_userId: { productId, userId } },
      create: { productId, userId, rating: Number(rating), title, comment },
      update: { rating: Number(rating), title, comment },
      include: { user: { select: { firstName: true, lastName: true } } },
    });

    // Recalculate product rating
    const agg = await prisma.review.aggregate({ where: { productId }, _avg: { rating: true }, _count: true });
    await prisma.product.update({
      where: { id: productId },
      data: { rating: agg._avg.rating || 0, ratingCount: agg._count },
    });

    // Thank-you email to the customer and a copy to support@ (not awaited: never slows the page)
    void notifyReview(review.id, !!existed);

    res.status(201).json({ success: true, data: review });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Simple LRU cache for image buffers
const imageCache = new Map<string, { buffer: Buffer, contentType: string }>();
const CACHE_LIMIT = 200;

// Shown to customers only when active AND it has at least one photo
// (a product whose Google Drive photos haven't synced yet stays hidden).
// Shown in the shop: live and has photos. (Deleted/archived products are always inactive:
// Live / Make live skip them, and the product page refuses them too.)
const VISIBLE = { isActive: true, images: { some: {} } } as const;

/**
 * Adds every live colour of the same design to each product (for the colour dots on cards),
 * plus a best-seller flag from real orders.
 */
async function withVariants<T extends { id: string; styleCode: string | null }>(products: T[]) {
  if (!products.length) return products;
  const styles = [...new Set(products.map((p) => p.styleCode).filter(Boolean))] as string[];
  const ids = products.map((p) => p.id);
  const [siblings, sold] = await Promise.all([
    styles.length
      ? prisma.product.findMany({
          where: { ...VISIBLE, styleCode: { in: styles } },
          orderBy: { createdAt: 'asc' },
          select: {
            id: true, slug: true, styleCode: true, color: true, basePrice: true, discountPrice: true,
            totalStock: true, isNew: true, minOrderQty: true, sellMode: true, fixedLength: true,
            colors: { select: { hexCode: true }, take: 1 },
            images: { orderBy: [{ isMain: 'desc' }, { order: 'asc' }], take: 6, select: { id: true, url: true, isMain: true, order: true } },
          },
        })
      : [],
    prisma.orderItem.groupBy({ by: ['productId'], where: { productId: { in: ids } }, _count: { productId: true } }),
  ]);
  const byStyle = new Map<string, typeof siblings>();
  for (const v of siblings) {
    const list = byStyle.get(v.styleCode!) || [];
    list.push(v);
    byStyle.set(v.styleCode!, list);
  }
  const soldCount = new Map(sold.map((r) => [r.productId, r._count.productId]));
  return products.map((p) => ({
    ...p,
    variants: p.styleCode ? (byStyle.get(p.styleCode) || []).map((v) => ({ ...v, hexCode: v.colors[0]?.hexCode || null, colors: undefined })) : [],
    isBestSeller: (soldCount.get(p.id) || 0) >= 2,
  }));
}

/** Latest happy reviews with a comment, for the home page (shown only when there are enough) */
export const getLatestReviews = async (_req: Request, res: Response): Promise<void> => {
  try {
    const reviews = await prisma.review.findMany({
      where: { rating: { gte: 4 }, comment: { not: null }, product: { isActive: true } },
      orderBy: { createdAt: 'desc' },
      take: 6,
      select: {
        id: true, rating: true, title: true, comment: true, createdAt: true,
        user: { select: { firstName: true, lastName: true } },
        product: { select: { name: true, slug: true, color: true, images: { where: { isMain: true }, take: 1, select: { url: true } } } },
      },
    });
    res.json({
      success: true,
      data: reviews
        .filter((r) => (r.comment || '').trim().length >= 10)
        .map((r) => ({
          id: r.id, rating: r.rating, title: r.title, comment: r.comment, createdAt: r.createdAt,
          name: [r.user?.firstName, r.user?.lastName ? `${r.user.lastName[0]}.` : ''].filter(Boolean).join(' ') || 'Customer',
          product: { name: r.product.name, slug: r.product.slug, color: r.product.color, image: r.product.images[0]?.url || null },
        })),
    });
  } catch {
    res.json({ success: true, data: [] });
  }
};

export const getProducts = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const { category, search, page, limit, sort, color, pattern, stretch, minPrice, maxPrice, inStock } = req.query;

    const { page: parsedPage, limit: parsedLimit, skip } = parsePagination(
      page as string,
      limit as string
    );

    // Build filter
    const where: any = { ...VISIBLE };
    const and: any[] = [];

    if (category) {
      where.category = {
        slug: category,
      };
    }

    if (search) {
      where.OR = [
        { name: { contains: search as string, mode: 'insensitive' } },
        { description: { contains: search as string, mode: 'insensitive' } },
        { color: { contains: search as string, mode: 'insensitive' } },
        { pattern: { contains: search as string, mode: 'insensitive' } },
      ];
    }

    // Base for the filter options shown in the sidebar (category + search only)
    const facetWhere = { ...where };

    // Colour / pattern / stretch: comma-separated lists, case-insensitive exact match
    const list = (v: unknown) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20);
    const anyOf = (field: string, values: string[]) =>
      values.length ? and.push({ OR: values.map((v) => ({ [field]: { equals: v, mode: 'insensitive' } })) }) : null;
    anyOf('color', list(color));
    anyOf('pattern', list(pattern));
    anyOf('stretchability', list(stretch));

    // Price per metre, using the sale price when there is one
    const min = minPrice !== undefined && minPrice !== '' ? Number(minPrice) : NaN;
    const max = maxPrice !== undefined && maxPrice !== '' ? Number(maxPrice) : NaN;
    if (Number.isFinite(min) || Number.isFinite(max)) {
      const range: any = {};
      if (Number.isFinite(min)) range.gte = min;
      if (Number.isFinite(max)) range.lte = max;
      and.push({ OR: [{ discountPrice: { not: null, ...range } }, { discountPrice: null, basePrice: range }] });
    }
    // Availability: only fabrics with stock left
    if (inStock === '1' || inStock === 'true') and.push({ totalStock: { gt: 0 } });
    if (and.length) where.AND = and;

    // Build sort
    const orderBy: any = {};
    if (sort === 'price_asc' || sort === 'price-asc') {
      orderBy.basePrice = 'asc';
    } else if (sort === 'price_desc' || sort === 'price-desc') {
      orderBy.basePrice = 'desc';
    } else if (sort === 'newest') {
      orderBy.createdAt = 'desc';
    } else if (sort === 'rating') {
      orderBy.rating = 'desc';
    } else {
      orderBy.createdAt = 'desc';
    }
    const order = sort === 'featured' || !sort ? [{ isFeatured: 'desc' as const }, { createdAt: 'desc' as const }] : orderBy;

    const [products, total] = await Promise.all([
      prisma.product.findMany({
        where,
        orderBy: order,
        skip,
        take: parsedLimit,
        include: {
          // a few photos per card so customers can swipe (main photo first)
          images: { orderBy: [{ isMain: 'desc' }, { order: 'asc' }], take: 6 },
          category: {
            select: { name: true, slug: true },
          },
        },
      }),
      prisma.product.count({ where }),
    ]);

    // Filter options that actually exist (for the current category / search)
    const facetRows = await prisma.product.findMany({
      where: facetWhere,
      select: { color: true, pattern: true, stretchability: true, basePrice: true, discountPrice: true },
    });
    const uniq = (vals: (string | null | undefined)[]) =>
      Array.from(new Map(vals.filter((v): v is string => !!v && !!v.trim() && !/^(standard|n\/a|none)$/i.test(v.trim()))
        .map((v) => [v.trim().toLowerCase(), v.trim()])).values()).sort((x, y) => x.localeCompare(y));
    const facets = {
      colors: uniq(facetRows.map((r) => r.color)),
      patterns: uniq(facetRows.map((r) => r.pattern)),
      stretch: uniq(facetRows.map((r) => r.stretchability)),
      maxPrice: Math.ceil(Math.max(0, ...facetRows.map((r) => r.discountPrice ?? r.basePrice)) / 50) * 50,
    };

    const meta = createPaginationMeta(total, parsedPage, parsedLimit);

    res.json({
      success: true,
      message: 'Products retrieved successfully',
      data: {
        products: await withVariants(products),
        ...meta,
        facets,
      },
      statusCode: 200,
    } as ApiResponse);
  } catch (error) {
    console.error('Error in getProducts:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve products',
      statusCode: 500,
    } as ApiResponse);
  }
};

export const getProductById = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const { id } = req.params;

    const product = await prisma.product.findUnique({
      where: { id },
      include: {
        images: true,
        category: {
          select: { name: true, slug: true },
        },
        reviews: {
          include: {
            user: {
              select: { firstName: true, lastName: true, avatar: true },
            },
          },
          take: 5,
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!product || !product.isActive || product.images.length === 0 || (product.sku || '').startsWith('ARCHIVED-')) {
      throw new ApiError(404, 'Product not found');
    }

    res.json({
      success: true,
      message: 'Product retrieved successfully',
      data: product,
      statusCode: 200,
    } as ApiResponse);
  } catch (error) {
    if (error instanceof ApiError) {
      res.status(error.statusCode).json({
        success: false,
        message: error.message,
        statusCode: error.statusCode,
      } as ApiResponse);
    } else {
      res.status(500).json({
        success: false,
        message: 'Internal server error',
        statusCode: 500,
      } as ApiResponse);
    }
  }
};

export const getProductBySlug = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const { slug } = req.params;

    const product = await prisma.product.findUnique({
      where: { slug },
      include: {
        images: true,
        category: {
          select: { name: true, slug: true, description: true, shortLine: true, material: true, washCare: true, bestFor: true, properties: true },
        },
        reviews: {
          include: {
            user: {
              select: { firstName: true, lastName: true },
            },
          },
          take: 10,
          orderBy: { createdAt: 'desc' },
        },
        _count: {
          select: { reviews: true },
        },
      },
    });

    if (!product || !product.isActive || product.images.length === 0) {
      throw new ApiError(404, 'Product not found');
    }

    res.json({
      success: true,
      message: 'Product retrieved successfully',
      data: product,
      statusCode: 200,
    } as ApiResponse);
  } catch (error) {
    if (error instanceof ApiError) {
      res.status(error.statusCode).json({
        success: false,
        message: error.message,
        statusCode: error.statusCode,
      } as ApiResponse);
    } else {
      res.status(500).json({
        success: false,
        message: 'Internal server error',
        statusCode: 500,
      } as ApiResponse);
    }
  }
};

export const getFeaturedProducts = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const { limit = '8' } = req.query;

    const products = await prisma.product.findMany({
      where: {
        ...VISIBLE,
        isFeatured: true,
      },
      take: parseInt(limit as string),
      include: {
        images: {
          where: { isMain: true },
          take: 1,
        },
        category: {
          select: { name: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json({
      success: true,
      message: 'Featured products retrieved',
      data: products,
      statusCode: 200,
    } as ApiResponse);
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve featured products',
      statusCode: 500,
    } as ApiResponse);
  }
};

export const getNewArrivals = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const { limit = '8' } = req.query;

    const products = await prisma.product.findMany({
      where: { ...VISIBLE },
      take: parseInt(limit as string),
      include: {
        images: {
          where: { isMain: true },
          take: 1,
        },
        category: {
          select: { name: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json({
      success: true,
      message: 'New arrivals retrieved',
      data: products,
      statusCode: 200,
    } as ApiResponse);
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve new arrivals',
      statusCode: 500,
    } as ApiResponse);
  }
};

/**
 * Batch endpoint to fetch multiple data points for homepage
 * Reduces number of API calls from 5+ to 1
 */
export const getHomepageData = async (
  _req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const limit = 8;

    // Fetch all data in parallel
    const [featured, newArrivals, bestSellers, categories, banners] = await Promise.all([
      // Featured products
      prisma.product.findMany({
        where: { ...VISIBLE, isFeatured: true },
        take: limit,
        include: {
          images: { orderBy: [{ isMain: 'desc' }, { order: 'asc' }], take: 6 },
          category: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      // New arrivals
      prisma.product.findMany({
        where: { ...VISIBLE },
        take: limit,
        include: {
          images: { orderBy: [{ isMain: 'desc' }, { order: 'asc' }], take: 6 },
          category: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      // Best sellers (products with most sales)
      prisma.product.findMany({
        where: { ...VISIBLE, orderItems: { some: {} } }, // only products that have actually sold
        take: limit,
        include: {
          images: { orderBy: [{ isMain: 'desc' }, { order: 'asc' }], take: 6 },
          category: { select: { name: true } },
        },
        orderBy: { orderItems: { _count: 'desc' } },
      }),
      // Active categories
      // Only categories that actually have products on sale — empty ones are hidden
      prisma.category.findMany({
        where: { isActive: true, products: { some: VISIBLE } },
        select: {
          id: true,
          name: true,
          slug: true,
          image: true,
          imageUrl: true,
          _count: { select: { products: { where: VISIBLE } } },
          // Newest product's main photo — used as the cover when the category has no image
          products: {
            where: VISIBLE,
            take: 1,
            orderBy: { createdAt: 'desc' },
            select: { images: { where: { isMain: true }, take: 1, select: { url: true } } },
          },
        },
        orderBy: { order: 'asc' },
      }),
      // Active banners for the hero carousel
      prisma.banner.findMany({
        where: { isActive: true },
        orderBy: { order: 'asc' },
      }),
    ]);

    res.json({
      success: true,
      message: 'Homepage data retrieved',
      data: {
        featured: await withVariants(featured),
        newArrivals: await withVariants(newArrivals),
        bestSellers: await withVariants(bestSellers),
        categories: categories.map(({ products, _count, ...c }) => ({
          ...c,
          productCount: _count.products,
          coverImage: products[0]?.images[0]?.url || null,
        })),
        banners,
      },
      statusCode: 200,
    } as ApiResponse);
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve homepage data',
      statusCode: 500,
    } as ApiResponse);
  }
};

/**
 * Public proxy endpoint to stream images from Google Drive securely
 */
export const proxyProductImage = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const { fileId } = req.params;
    if (!fileId) {
      throw new ApiError(400, 'File ID is required');
    }

    // Crucial for cross-origin image rendering in browsers when Helmet is enabled
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    // Set cache headers to avoid hitting Google Drive API repeatedly
    res.setHeader('Cache-Control', 'public, max-age=2592000, stale-while-revalidate=86400'); // 30 days

    if (imageCache.has(fileId)) {
      const cached = imageCache.get(fileId)!;
      // move to end to simulate LRU
      imageCache.delete(fileId);
      imageCache.set(fileId, cached);
      
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Content-Length', cached.buffer.length);
      res.send(cached.buffer);
      return;
    }

    // Call the drive utility to get the stream
    const driveRes = await getDriveImageStream(fileId);
    
    // Set headers from the Google Drive response
    const contentType = driveRes.headers['content-type'] || 'image/jpeg';
    res.setHeader('Content-Type', contentType);
    
    const contentLength = driveRes.headers['content-length'];
    if (contentLength) {
      res.setHeader('Content-Length', contentLength);
    }
    
    // Cache the stream data
    const chunks: Buffer[] = [];
    driveRes.data.on('data', (chunk: Buffer) => chunks.push(chunk));
    driveRes.data.on('end', () => {
      const buffer = Buffer.concat(chunks);
      if (imageCache.size >= CACHE_LIMIT) {
         const firstKey = imageCache.keys().next().value;
         if (firstKey) imageCache.delete(firstKey);
      }
      imageCache.set(fileId, { buffer, contentType });
    });

    // Pipe the stream to res
    (driveRes.data as any).pipe(res);
  } catch (error: any) {
    console.error('Error proxying Google Drive image:', error);
    res.status(404).send(`Image not found or access denied: ${error.message}`);
  }
};

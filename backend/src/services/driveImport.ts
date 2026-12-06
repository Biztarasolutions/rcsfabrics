import { prisma } from '@/index';
import { listAllFolders, folderHasFabricPhotos, folderUrlFromId, extractFolderId } from '@/utils/googleDrive.util';
import { buildProductCode, buildStyleCode, cleanDesignName, generateSlug } from '@/utils/string.util';
import { properCase } from '@/services/rcsCode';
import { hexForColour } from '@/utils/colourHex';

type Cat = { id: string; name: string };
export interface ParsedFolder { name: string; color: string; categoryId: string; categoryName: string; code: number | null }

const norm = (s?: string | null) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Product folder inside a category folder → name + colour, written properly:
 *   "Polka Dot-White", "polka dot - white", "polka dot, white"  →  "Polka Dot" / "White"
 * The colour is the part after the LAST comma (or, if there is no comma, the last hyphen).
 */
export const parseProductFolder = (folderName: string, cat: Cat): ParsedFolder | null => {
  const raw = folderName.trim();
  const sep = raw.includes(',') ? ',' : '-';
  const at = raw.lastIndexOf(sep);
  if (at <= 0 || at === raw.length - 1) return null;
  // old folder names like "P10005-French Chantilly-Lace-Beige" still give "French Chantilly"
  const name = properCase(cleanDesignName(raw.slice(0, at).replace(/[-,]+$/, ''), cat.name));
  const color = properCase(raw.slice(at + 1).replace(/^[-,]+/, ''));
  if (!name || !color) return null;
  return { name, color, categoryId: cat.id, categoryName: cat.name.trim(), code: null };
};

/** Older structure, still understood: "P10001-Polka Dot-Satin-White" */
export const parseCodedFolder = (folderName: string, categories: Cat[]): ParsedFolder | null => {
  const m = folderName.trim().match(/^P(\d+)-(.+)$/i);
  if (!m) return null;
  const rest = m[2];
  const cats = [...categories].sort((a, b) => b.name.length - a.name.length);
  for (const c of cats) {
    const marker = `-${c.name.trim().toLowerCase()}-`;
    const at = rest.toLowerCase().lastIndexOf(marker);
    if (at <= 0) continue;
    const name = rest.slice(0, at).trim();
    const color = rest.slice(at + marker.length).trim();
    if (name && color) return { name: properCase(name), color: properCase(color), categoryId: c.id, categoryName: c.name.trim(), code: Number(m[1]) };
  }
  return null;
};

export interface ImportResult {
  created: string[];
  /** new colours of a design already in the shop: added with that design's details (price, width …) */
  newColours: string[];
  /** fabrics that already existed: linked to their Drive folder so the photo refresh picks up new pictures */
  updated: string[];
  /** product ids of those, for the photo refresh */
  updatedIds: string[];
  waitingForPhotos: string[];
  notUnderstood: string[];
}

/**
 * Photoshoot structure:  <Category folder, e.g. "Satin"> / <"Name-Colour" folder> / Fabric-1, Fabric-2, …
 * Every product folder with finished Fabric photos that is not in the shop yet becomes a DRAFT:
 * hidden from customers, name / category / colour / description filled in, price · width · stock left empty.
 * Run by the admin from Admin → Products → Import from Drive.
 */
export const importFabricsFromDrive = async (limit = 40): Promise<ImportResult> => {
  const [folders, categories, products] = await Promise.all([
    listAllFolders(),
    prisma.category.findMany({ select: { id: true, name: true, description: true, bestFor: true, properties: true } }),
    // archived products (removed by the admin) don't block a fresh import
    prisma.product.findMany({
      where: { OR: [{ sku: null }, { NOT: { sku: { startsWith: 'ARCHIVED-' } } }] },
      select: { id: true, productCode: true, slug: true, name: true, categoryId: true, color: true, folderUrl: true, isActive: true, colors: { select: { id: true, folderUrl: true } } },
    }),
  ]);

  const catByName = new Map(categories.map((c) => [norm(c.name), c]));
  const catFolders = new Map<string, Cat>(); // folder id → category
  for (const f of folders) {
    const c = catByName.get(norm(f.name));
    if (c) catFolders.set(f.id, c);
  }

  // ---- Does this fabric already exist? -------------------------------------------------
  // 1) a product already linked to this very Drive folder, or
  // 2) same category + same name + same colour, compared loosely: letter case, spaces, hyphens,
  //    old P-numbers, a repeated category word ("Polka Dot Poplin" in Poplin = "Polka Dot"), grey/gray.
  const catName = new Map(categories.map((c) => [c.id, norm(c.name)]));
  const compact = (s: string) => norm(s).replace(/\bgrey\b/g, 'gray').replace(/[^a-z0-9]+/g, '');
  const baseName = (name: string, categoryId: string) => {
    const c = catName.get(categoryId) || '';
    let n = norm(cleanDesignName(name, c));
    if (c && n.endsWith(` ${c}`)) n = n.slice(0, -c.length - 1);
    return compact(n);
  };
  const keyOf = (name: string, categoryId: string, color: string) => `${categoryId}|${baseName(name, categoryId)}|${compact(color)}`;
  const byKey = new Map<string, (typeof products)[number]>();
  const byFolder = new Map<string, (typeof products)[number]>();
  for (const p of products) {
    byKey.set(keyOf(p.name, p.categoryId, p.color), p);
    for (const u of [p.folderUrl, ...p.colors.map((c) => c.folderUrl)]) {
      const fid = u ? extractFolderId(u) : null;
      if (fid) byFolder.set(fid, p);
    }
  }
  const slugs = new Set(products.map((p) => p.slug));
  // Same design (category + name), any colour — a live one first — to copy details from
  const byDesign = new Map<string, (typeof products)[number]>();
  for (const p of products) {
    const k = `${p.categoryId}|${baseName(p.name, p.categoryId)}`;
    const cur = byDesign.get(k);
    if (!cur || (!cur.isActive && p.isActive)) byDesign.set(k, p);
  }
  const result: ImportResult = { created: [], newColours: [], updated: [], updatedIds: [], waitingForPhotos: [], notUnderstood: [] };
  const seenKeys = new Set<string>();

  for (const f of folders) {
    if (result.created.length >= limit) break;
    const parentCat = f.parents.map((id) => catFolders.get(id)).find(Boolean);
    let parsed: ParsedFolder | null = null;
    if (parentCat) {
      parsed = parseProductFolder(f.name, parentCat);
      if (!parsed) { result.notUnderstood.push(`${parentCat.name} / ${f.name}`); continue; }
    } else if (/^P\d+-/i.test(f.name)) {
      parsed = parseCodedFolder(f.name, categories);
      if (!parsed) continue;
    } else continue;

    const key = keyOf(parsed.name, parsed.categoryId, parsed.color);
    const productCode = buildProductCode(parsed.name, parsed.categoryName, parsed.color, parsed.code);
    if (seenKeys.has(key)) continue; // the same fabric twice in Drive: only the first folder counts
    seenKeys.add(key);

    // Already in the shop → don't add it again; just link this folder so its new photos are pulled
    // (a folder link only counts within the same category — Poplin and Satin can share folder names)
    const linkedHere = byFolder.get(f.id);
    const existing = (linkedHere && linkedHere.categoryId === parsed.categoryId ? linkedHere : undefined) || byKey.get(key) || (await prisma.product.findFirst({
      where: {
        categoryId: parsed.categoryId,
        color: { equals: parsed.color, mode: 'insensitive' },
        name: { in: [parsed.name, `${parsed.name} ${parsed.categoryName}`], mode: 'insensitive' },
        OR: [{ sku: null }, { NOT: { sku: { startsWith: 'ARCHIVED-' } } }],
      },
      select: { id: true, productCode: true, slug: true, name: true, categoryId: true, color: true, folderUrl: true, colors: { select: { id: true, folderUrl: true } } },
    }));
    if (existing) {
      const url = folderUrlFromId(f.id);
      const linked = [existing.folderUrl, ...existing.colors.map((c) => c.folderUrl)].some((u) => u && extractFolderId(u) === f.id);
      if (!linked) {
        await prisma.product.update({ where: { id: existing.id }, data: { folderUrl: url } });
        if (existing.colors[0]) await prisma.productColor.update({ where: { id: existing.colors[0].id }, data: { folderUrl: url } });
      }
      result.updated.push(`${existing.name} (${existing.color})`);
      result.updatedIds.push(existing.id);
      continue;
    }

    if (!(await folderHasFabricPhotos(f.id))) { result.waitingForPhotos.push(f.name); continue; }

    const folderUrl = folderUrlFromId(f.id);
    const sibling = byDesign.get(`${parsed.categoryId}|${baseName(parsed.name, parsed.categoryId)}`);

    if (sibling) {
      // A new colour of a design that is already in the shop: copy its details and add it straight away
      const src = await prisma.product.findUnique({ where: { id: sibling.id } });
      if (src) {
        const code = buildProductCode(src.name, parsed.categoryName, parsed.color, null);
        let slug = generateSlug(code);
        if (slugs.has(slug)) slug = `${slug}-${Date.now().toString(36)}`;
        const live = src.isActive && !src.isDraft;
        await prisma.product.create({
          data: {
            name: src.name,                 // same name → grouped with its other colours
            styleCode: src.styleCode,
            slug,
            categoryId: src.categoryId,
            productCode: code,
            color: parsed.color,
            description: src.description,
            basePrice: src.basePrice,
            discountPrice: src.discountPrice,
            discountPercent: src.discountPercent,
            discountType: src.discountType,
            discountValue: src.discountValue,
            width: src.width,
            pattern: src.pattern,
            occasion: src.occasion,
            stretchability: src.stretchability,
            minOrderQty: src.minOrderQty,
            bestFor: src.bestFor,
            properties: src.properties,
            totalStock: 0,                  // stock is per colour: set it in Admin
            isActive: live,
            isDraft: src.isDraft,
            isNew: true,
            folderUrl,
            colors: { create: [{ name: parsed.color, hexCode: hexForColour(parsed.color), productCode: code, folderUrl }] },
          },
        });
        slugs.add(slug);
        result.newColours.push(`${src.name} (${parsed.color}) · ${parsed.categoryName}${live ? ' — live' : ''}`);
        continue;
      }
    }

    const slug = generateSlug(productCode);
    if (slugs.has(slug)) continue;
    const cat = categories.find((c) => c.id === parsed!.categoryId)!;
    await prisma.product.create({
      data: {
        name: parsed.name,
        slug,
        categoryId: parsed.categoryId,
        code: parsed.code,
        styleCode: buildStyleCode(parsed.name, parsed.categoryName, parsed.code),
        productCode,
        color: parsed.color,
        // category information
        description: cat.description || null,
        bestFor: cat.bestFor || [],
        properties: cat.properties || [],
        // for the admin to fill in
        basePrice: 0,
        width: 0,
        pattern: '',
        stretchability: 'Non-Stretch',
        totalStock: 0,
        isActive: false,
        isDraft: true,
        folderUrl,
        colors: { create: [{ name: parsed.color, hexCode: hexForColour(parsed.color), productCode, folderUrl }] },
      },
    });
    slugs.add(slug);
    result.created.push(`${parsed.name} (${parsed.color}) · ${parsed.categoryName}`);
  }
  // Swatches still at the placeholder grey get a colour from their name
  const grey = await prisma.productColor.findMany({ where: { hexCode: { in: ['#cccccc', '#CCCCCC', '#000000'] } }, select: { id: true, name: true, productId: true } });
  for (const c of grey) {
    const hex = hexForColour(c.name);
    if (hex !== '#CCCCCC') await prisma.productColor.update({ where: { id: c.id }, data: { hexCode: hex } });
  }
  return result;
};

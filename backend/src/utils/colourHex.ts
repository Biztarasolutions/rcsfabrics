/**
 * Colour name → swatch colour, for fabrics added by Import.
 * Fabric shade names first (sage green, dusty blue, mauve …), then common colour words.
 * Admin can always change the swatch in Edit.
 */
const SHADES: Record<string, string> = {
  // whites & neutrals
  'white': '#FFFFFF', 'off white': '#F4F1E8', 'milky white': '#F7F3EA', 'ivory': '#FFFDF0', 'cream': '#F6EFD9',
  'pearl': '#EFEAE0', 'beige': '#E3D3B5', 'light warm beige': '#E8D8BE', 'warm beige': '#DCC5A1', 'nude': '#E3BC9A',
  'sand': '#D8C29D', 'khaki': '#C3B091', 'camel': '#C19A6B', 'tan': '#D2B48C', 'taupe': '#8B7D6B', 'champagne': '#F1DDB7',
  'grey': '#9A9A9A', 'gray': '#9A9A9A', 'light grey': '#C8C8C8', 'light gray': '#C8C8C8', 'dark grey': '#555555',
  'dark gray': '#555555', 'charcoal': '#36454F', 'silver': '#C0C0C0', 'black': '#111111',
  // browns
  'brown': '#7B4B2A', 'chocolate': '#5C3317', 'coffee': '#6F4E37', 'rust': '#B7410E', 'copper': '#B87333',
  'mustard': '#D4A017', 'ochre': '#CC7722', 'gold': '#C9A24E', 'golden': '#C9A24E',
  // reds & pinks
  'red': '#C62828', 'maroon': '#800000', 'wine': '#722F37', 'burgundy': '#6B1219', 'cherry': '#990F02',
  'coral': '#FF7F50', 'peach': '#F5B895', 'salmon': '#FA8072', 'pink': '#F4A7B9', 'baby pink': '#F8C8D4',
  'light pink': '#F8CDD6', 'blush': '#E8B4B8', 'blush pink': '#E8B4B8', 'rose': '#E0707F', 'dusty pink': '#D4A5A5',
  'mauve pink': '#C99AAE', 'onion pink': '#E3A6A6', 'rani pink': '#E0218A', 'hot pink': '#FF69B4', 'magenta': '#C2185B',
  'fuchsia': '#C2185B',
  // purples
  'mauve': '#B784A7', 'muted mauve': '#A98B98', 'lavender': '#C8B6E2', 'lilac': '#C8A2C8', 'purple': '#6A3D9A',
  'violet': '#7F00FF', 'plum': '#8E4585', 'orchid': '#DA70D6',
  // oranges & yellows
  'orange': '#F57C00', 'tangerine': '#F28500', 'yellow': '#F9D71C', 'lemon': '#FFF44F', 'lemon yellow': '#FFF44F',
  'butter': '#F5E6A8', 'butter yellow': '#F5E6A8',
  // greens
  'green': '#2E7D32', 'sage': '#9CAF88', 'sage green': '#9CAF88', 'mint': '#98D8C8', 'mint green': '#98D8C8',
  'pista': '#B5D99C', 'pista green': '#B5D99C', 'olive': '#708238', 'olive green': '#708238', 'bottle green': '#006A4E',
  'emerald': '#2E8B57', 'emerald green': '#2E8B57', 'teal': '#008080', 'sea green': '#2E8B57', 'parrot green': '#5CB82E',
  'mehendi': '#6B8E23', 'mehendi green': '#6B8E23', 'lime': '#9ACD32',
  // blues
  'blue': '#1E5AA8', 'light blue': '#A7C7E7', 'sky blue': '#87CEEB', 'baby blue': '#A9CCE3', 'powder blue': '#B0E0E6',
  'dusty blue': '#7C98AB', 'steel blue': '#4682B4', 'royal blue': '#2B4BA8', 'cobalt': '#0047AB', 'navy': '#1F2A44',
  'navy blue': '#1F2A44', 'denim': '#3B5F8A', 'turquoise': '#40B5AD', 'aqua': '#7FDBDA', 'firozi': '#30B5B0',
  'peacock': '#00626F', 'peacock blue': '#00626F', 'indigo': '#3F3D7A',
};

export function hexForColour(name?: string | null): string {
  const n = String(name || '').trim().toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').replace(/grey/g, 'grey');
  if (!n) return '#CCCCCC';
  if (SHADES[n]) return SHADES[n];
  // "Light Sage Green" → try the longest known ending: "sage green", then "green"
  const words = n.split(' ');
  for (let i = 1; i < words.length; i++) {
    const tail = words.slice(i).join(' ');
    if (SHADES[tail]) return SHADES[tail];
  }
  for (const w of words) if (SHADES[w]) return SHADES[w];
  return '#CCCCCC';
}

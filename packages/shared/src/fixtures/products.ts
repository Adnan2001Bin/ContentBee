/* Demo fixtures: Fashion Store (generated from the approved F2 wireframe data, design/wireframes/assets/mock.js).
   All names, handles, numbers and links are fictional. Times are workspace wall times (America/Chicago). */
import type { Product } from "../types";
import { samplePhotoMedia } from "./sample-photos";

/** 12 products, 2 out of stock; prices in the workspace currency. */
export const products: Product[] = [
  {
    id: "p1",
    name: "Floral Maxi Dress",
    category: "Dress",
    price: 89,
    sizes: "S–XL",
    stock: 18,
    color: "#F28C7A",
    shape: "maxi",
    tags: ["floral", "coral", "summer"]
  },
  {
    id: "p2",
    name: "Breezy Cotton Tunic",
    category: "Top",
    price: 54,
    sizes: "S–XL",
    stock: 32,
    color: "#7CC6A4",
    shape: "tunic",
    tags: ["cotton", "mint", "office"]
  },
  {
    id: "p3",
    name: "Cotton Printed Scarf",
    category: "Scarf",
    price: 24,
    sizes: "One size",
    stock: 46,
    color: "#E8B23A",
    shape: "scarf",
    tags: ["mustard", "printed"]
  },
  {
    id: "p4",
    name: "Block-print Tunic",
    category: "Top",
    price: 58,
    sizes: "M–XL",
    stock: 0,
    color: "#4B5FA8",
    shape: "tunic",
    tags: ["indigo", "block print"]
  },
  {
    id: "p5",
    name: "Linen Summer Dress",
    category: "Dress",
    price: 98,
    sizes: "S–L",
    stock: 9,
    color: "#D9C3A0",
    shape: "dress",
    tags: ["linen", "sand"]
  },
  {
    id: "p6",
    name: "Embroidered Tunic",
    category: "Top",
    price: 64,
    sizes: "S–XXL",
    stock: 14,
    color: "#E9E0D2",
    shape: "tunic",
    tags: ["white", "embroidery"]
  },
  {
    id: "p7",
    name: "Chiffon Wrap Scarf",
    category: "Scarf",
    price: 28,
    sizes: "One size",
    stock: 27,
    color: "#B9A3E3",
    shape: "scarf",
    tags: ["lilac", "chiffon"]
  },
  {
    id: "p8",
    name: "Tiered Maxi Dress",
    category: "Dress",
    price: 92,
    sizes: "S–XL",
    stock: 0,
    color: "#8EC5E8",
    shape: "maxi",
    tags: ["sky blue", "tiered"]
  },
  {
    id: "p9",
    name: "Poppy Red Tunic",
    category: "Top",
    price: 59,
    sizes: "S–XL",
    stock: 40,
    color: "#D64545",
    shape: "tunic",
    tags: ["red", "cotton", "weekend"]
  },
  {
    id: "p10",
    name: "Georgette Party Top",
    category: "Top",
    price: 72,
    sizes: "S–L",
    stock: 6,
    color: "#8C2F4B",
    shape: "tunic",
    tags: ["maroon", "party"]
  },
  {
    id: "p11",
    name: "Tie-dye Summer Scarf",
    category: "Scarf",
    price: 22,
    sizes: "One size",
    stock: 33,
    color: "#3FA7A0",
    shape: "scarf",
    tags: ["teal", "tie-dye"]
  },
  {
    id: "p12",
    name: "A-line Midi Dress",
    category: "Dress",
    price: 79,
    sizes: "S–XL",
    stock: 11,
    color: "#8A9A5B",
    shape: "dress",
    tags: ["olive", "midi"]
  }
];

// (I1) each demo product has its own sample photo (the same bytes the demo seed stores)
for (const p of products) p.images = [samplePhotoMedia(p.id)];

/** What the mock AI "reads" from a new product photo, in turn. Prices are never part of it. */
export const photoSuggestions: Omit<Product, "id" | "price" | "stock">[] = [
  { name: "Cotton Wrap Top", category: "Top", sizes: "S–XL", color: "#F2B49B", colorName: "Soft peach", shape: "tunic", tags: ["peach", "cotton", "wrap"] },
  { name: "Striped Linen Dress", category: "Dress", sizes: "XS–L", color: "#8FB3D9", colorName: "Mid blue", shape: "dress", tags: ["stripes", "linen", "blue"] },
  { name: "Silk Square Scarf", category: "Scarf", sizes: "One size", color: "#E8B23A", colorName: "Mustard yellow", shape: "scarf", tags: ["silk", "mustard", "print"] },
];

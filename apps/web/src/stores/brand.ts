"use client";
/* The brand colour theme setting: one base value, saved per browser in the frontend phase.
   (Phase 3 stores it with the workspace; Settings in F12 edits it with the same guard rails.) */
import { create } from "zustand";
import { applyBrand, BRAND_STORAGE_KEY, checkBrand, HONEY, normalizeHex, type BrandCheck } from "@/lib/brand";

type BrandState = {
  base: string;
  check: BrandCheck;
  setBase: (hex: string) => void;
  hydrate: () => void;
};

const save = (hex: string) => {
  try {
    if (hex === HONEY) localStorage.removeItem(BRAND_STORAGE_KEY);
    else localStorage.setItem(BRAND_STORAGE_KEY, JSON.stringify(hex));
  } catch {
    /* storage blocked: the colour still applies for this visit */
  }
};

export const useBrand = create<BrandState>((set) => ({
  base: HONEY,
  check: checkBrand(HONEY),
  setBase: (hex) => {
    const base = normalizeHex(hex);
    applyBrand(base);
    save(base);
    set({ base, check: checkBrand(base) });
  },
  hydrate: () => {
    try {
      const raw = localStorage.getItem(BRAND_STORAGE_KEY);
      const base = raw ? normalizeHex(JSON.parse(raw)) : HONEY;
      applyBrand(base);
      set({ base, check: checkBrand(base) });
    } catch {
      /* keep honey */
    }
  },
}));

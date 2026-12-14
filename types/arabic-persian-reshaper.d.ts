declare module 'arabic-persian-reshaper' {
  export const ArabicShaper: {
    convertArabic(text: string): string;
  };
  export const PersianShaper: {
    convertPersian(text: string): string;
  };
}

declare module 'bidi-js' {
  interface BidiInstance {
    getEmbeddingLevels(str: string, dir?: 'ltr' | 'rtl' | 'auto'): {
      paragraphs: Array<{ level: number }>;
      levels: Uint8Array;
    };
    getReorderedIndices(str: string, embeddingLevels: { levels: Uint8Array }, start?: number, end?: number): number[];
    getReorderSegments(str: string, embeddingLevels: { levels: Uint8Array }, start?: number, end?: number): Array<[number, number]>;
  }
  export default function bidiFactory(): BidiInstance;
}

declare module 'pngjs' {
  export interface PngPackerOptions {
    readonly colorType?: 0 | 2 | 4 | 6;
    readonly inputColorType?: 0 | 2 | 4 | 6;
    readonly bitDepth?: 8 | 16;
    readonly deflateLevel?: number;
    readonly deflateStrategy?: number;
    readonly filterType?: number | number[];
  }

  export interface PngParserOptions {
    readonly checkCRC?: boolean;
    readonly skipRescale?: boolean;
  }

  export interface PngSyncData {
    readonly width: number;
    readonly height: number;
    readonly data: Buffer;
    readonly depth?: number;
    readonly interlace?: boolean;
    readonly palette?: boolean;
    readonly color?: boolean;
    readonly alpha?: boolean;
    readonly bpp?: number;
    readonly colorType?: number;
    readonly gamma?: number;
  }

  export class PNG {
    width: number;
    height: number;
    data: Buffer;
    constructor(options?: { readonly width?: number; readonly height?: number });
    static readonly sync: {
      read(buffer: Buffer, options?: PngParserOptions): PngSyncData;
      write(png: { readonly width: number; readonly height: number; readonly data: Buffer }, options?: PngPackerOptions): Buffer;
    };
  }
}

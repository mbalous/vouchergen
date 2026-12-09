import { describe, expect, it } from 'vitest';
import {
    defaults, dimensions, exportErrors, formatDate, generateBatchCodes, printDimensions,
    ratioOf, restoreDraft, serializeDraft,
} from './voucher-state';
import { fitContent } from './voucher-layout';

describe('voucher dimensions', () => {
    it('normalizes ratios and preserves the original default output', () => {
        expect(ratioOf(32, 18)).toBe(ratioOf(16, 9));
        expect(dimensions(ratioOf(16, 9), 2400)).toEqual({ width: 2400, height: 1350 });
        expect(dimensions(ratioOf(2, 3), 2400)).toEqual({ width: 1600, height: 2400 });
        expect(dimensions(ratioOf(1, 4), 4096)).toEqual({ width: 1024, height: 4096 });
        expect(dimensions(ratioOf(4, 1), 4096)).toEqual({ width: 4096, height: 1024 });
    });

    it.each([[0, 1], [-1, 2], [1, 5], [5, 1], [Infinity, 1], [NaN, 1]])('rejects invalid ratio %s:%s', (width, height) => {
        expect(() => ratioOf(width, height)).toThrow();
    });

    it('rejects fractional, nonfinite, over-edge, and over-area image dimensions', () => {
        for (const edge of [0, -1, 2400.5, 4097, Infinity, NaN]) expect(() => dimensions(1, edge)).toThrow();
        expect(() => dimensions(1, 4096)).toThrow('12 megapixel');
        expect(dimensions(1, 3464)).toEqual({ width: 3464, height: 3464 });
    });

    it('converts exact physical size to PDF points and 300 DPI raster dimensions', () => {
        const print = printDimensions(16 / 9, 160);
        expect(print.width).toBe(1890);
        expect(print.height).toBe(1063);
        expect(print.widthMm).toBe(160);
        expect(print.heightMm).toBe(90);
        expect(print.widthPt).toBeCloseTo(453.543307);
        expect(print.heightPt).toBeCloseTo(255.11811);
        expect(() => printDimensions(1, 346)).toThrow('12 megapixel');
        for (const edge of [0, -10, 0.001, Infinity, 400]) expect(() => printDimensions(1, edge)).toThrow();
    });
});

describe('content and codes', () => {
    it('formats calendar dates without timezone shifts and rejects nonexistent dates', () => {
        expect(formatDate('')).toBe('');
        expect(formatDate('2028-02-29')).toBe('February 29, 2028');
        expect(() => formatDate('2027-02-29')).toThrow();
        expect(() => formatDate('tomorrow')).toThrow();
    });

    it('generates exactly the requested number of unique codes without changing a single code', () => {
        const state = defaults();
        const initialCode = state.code;
        const codes = generateBatchCodes(100);
        expect(codes).toHaveLength(100);
        expect(new Set(codes).size).toBe(100);
        expect(codes.every(code => /^[A-HJ-NP-Z2-9]{10}$/.test(code))).toBe(true);
        expect(state.code).toBe(initialCode);
        for (const count of [1, 101, 2.5, NaN]) expect(() => generateBatchCodes(count)).toThrow();
    });

    it('fits readable text and reports contributing fields instead of cropping', () => {
        const blocks = [{ field: 'message', text: 'message', fontSize: 18 }];
        expect(fitContent(blocks, 80, 10, (_block, scale) => 100 * scale).scale).toBe(0.8);
        expect(fitContent(blocks, 50, 10, (_block, scale) => 100 * scale).overflow).toEqual(['message']);
        expect(fitContent([], 50, 10, () => 0).overflow).toEqual([]);
    });
});

describe('drafts and validation', () => {
    it('round-trips approved state without image bytes or batch codes', () => {
        const state = { ...defaults(), recipient: 'Sam', message: '', ratioWidth: 9, ratioHeight: 16 };
        expect(restoreDraft(serializeDraft(state))).toEqual(state);
        expect(defaults().validUntil).toBe('');
    });

    it('rejects corrupted, missing, wrongly typed, and unsupported saved state', () => {
        for (const raw of ['{', '{}', '{"version":2,"state":{}}',
            JSON.stringify({ version: 1, state: { ...defaults(), ratioWidth: '16' } }),
            JSON.stringify({ version: 1, state: { ...defaults(), layout: 'unsupported' } }),
            JSON.stringify({ version: 1, state: { ...defaults(), opacity: 8 } }),
        ]) expect(() => restoreDraft(raw)).toThrow();
    });

    it('validates only the active format resolution for export', () => {
        expect(exportErrors({ ...defaults(), printEdgeMm: 999 }).printEdgeMm).toBeUndefined();
        expect(exportErrors({ ...defaults(), format: 'pdf', longestEdge: 9999 }).longestEdge).toBeUndefined();
        expect(exportErrors({ ...defaults(), ratioWidth: 0 }).ratioWidth).toBeDefined();
        expect(exportErrors({ ...defaults(), code: 'X'.repeat(65) }).code).toBeDefined();
    });
});

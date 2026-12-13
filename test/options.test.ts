import {describe, expect, it} from 'vitest';
import {mergeStyle, styleDefaults, type HeatStyle, type ResolvedStyle} from '../src/options.js';

describe('mergeStyle', () => {
    describe('first options (no current style)', () => {
        it('uses smooth with its defaults when no style is given', () => {
            expect(mergeStyle(undefined, {})).toEqual({style: 'smooth', styleOptions: {blur: 8}});
        });

        it('uses the defaults of the given style', () => {
            expect(mergeStyle(undefined, {style: 'pixel'})).toEqual({style: 'pixel', styleOptions: {cellSize: 8}});
            expect(mergeStyle(undefined, {style: 'hexbin'})).toEqual({style: 'hexbin', styleOptions: {hexSize: 8}});
        });

        it('merges the given style options into the defaults', () => {
            expect(mergeStyle(undefined, {style: 'pixel', styleOptions: {cellSize: 4}}))
                .toEqual({style: 'pixel', styleOptions: {cellSize: 4}});
            expect(mergeStyle(undefined, {styleOptions: {blur: 3}})).toEqual({style: 'smooth', styleOptions: {blur: 3}});
        });
    });

    describe('changes (setOptions)', () => {
        const smooth: ResolvedStyle = {style: 'smooth', styleOptions: {blur: 3}};
        const pixel: ResolvedStyle = {style: 'pixel', styleOptions: {cellSize: 16}};

        it('switches to the defaults of a new style given without style options', () => {
            expect(mergeStyle(smooth, {style: 'pixel'})).toEqual({style: 'pixel', styleOptions: {cellSize: 8}});
            expect(mergeStyle(pixel, {style: 'smooth'})).toEqual({style: 'smooth', styleOptions: {blur: 8}});
            expect(mergeStyle(pixel, {style: 'hexbin', styleOptions: {hexSize: 12}}))
                .toEqual({style: 'hexbin', styleOptions: {hexSize: 12}});
        });

        it('merges style options given with a new style into its defaults', () => {
            expect(mergeStyle(smooth, {style: 'pixel', styleOptions: {cellSize: 2}}))
                .toEqual({style: 'pixel', styleOptions: {cellSize: 2}});
        });

        it('merges style options given without a style into the current style options', () => {
            expect(mergeStyle(pixel, {styleOptions: {cellSize: 4}})).toEqual({style: 'pixel', styleOptions: {cellSize: 4}});
            expect(mergeStyle(smooth, {styleOptions: {blur: 1}})).toEqual({style: 'smooth', styleOptions: {blur: 1}});
        });

        it('keeps the current style options when only the shared options change', () => {
            expect(mergeStyle(pixel, {})).toEqual(pixel);
        });

        it('keeps the current style options when the same style is given again', () => {
            expect(mergeStyle(pixel, {style: 'pixel'})).toEqual(pixel);
            expect(mergeStyle(pixel, {style: 'pixel', styleOptions: {cellSize: 4}}))
                .toEqual({style: 'pixel', styleOptions: {cellSize: 4}});
        });

        it('ignores options of another style and undefined values', () => {
            expect(mergeStyle(pixel, {styleOptions: {blur: 4}})).toEqual(pixel);
            expect(mergeStyle(pixel, {styleOptions: {cellSize: undefined}})).toEqual(pixel);
        });

        it('does not change the current options or the defaults', () => {
            const current: ResolvedStyle = {style: 'pixel', styleOptions: {cellSize: 16}};
            mergeStyle(current, {styleOptions: {cellSize: 4}});
            mergeStyle(undefined, {style: 'smooth', styleOptions: {blur: 1}});
            expect(current).toEqual({style: 'pixel', styleOptions: {cellSize: 16}});
            expect(styleDefaults).toEqual({smooth: {blur: 8}, pixel: {cellSize: 8}, hexbin: {hexSize: 8}});
        });
    });

    it('throws on an unknown style', () => {
        expect(() => mergeStyle(undefined, {style: 'hexagons' as HeatStyle})).toThrow('Unknown style: hexagons');
        expect(() => mergeStyle(undefined, {style: 'toString' as HeatStyle})).toThrow('Unknown style: toString');
    });
});

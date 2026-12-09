export interface ContentBlock {
    field: string;
    text: string;
    fontSize: number;
    bold?: boolean;
    accent?: boolean;
}

export function fitContent(
    blocks: ContentBlock[],
    availableHeight: number,
    gap: number,
    measure: (block: ContentBlock, scale: number) => number,
) {
    for (const scale of [1, 0.9, 0.8, 0.7, 0.6]) {
        const heights = blocks.map(block => measure(block, scale));
        const height = heights.reduce((sum, value) => sum + value, 0) + Math.max(0, blocks.length - 1) * gap * scale;
        if (height <= availableHeight) return { scale, heights, height, overflow: [] as string[] };
    }
    return { scale: 0.6, heights: [] as number[], height: 0, overflow: blocks.map(block => block.field) };
}

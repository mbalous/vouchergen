export const LIMITS = {
    longestEdge: 4096,
    pixels: 12_000_000,
    uploadBytes: 10 * 1024 * 1024,
    uploadPixels: 24_000_000,
    batch: 100,
};

export const DRAFT_KEY = 'vouchergen.draft.v1';
export const RATIOS = ['16:9', '3:2', '1:1', '2:3', '9:16'] as const;
export type Format = 'png' | 'jpeg' | 'pdf';
export type Layout = 'classic' | 'left' | 'minimal';

export interface VoucherState {
    title: string;
    subtitle: string;
    address: string;
    validUntil: string;
    recipient: string;
    value: string;
    message: string;
    code: string;
    ratioWidth: number;
    ratioHeight: number;
    layout: Layout;
    backgroundColor: string;
    textColor: string;
    accentColor: string;
    opacity: number;
    blur: number;
    format: Format;
    longestEdge: number;
    printEdgeMm: number;
}

export function generateCode(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(10));
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from(bytes, byte => alphabet[byte % alphabet.length]).join('');
}

export function generateBatchCodes(count: number): string[] {
    if (!Number.isInteger(count) || count < 2 || count > LIMITS.batch) {
        throw new Error('Batch count must be a whole number from 2 to 100.');
    }
    const codes = new Set<string>();
    while (codes.size < count) codes.add(generateCode());
    return [...codes];
}

export function defaults(): VoucherState {
    return {
        title: 'Gift Voucher', subtitle: 'A special treat just for you',
        address: '123 Main St,\nCityville, ST 12345', validUntil: '',
        recipient: '', value: '', message: '', code: generateCode(),
        ratioWidth: 16, ratioHeight: 9, layout: 'classic',
        backgroundColor: '#cccccc', textColor: '#111827', accentColor: '#2563eb',
        opacity: 0.85, blur: 0, format: 'png', longestEdge: 2400, printEdgeMm: 160,
    };
}

export function ratioOf(width: number, height: number): number {
    const ratio = width / height;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 ||
        !Number.isFinite(ratio) || ratio < 0.25 || ratio > 4) {
        throw new Error('Enter positive width and height values with a ratio between 1:4 and 4:1.');
    }
    return ratio;
}

export function dimensions(ratio: number, longestEdge: number) {
    if (!Number.isFinite(ratio) || ratio < 0.25 || ratio > 4 ||
        !Number.isInteger(longestEdge) || longestEdge < 1 || longestEdge > LIMITS.longestEdge) {
        throw new Error('Output longest edge must be a whole number from 1 to 4096 pixels.');
    }
    const width = ratio >= 1 ? longestEdge : Math.max(1, Math.round(longestEdge * ratio));
    const height = ratio >= 1 ? Math.max(1, Math.round(longestEdge / ratio)) : longestEdge;
    if (width * height > LIMITS.pixels) throw new Error('Output exceeds the 12 megapixel limit. Reduce the resolution.');
    return { width, height };
}

export function printDimensions(ratio: number, edgeMm: number) {
    if (!Number.isFinite(edgeMm) || edgeMm < 0.1) throw new Error('Enter a print size of at least 0.1 millimeters.');
    const edgePx = Math.round(edgeMm / 25.4 * 300);
    if (edgePx < 1 || edgePx > LIMITS.longestEdge) {
        throw new Error('Print size cannot be rendered at 300 DPI within 4096 pixels. Use 0.1–346 mm.');
    }
    const pixels = dimensions(ratio, edgePx);
    const widthMm = ratio >= 1 ? edgeMm : edgeMm * ratio;
    const heightMm = ratio >= 1 ? edgeMm / ratio : edgeMm;
    return { ...pixels, widthMm, heightMm, widthPt: widthMm / 25.4 * 72, heightPt: heightMm / 25.4 * 72 };
}

export function formatDate(value: string): string {
    if (!value) return '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Enter a valid expiry date.');
    const date = new Date(`${value}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
        throw new Error('Enter a valid expiry date.');
    }
    return new Intl.DateTimeFormat('en', { dateStyle: 'long', timeZone: 'UTC' }).format(date);
}

export function validate(state: VoucherState): Record<string, string> {
    const errors: Record<string, string> = {};
    const check = (field: string, operation: () => unknown) => {
        try { operation(); } catch (error) {
            errors[field] = error instanceof Error ? error.message : 'Invalid value.';
        }
    };
    check('ratioWidth', () => ratioOf(state.ratioWidth, state.ratioHeight));
    check('validUntil', () => formatDate(state.validUntil));
    if (!['classic', 'left', 'minimal'].includes(state.layout)) errors.layout = 'Choose a supported layout.';
    if (!['png', 'jpeg', 'pdf'].includes(state.format)) errors.format = 'Choose PNG, JPEG, or PDF.';
    for (const key of ['backgroundColor', 'textColor', 'accentColor'] as const) {
        if (!/^#[0-9a-f]{6}$/i.test(state[key])) errors[key] = 'Choose a valid color.';
    }
    for (const [key, max] of [['opacity', 1], ['blur', 20]] as const) {
        if (!Number.isFinite(state[key]) || state[key] < 0 || state[key] > max) {
            errors[key] = `Enter a value between 0 and ${max}.`;
        }
    }
    for (const key of ['title', 'subtitle', 'address', 'recipient', 'value', 'message', 'code'] as const) {
        const max = key === 'code' ? 64 : key === 'message' || key === 'address' ? 2000 : 300;
        if (state[key].length > max) errors[key] = `Use at most ${max} characters.`;
    }
    const ratio = Object.hasOwn(errors, 'ratioWidth') ? 16 / 9 : state.ratioWidth / state.ratioHeight;
    check('longestEdge', () => dimensions(ratio, state.longestEdge));
    check('printEdgeMm', () => printDimensions(ratio, state.printEdgeMm));
    return errors;
}

export function exportErrors(state: VoucherState): Record<string, string> {
    const errors = validate(state);
    if (state.format === 'pdf') delete errors.longestEdge;
    else delete errors.printEdgeMm;
    return errors;
}

export function serializeDraft(state: VoucherState): string {
    return JSON.stringify({ version: 1, state });
}

export function restoreDraft(raw: string): VoucherState {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== 'object' || !('version' in data) || data.version !== 1 ||
        !('state' in data) || !data.state || typeof data.state !== 'object') {
        throw new Error('This saved draft has an unsupported format. Reset it to start again.');
    }
    const restored = defaults();
    for (const key of Object.keys(restored) as (keyof VoucherState)[]) {
        if (!(key in data.state)) throw new Error(`Saved draft is missing ${key}.`);
        const value: unknown = Reflect.get(data.state, key);
        if (typeof value !== typeof restored[key]) throw new Error(`Saved draft has an invalid ${key}.`);
        Object.assign(restored, { [key]: value });
    }
    if (Object.keys(validate(restored)).length) throw new Error('Saved draft contains invalid values. Reset it to start again.');
    return restored;
}

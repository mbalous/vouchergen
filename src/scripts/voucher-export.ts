import { VoucherRenderer } from './voucher-renderer';
import { dimensions, exportErrors, printDimensions, ratioOf, type VoucherState } from './voucher-state';

export interface ExportOptions {
    state: VoucherState;
    background: ImageBitmap | null;
    codes?: string[];
    signal: AbortSignal;
    progress: (completed: number, total: number) => void;
}

export function canvasBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
    return new Promise((resolve, reject) => {
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The browser could not encode this image.')), type, 0.95);
    });
}

export function downloadBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportVouchers(options: ExportOptions): Promise<{ blob: Blob; filename: string }> {
    const { state, background, codes, signal, progress } = options;
    const errors = exportErrors(state);
    if (Object.keys(errors).length) throw new Error(Object.values(errors).join(' '));
    const ratio = ratioOf(state.ratioWidth, state.ratioHeight);
    const print = state.format === 'pdf' ? printDimensions(ratio, state.printEdgeMm) : null;
    const size = print ?? dimensions(ratio, state.longestEdge);
    const batch = codes !== undefined;
    const items = codes ?? [state.code];
    if (batch && (items.length < 2 || items.length > 100 || new Set(items).size !== items.length)) {
        throw new Error('Batch requires 2–100 unique codes.');
    }
    const renderer = new VoucherRenderer();
    const pdf = state.format === 'pdf' ? await import('pdf-lib').then(({ PDFDocument }) => PDFDocument.create()) : null;
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let zipError: Error | null = null;
    const zipModule = batch && !pdf ? await import('fflate') : null;
    const zip = zipModule ? new zipModule.Zip((error, chunk) => {
        if (error) zipError = error;
        else if (chunk) chunks.push(new Uint8Array(chunk));
    }) : null;
    let initialized = false;
    try {
        signal.throwIfAborted();
        await renderer.init();
        initialized = true;
        renderer.setBackground(background);
        let single: Blob | null = null;
        for (const [index, code] of items.entries()) {
            signal.throwIfAborted();
            renderer.render({ ...state, code }, size);
            const image = await canvasBlob(renderer.canvas, state.format === 'jpeg' ? 'image/jpeg' : 'image/png');
            signal.throwIfAborted();
            if (pdf && print) {
                const embedded = await pdf.embedPng(await image.arrayBuffer());
                const page = pdf.addPage([print.widthPt, print.heightPt]);
                page.drawImage(embedded, { x: 0, y: 0, width: print.widthPt, height: print.heightPt });
            } else if (zip && zipModule) {
                const entry = new zipModule.ZipPassThrough(`voucher_${String(index + 1).padStart(3, '0')}_${safeCode(code)}.${state.format === 'jpeg' ? 'jpg' : 'png'}`);
                zip.add(entry);
                entry.push(new Uint8Array(await image.arrayBuffer()), true);
                if (zipError) throw zipError;
            } else single = image;
            progress(index + 1, items.length);
            await new Promise(resolve => setTimeout(resolve, 0));
        }
        signal.throwIfAborted();
        if (pdf) {
            const data = await pdf.save();
            signal.throwIfAborted();
            return { blob: new Blob([new Uint8Array(data)], { type: 'application/pdf' }), filename: batch ? 'vouchers.pdf' : `voucher_${safeCode(state.code)}.pdf` };
        }
        if (zip) {
            zip.end();
            if (zipError) throw zipError;
            return { blob: new Blob(chunks, { type: 'application/zip' }), filename: 'vouchers.zip' };
        }
        if (!single) throw new Error('No voucher was generated.');
        return { blob: single, filename: `voucher_${safeCode(state.code)}.${state.format === 'jpeg' ? 'jpg' : 'png'}` };
    } finally {
        zip?.terminate();
        if (initialized) renderer.destroy();
    }
}

function safeCode(code: string) {
    return code.replace(/[^a-z0-9_-]/gi, '_').slice(0, 64) || 'design';
}

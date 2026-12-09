import { VoucherRenderer, ContentOverflowError, loadFonts } from './voucher-renderer';
import { downloadBlob, exportVouchers } from './voucher-export';
import {
    DRAFT_KEY, LIMITS, RATIOS, defaults, dimensions, exportErrors, generateBatchCodes,
    generateCode, printDimensions, ratioOf, restoreDraft, serializeDraft, validate, type VoucherState,
} from './voucher-state';

function required<T extends HTMLElement>(selector: string): T {
    const element = document.querySelector<T>(selector);
    if (!element) throw new Error(`Editor element not found: ${selector}`);
    return element;
}

function message(error: unknown) {
    return error instanceof Error ? error.message : String(error);
}

export async function setupVoucherPreview() {
    const controls = required<HTMLFieldSetElement>('#editor-controls');
    const container = required<HTMLDivElement>('#voucher-preview');
    const status = required('#status');
    const errorsElement = required('#errors');
    const storageStatus = required('#storage-status');
    const reset = required<HTMLButtonElement>('#reset-btn');
    const download = required<HTMLButtonElement>('#download-btn');
    const batchDownload = required<HTMLButtonElement>('#batch-download-btn');
    const upload = required<HTMLInputElement>('#bg-upload');
    const ratioPreset = required<HTMLSelectElement>('#ratio-preset');
    const batchCount = required<HTMLInputElement>('#batch-count');
    const batchCodes = required<HTMLTextAreaElement>('#batch-codes');
    const batchError = required('#batch-error');
    const progress = required<HTMLProgressElement>('#progress');
    const fields = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('[data-state]')];
    let state = defaults();
    let background: ImageBitmap | null = null;
    let codes: string[] = [];
    let ready = false;
    let busy = false;
    let imageLoading = false;
    let imageRequest = 0;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    let draftDirty = false;
    let restoreFailed = false;
    let abort: AbortController | null = null;
    let validScene = false;
    let disposed = false;
    let operationError = '';
    const renderer = new VoucherRenderer();

    try {
        const draft = localStorage.getItem(DRAFT_KEY);
        if (draft) {
            state = restoreDraft(draft);
            storageStatus.textContent = 'Draft restored. Re-upload your background image if you used one.';
        }
    } catch (error) {
        restoreFailed = true;
        storageStatus.textContent = `Draft could not be restored: ${message(error)} Editing is available; reset to replace the saved draft.`;
    }

    function syncFields() {
        for (const field of fields) {
            const key = field.dataset.state as keyof VoucherState;
            field.value = String(state[key]);
        }
        const ratio = `${state.ratioWidth}:${state.ratioHeight}`;
        ratioPreset.value = RATIOS.some(value => value === ratio) ? ratio : 'custom';
        required('#custom-ratio').hidden = ratioPreset.value !== 'custom';
        syncFormat();
    }

    function syncFormat() {
        required('#pixel-controls').hidden = state.format === 'pdf';
        required('#print-controls').hidden = state.format !== 'pdf';
    }

    function updateButtons() {
        download.disabled = !ready || busy || imageLoading || !validScene;
        batchDownload.disabled = download.disabled || !codes.length || Boolean(batchError.textContent);
        controls.disabled = !ready || busy;
        reset.disabled = !ready || busy;
    }

    function displayErrors(errors: Record<string, string>, extra = '') {
        for (const field of fields) {
            const key = field.dataset.state ?? '';
            const error = errors[key] ?? (key === 'ratioHeight' ? errors.ratioWidth : undefined);
            field.setAttribute('aria-invalid', String(Boolean(error)));
            const description = document.getElementById(`error-${key}`);
            if (description) description.textContent = errors[key] ?? '';
        }
        const all = [...new Set(Object.values(errors)), extra, operationError].filter(Boolean);
        errorsElement.textContent = all.join('\n');
        errorsElement.hidden = !all.length;
    }

    function render() {
        if (!ready || disposed) return;
        const errors = exportErrors(state);
        const sceneErrors = { ...errors };
        delete sceneErrors.longestEdge;
        delete sceneErrors.printEdgeMm;
        let overflow = '';
        let sceneRendered = false;
        if (!Object.keys(sceneErrors).length) {
            try {
                renderer.render(state);
                const ratio = ratioOf(state.ratioWidth, state.ratioHeight);
                container.style.aspectRatio = String(ratio);
                container.style.maxWidth = ratio < 1 ? `${Math.max(200, 650 * ratio)}px` : '900px';
                container.setAttribute('aria-label', [
                    state.title, state.subtitle, state.recipient, state.value, state.message,
                    state.address, state.validUntil, state.code,
                ].filter(Boolean).join('. '));
                sceneRendered = true;
            } catch (error) {
                overflow = message(error);
                if (error instanceof ContentOverflowError) {
                    for (const key of error.fields) errors[key] = 'Shorten this field to fit the voucher.';
                } else console.error('Voucher rendering failed', error);
            }
        }
        validScene = sceneRendered && !Object.keys(errors).length && !overflow;
        required('#preview-description').textContent = sceneRendered
            ? 'The preview and downloads use the same design and code.'
            : 'Preview is not current. Fix the highlighted fields before downloading.';
        const output = required('#output-dimensions');
        if (validScene) {
            const ratio = ratioOf(state.ratioWidth, state.ratioHeight);
            if (state.format === 'pdf') {
                const size = printDimensions(ratio, state.printEdgeMm);
                output.textContent = `${size.widthMm.toFixed(1)} × ${size.heightMm.toFixed(1)} mm · ${size.width} × ${size.height} px · 300 DPI`;
            } else {
                const size = dimensions(ratio, state.longestEdge);
                output.textContent = `${size.width} × ${size.height} pixels`;
            }
        } else output.textContent = '';
        displayErrors(errors, overflow);
        updateButtons();
    }

    function persistDraft() {
        if (!draftDirty || restoreFailed) return;
        // Never replace a usable saved design with an invalid intermediate edit.
        const draftErrors = validate(state);
        if (Object.keys(draftErrors).length) {
            storageStatus.textContent = `Draft not saved: ${[...new Set(Object.values(draftErrors))].join(' ')}`;
            return;
        }
        try {
            localStorage.setItem(DRAFT_KEY, serializeDraft(state));
            draftDirty = false;
            storageStatus.textContent = 'Draft saved on this device. Background images and batch codes are not saved.';
        } catch (error) {
            storageStatus.textContent = `Draft could not be saved: ${message(error)} You can still edit and download.`;
        }
    }

    function saveDraft() {
        draftDirty = true;
        clearTimeout(saveTimer);
        saveTimer = setTimeout(persistDraft, 300);
    }

    function changed() {
        operationError = '';
        syncFormat();
        render();
        saveDraft();
    }

    function updateBatch() {
        required('#batch-review').hidden = !codes.length;
        batchCodes.value = codes.join('\n');
        updateButtons();
    }

    function validateBatchCount() {
        const count = batchCount.valueAsNumber;
        const valid = Number.isInteger(count) && count >= 2 && count <= LIMITS.batch;
        batchError.textContent = valid ? '' : 'Enter a whole number from 2 to 100.';
        batchCount.setAttribute('aria-invalid', String(!valid));
        return valid;
    }

    required<HTMLFormElement>('#editor-form').addEventListener('submit', event => event.preventDefault());
    fields.forEach(field => field.addEventListener('input', () => {
        const key = field.dataset.state as keyof VoucherState;
        Object.assign(state, { [key]: typeof state[key] === 'number' ? Number(field.value || 'NaN') : field.value });
        changed();
    }));
    ratioPreset.addEventListener('change', () => {
        const custom = ratioPreset.value === 'custom';
        required('#custom-ratio').hidden = !custom;
        if (!custom) {
            const [width, height] = ratioPreset.value.split(':').map(Number);
            state.ratioWidth = width;
            state.ratioHeight = height;
            required<HTMLInputElement>('#input-ratioWidth').value = String(width);
            required<HTMLInputElement>('#input-ratioHeight').value = String(height);
        }
        changed();
    });
    required('#regenerate-code-btn').addEventListener('click', () => {
        state.code = generateCode();
        required<HTMLInputElement>('#input-code').value = state.code;
        changed();
    });

    upload.addEventListener('change', async () => {
        const file = upload.files?.[0];
        if (!file) return;
        const request = ++imageRequest;
        imageLoading = true;
        operationError = '';
        status.textContent = 'Loading background…';
        updateButtons();
        let candidate: ImageBitmap | null = null;
        try {
            if (file.size > LIMITS.uploadBytes) throw new Error('Background exceeds the 10 MB limit.');
            if (!file.type.startsWith('image/')) throw new Error('Choose a supported image file.');
            candidate = await createImageBitmap(file);
            if (candidate.width * candidate.height > LIMITS.uploadPixels) throw new Error('Background exceeds the 24 megapixel limit.');
            if (request !== imageRequest || disposed) return;
            renderer.setBackground(candidate);
            background?.close();
            background = candidate;
            candidate = null;
            status.textContent = 'Background loaded. Center cropping follows the voucher ratio.';
        } catch (error) {
            if (request !== imageRequest || disposed) return;
            operationError = `Background could not be loaded: ${message(error)} Previous background kept.`;
            status.textContent = 'Background upload failed.';
            console.error('Background upload failed', error);
        } finally {
            candidate?.close();
            if (request === imageRequest && !disposed) {
                imageLoading = false;
                upload.value = '';
                render();
            }
        }
    });
    required('#remove-bg-btn').addEventListener('click', () => {
        ++imageRequest;
        imageLoading = false;
        renderer.setBackground(null);
        background?.close();
        background = null;
        upload.value = '';
        status.textContent = 'Background removed.';
        changed();
    });
    reset.addEventListener('click', () => {
        if (!window.confirm('Reset this design and remove the saved draft? This also clears your background and batch codes.')) return;
        clearTimeout(saveTimer);
        draftDirty = false;
        ++imageRequest;
        imageLoading = false;
        renderer.setBackground(null);
        background?.close();
        background = null;
        upload.value = '';
        state = defaults();
        codes = [];
        batchCount.value = '10';
        batchError.textContent = '';
        batchCount.setAttribute('aria-invalid', 'false');
        operationError = '';
        try {
            localStorage.removeItem(DRAFT_KEY);
            restoreFailed = false;
            storageStatus.textContent = 'Saved draft cleared. Further edits will create a new draft.';
        } catch (error) {
            restoreFailed = true;
            storageStatus.textContent = `Saved draft could not be removed: ${message(error)}`;
        }
        syncFields();
        updateBatch();
        render();
        status.textContent = 'Design reset with a new voucher code.';
    });
    batchCount.addEventListener('input', () => {
        codes = [];
        validateBatchCount();
        updateBatch();
    });
    required('#batch-generate-btn').addEventListener('click', () => {
        if (!validateBatchCount()) return;
        codes = generateBatchCodes(batchCount.valueAsNumber);
        updateBatch();
        status.textContent = `Review ${codes.length} batch codes before downloading. The single-voucher code is unchanged.`;
    });
    required('#cancel-export-btn').addEventListener('click', () => abort?.abort());

    async function runExport(batch: boolean) {
        if (!validScene || busy || imageLoading || (batch && (!validateBatchCount() || !codes.length))) return;
        busy = true;
        operationError = '';
        clearTimeout(saveTimer);
        persistDraft();
        abort = new AbortController();
        progress.max = batch ? codes.length : 1;
        progress.value = 0;
        required('#export-progress').hidden = false;
        status.textContent = 'Preparing export…';
        updateButtons();
        try {
            const result = await exportVouchers({
                state: { ...state }, background, codes: batch ? [...codes] : undefined, signal: abort.signal,
                progress: (completed, total) => {
                    progress.value = completed;
                    status.textContent = `Generating voucher ${completed} of ${total}…`;
                },
            });
            abort.signal.throwIfAborted();
            downloadBlob(result.blob, result.filename);
            status.textContent = `Download ready: ${result.filename}.`;
        } catch (error) {
            if (error instanceof DOMException && error.name === 'AbortError') status.textContent = 'Export canceled. No partial file was downloaded.';
            else {
                operationError = `Export failed: ${message(error)} Try a smaller resolution or batch.`;
                status.textContent = 'Export failed.';
                console.error('Voucher export failed', error);
            }
        } finally {
            busy = false;
            abort = null;
            required('#export-progress').hidden = true;
            render();
        }
    }
    download.addEventListener('click', () => void runExport(false));
    batchDownload.addEventListener('click', () => void runExport(true));
    syncFields();

    try {
        await loadFonts();
        await renderer.init();
        container.replaceChildren(renderer.canvas);
        ready = true;
        status.textContent = 'Editor ready.';
        render();
        window.addEventListener('pagehide', event => {
            clearTimeout(saveTimer);
            persistDraft();
            abort?.abort();
            if (event.persisted) return;
            disposed = true;
            ready = false;
            ++imageRequest;
            renderer.destroy();
            background?.close();
        });
    } catch (error) {
        status.textContent = 'Editor could not start.';
        operationError = `Unable to initialize the voucher editor: ${message(error)} Enable WebGL and reload to try again.`;
        displayErrors({});
        console.error('Voucher initialization failed', error);
    }
}

import { test, expect, type Download, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { unzipSync } from 'fflate';

test.setTimeout(90_000);

async function openEditor(page: Page) {
    await page.goto('/');
    await expect(page.locator('#status')).toHaveText('Editor ready.');
    await expect(page.locator('#download-btn')).toBeEnabled();
}

async function bytes(download: Download) {
    const path = await download.path();
    if (!path) throw new Error('Download was not saved.');
    return readFile(path);
}

async function download(page: Page, selector = '#download-btn') {
    const pending = page.waitForEvent('download');
    await page.locator(selector).click();
    const result = await bytes(await pending);
    await expect(page.locator('#download-btn')).toBeEnabled();
    await expect(page.locator('#preview-description')).toHaveText('The preview and downloads use the same design and code.');
    return result;
}

async function batchPanel(page: Page) {
    await page.getByText('Batch vouchers', { exact: true }).click();
}

test('preserves the reviewed code and default PNG dimensions; export reflects the new preview', async ({ page }) => {
    const failures: string[] = [];
    page.on('pageerror', error => failures.push(error.message));
    await openEditor(page);
    await page.locator('#input-code').fill('REVIEWED-123');
    const png = await download(page);
    expect(await sharp(png).metadata()).toMatchObject({ width: 2400, height: 1350, format: 'png' });
    await expect(page.locator('#input-code')).toHaveValue('REVIEWED-123');
    await expect(page.locator('#voucher-preview')).toHaveAttribute('aria-label', /REVIEWED-123/);
    await page.locator('#input-longestEdge').fill('1000');
    const dataUrl = await page.locator('canvas').evaluate(canvas => {
        if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Expected voucher canvas.');
        return canvas.toDataURL();
    });
    const preview = Buffer.from(dataUrl.split(',')[1], 'base64');
    const exported = await download(page);
    const exportedPixels = await sharp(exported).removeAlpha().raw().toBuffer();
    const previewPixels = await sharp(preview).removeAlpha().raw().toBuffer();
    expect(exportedPixels.equals(previewPixels)).toBe(true);
    expect(failures).toEqual([]);
});

test('all ratio presets and custom extremes resize preview and downloaded images on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openEditor(page);
    await page.locator('#input-longestEdge').fill('400');
    for (const [ratio, width, height] of [
        ['16:9', 400, 225], ['3:2', 400, 267], ['1:1', 400, 400], ['2:3', 267, 400], ['9:16', 225, 400],
    ] as const) {
        await page.locator('#ratio-preset').selectOption(ratio);
        await expect(page.locator('#download-btn')).toBeEnabled();
        expect(await sharp(await download(page)).metadata()).toMatchObject({ width, height });
    }
    await page.locator('#ratio-preset').selectOption('custom');
    for (const [width, height] of [[1, 4], [4, 1]]) {
        await page.locator('#input-ratioWidth').fill(String(width));
        await page.locator('#input-ratioHeight').fill(String(height));
        await expect(page.locator('#download-btn')).toBeEnabled();
        expect(await sharp(await download(page)).metadata()).toMatchObject({ width: width === 1 ? 100 : 400, height: height === 1 ? 100 : 400 });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.locator('#input-ratioWidth').fill('0');
    await expect(page.locator('#download-btn')).toBeDisabled();
    await expect(page.locator('#error-ratioWidth')).toContainText('positive');
});

test('long text blocks export, optional blank fields are omitted, and layout controls remain usable', async ({ page }) => {
    await openEditor(page);
    await page.locator('#input-message').fill('Very long message '.repeat(100));
    await expect(page.locator('#download-btn')).toBeDisabled();
    await expect(page.locator('#error-message')).toContainText('Shorten');
    await page.locator('#input-message').fill('Enjoy your gift!');
    await page.locator('#input-subtitle').fill('');
    await page.locator('#input-address').fill('');
    await page.locator('#input-layout').selectOption('left');
    await page.locator('#input-opacity').fill('0.5');
    await expect(page.locator('#input-validUntil')).toHaveValue('');
    await expect(page.locator('#download-btn')).toBeEnabled();
    await expect(page.locator('#voucher-preview')).toHaveAttribute('aria-label', /Enjoy your gift!/);
    await expect(page.locator('#voucher-preview')).not.toHaveAttribute('aria-label', /Valid until/);
});

test('restores a draft and reset clears saved design and batch codes', async ({ page }) => {
    await openEditor(page);
    await page.locator('#input-recipient').fill('Draft recipient');
    await page.locator('#input-code').fill('SAVED-CODE');
    await expect(page.locator('#storage-status')).toContainText('Draft saved');
    await page.reload();
    await expect(page.locator('#status')).toHaveText('Editor ready.');
    await expect(page.locator('#input-recipient')).toHaveValue('Draft recipient');
    await expect(page.locator('#input-code')).toHaveValue('SAVED-CODE');
    await batchPanel(page);
    await page.locator('#batch-generate-btn').click();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#reset-btn').click();
    await expect(page.locator('#input-recipient')).toHaveValue('');
    await expect(page.locator('#input-code')).not.toHaveValue('SAVED-CODE');
    await expect(page.locator('#batch-codes')).toHaveValue('');
    expect(await page.evaluate(() => localStorage.getItem('vouchergen.draft.v1'))).toBeNull();
});

test('malformed drafts and unavailable storage are visible without disabling editing', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('vouchergen.draft.v1', '{broken'));
    await openEditor(page);
    await expect(page.locator('#storage-status')).toContainText('could not be restored');
    await page.locator('#input-title').fill('Still editable');
    await expect(page.locator('#download-btn')).toBeEnabled();
    expect(await page.evaluate(() => localStorage.getItem('vouchergen.draft.v1'))).toBe('{broken');
    await page.evaluate(() => {
        Storage.prototype.setItem = () => { throw new DOMException('Storage blocked', 'QuotaExceededError'); };
    });
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#reset-btn').click();
    await page.locator('#input-title').fill('Storage failure');
    await expect(page.locator('#storage-status')).toContainText('could not be saved');
});

test('background uploads are retained across export and invalid replacement; removed on reset/reload', async ({ page }) => {
    await openEditor(page);
    const image = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#ff0000' } }).png().toBuffer();
    await page.locator('#bg-upload').setInputFiles({ name: 'red.png', mimeType: 'image/png', buffer: image });
    await expect(page.locator('#status')).toContainText('Background loaded');
    await page.locator('#input-longestEdge').fill('400');
    await page.locator('#input-blur').fill('5');
    const first = await download(page);
    const corner = await sharp(first).removeAlpha().raw().toBuffer();
    expect(corner[0]).toBeGreaterThan(corner[1] + 20);
    const second = await download(page);
    expect(second.equals(first)).toBe(true);
    await page.locator('#bg-upload').setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
    await expect(page.locator('#errors')).toContainText('Previous background kept');
    expect((await download(page)).equals(first)).toBe(true);
    await page.locator('#remove-bg-btn').click();
    expect((await download(page)).equals(first)).toBe(false);
    await page.reload();
    await expect(page.locator('#status')).toHaveText('Editor ready.');
    await expect(page.locator('#storage-status')).toContainText('Re-upload');
});

test('JPEG is opaque and PDF pages use exact millimeter sizing with DPI validation', async ({ page }) => {
    await openEditor(page);
    await page.locator('#input-longestEdge').fill('400');
    await page.locator('#input-format').selectOption('jpeg');
    expect(await sharp(await download(page)).metadata()).toMatchObject({ width: 400, height: 225, format: 'jpeg', hasAlpha: false });
    await page.locator('#input-format').selectOption('pdf');
    const pdf = await PDFDocument.load(await download(page));
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getPage(0).getWidth()).toBeCloseTo(160 / 25.4 * 72);
    expect(pdf.getPage(0).getHeight()).toBeCloseTo(90 / 25.4 * 72);
    await page.locator('#input-printEdgeMm').fill('400');
    await expect(page.locator('#download-btn')).toBeDisabled();
    await expect(page.locator('#error-printEdgeMm')).toContainText('4096');
});

test('batch codes stay stable in ZIP and PDF exports without changing the single code', async ({ page }) => {
    await openEditor(page);
    const singleCode = await page.locator('#input-code').inputValue();
    await page.locator('#input-longestEdge').fill('400');
    await batchPanel(page);
    await page.locator('#batch-count').fill('3');
    await page.locator('#batch-generate-btn').click();
    const codes = (await page.locator('#batch-codes').inputValue()).split('\n');
    expect(new Set(codes).size).toBe(3);
    const images = unzipSync(await download(page, '#batch-download-btn'));
    expect(Object.keys(images)).toEqual(codes.map((code, index) => `voucher_00${index + 1}_${code}.png`));
    for (const image of Object.values(images)) expect(await sharp(image).metadata()).toMatchObject({ width: 400, height: 225 });
    expect(new Set(Object.values(images).map(image => Buffer.from(image).toString('base64'))).size).toBe(3);
    const again = unzipSync(await download(page, '#batch-download-btn'));
    expect(Object.keys(again)).toEqual(Object.keys(images));
    await page.locator('#input-format').selectOption('jpeg');
    const jpeg = unzipSync(await download(page, '#batch-download-btn'));
    expect(Object.keys(jpeg)).toEqual(codes.map((code, index) => `voucher_00${index + 1}_${code}.jpg`));
    for (const image of Object.values(jpeg)) expect(await sharp(image).metadata()).toMatchObject({ format: 'jpeg', hasAlpha: false });
    await page.locator('#input-format').selectOption('pdf');
    await page.locator('#input-printEdgeMm').fill('40');
    const pdf = await PDFDocument.load(await download(page, '#batch-download-btn'));
    expect(pdf.getPageCount()).toBe(3);
    expect(pdf.getPages().every(item => Math.abs(item.getWidth() - 40 / 25.4 * 72) < 0.01)).toBe(true);
    await expect(page.locator('#batch-codes')).toHaveValue(codes.join('\n'));
    await expect(page.locator('#input-code')).toHaveValue(singleCode);
    await page.locator('#batch-count').fill('101');
    await expect(page.locator('#batch-error')).toContainText('2 to 100');
    await expect(page.locator('#batch-download-btn')).toBeDisabled();
    await expect(page.locator('#batch-codes')).toHaveValue('');
});

test('canceling a batch does not download a partial artifact', async ({ page }) => {
    await openEditor(page);
    await page.locator('#input-longestEdge').fill('400');
    await batchPanel(page);
    await page.locator('#batch-count').fill('100');
    await page.locator('#batch-generate-btn').click();
    const downloads: Download[] = [];
    page.on('download', item => downloads.push(item));
    await page.locator('#batch-download-btn').click();
    await page.locator('#cancel-export-btn').click();
    await expect(page.locator('#status')).toContainText('Export canceled');
    await expect(page.locator('#download-btn')).toBeEnabled();
    expect(downloads).toEqual([]);
});

test('export encoding failures are visible and controls recover', async ({ page }) => {
    await openEditor(page);
    await page.evaluate(() => {
        HTMLCanvasElement.prototype.toBlob = callback => callback(null);
    });
    await page.locator('#download-btn').click();
    await expect(page.locator('#errors')).toContainText('Export failed');
    await expect(page.locator('#download-btn')).toBeEnabled();
});

test('startup errors stay visible and exports stay disabled', async ({ page }) => {
    await page.addInitScript(() => {
        document.fonts.load = () => Promise.reject(new Error('Font unavailable'));
    });
    await page.goto('/');
    await expect(page.locator('#status')).toHaveText('Editor could not start.');
    await expect(page.locator('#errors')).toContainText('Font unavailable');
    await expect(page.locator('#download-btn')).toBeDisabled();
});

test('an older image upload cannot overwrite a newer background', async ({ page }) => {
    await page.addInitScript(() => {
        const decode = window.createImageBitmap;
        Object.defineProperty(window, 'createImageBitmap', {
            value: async (source: File) => {
                if (source.name === 'slow.png') await new Promise(resolve => setTimeout(resolve, 600));
                return decode(source);
            },
        });
    });
    await openEditor(page);
    const red = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#ff0000' } }).png().toBuffer();
    const blue = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#0000ff' } }).png().toBuffer();
    await page.locator('#bg-upload').setInputFiles({ name: 'slow.png', mimeType: 'image/png', buffer: red });
    await expect(page.locator('#download-btn')).toBeDisabled();
    await page.locator('#bg-upload').setInputFiles({ name: 'new.png', mimeType: 'image/png', buffer: blue });
    await expect(page.locator('#status')).toContainText('Background loaded');
    await page.locator('#input-longestEdge').fill('400');
    const pixels = await sharp(await download(page)).removeAlpha().raw().toBuffer();
    expect([...pixels.subarray(0, 3)]).toEqual([0, 0, 255]);
    // Let the older request complete, then verify it did not replace blue.
    await page.waitForTimeout(700);
    const latest = await sharp(await download(page)).removeAlpha().raw().toBuffer();
    expect([...latest.subarray(0, 3)]).toEqual([0, 0, 255]);
});

test('oversized uploads are rejected before replacing the background', async ({ page }) => {
    await openEditor(page);
    await page.locator('#bg-upload').setInputFiles({
        name: 'large.png', mimeType: 'image/png', buffer: Buffer.alloc(10 * 1024 * 1024 + 1),
    });
    await expect(page.locator('#errors')).toContainText('10 MB');
    await expect(page.locator('#download-btn')).toBeEnabled();
    const largeImage = await sharp({
        create: { width: 5000, height: 5000, channels: 3, background: '#000000' },
    }).png().toBuffer();
    await page.locator('#bg-upload').setInputFiles({ name: 'pixels.png', mimeType: 'image/png', buffer: largeImage });
    await expect(page.locator('#errors')).toContainText('24 megapixel');
});

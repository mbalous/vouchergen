import * as PIXI from 'pixi.js';
import { dimensions, formatDate, ratioOf, type VoucherState } from './voucher-state';
import { fitContent, type ContentBlock } from './voucher-layout';

export class ContentOverflowError extends Error {
    constructor(public fields: string[]) {
        super(`Content does not fit. Shorten ${fields.join(', ')} or choose a roomier ratio/layout.`);
    }
}

export async function loadFonts() {
    await Promise.all([400, 500, 600, 700].map(weight => document.fonts.load(`${weight} 16px Manrope`)));
    if (!document.fonts.check('400 16px Manrope')) throw new Error('The voucher font could not be loaded. Reload to try again.');
}

export class VoucherRenderer {
    private app = new PIXI.Application();
    private texture: PIXI.Texture | null = null;
    private initialized = false;

    get canvas(): HTMLCanvasElement {
        return this.app.canvas as HTMLCanvasElement;
    }

    async init() {
        try {
            await this.app.init({
                width: 1000, height: 563, resolution: 1, autoStart: false,
                antialias: true, backgroundAlpha: 1, preference: 'webgl',
                preserveDrawingBuffer: true,
            });
            this.initialized = true;
        } catch (error) {
            if (this.app.renderer) this.app.destroy({ removeView: true, releaseGlobalResources: false }, { children: true });
            else this.app.stage.destroy({ children: true });
            throw error;
        }
    }

    setBackground(source: ImageBitmap | null) {
        const renderer = this.app.renderer;
        if (source && renderer instanceof PIXI.WebGLRenderer) {
            const limit: unknown = renderer.gl.getParameter(renderer.gl.MAX_TEXTURE_SIZE);
            if (typeof limit === 'number' && (source.width > limit || source.height > limit)) {
                throw new Error(`Image dimensions exceed this device's ${limit}-pixel texture limit.`);
            }
        }
        const nextTexture = source ? PIXI.Texture.from(source, true) : null;
        this.clearScene();
        this.texture?.destroy(true);
        this.texture = nextTexture;
    }

    private clearScene() {
        for (const child of this.app.stage.removeChildren()) {
            for (const filter of child.filters ?? []) filter.destroy();
            child.filters = null;
            if (child instanceof PIXI.Text) child.destroy({ style: true });
            else child.destroy({ children: true, texture: false, textureSource: false });
        }
    }

    render(state: VoucherState, size = dimensions(ratioOf(state.ratioWidth, state.ratioHeight), 1000)) {
        this.clearScene();
        const { width, height } = size;
        this.app.renderer.resize(width, height);
        const stage = this.app.stage;
        const unit = Math.min(width, height) / 450;
        const margin = 24 * unit;
        const cardWidth = width - margin * 2;
        const cardHeight = height - margin * 2;
        const padding = 28 * unit;
        const innerWidth = cardWidth - padding * 2;
        const innerHeight = cardHeight - padding * 2;
        const left = state.layout === 'left';
        const blocks: ContentBlock[] = [
            { field: 'title', text: state.title.trim(), fontSize: 36, bold: true },
            { field: 'subtitle', text: state.subtitle.trim(), fontSize: 20 },
            { field: 'recipient', text: state.recipient.trim() ? `For ${state.recipient.trim()}` : '', fontSize: 22, bold: true },
            { field: 'value', text: state.value.trim(), fontSize: 32, bold: true, accent: true },
            { field: 'message', text: state.message.trim(), fontSize: 18 },
            { field: 'address', text: state.address.trim(), fontSize: 16 },
            { field: 'validUntil', text: state.validUntil ? `Valid until: ${formatDate(state.validUntil)}` : '', fontSize: 14 },
            { field: 'code', text: state.code.trim() ? `Code: ${state.code.trim()}` : '', fontSize: 14, bold: true },
        ].filter(block => block.text);
        const style = (block: ContentBlock, scale: number) => new PIXI.TextStyle({
            fontFamily: 'Manrope',
            fontSize: Math.max(block.fontSize * scale, block.field === 'title' ? 22 : 12) * unit,
            fontWeight: block.bold ? '700' : '400',
            fill: block.accent ? state.accentColor : state.textColor,
            align: left ? 'left' : 'center',
            wordWrap: true, breakWords: true, wordWrapWidth: innerWidth,
        });
        const fit = fitContent(blocks, innerHeight, 12 * unit, (block, scale) =>
            PIXI.CanvasTextMetrics.measureText(block.text, style(block, scale)).height);
        if (fit.overflow.length) throw new ContentOverflowError(fit.overflow);

        stage.addChild(new PIXI.Graphics().rect(0, 0, width, height).fill(state.backgroundColor));
        if (this.texture) {
            const background = new PIXI.Sprite(this.texture);
            background.anchor.set(0.5);
            background.position.set(width / 2, height / 2);
            background.scale.set(Math.max(width / this.texture.width, height / this.texture.height));
            if (state.blur > 0) {
                background.filters = [new PIXI.BlurFilter({ strength: state.blur * unit, quality: 4 })];
            }
            stage.addChild(background);
        }
        const card = new PIXI.Graphics();
        if (state.layout === 'minimal') card.rect(margin, margin, cardWidth, cardHeight);
        else card.roundRect(margin, margin, cardWidth, cardHeight, 20 * unit);
        card.fill({ color: '#ffffff', alpha: state.opacity });
        stage.addChild(card);
        if (state.layout !== 'minimal') {
            const accentWidth = Math.min(innerWidth, 120 * unit);
            stage.addChild(new PIXI.Graphics()
                .rect(left ? margin + padding : (width - accentWidth) / 2, margin + 12 * unit, accentWidth, 3 * unit)
                .fill(state.accentColor));
        }
        let y = margin + padding + (innerHeight - fit.height) / 2;
        blocks.forEach((block, index) => {
            const text = new PIXI.Text({ text: block.text, style: style(block, fit.scale), resolution: 1 });
            text.anchor.set(left ? 0 : 0.5, 0);
            text.position.set(left ? margin + padding : width / 2, y);
            stage.addChild(text);
            y += fit.heights[index] + 12 * unit * fit.scale;
        });
        this.app.render();
    }

    destroy() {
        if (!this.initialized) return;
        this.initialized = false;
        this.clearScene();
        this.texture?.destroy(true);
        this.texture = null;
        // Export and preview renderers coexist; never release Pixi's shared pools here.
        this.app.destroy({ removeView: true, releaseGlobalResources: false }, { children: true });
    }
}

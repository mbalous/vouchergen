import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import astro from 'eslint-plugin-astro';
import { defineConfig } from 'eslint/config';

export default defineConfig(
    { ignores: ['dist/**', '.astro/**', 'node_modules/**', 'test-results/**', 'playwright-report/**'] },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    ...astro.configs.recommended,
    {
        files: ['**/*.{js,ts,astro}'],
        languageOptions: {
            globals: {
                document: 'readonly', window: 'readonly', console: 'readonly',
                localStorage: 'readonly', crypto: 'readonly', URL: 'readonly',
                Blob: 'readonly', Image: 'readonly', createImageBitmap: 'readonly',
                HTMLCanvasElement: 'readonly', HTMLInputElement: 'readonly',
                HTMLSelectElement: 'readonly', HTMLTextAreaElement: 'readonly',
                HTMLButtonElement: 'readonly', HTMLElement: 'readonly',
                AbortController: 'readonly', AbortSignal: 'readonly', DOMException: 'readonly',
                setTimeout: 'readonly', clearTimeout: 'readonly', File: 'readonly',
                requestAnimationFrame: 'readonly', Event: 'readonly', CanvasRenderingContext2D: 'readonly',
            },
        },
    },
);

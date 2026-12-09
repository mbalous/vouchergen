import { defineConfig } from '@playwright/test';
import { createServer } from 'node:net';
import process from 'node:process';

const port = process.env.VOUCHER_TEST_PORT ? Number(process.env.VOUCHER_TEST_PORT) : await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') {
            server.close();
            reject(new Error('Could not allocate a browser-test port.'));
            return;
        }
        server.close(error => error ? reject(error) : resolve(address.port));
    });
});
// Workers reload this config; inherit the port allocated by the runner.
process.env.VOUCHER_TEST_PORT = String(port);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
    testDir: './tests',
    fullyParallel: false,
    workers: 1,
    use: {
        baseURL,
        screenshot: 'only-on-failure',
        trace: 'retain-on-failure',
        launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
    },
    webServer: {
        command: `npm run dev -- --host 127.0.0.1 --port ${port}`,
        url: baseURL,
        reuseExistingServer: false,
    },
});

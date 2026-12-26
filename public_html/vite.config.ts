import { defineConfig } from 'vite';
import laravel from 'laravel-vite-plugin';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
    plugins: [
        laravel({
            input: ['resources/scss/app.scss', 'resources/js/app.tsx'],
            refresh: true,
        }),
        react(),
    ],
    resolve: {
        alias: {
            '@': path.resolve(__dirname, 'resources/js'),
            '@components': path.resolve(__dirname, 'resources/js/Components'),
            '@pages': path.resolve(__dirname, 'resources/js/Pages'),
            '@hooks': path.resolve(__dirname, 'resources/js/Hooks'),
            '@stores': path.resolve(__dirname, 'resources/js/Stores'),
            '@types': path.resolve(__dirname, 'resources/js/Types'),
            '@utils': path.resolve(__dirname, 'resources/js/Utils'),
        },
    },
    server: {
        host: '127.0.0.1',
        port: 5173,
        watch: {
            ignored: ['**/storage/framework/views/**'],
        },
    },
});

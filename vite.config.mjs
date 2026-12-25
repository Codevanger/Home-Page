const proxy = { '/api': 'http://127.0.0.1:3100' };

export default {
  server: {
    proxy,
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem}',
        '**/.git/**',
        '**/*.sqlite*',
        '**/server/data/**',
      ],
    },
  },
  preview: { proxy },
  build: { assetsInlineLimit: 0 },
};

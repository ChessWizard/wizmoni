import type { ShippedSdk } from './versions';

/** The SDK that ships with wizmoni. Written by `npm run sdk:pull`. */
export const SHIPPED_SDK: ShippedSdk = {
  version: '0.1.0-beta.1',
  sections: [{ id: 'bots', icon: 'bot', name: { en: 'Bots', tr: 'Botlar' } }],
  files: {
    'dist/cdn/chat.js': { address: '/wizmoni-sdk/chat.js', size: 188688, hash: 'q+Auevb5qk3DZ+sfVny6MSXx98Df1PtXgbNbU2Gq7fc=' },
    'dist/cdn/lab.js': { address: '/wizmoni-sdk/lab.js', size: 174503, hash: 'QyUB/VFsyIZrVICgz91/9djNXnqiwDsOZLtTjqwnBxo=' },
    'dist/manifest.json': { address: '/wizmoni-sdk/manifest.json', size: 168572, hash: 'OHg9FWTK3B31GU+Y6dOEDVRXWTyGtMkt7nHk9sfl7bw=' },
  },
};

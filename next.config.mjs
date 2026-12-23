/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ['pdf-parse', 'pdfjs-dist', '@napi-rs/canvas'],
  outputFileTracingIncludes: {
    '/api/document-ai': [
      'node_modules/@napi-rs/canvas/**/*',
      'node_modules/@napi-rs/canvas-linux-*/**/*',
      'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
    ],
    '/api/document-upload': [
      'node_modules/@napi-rs/canvas/**/*',
      'node_modules/@napi-rs/canvas-linux-*/**/*',
      'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
    ],
  },
  async redirects() {
    return [
      {
        source: '/resources/:path*',
        destination: '/',
        permanent: true,
      },
    ];
  },
};

export default nextConfig;

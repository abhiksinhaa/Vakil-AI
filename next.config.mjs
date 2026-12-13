/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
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

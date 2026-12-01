/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // เซิร์ฟเวอร์โหมดทดลอง (mock) ใช้โฟลเดอร์ build แยก จะได้รันพร้อม `npm run dev` ปกติโดยไม่ทับไฟล์กัน
  distDir: process.env.NEXT_DIST_DIR || '.next',
  images: { remotePatterns: [{ protocol: 'https', hostname: '*.supabase.co' }] },

  allowedDevOrigins: ["192.168.100.214", "192.168.1.135", "192.168.*.*", "127.0.0.1", "localhost"],
};

export default nextConfig;
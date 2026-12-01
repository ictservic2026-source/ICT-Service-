import { Bai_Jamjuree } from 'next/font/google';
import './preview.css';

/** ฟอนต์หัวข้อ/ตัวเลขของดีไซน์ทดลอง — โหลดเฉพาะหน้า /preview */
const bai = Bai_Jamjuree({ subsets: ['thai', 'latin'], weight: ['500', '600', '700'], variable: '--font-bai', display: 'swap' });

export default function PreviewLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${bai.variable} shop min-h-screen`}>{children}</div>;
}

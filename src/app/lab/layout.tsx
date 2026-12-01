import { Bai_Jamjuree } from 'next/font/google';
import '../preview/preview.css';

/** หน้าทดลองออกแบบ Dashboard — โหลดฟอนต์หัวข้อของสไตล์ "ป้ายซ่อม" ไว้ใช้ด้วย */
const bai = Bai_Jamjuree({ subsets: ['thai', 'latin'], weight: ['500', '600', '700'], variable: '--font-bai', display: 'swap' });

export default function LabLayout({ children }: { children: React.ReactNode }) {
  return <div className={bai.variable}>{children}</div>;
}

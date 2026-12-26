import React from 'react';
import { BookOpen } from 'lucide-react';

const GUIDE_SECTIONS: Array<{ num: string; title: string; points: string[] }> = [
  {
    num: '01',
    title: 'Dashboard',
    points: [
      'Home screen par dono PlayStation 5 stations (PS5 01 aur PS5 02) live timers aur current bill ke sath nazar atay hain.',
      'Upar aaj ke Total Billed, Received, Pending (tamam unpaid bills), Expenses, Net Cash Profit, aur Gaming Hours ke KPI cards hain.',
      'Received, Pending, ya Expenses card par tap kar ke foran mutaliqa list par ja saktay hain.',
      'Agar backup 7 din se purana ho to Weekly Backup reminder banner show hota hai ta ke aap apna data mehfooz rakh sakein.',
    ],
  },
  {
    num: '02',
    title: 'Waiting List (Queue)',
    points: [
      'Jab dono consoles busy hon to naye customer ko Waiting List mein add karein (Name lazmi hai, Phone aur Note optional hain).',
      'Har queued customer ke sath live waiting minutes show hotay hain.',
      'Console free honay par "Start" button dabayein — customer ki details auto-fill ho jayein gi aur session start hotay hi woh list se remove ho jaye ga.',
    ],
  },
  {
    num: '03',
    title: 'Session Start & Billing',
    points: [
      'Start Session mein Console, Players (1P ya 2P), Package (30m ya 60m), aur Customer Name select karein.',
      'Rate session shuru hotay hi snapshot ho jata hai, ta ke baad mein pricing change karne se purane bills kabhi change na hon.',
      'Billing bilkul exact second ke hisab se hoti hai: (Billable Seconds / Package Seconds) × Package Price.',
      'Paused time bilkul charge nahi hota. Extra time (+10m, +20m, +30m ya custom) usi locked per-minute rate par chalta hai.',
    ],
  },
  {
    num: '04',
    title: 'Bill End / Pending / Paid',
    points: [
      'End dabanay par Wall Time, Paused Time, Billable Time, Exact Bill aur Rounded Bill nazar atay hain.',
      'Discount ya Extra Charge laganay par reason likhna lazmi hai.',
      'Confirm & End ke baad decision screen khulti hai: "Yes, Bill Paid" se Cash / Easypaisa / JazzCash / Other mein payment record karein, ya "Not Paid — Send to Pending" dabayein.',
      'Pending bills mein "Receive" button se payment clear karein — bill real-time timestamp ke sath Paid Bills mein chala jata hai.',
    ],
  },
  {
    num: '05',
    title: 'WhatsApp Receipt & Reminder',
    points: [
      'Paid bills par "Share Receipt (WhatsApp)" se saaf formatted raseed bheji ja sakti hai.',
      'Pending bills par "Remind" button se customer ko Roman Urdu mein polite payment reminder bhej saktay hain.',
      'Pakistani numbers (jaise 0300-1234567 ya 3001234567) khud international format mein convert ho jatay hain.',
      'Agar phone number na ho to Share ya Copy Text ka option milta hai.',
    ],
  },
  {
    num: '06',
    title: 'Daily Closing (Galla)',
    points: [
      'Date switcher se Today, Yesterday, ya kisi bhi din ka closing hisab dekhein.',
      'Yahan Cash, Easypaisa, JazzCash, Other, Total Received, Expenses aur Net Cash Profit nazar atay hain.',
      '"Expected Cash in Galla" sirf Cash Received minus Cash Expenses dikhata hai.',
      '"Actual Cash Counted" mein apnay galla ki asli cash likhein — app live bataye gi: Matched, Extra, ya Short.',
    ],
  },
  {
    num: '07',
    title: 'Visit Log',
    points: [
      'Har completed session automatically Visit Log mein darj hota hai.',
      'In Time, Out Time, Billable Time, Paused Time, Console, Package, Bill aur Payment Status sab ek jagah milta hai.',
      'Search bar aur Today / Yesterday / This Week / This Month / Custom date filters se koi bhi entry foran dhoondhein.',
    ],
  },
  {
    num: '08',
    title: 'Customers',
    points: [
      'Session start kartay hi Customer profile khud ban jati hai ya purani profile se link ho jati hai (duplicate nahi banta).',
      'Har customer ka Last Visit, total visits, gaming hours, total paid aur pending balance nazar aata hai.',
      'Customer card par tap kar ke unki poori visit history dekhein, ya Edit / Delete karein.',
    ],
  },
  {
    num: '09',
    title: 'Expenses',
    points: [
      'Electricity, Internet, Rent, Console Repair, Controller Repair, Maintenance, Accessories ya Other expenses record karein.',
      'Cash se ada kiye gaye expenses Expected Cash in Galla aur Net Cash Profit dono se minus hotay hain.',
    ],
  },
  {
    num: '10',
    title: 'Reports / Top Customers / Peak Hours',
    points: [
      'Daily, Weekly, Monthly aur Custom date range ke mutabiq Revenue, Expenses, Profit aur Gaming Hours dekhein.',
      'Charts mein Received vs Expenses, Console Revenue aur Payment Method breakdown shamil hain.',
      'Top Customers mein top 5 regular customers aur Peak Hours mein Rush Hour highlight hota hai.',
      'PDF, Excel (.xlsx) aur CSV files export kar ke foran Share Now se bheji ja sakti hain.',
    ],
  },
  {
    num: '11',
    title: 'Settings, Backup & Security',
    points: [
      'Settings mein Console names, 1P/2P pricing rates, currency prefix, Dark/Light theme, aur Staff accounts manage karein.',
      'Auto-Lock background setting se app minimize honay par khud lock ho sakti hai (Off, Immediate, 1m, 2m, 5m).',
      'Hifazat ke liye 5 martaba ghalat PIN dalnay par keypad 30 seconds ke liye lock ho jata hai — page refresh se bhi lockout bypass nahi hota.',
      'Apna PIN Settings se kabhi bhi change karein aur hafta-war JSON Backup download kar ke mehfooz jagah save rakhein.',
    ],
  },
  {
    num: '12',
    title: 'Quick Tips',
    points: [
      'Timer browser background ya device restart ke baad bhi timestamp ki wajah se bilkul exact rehta hai.',
      'Agar kisi ghalat payment ko theek karna ho to Owner account se Session Detail khol kar "Correct" button use karein — purani entry delete nahi hoti, reversal history save rehti hai.',
      'iPhone / Android par app ko Home Screen par add kar lein ta ke poori screen par tezi se istemal ho sakay.',
    ],
  },
];

export const UserGuide: React.FC = () => {
  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-blue-600/15 flex items-center justify-center shrink-0">
          <BookOpen className="w-5 h-5 text-blue-600 dark:text-blue-400" />
        </div>
        <div>
          <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
            User Guide (Roman Urdu)
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Abdullah Console ko asani se chalane ka mukammal tareeqa
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {GUIDE_SECTIONS.map((sec) => (
          <section
            key={sec.num}
            className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5"
          >
            <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white">
              {sec.num}. {sec.title}
            </h2>
            <ul className="mt-3 space-y-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed list-disc list-inside">
              {sec.points.map((pt, idx) => (
                <li key={idx}>{pt}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
};

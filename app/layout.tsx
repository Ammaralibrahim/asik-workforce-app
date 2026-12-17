import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/inter';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import './globals.css';
import { QueryProvider } from '@/components/providers/QueryProvider';
import { AppShell } from '@/components/layout/AppShell';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#09090b',
};

export const metadata: Metadata = {
  title: 'ASIK Workforce & Machinery Management — Morning T2',
  description:
    'Daily workforce attendance, workforce distribution, and machinery operations management for ASIK Engineering Construction at Damascus International Airport — Terminal 2.',
  openGraph: {
    title: 'ASIK Workforce & Machinery Management — Morning T2',
    description:
      'Operational workforce attendance, distribution, and machinery working hours system for Damascus International Airport Terminal 2.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ASIK Workforce & Machinery Management — Morning T2',
    description:
      'Operational workforce attendance, distribution, and machinery working hours system for Damascus International Airport Terminal 2.',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <body
        suppressHydrationWarning
        className="min-h-screen bg-[#09090b] text-zinc-100 antialiased selection:bg-violet-600/35 selection:text-white"
      >
        <QueryProvider>
          <AppShell>{children}</AppShell>
        </QueryProvider>
      </body>
    </html>
  );
}

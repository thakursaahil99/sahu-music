import type { Metadata, Viewport } from 'next';
import { Inter, Inter_Tight } from 'next/font/google';
import type { ReactNode } from 'react';
import { Providers } from '@/components/Providers';
import { Shell } from '@/components/Shell';
import { getCatalogue } from '@/lib/catalogue-build';
import { env } from '@/lib/config';
import './globals.css';

/** Self-hosted at build time by next/font (no request to Google from the visitor's browser). */
const sans = Inter({ subsets: ['latin'], display: 'swap', variable: '--font-sans' });
/** Headings. */
const display = Inter_Tight({ subsets: ['latin'], display: 'swap', variable: '--font-display', weight: ['600', '700', '800'] });

const siteUrl = env.siteUrl;

const HEAL_SCRIPT = `(function(){var K='sahu-heal';function heal(u){var seen='';try{seen=sessionStorage.getItem(K)||''}catch(_){}if(!u||u.indexOf('/_next/static/')<0||seen.indexOf(u)>=0||seen.split(' ').length>3)return;try{sessionStorage.setItem(K,seen+' '+u)}catch(_){}fetch(u,{cache:'reload'}).then(function(r){if(r.ok)location.reload()},function(){})}addEventListener('error',function(e){var el=e.target;if(el&&(el.tagName==='LINK'||el.tagName==='SCRIPT'))heal(el.href||el.src)},true);addEventListener('load',function(){var es=performance.getEntriesByType('resource');for(var i=0;i<es.length;i++){if(es[i].responseStatus>=400)heal(es[i].name)}})})();`;

/**
 * iPhone/iPad: Apple removes picture-in-picture from Home Screen web apps, so there the Home Screen
 * icon opens the site in Safari (where a YouTube song can keep playing in the small window) instead
 * of as a full-screen web app. Android and computers keep the app mode.
 */
const IOS_SCRIPT = `(function(){var iOS=/iP(hone|ad|od)/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);if(!iOS)return;var M='/manifest-ios.webmanifest';function fix(){var ls=document.querySelectorAll('link[rel="manifest"]');for(var i=0;i<ls.length;i++)if(ls[i].getAttribute('href')!==M)ls[i].setAttribute('href',M);var ms=document.querySelectorAll('meta[name="apple-mobile-web-app-capable"],meta[name="mobile-web-app-capable"]');for(var j=0;j<ms.length;j++)ms[j].parentNode.removeChild(ms[j])}fix();document.addEventListener('DOMContentLoaded',fix);addEventListener('load',fix);try{new MutationObserver(fix).observe(document.head,{childList:true,subtree:true,attributes:true,attributeFilter:['href']})}catch(_){}})();`;

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: 'SAHU MUSIC – Har Gaana, Ek Jagah.', template: '%s · SAHU MUSIC' },
  description:
    'SAHU MUSIC is a free music streaming app. Discover and play Hindi, Punjabi, devotional, pop and independent music streamed legally from authorised open music platforms.',
  applicationName: 'SAHU MUSIC',
  manifest: '/manifest.webmanifest',
  keywords: ['SAHU MUSIC', 'free music streaming', 'Hindi songs', 'Punjabi songs', 'devotional music', 'independent artists', 'PWA music player'],
  icons: {
    icon: [{ url: '/favicon.png', type: 'image/png' }, { url: '/logo.svg', type: 'image/svg+xml' }],
    apple: '/icons/apple-touch-icon.png',
  },
  appleWebApp: { capable: true, title: 'SAHU MUSIC', statusBarStyle: 'black-translucent' },
  openGraph: {
    type: 'website',
    siteName: 'SAHU MUSIC',
    title: 'SAHU MUSIC – Har Gaana, Ek Jagah.',
    description: 'Free, legal music streaming from authorised open music platforms.',
    images: ['/icons/icon-512.png'],
  },
  twitter: { card: 'summary', title: 'SAHU MUSIC', description: 'Har Gaana, Ek Jagah.' },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: '#000000',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // category covers, picked while the site is built: in every page's HTML, so tiles show photos at once
  const art = (await getCatalogue())?.art ?? {};
  return (
    <html lang="en" className={`${sans.variable} ${display.variable}`}>
      <head>
        {/* Self-heal: if a build file (CSS/JS under /_next/static/) fails to load, a browser can keep a cached
            "404" for it for a long time and the page stays unstyled. Fetch the file again past the cache (which
            replaces the bad entry) and reload, at most 3 times per visit. Runs before any of those files are requested. */}
        <script dangerouslySetInnerHTML={{ __html: HEAL_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: IOS_SCRIPT }} />
        {/* Open the connections to the music servers while the page is still loading, so the
            first search answers and the first song starts sooner. */}
        <link rel="preconnect" href="https://api.audius.co" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://api.audius.co" />
        <link rel="preconnect" href="https://creatornode.audius.co" />
        <link rel="dns-prefetch" href="https://archive.org" />
        <link rel="dns-prefetch" href="https://de1.api.radio-browser.info" />
      </head>
      <body className="font-sans antialiased">
        <Providers art={art}>
          <Shell>{children}</Shell>
        </Providers>
      </body>
    </html>
  );
}

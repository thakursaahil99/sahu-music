'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Icon } from './icons';
import { LogoMark } from './Logo';
import { usePwaInstall } from './Pwa';

const DISMISS_KEY = 'sahu.install-banner.closed';
const DISMISS_DAYS = 14;

/** iPhone or iPad Safari: no install prompt there, the listener adds the site from the Share menu. */
function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
}

/**
 * Home: "Install SAHU MUSIC" as a web app (PWA). Chrome, Edge and Android browsers install it with
 * one tap; on iPhone it shows the two Safari steps. Hidden once installed, when the app is already
 * open from the home screen, and for two weeks after "Not now".
 */
export function InstallBanner() {
  const { canInstall, isInstalled, install } = usePwaInstall();
  const [ios, setIos] = useState(false);
  const [closed, setClosed] = useState(true);
  const [steps, setSteps] = useState(false);

  useEffect(() => {
    setIos(isIos());
    const at = Number(localStorage.getItem(DISMISS_KEY) || 0);
    setClosed(Date.now() - at < DISMISS_DAYS * 86_400_000);
  }, []);

  if (closed || isInstalled || !(canInstall || ios)) return null;

  const close = () => {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
    setClosed(true);
  };

  return (
    <section aria-label="Install the app" className="relative mb-7 overflow-hidden rounded-2xl bg-gradient-to-br from-pulse/25 via-[#1a0505] to-ink p-4 ring-1 ring-pulse/30 animate-fade-up md:p-5">
      <button type="button" onClick={close} className="icon-btn absolute right-1.5 top-1.5 text-white/50 hover:text-white" aria-label="Not now">
        <Icon name="close" size={16} />
      </button>
      <div className="flex items-center gap-3.5 pr-6">
        <LogoMark size={46} />
        <div className="min-w-0">
          <h2 className="font-display text-base font-bold leading-tight text-white md:text-lg">Install SAHU MUSIC</h2>
          <p className="mt-0.5 text-xs text-white/65 md:text-sm">Opens from your home screen like an app, full screen, and starts faster. Free, no store needed.</p>
        </div>
      </div>
      <div className="mt-3.5 flex flex-wrap items-center gap-2.5">
        {canInstall ? (
          <button
            type="button"
            className="btn-pulse !px-5 !py-2.5"
            onClick={async () => {
              if (await install()) setClosed(true);
            }}
          >
            <Icon name="download" size={17} /> Install app
          </button>
        ) : (
          <button type="button" className="btn-pulse !px-5 !py-2.5" onClick={() => setSteps((s) => !s)} aria-expanded={steps}>
            <Icon name="download" size={17} /> How to install
          </button>
        )}
        {!ios && (
          <Link href="/download" className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-semibold text-white/70 hover:text-white">
            Android APK <Icon name="chevronRight" size={15} />
          </Link>
        )}
      </div>
      {ios && steps && (
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-white/80">
          <li>
            Tap <strong className="text-white">Share</strong> (the square with an arrow) at the bottom of Safari.
          </li>
          <li>
            Choose <strong className="text-white">Add to Home Screen</strong>, then <strong className="text-white">Add</strong>.
          </li>
        </ol>
      )}
    </section>
  );
}
